// Booking flow data + pricing helpers. Mirrors the web BookingFlowPage
// (src/pages/BookingFlowPage.tsx) — the server re-computes every price, so
// these figures are for display and must match what payments-start charges.
import { FN_BASE, SUPABASE_ANON_KEY, SUPABASE_URL } from '@/config/backend';
import { tenant } from '@/config/tenant';
import { ApiError, callFunction } from '@/lib/api';
import { getLang, rememberZh } from '@/lib/i18n';
import type { PeakRule } from '@/shared/peakPricing';
import type { SpecialDiscountConfig } from '@/shared/specialDiscount';
import type { TaxMode } from '@/shared/tax';
import { paymentReturnOrigin } from '@/lib/payReturn';

// ── Types ────────────────────────────────────────────────────────────────────

export interface SlotRow {
  available_time: string | null;
  price: number | null;
  member_price?: number | null;
  duration_minutes?: number | null;
}

export interface ServiceRow {
  id: string;
  name: string;
  description: string | null;
  duration_minutes: number;
  pax: number | null;
  service_time_slots?: SlotRow[];
}

export interface AddonRow {
  id: string;
  name: string;
  description: string | null;
  price: number;
  is_member_special?: boolean;
  member_price?: number;
}

export interface BookingConfig {
  memberWindowDays: number;
  guestWindowDays: number;
  restrictedWindowDays: number;
  /** Settings → Restricted Period → Pay Now Only. */
  restrictedPayNowOnly?: boolean;
  /** Settings → Restricted Period → Notice Message (null = default wording). */
  restrictedNotice?: string | null;
  requireSignin: boolean;
  bookingsPaused: boolean;
  bookingFrom: string | null;
  allowHolidayBooking: boolean;
  paymentEnabled: boolean;
  pointsRedemptionEnabled: boolean;
  pointsRedeemWhole: boolean;
  pointsName: string;
  memberSpecialAddonMode: 'single' | 'all';
  taxRate: number;
  taxMode: TaxMode;
  taxName: string;
  taxRoundUp: boolean;
  specialDiscount: SpecialDiscountConfig;
  /** Settings → Bookings → multiple bookings (up to 10 visits, one checkout). */
  multiBookingEnabled?: boolean;
}

export interface ServerSlot {
  pax: number;
  duration_hrs: number;
  start_hour: number;
  status: 'available' | 'full' | 'hidden';
  reason: string;
  eligible_maids?: { id: string; name: string }[];
}

// ── Reads ────────────────────────────────────────────────────────────────────

