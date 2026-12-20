// Calendar maths and colours, copied from the web's pages/AppointmentsPage.tsx
// so cards sit, size and colour exactly as on the website.
import type { Booking } from './web/types';

export const CELL_H = 28;    // px per hour (60-minute rows)
export const HEADER_H = 56;  // day header height
export const START_H = 0;
export const END_H = 24;

export const STATUS_BG: Record<string, string> = {
  confirmed: '#0ea5e9', pending: '#f59e0b', completed: '#22c55e', cancelled: '#94a3b8',
};
const CARD_BG: Record<string, string> = {
  confirmed: 'rgb(238,248,254)', pending: 'rgb(254,252,228)', completed: 'rgb(236,253,242)', cancelled: 'rgb(247,250,252)',
};
const CARD_BORDER: Record<string, string> = {
  confirmed: '#7dd3fc', pending: '#fde047', completed: '#86efac', cancelled: '#cbd5e1',
};
const CARD_TEXT: Record<string, string> = {
  confirmed: '#0369a1', pending: '#92400e', completed: '#166534', cancelled: '#475569',
};

function hexToRgb(hex: string): [number, number, number] | null {
  const m = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex);
  return m ? [parseInt(m[1], 16), parseInt(m[2], 16), parseInt(m[3], 16)] : null;
}

/** Card colours from the service's calendar colour (18% tint over white). */
export function cardStyleFromColor(hex?: string, status?: string) {
  const fallback = {
    bg: CARD_BG[status ?? 'confirmed'] ?? 'rgb(238,248,254)',
    border: CARD_BORDER[status ?? 'confirmed'] ?? '#7dd3fc',
    txt: CARD_TEXT[status ?? 'confirmed'] ?? '#0369a1',
  };
  if (!hex) return fallback;
  const rgb = hexToRgb(hex);
  if (!rgb) return fallback;
  const [r, g, b] = rgb;
  const mix = (c: number) => Math.round(c * 0.18 + 255 * 0.82);
  return {
    bg: `rgb(${mix(r)},${mix(g)},${mix(b)})`,
    border: hex,
    txt: `rgb(${Math.round(r * 0.42)},${Math.round(g * 0.42)},${Math.round(b * 0.42)})`,
  };
}

export function fmtHour(h: number): [string, string] {
  if (h === 0 || h === 24) return ['12', 'AM'];
  if (h === 12) return ['12', 'PM'];
  return h > 12 ? [`${h - 12}`, 'PM'] : [`${h}`, 'AM'];
}

export const svcMinsOf = (b: Booking) => {
  const bb = b as any;
  return (bb.service_duration_minutes ?? bb.duration_minutes ?? ((b.duration_hrs ?? 0) * 60)) || 60;
};
export const bufferMinsOf = (b: Booking) => (b as any).service_buffer_minutes ?? 0;

export function bookingStartMin(b: Booking): number {
  const h = b.start_hour ?? parseInt(b.start_time?.split(':')[0] ?? '0');
  const m = parseInt(b.start_time?.split(':')[1] ?? '0');
  return h * 60 + m;
}
export function bookingEndMin(b: Booking): number {
  return bookingStartMin(b) + svcMinsOf(b) + bufferMinsOf(b);
}

