// The same staff-* Edge Functions the staff web page uses (custom staff JWT).
// The web page sends its own address as `host`; the app sends the address of
// the company the staff member picked, so the server resolves the same company.
export const SUPABASE_URL = 'https://lotisntnrcqrqnbcofna.supabase.co';
export const SUPABASE_ANON_KEY = 'sb_publishable_Ky1penUC1uK-kLVyXBy04w_WC1xdUXy';
const FN_BASE = `${SUPABASE_URL}/functions/v1`;

export class ApiError extends Error {
  constructor(message: string, public code: string, public status = 0) {
    super(message);
  }
}

/** No answer from the server at all (no signal). A server reply is an ApiError. */
export const isNoConnection = (e: unknown) => !!e && !(e instanceof ApiError);

export async function call<T>(fn: string, body: Record<string, unknown>, token?: string): Promise<T> {
  const res = await fetch(`${FN_BASE}/${fn}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      apikey: SUPABASE_ANON_KEY,
      Authorization: `Bearer ${token ?? SUPABASE_ANON_KEY}`,
    },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data?.error) {
    throw new ApiError(data?.error || `Request failed (${res.status})`, data?.code || 'unknown', res.status);
  }
  return data as T;
}

export interface StaffProfile { id: string; name: string; role: string; tenant_id: string }

export interface Person { id?: string; name: string; status: string | null; phone?: string | null; plate?: string | null }

export interface StaffJob {
  assignment_id: string;
  kind: 'team' | 'driver';
  driver_leg: 'send' | 'pickup' | null;
  job_status: string;
  arrived_at?: string | null;
  started_at?: string | null;
  completed_at?: string | null;
  /** Pick-up driver: when they saw the "team finished" alert (it stops ringing). */
  alert_ack_at?: string | null;
  /** Team card: minutes after Start Job before Complete unlocks (0 = off). */
  complete_lock_min?: number;
  team_members: Person[];
  send_drivers?: (Person & { pickup_for: string[] })[];
  pickup_drivers?: (Person & { pickup_for: string[] })[];
  /** Driver cards: when the team started and finished, and the service length
   *  without buffer (Est. done = started + service_minutes). */
  /** The booking's chat is live (cleaners on the job): the chat button shows. */
  chat_open?: boolean;
  team_time?: { started_at: string | null; completed_at: string | null; service_minutes: number | null };
  booking: {
    id: string;
    customer_name: string;
    /** The customer's profile photo, when they set one. */
    customer_avatar_url?: string | null;
    /** An active member (C-Coins): the yellow crown before the name. */
    is_member?: boolean;
    customer_phone?: string;
    service_name?: string;
    booking_date: string;
    start_time: string;
    duration_hrs?: number;
    unit_number?: string;
    address?: string;
    postcode?: string;
    /** The address's map point, when known (the driver map's red pin). */
    address_lat?: number | null;
    address_lng?: number | null;
    city?: string;
    lobby_note?: string;
    addons?: { name: string; name_ms: string | null; name_zh?: string | null; price: number }[];
    payment_status?: string;
    total_amount?: number;
    balance_due?: number;
    pay_by_card?: boolean;
    notes?: string;
  };
}

export interface JobsReply {
  jobs: StaffJob[];
  holidays: { holiday_date: string; name: string }[];
  offDays: { off_date: string; note: string | null }[];
  time_format?: '12h' | '24h';
  /** Settings → Team → Late job alerts; absent means on. */
  job_alerts?: { start?: boolean; finish?: boolean; pickup?: boolean };
  /** Chat switched on for the company, and for this staff member's role. */
  chat?: { enabled: boolean; roleAllowed: boolean };
  /** Settings → Team → Arrival photo: a photo to the booking chat on Arrived. */
  arrive_photo?: boolean;
  /** Settings → Team → On-site payment collection (cash / bank transfer). */
  collect_payment?: boolean;
}

export const staffLogin = (host: string, pin: string) =>
  call<{ token: string; staff: StaffProfile }>('staff-login', { host, pin });

/** Quick yes/no for the sign-in screen's tick: is there an active company
 *  at <sub>.giokx.com? Reads the public tenants list directly (~0.1 s), instead
 *  of the staff-tenant-info function (~1 s). Custom domains use that function. */
export async function companyExists(sub: string): Promise<boolean> {
  const res = await fetch(
    `${SUPABASE_URL}/rest/v1/tenants?select=id&subdomain=eq.${encodeURIComponent(sub)}&is_active=eq.true&limit=1`,
    { headers: { apikey: SUPABASE_ANON_KEY } });
  if (!res.ok) throw new ApiError(`Request failed (${res.status})`, 'unknown', res.status);
  return ((await res.json()) as unknown[]).length > 0;
}

export const staffTenantInfo = (host: string) =>
  call<{ name: string | null; logoUrl: string | null; tenantName?: string | null; expired?: boolean }>(
    'staff-tenant-info', { host });

export const staffJobs = (token: string, startDate: string, endDate: string) =>
  call<JobsReply>('staff-jobs', { startDate, endDate }, token);

/** `at`: when the tap was made. A tap made offline is sent later with it. */
/** A pick-up driver saw the "team finished" alert (web staff-alert-ack). */
/** No body: a pick-up driver saw "Ready for pick-up". `{ kind: 'driver', appointmentId }`:
 *  a team member tapped OK on "Your driver has arrived" (stops it for the whole team). */
export const staffAlertAck = (token: string, body: { kind?: 'driver'; appointmentId?: string } = {}) =>
  call<{ ok: boolean; acked: number }>('staff-alert-ack', body, token);

export const staffUpdateStatus = (token: string, assignmentId: string, status: string, at?: string) =>
  call<{ ok: boolean; changed?: boolean }>('staff-update-status', { assignmentId, status, ...(at ? { at } : {}) }, token);

// ── On-site payment collection (web staffApi: staffCollectPayment & co.) ──
export type BankInfo = { bank_qr: string; bank_account_name: string; bank_name: string; bank_account_number: string };
export type BankCharge =
  | ({ ok: boolean; mode: 'static' } & BankInfo)
  | { ok: boolean; mode: 'dynamic'; hold_token: string; amount: number; qr_code: string; qr_expiry: string | null; checkout_url: string | null; sandbox: boolean };

/** Record a cash or bank payment from its proof photo (Cash / Paid pill). */
export const staffCollectPayment = (token: string, appointmentId: string, amount: number, method: 'cash' | 'bank', proofUrl: string) =>
  call<{ ok: boolean }>('staff-collect-payment', { appointmentId, amount, method, proofUrl }, token);
/** The company's uploaded Payment QR + bank details. */
export const staffBankInfo = (token: string, appointmentId: string) =>
  call<BankInfo>('staff-collect-payment', { appointmentId, action: 'bank-info' }, token);
/** No uploaded QR: a HitPay DuitNow charge (dynamic) — or the static details. */
export const staffBankCharge = (token: string, appointmentId: string) =>
  call<BankCharge>('staff-collect-payment', { appointmentId, action: 'bank-charge' }, token);
/** Has the DuitNow charge settled the booking yet (the webhook flips it). */
export const staffBankStatus = (token: string, appointmentId: string) =>
  call<{ paid: boolean; status: string }>('staff-collect-payment', { appointmentId, action: 'bank-status' }, token);