async function rest<T>(path: string): Promise<T> {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${SUPABASE_ANON_KEY}` },
  });
  if (!res.ok) throw new Error(`Request failed (${res.status})`);
  return res.json() as Promise<T>;
}

export const getBookingConfig = () => callFunction<BookingConfig & { ok: true }>('public-booking-config', {});

export const getServices = () =>
  rest<ServiceRow[]>(
    `services?select=*,service_time_slots(available_time,price,member_price,duration_minutes)` +
      `&tenant_id=eq.${tenant.tenantId}&is_active=eq.true&visible=eq.true&order=name`,
  ).then(rows => { rememberZh(rows as never); return rows; });

/** Every add-on shown to customers, once each, with the services it can go
 *  on (the Price list's Add-ons section). */
export interface PriceAddon extends AddonRow { name_zh?: string | null; description_zh?: string | null; serviceIds: string[] }
export async function getAllAddons(): Promise<PriceAddon[]> {
  const rows = await rest<{ service_id: string; addon: (AddonRow & { is_visible?: boolean; name_zh?: string | null; description_zh?: string | null }) | null }[]>(
    `addon_service_assignments?select=service_id,addon:service_addons!inner(*)&addon.tenant_id=eq.${tenant.tenantId}`,
  );
  rememberZh(rows.map(r => r.addon).filter(Boolean) as never);
  const byId = new Map<string, PriceAddon>();
  for (const r of rows) {
    const a = r.addon;
    if (!a || a.is_visible === false) continue;
    const cur = byId.get(a.id) ?? { ...a, price: Number(a.price ?? 0), member_price: Number(a.member_price ?? 0), is_member_special: a.is_member_special === true, serviceIds: [] };
    cur.serviceIds.push(r.service_id);
    byId.set(a.id, cur);
  }
  return [...byId.values()].sort((x, y) => x.price - y.price || x.name.localeCompare(y.name));
}

export const getPeakRules = () =>
  rest<PeakRule[]>(
    `peak_pricing_rules?select=name,start_date,end_date,adjust_type,adjust_value,member_adjust_value,member_mode,round_up,service_ids,members_exempt,is_active` +
      `&tenant_id=eq.${tenant.tenantId}&is_active=eq.true`,
  );

export async function getAddons(serviceId: string): Promise<AddonRow[]> {
  const rows = await rest<{ addon: (AddonRow & { is_visible?: boolean }) | null }[]>(
    `addon_service_assignments?select=service_id,addon:service_addons(*)&service_id=eq.${serviceId}`,
  );
  rememberZh(rows.map(r => r.addon).filter(Boolean) as never);
  return rows
    .map(r => r.addon)
    .filter((a): a is AddonRow & { is_visible?: boolean } => !!a && a.is_visible !== false)
    .map(a => ({ ...a, price: Number(a.price ?? 0), member_price: Number(a.member_price ?? 0), is_member_special: a.is_member_special === true }));
}

export const getHolidays = (from: string, to: string) =>
  rest<{ holiday_date: string; name: string }[]>(
    `public_holidays?select=holiday_date,name&tenant_id=eq.${tenant.tenantId}&is_enabled=eq.true` +
      `&holiday_date=gte.${from}&holiday_date=lte.${to}`,
  );

/** Slot availability for one date. With the customer token the server also
 *  decides which cleaners may be picked. */
export const getSlots = (date: string, token?: string) =>
  callFunction<{ ok: true; slots: ServerSlot[] }>('get-available-slots', { date }, token);

/** Many dates in one request (the month calendar): statuses only, no cleaner
 *  names. One request instead of one per day (web 6507eca). */
export const getSlotsMany = (dates: string[], token?: string) =>
  callFunction<{ ok: true; days: Record<string, ServerSlot[]> }>('get-available-slots', { dates }, token);

const pad2 = (n: number) => String(n).padStart(2, '0');
/** The bookable days of a month (y, m0 = 0-11), as YYYY-MM-DD. */
export function openDatesOf(y: number, m0: number, from: string, to: string): string[] {
  const n = new Date(y, m0 + 1, 0).getDate();
  const out: string[] = [];
  for (let d = 1; d <= n; d++) {
    const k = `${y}-${pad2(m0 + 1)}-${pad2(d)}`;
    if (k >= from && k <= to) out.push(k);
  }
  return out;
}
/** One month's availability as a query: the calendar reads it, and the
 *  picked day's times start from it, so neither shows a guess first. */
export const monthSlotsQuery = (y: number, m0: number, from: string, to: string, token?: string) => {
  const dates = openDatesOf(y, m0, from, to);
  return {
    queryKey: ['slots-month', `${y}-${pad2(m0 + 1)}`, from, to, token ? 'me' : 'anon'] as const,
    queryFn: () => getSlotsMany(dates, token),
    enabled: dates.length > 0,
    staleTime: 60_000,
    dates,
  };
};

export interface CoinTxn {
  id: string;
  amount: number;
  type: 'earned' | 'deducted' | 'adjusted' | 'redeemed';
  description: string | null;
  reason: string | null;
  created_at: string;
}

/** Points balance + last 3 months of transactions. */
export const getCoins = (token: string) =>
  callFunction<{
    ok: true; enabled: boolean; balance: number; points_name: string; expires: string | null; transactions: CoinTxn[];
    reload?: import('@/lib/extras').ReloadConfig | null;
    membership?: import('@/lib/extras').MembershipConfig | null;
    /** Membership sign-up / extension invoices (last 3 months), newest first. */
    membership_invoices?: { number: string; issue_date: string; label: string; amount: number }[];
    /** Paying a booking's balance with credit (Pay sheet): Settings → Payment's
     *  redemption switch, and whether only whole ringgit can be used. */
    redeem?: { enabled: boolean; whole: boolean };
  }>(
    'customer-auth', { action: 'get-coins' }, token,
  );

// ── Durations and slot keys (web: slotMinutes / serviceSlotKeys) ────────────

const hourOf = (t: string | null | undefined) => parseInt(String(t ?? '').slice(0, 2), 10);

export function slotMinutes(svc: ServiceRow, time?: string | null): number {
  const rows = svc.service_time_slots ?? [];
  if (time) {
    const row = rows.find(r => hourOf(r.available_time) === hourOf(time));
    if (row && Number(row.duration_minutes) > 0) return Number(row.duration_minutes);
  }
  const ds = rows.map(r => Number(r.duration_minutes ?? 0)).filter(d => d > 0);
  return ds.length ? Math.min(...ds) : Number(svc.duration_minutes ?? 0);
}

export const fmtDuration = (min: number) => {
  const h = Math.floor(min / 60), m = min % 60;
  if (getLang() === 'zh') return h && m ? `${h} 小时 ${m} 分钟` : h ? `${h} 小时` : `${m} 分钟`;
  return h && m ? `${h} hr ${m} min` : h ? `${h} hr${h > 1 ? 's' : ''}` : `${m} min`;
};

export function durationLabel(svc: ServiceRow, time?: string | null): string {
  if (time) return fmtDuration(slotMinutes(svc, time));
  const ds = (svc.service_time_slots ?? []).map(r => Number(r.duration_minutes ?? 0)).filter(d => d > 0);
  if (!ds.length) return fmtDuration(Number(svc.duration_minutes ?? 0));
  const lo = Math.min(...ds), hi = Math.max(...ds);
  return lo === hi ? fmtDuration(lo) : `${fmtDuration(lo)} – ${fmtDuration(hi)}`;
}

export const slotKey = (x: { pax: number; duration_hrs: number; start_hour: number }) => `${x.pax}|${x.duration_hrs}|${x.start_hour}`;

export function serviceSlotKeys(svc: ServiceRow): Set<string> {
  const pax = svc.pax === 2 ? 2 : 1;
  const keys = new Set<string>();
  for (const r of svc.service_time_slots ?? []) {
    const h = hourOf(r.available_time);
    if (!Number.isFinite(h)) continue;
    keys.add(slotKey({ pax, duration_hrs: Math.round(slotMinutes(svc, r.available_time) / 60), start_hour: h }));
  }
  return keys;
}

/** Bookable start times for a service (fallback 08:00–20:00, like the web). */
export function serviceTimes(svc: ServiceRow): string[] {
  const xs = (svc.service_time_slots ?? []).map(s => s.available_time).filter(Boolean) as string[];
  const uniq = Array.from(new Set(xs)).sort();
  if (uniq.length) return uniq;
  const out: string[] = [];
  for (let h = 8; h <= 20; h++) out.push(`${String(h).padStart(2, '0')}:00:00`);
  return out;
}

// ── Membership on a date ─────────────────────────────────────────────────────

export interface PricingCustomer {
  is_member?: boolean;
  member_start?: string | null;
  member_expires?: string | null;
  is_restricted?: boolean;
  restricted_release?: string | null;
  has_special_discount?: boolean;
  special_discount_value?: number | string | null;
  special_discount_type?: string | null;
  special_discount_applies_to?: string | null;
}

export function memberOn(cust: PricingCustomer | undefined, day: string): boolean {
  if (!cust?.is_member) return false;
  const s = cust.member_start?.slice(0, 10), e = cust.member_expires?.slice(0, 10);
  return !!s && !!e && day >= s && day <= e;
}

/** Restricted right now (until the release date, inclusive). */
export function restrictedOn(cust: PricingCustomer | undefined, today: string): boolean {
  if (!cust?.is_restricted) return false;
  const rel = cust.restricted_release?.slice(0, 10);
  return !rel || today <= rel;
}

/** How many days ahead the calendar opens (web: effectiveWindowDays). 0 = no limit. */
export function windowDays(cfg: BookingConfig, cust: PricingCustomer | undefined, today: string): number {
  if (cust?.is_restricted) {
    const rel = cust.restricted_release?.slice(0, 10);
    if ((!rel || today <= rel) && cfg.restrictedWindowDays > 0) return cfg.restrictedWindowDays;
  }
  if (!memberOn(cust, today)) return cfg.guestWindowDays;
  const expires = (cust?.member_expires ?? '').slice(0, 10);
  if (!expires || cfg.guestWindowDays <= 0) return cfg.guestWindowDays;
  const days = Math.max(0, Math.round((Date.parse(`${expires}T00:00:00`) - Date.parse(`${today}T00:00:00`)) / 86_400_000));
  const memberHorizon = cfg.memberWindowDays <= 0 ? days : Math.min(cfg.memberWindowDays, days);
  return Math.max(memberHorizon, cfg.guestWindowDays);
}

// ── Add-on pricing (web: priceMemberAddonSet) ────────────────────────────────

/** Effective price per selected add-on. `selected` must be in PICK order: in
 *  'single' mode only the first member-special add-on gets member_price. */
export function priceAddons(selected: AddonRow[], isMember: boolean, mode: 'single' | 'all'): Map<string, number> {
  const eff = new Map<string, number>();
  const plain = (a: AddonRow) => (a.is_member_special && isMember ? Number(a.member_price ?? 0) : Number(a.price ?? 0));
  if (!isMember || mode !== 'single') {
    for (const a of selected) eff.set(a.id, plain(a));
    return eff;
  }
  const winner = selected.find(a => a.is_member_special)?.id;
  for (const a of selected) eff.set(a.id, a.is_member_special && a.id === winner ? Number(a.member_price ?? 0) : Number(a.price ?? 0));
  return eff;
}

// ── Points redemption (web: redeemCap / redeemClamp) ─────────────────────────

const HITPAY_MIN = 0.3;
function minChargeRedeem(r: number, total: number): number {
  const left = (x: number) => Math.round((total - x) * 100) / 100;
  if (r <= 0 || left(r) <= 0 || left(r) >= HITPAY_MIN) return r;
  let x = Math.floor(r);
  while (x > 0 && left(x) > 0 && left(x) < HITPAY_MIN) x -= 1;
  return Math.max(0, x);
}
export function redeemCap(balance: number, total: number, whole: boolean): number {
  const cap = Math.round(Math.min(Math.max(0, balance), total) * 100) / 100;
  return minChargeRedeem(whole && balance < total ? Math.floor(cap) : cap, total);
}

// ── Create / pay ─────────────────────────────────────────────────────────────

export interface CreateBookingPayload {
  service_id: string;
  appointment_date: string;
  appointment_time: string;
  duration_minutes?: number;
  selected_addon_ids?: string[];
  notes?: string;
  house_unit?: string;
  address?: string;
  city?: string;
  postcode?: string;
  address_lat?: number | null;
  address_lng?: number | null;
  lobby_note?: string;
  requested_maid_id?: string | null;
  /** Charge the default saved card after the job (no payment now). */
  pay_by_card?: boolean;
}

export interface BookedVisit {
  booking_id: string;
  service_name: string;
  appointment_date: string;
  appointment_time: string;
  addons?: { id: string; name: string; price: number }[];
}

export interface BookingSuccess {
  booking_id?: string;
  service_name?: string;
  appointment_date?: string;
  appointment_time?: string;
  addons?: { id: string; name: string; price: number }[];
  /** Multi-date checkout: every confirmed visit, the first one included. */
  bookings?: BookedVisit[];
}

/** One visit of a multi-date checkout (payments-start multi_bookings, max 10). */
export interface MultiBookingItem {
  service_id: string;
  appointment_date: string;
  appointment_time: string;
  duration_minutes?: number;
  selected_addon_ids?: string[];
  requested_maid_id?: string;
}

/** How long a booking request may go unanswered before the app stops waiting
 *  and looks the bookings up instead — a weak signal can leave a request
 *  hanging for minutes (web: Sarah, 29 Dec 2026, 4 minutes on "Confirming…").
 *  The server may still have made them, so a timeout never means "failed".
 *  Same figures as the web (src/lib/customerBookingApi.ts). */
export const BOOKING_DEADLINE_MS = 60_000;
/** When the app says the connection is slow (the request keeps going). */
export const BOOKING_SLOW_MS = 15_000;

async function post<T>(fn: string, token: string, body: Record<string, unknown>): Promise<T> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), BOOKING_DEADLINE_MS);
  let res: Response;
  try {
    res = await fetch(`${FN_BASE}/${fn}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${token}` },
      body: JSON.stringify({ host: tenant.host, ...body }),
      signal: ctl.signal,
    });
  } catch {
    // No answer in time, or the connection dropped mid-way: either way the
    // server may have the request, so the caller looks before retrying.
    throw new ApiError(ctl.signal.aborted ? 'No reply from the server' : 'No connection', 'timeout', 0);
  } finally {
    clearTimeout(timer);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data?.error) throw new ApiError(data?.error ?? `Request failed (${res.status})`, data?.code ?? 'unknown', res.status);
  return data as T;
}

/** No-payment tenants: the booking is created straight away. */
export const createBooking = (token: string, p: CreateBookingPayload) =>
  post<BookingSuccess & { ok: true; booking_ref: string }>('customer-create-booking', token, { ...p });

/** Payment tenants: HitPay checkout URL, or paid_in_full when points cover it.
 *  HitPay returns the browser tab to the app (lib/payReturn.ts); the app polls
 *  payments-status for its own screen. */
export const startPayment = (token: string, p: CreateBookingPayload & { redeem_points?: boolean; redeem_points_amount?: number; multi_bookings?: MultiBookingItem[]; use_saved_card?: boolean }) =>
  post<BookingSuccess & { ok: true; checkout_url?: string; hold_token?: string; paid_in_full?: boolean; redeemed_amount?: number; paid_by_card?: boolean }>(
    'payments-start', token, { return_origin: paymentReturnOrigin, ...p },
  );

export interface PaymentStatus extends BookingSuccess {
  status: 'pending' | 'confirmed' | 'released' | 'expired';
}

export async function paymentStatus(token: string, holdToken: string, abandon = false): Promise<PaymentStatus> {
  const res = await fetch(`${FN_BASE}/payments-status?ref=${encodeURIComponent(holdToken)}${abandon ? '&abandon=1' : ''}`, {
    headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${token}` },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data?.error) throw new ApiError(data?.error ?? `Request failed (${res.status})`, data?.code ?? 'unknown', res.status);
  return data as PaymentStatus;
}