/** Side-by-side columns for overlapping bookings (web: layoutDay). */
export function layoutDay(bookings: Booking[]) {
  const ord = (b: Booking) => b.display_order ?? 0;
  const sorted = [...bookings].sort((a, b) =>
    (bookingStartMin(a) - bookingStartMin(b)) || (ord(a) - ord(b)) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const n = sorted.length;
  if (n === 0) return [];
  const colEnds: number[] = [];
  const cols = sorted.map((b) => {
    const s = bookingStartMin(b);
    let c = colEnds.findIndex((e) => e <= s);
    if (c === -1) c = colEnds.length;
    colEnds[c] = bookingEndMin(b);
    return c;
  });
  const parent = Array.from({ length: n }, (_, i) => i);
  const find = (x: number): number => (parent[x] !== x ? (parent[x] = find(parent[x])) : x);
  for (let i = 0; i < n; i++) {
    const s = bookingStartMin(sorted[i]), e = bookingEndMin(sorted[i]);
    for (let j = i + 1; j < n; j++) {
      const oS = bookingStartMin(sorted[j]);
      if (oS >= e) break;
      if (bookingEndMin(sorted[j]) > s) parent[find(i)] = find(j);
    }
  }
  const clusterMax: Record<number, number> = {};
  for (let i = 0; i < n; i++) { const r = find(i); clusterMax[r] = Math.max(clusterMax[r] ?? 0, cols[i]); }
  return sorted.map((b, i) => ({ b, col: cols[i], total: (clusterMax[find(i)] ?? 0) + 1 }));
}

/** Price of a service for the slot at this start time (web: resolveSlotPrice). */
export function resolveSlotPrice(
  svc: { price: number; service_time_slots?: { available_time: string; price: number; member_price?: number }[] } | undefined,
  startTime: string, memberOnDate = false,
): number {
  if (!svc) return 0;
  const slots = svc.service_time_slots ?? [];
  if (slots.length === 0) return svc.price;
  const key = (startTime ?? '').substring(0, 5);
  const slot = slots.find((sl) => sl.available_time.substring(0, 5) === key) ?? slots[0];
  if (memberOnDate && slot.member_price != null && slot.member_price > 0) return slot.member_price;
  return slot.price;
}

/** "09:00:00" → "9:00 AM". */
export function time12(t?: string | null) {
  if (!t) return '';
  const [hs, ms] = t.split(':');
  const h = parseInt(hs, 10), m = parseInt(ms ?? '0', 10);
  const h12 = h === 0 || h === 24 ? 12 : h > 12 ? h - 12 : h;
  return `${h12}:${String(m).padStart(2, '0')} ${h >= 12 && h < 24 ? 'PM' : 'AM'}`;
}

export const PAY_LABEL: Record<string, string> = {
  paid: 'Paid', cash: 'Cash', partial: 'Partial', redemption: 'Redeem', refund: 'Refund', package: 'Package',
};
export const PAY_COLOR: Record<string, { bg: string; fg: string }> = {
  paid: { bg: '#22c55e', fg: '#fff' },
  cash: { bg: '#bbf7d0', fg: '#166534' },
  partial: { bg: '#f97316', fg: '#fff' },
  redemption: { bg: '#c084fc', fg: '#fff' },
  refund: { bg: '#f87171', fg: '#fff' },
  package: { bg: '#60a5fa', fg: '#fff' },
  unpaid: { bg: '#f97316', fg: '#fff' },
};

// ── Membership pricing (web: AppointmentsPage.tsx) ──
export function isMemberOnDate(
  membership: { is_member?: boolean; c_coins_start?: string; c_coins_expires?: string } | undefined,
  bookingDate: string,
): boolean {
  // PAST bookings inside the original membership window keep their member
  // status forever — the crown, preference chips and member pricing were
  // earned when the booking fell inside the window, so a membership expiring
  // (or being switched off) afterwards must not rewrite history.
  // TODAY and future bookings also need `is_member` on, so switching a
  // membership off stops member treatment from that moment. This same-day rule
  // is what the database (appt_member_on_date), billing, the staff app and the
  // customer surfaces all use — this screen used to count today as "past",
  // which crowned a brand-new booking for a customer who was no longer a
  // member (and priced it as one) while every other screen disagreed.
  const start   = membership?.c_coins_start?.slice(0, 10)
  const expires = membership?.c_coins_expires?.slice(0, 10)
  if (!start || !expires) return false
  const bd = bookingDate.slice(0, 10)
  if (bd < start || bd > expires) return false
  const today = new Date().toISOString().slice(0, 10)
  if (bd < today) return true
  return !!membership?.is_member
}
// Effective add-on price: a "Member special" add-on charges member_price
// (0 = free) to a member on the booking date, else the standard price.
export function addonEffectivePrice(a: { price?: number; is_member_special?: boolean; member_price?: number }, isMember: boolean): number {
  return a.is_member_special && isMember ? Number(a.member_price ?? 0) : Number(a.price ?? 0)
}

// Effective prices for a SELECTED add-on set, honouring the member-special mode:
// 'single' ⇒ only ONE special gets member price — the FIRST one picked, so
// `selected` MUST be in pick order (built from selected_addon_ids); 'all' ⇒ every
// special does. Returns id → effective price. Mirrors the server + booking flow.
export function priceMemberAddonSet(
  selected: Array<{ id: string; price?: number; is_member_special?: boolean; member_price?: number }>,
  isMember: boolean, mode: 'single' | 'all',
): Map<string, number> {
  const eff = new Map<string, number>()
  if (!isMember || mode !== 'single') {
    for (const a of selected) eff.set(a.id, addonEffectivePrice(a, isMember))
    return eff
  }
  let winner: string | null = null
  for (const a of selected) { if (a.is_member_special) { winner = a.id; break } }
  for (const a of selected) eff.set(a.id, a.is_member_special && a.id === winner ? Number(a.member_price ?? 0) : Number(a.price ?? 0))
  return eff
}
