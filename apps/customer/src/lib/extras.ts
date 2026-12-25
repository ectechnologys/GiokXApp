// Booking extras: pay a balance, add add-ons, photos, chat, van ETA, reviews,
// invoice. Same edge functions and payloads as the web /account page
// (src/lib/customerApi.ts).
import { File } from 'expo-file-system';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';

import { FN_BASE, SUPABASE_ANON_KEY } from '@/config/backend';
import { tenant } from '@/config/tenant';
import { ApiError, callFunction } from '@/lib/api';
import { paymentStatus, type PaymentStatus } from '@/lib/booking';
import { stopRinging } from '@/lib/push';
import { openCheckout, paymentReturnOrigin } from '@/lib/payReturn';

async function postJson<T>(fn: string, token: string, body: Record<string, unknown>): Promise<T> {
  const res = await fetch(`${FN_BASE}/${fn}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${token}` },
    body: JSON.stringify({ host: tenant.host, ...body }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data?.error) throw new ApiError(data?.error || `Request failed (${res.status})`, data?.code || 'unknown', res.status);
  return data as T;
}

async function postForm<T>(fn: string, token: string, form: FormData): Promise<T> {
  form.append('host', tenant.host);
  const res = await fetch(`${FN_BASE}/${fn}`, {
    method: 'POST',
    headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${token}` }, // multipart boundary set by fetch
    body: form,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data?.error) throw new ApiError(data?.error || `Upload failed (${res.status})`, data?.code || 'unknown', res.status);
  return data as T;
}

/** A chat send that asks for the early reply (web lib/earlyReply,
 *  2026-11-26): the server answers with the stored message as its first line
 *  the moment it is saved, then keeps the reply open while it notifies the
 *  team's phones. Waiting for the whole reply (what fetch does) waited for
 *  those notifications too — about 2 s before the tick. fetch here can't read
 *  a reply part-way, so this uses XMLHttpRequest, which hands over the text as
 *  it arrives. The reply is read to the end in the background, never cut off,
 *  so the notifications aren't cut short. A no-signal failure is a plain Error
 *  (isNoConnection); anything the server said is an ApiError. */
function postEarly<T>(fn: string, token: string, body: Record<string, unknown> | FormData): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    let settled = false;
    const finish = (text: string, whole: boolean) => {
      if (settled) return;
      const nl = text.indexOf('\n');
      if (!whole && nl < 0) return;
      settled = true;
      let data: any = {};
      try { data = JSON.parse(whole && nl < 0 ? text : text.slice(0, nl)); } catch { /* not JSON */ }
      const status = xhr.status;
      if (status >= 400 || data?.error || (status === 0 && whole)) {
        if (status === 0) reject(new Error('Network request failed'));
        else reject(new ApiError(data?.error || `Request failed (${status})`, data?.code || 'unknown', status));
        return;
      }
      resolve(data as T);
    };
    xhr.open('POST', `${FN_BASE}/${fn}`);
    xhr.setRequestHeader('apikey', SUPABASE_ANON_KEY);
    xhr.setRequestHeader('Authorization', `Bearer ${token}`);
    xhr.responseType = 'text';
    xhr.onprogress = () => { if (xhr.status && xhr.status < 400) finish(xhr.responseText ?? '', false); };
    xhr.onload = () => finish(xhr.responseText ?? '', true);
    xhr.onerror = () => { if (!settled) { settled = true; reject(new Error('Network request failed')); } };
    xhr.ontimeout = xhr.onerror;
    if (body instanceof FormData) {
      body.append('host', tenant.host);
      body.append('early', '1');
      xhr.send(body);
    } else {
      xhr.setRequestHeader('Content-Type', 'application/json');
      xhr.send(JSON.stringify({ host: tenant.host, early: 1, ...body }));
    }
  });
}

const returnOrigin = paymentReturnOrigin;

// ── HitPay checkout shared by every payment button ───────────────────────────

/** Opens HitPay in a secure browser tab and waits (polling payments-status)
 *  until the payment is confirmed, released or expired. `isCancelled()` lets
 *  the screen stop waiting; the hold is then abandoned — the server re-checks
 *  with HitPay first, so a payment that did go through still comes back
 *  'confirmed'. */
export async function payWithHitPay(token: string, checkoutUrl: string, hold: string, isCancelled: () => boolean): Promise<PaymentStatus> {
  void openCheckout(checkoutUrl);
  const started = Date.now();
  while (Date.now() - started < 20 * 60_000) {
    await new Promise(r => setTimeout(r, 3000));
    if (isCancelled()) return paymentStatus(token, hold, true);
    try {
      const s = await paymentStatus(token, hold);
      if (s.status !== 'pending') return s;
    } catch { /* keep waiting */ }
  }
  return paymentStatus(token, hold, true);
}

// ── Pay a balance / add add-ons ──────────────────────────────────────────────

/** Settles a booking's outstanding amount (server computes the amount).
 *  `credit`: put that much credit toward it first (the server clamps it);
 *  credit covering it all settles the booking at once (`free`). */
export const startBookingPayment = (token: string, bookingId: string, useSavedCard = false, credit = 0) =>
  postJson<{ ok: true; checkout_url?: string; hold_token: string; amount: number; paid_by_card?: boolean; paid_in_full?: boolean; credit_used?: number }>('payments-start', token, {
    return_origin: returnOrigin, pay_booking_id: bookingId, ...(useSavedCard ? { use_saved_card: true } : {}),
    ...(credit > 0 ? { use_credit: true, credit_amount: credit } : {}),
  }).then(r => ({ ...r, free: r.paid_in_full === true }));

/** Credit can go toward this booking's balance on the Pay sheet: unpaid,
 *  no credit used on it yet, and something left after the gateway minimum
 *  (the server's rule, payments-start). */
export function bookingCreditMax(b: { payment_status?: string | null; redeemed_amount?: number | null; outstanding_amount: number },
  c: { enabled: boolean; whole: boolean; balance: number } | null): number {
  if (!c?.enabled || ['paid', 'cash'].includes(String(b.payment_status ?? '')) || (b.redeemed_amount ?? 0) > 0) return 0;
  const due = b.outstanding_amount;
  if (!(due > 0) || !(c.balance > 0)) return 0;
  const cap = Math.round(Math.min(c.balance, due) * 100) / 100;
  let r = c.whole && c.balance < due ? Math.floor(cap) : cap;
  const left = (x: number) => Math.round((due - x) * 100) / 100;
  if (r > 0 && left(r) > 0 && left(r) < 0.3) { r = Math.floor(r); while (r > 0 && left(r) > 0 && left(r) < 0.3) r -= 1; }
  return Math.max(0, r);
}

export interface AddonOption {
  id: string;
  name: string;
  description?: string | null;
  is_member_special: boolean;
  price: number;
  member_price: number;
}

export interface AddonOptions {
  payment_status: string;
  is_member: boolean;
  mode: 'single' | 'all';
  /** 'single' mode: this booking already used its one member-special price. */
  member_slot_used: boolean;
  addons: AddonOption[];
}

export const getAddonOptions = (token: string, bookingId: string) =>
  callFunction<{ ok: true } & AddonOptions>('customer-auth', { action: 'booking-addon-options', booking_id: bookingId }, token);

/** Prices for a picked set, exactly as the web picker shows them, plus the
 *  price each row shows: in 'single' mode only ONE member-special per booking
 *  gets the member price — already gone if the booking used it
 *  (member_slot_used) or another ticked row took it. */
export function addonOptionPrices(o: AddonOptions, picked: string[]) {
  const prices = new Map<string, number>();
  let slotFree = o.mode === 'all' || !o.member_slot_used;
  for (const id of picked) {
    const a = o.addons.find(x => x.id === id);
    if (!a) continue;
    if (a.is_member_special && o.is_member && slotFree) {
      prices.set(id, Number(a.member_price ?? 0));
      if (o.mode === 'single') slotFree = false;
    } else prices.set(id, Number(a.price ?? 0));
  }
  const rowPrice = (a: AddonOption) =>
    prices.get(a.id) ?? (a.is_member_special && o.is_member && slotFree ? Number(a.member_price ?? 0) : Number(a.price ?? 0));
  return { prices, rowPrice };
}

/** Cancel inside the fee window with too little credit: pay the full
 *  cancellation fee by card / HitPay; once paid the server cancels the booking. */
export const startCancelFeePayment = (token: string, bookingId: string, useSavedCard = false) =>
  postJson<{ ok: true; checkout_url: string; hold_token: string; amount: number; paid_by_card?: boolean }>('payments-start', token, {
    return_origin: returnOrigin, cancel_fee_booking_id: bookingId, ...(useSavedCard ? { use_saved_card: true } : {}),
  });

/** Buys add-ons for an existing booking. `free` = nothing to pay (attached). */
export const startAddonPayment = (token: string, bookingId: string, addonIds: string[], useSavedCard = false) =>
  postJson<{ ok: true; checkout_url?: string; hold_token?: string; amount: number; free?: boolean; by_card?: boolean; paid_by_card?: boolean }>('payments-start', token, {
    return_origin: returnOrigin, add_addon_booking_id: bookingId, addon_ids: addonIds, ...(useSavedCard ? { use_saved_card: true } : {}),
  });

// ── Photos ───────────────────────────────────────────────────────────────────

/** Asks for a photo (camera or library) and returns a compressed JPEG, or
 *  null if the customer backed out. Long side capped at 1600 px like the web. */
export async function pickPhoto(source: 'camera' | 'library'): Promise<{ uri: string; name: string } | null> {
  const perm = source === 'camera'
    ? await ImagePicker.requestCameraPermissionsAsync()
    : await ImagePicker.requestMediaLibraryPermissionsAsync();
  if (!perm.granted) throw new Error(source === 'camera' ? 'Camera permission was not given.' : 'Photo access was not given.');
  const opts: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], quality: 1 };
  const r = source === 'camera' ? await ImagePicker.launchCameraAsync(opts) : await ImagePicker.launchImageLibraryAsync(opts);
  if (r.canceled || !r.assets?.[0]) return null;
  const a = r.assets[0];
  const long = Math.max(a.width || 0, a.height || 0);
  const ctx = ImageManipulator.manipulate(a.uri);
  if (long > 1600) ctx.resize(a.width >= a.height ? { width: 1600 } : { height: 1600 });
  const img = await (await ctx.renderAsync()).saveAsync({ compress: 0.8, format: SaveFormat.JPEG });
  return { uri: img.uri, name: `photo-${Date.now()}.jpg` };
}

// Expo's fetch (SDK 52+) rejects React Native's `{ uri }`-only parts
// ("Unsupported FormDataPart implementation"); it reads bytes(). The chat
// sends go through XMLHttpRequest (postEarly), whose native side reads only
// `uri` ("Unrecognized FormData part" otherwise, seen as no connection, so the
// message waited for ever). Each part carries both.
const filePart = (f: { uri: string; name: string }) =>
  ({ uri: f.uri, name: f.name, type: /\.m4a$/i.test(f.name) ? 'audio/mp4' : 'image/jpeg', bytes: () => new File(f.uri).bytes() }) as unknown as Blob;

export function uploadBookingPhoto(token: string, bookingId: string, f: { uri: string; name: string }) {
  const form = new FormData();
  form.append('appointmentId', bookingId);
  form.append('file', filePart(f));
  return postForm<{ url: string; attachment_urls: string[] }>('customer-upload-attachment', token, form);
}

export function deleteBookingPhoto(token: string, bookingId: string, url: string) {
  const form = new FormData();
  form.append('action', 'delete');
  form.append('appointmentId', bookingId);
  form.append('url', url);
  return postForm<{ attachment_urls: string[] }>('customer-upload-attachment', token, form);
}

// ── Profile photo (customer-avatar, 2026-12-05) ─────────────────────────────

/** The customer's own photo URL, or null (the initial shows instead). */
export function getAvatar(token: string) {
  return postForm<{ ok: true; avatar_url: string | null }>('customer-avatar', token, (() => { const f = new FormData(); f.append('action', 'get'); return f; })())
    .then(r => r.avatar_url ?? null);
}

/** Camera or gallery with the phone's own square crop, then a 512 px JPEG
 *  (~50-120 KB), or null if the customer backed out. */
export async function pickAvatar(source: 'camera' | 'library'): Promise<{ uri: string; name: string } | null> {
  const perm = source === 'camera'
    ? await ImagePicker.requestCameraPermissionsAsync()
    : await ImagePicker.requestMediaLibraryPermissionsAsync();
  if (!perm.granted) throw new Error(source === 'camera' ? 'Camera permission was not given.' : 'Photo access was not given.');
  const opts: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], allowsEditing: true, aspect: [1, 1], quality: 1 };
  const r = source === 'camera' ? await ImagePicker.launchCameraAsync(opts) : await ImagePicker.launchImageLibraryAsync(opts);
  if (r.canceled || !r.assets?.[0]) return null;
  const a = r.assets[0];
  const ctx = ImageManipulator.manipulate(a.uri);
  // The crop is square already; centre-crop anyway in case a phone ignores it.
  const side = Math.min(a.width || 0, a.height || 0);
  if (side && a.width !== a.height) ctx.crop({ originX: (a.width - side) / 2, originY: (a.height - side) / 2, width: side, height: side });
  ctx.resize({ width: 512, height: 512 });
  const img = await (await ctx.renderAsync()).saveAsync({ compress: 0.82, format: SaveFormat.JPEG });
  return { uri: img.uri, name: `avatar-${Date.now()}.jpg` };
}

export function uploadAvatar(token: string, f: { uri: string; name: string }) {
  const form = new FormData();
  form.append('action', 'upload');
  form.append('file', filePart(f));
  return postForm<{ ok: true; avatar_url: string | null }>('customer-avatar', token, form).then(r => r.avatar_url);
}

export function removeAvatar(token: string) {
  const form = new FormData();
  form.append('action', 'remove');
  return postForm<{ ok: true; avatar_url: null }>('customer-avatar', token, form).then(() => null);
}

export const isImageUrl = (u: string) => /\.(jpe?g|png|webp|gif|heic|avif)(\?|$)/i.test(u);

// ── Chat ─────────────────────────────────────────────────────────────────────

export interface ChatMessage {
  id: string;
  sender_type: 'customer' | 'staff' | 'admin';
  sender_role?: string | null;
  sender_name: string;
  body: string;
  image_url?: string | null;
  file_url?: string | null;
  file_name?: string | null;
  file_mime?: string | null;
  created_at: string;
  reply_to_id?: string | null;
  edited_at?: string | null;
  deleted_at?: string | null;
  pinned_at?: string | null;
  pinned_until?: string | null;
  /** This phone only: still sending / failed. */
  pending?: boolean;
  failed?: string | null;
}

export interface ChatState {
  enabled: boolean;
  /** Sendable right now (a team member is live on the job). */
  open: boolean;
  messages: ChatMessage[];
  participants: { name: string; role: string }[];
}

export async function chatList(token: string, bookingId: string): Promise<ChatState> {
  const d = await postJson<Partial<ChatState>>('customer-chat', token, { action: 'list', appointment_id: bookingId });
  return { enabled: !!d.enabled, open: !!d.open, messages: d.messages ?? [], participants: d.participants ?? [] };
}

/** Plain JSON reply (no `early` streaming: React Native can't read a stream
 *  body, and the full reply only adds the server's notification time). */
export function chatSend(token: string, bookingId: string, body: string, messageId: string, sentAt: string, replyToId?: string | null) {
  stopRinging(bookingId);
  return postEarly<{ message: ChatMessage }>('customer-chat', token, {
    action: 'send', appointment_id: bookingId, body, message_id: messageId, sent_at: sentAt,
    ...(replyToId ? { reply_to_id: replyToId } : {}),
  });
}

/** Edit / delete my own message, or pin / unpin any message in the chat
 *  (chat-message-edit, as the web). Resolves with the changed row. */
export async function changeChatMessage(token: string, action: 'edit' | 'delete' | 'pin' | 'unpin', messageId: string, body?: string, days?: 1 | 7 | 30): Promise<ChatMessage> {
  const d = await postJson<{ message?: ChatMessage }>('chat-message-edit', token, {
    action, message_id: messageId, ...(body != null ? { body } : {}), ...(days ? { days } : {}),
  });
  if (!d?.message) throw new Error(`Could not ${action} the message.`);
  return d.message;
}

export function chatSendImage(token: string, bookingId: string, f: { uri: string; name: string }, messageId: string, sentAt: string, replyToId?: string | null) {
  stopRinging(bookingId);
  const form = new FormData();
  form.append('action', 'send-image');
  form.append('appointment_id', bookingId);
  if (replyToId) form.append('reply_to_id', replyToId);
  form.append('file', filePart(f));
  form.append('message_id', messageId);
  form.append('sent_at', sentAt);
  return postEarly<{ message: ChatMessage }>('customer-chat', token, form);
}

export const uuid = () =>
  'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, ch => {
    const r = (Math.random() * 16) | 0;
    return (ch === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });

// ── Van ETA ──────────────────────────────────────────────────────────────────

/** A van on the way: plate + road distance / drive time — never its location. */
export interface VanEta { leg: string; plate?: string | null; km: number | null; min: number | null; at: string | null }

export async function vanEta(token: string, bookingId: string): Promise<VanEta[]> {
  try {
    const d = await postJson<{ vans?: VanEta[] }>('gps-tracker', token, { action: 'customer_eta', booking_id: bookingId });
    return d.vans ?? [];
  } catch {
    return [];
  }
}

// ── Reviews ──────────────────────────────────────────────────────────────────

export interface MyReview {
  id: string;
  appointment_id: string | null;
  rating: number;
  review_text: string;
  status: 'pending' | 'approved' | 'rejected';
  reply_text: string | null;
  created_at: string;
}

export const myReviews = (token: string) =>
  postJson<{ reviews?: MyReview[] }>('customer-review', token, { action: 'mine' }).then(d => d.reviews ?? []);

export const submitReview = (token: string, bookingId: string, rating: number, text: string) =>
  postJson<{ review: MyReview; published?: boolean }>('customer-review', token, { action: 'submit', booking_id: bookingId, rating, text });

// ── Invoice ──────────────────────────────────────────────────────────────────

export interface InvoiceResponse {
  ok: true;
  doc: Record<string, unknown>;
  items: Record<string, unknown>[];
  settings: Record<string, unknown>;
  booking_date: string | null;
}

/** The finalized bill for one of the customer's bookings (code 'no_invoice'
 *  when there isn't one yet). */
/** `invoiceNumber` picks one of a booking's several bills; none = its latest. */
export const getInvoice = (token: string, bookingId: string, invoiceNumber?: string) =>
  callFunction<InvoiceResponse>('customer-auth', { action: 'get-invoice', booking_id: bookingId, ...(invoiceNumber ? { invoice_number: invoiceNumber } : {}) }, token);

export const canHaveInvoice = (b: { status: string; payment_status: string; outstanding_amount: number }) => {
  const settled = ['paid', 'cash', 'redemption'].includes(b.payment_status);
  return b.payment_status === 'paid' || b.payment_status === 'cash'
    || (b.payment_status === 'redemption' && !(b.outstanding_amount > 0))
    || (b.status === 'cancelled' && settled);
};

// ── Points reload (top-up) ───────────────────────────────────────────────────

export interface ReloadConfig {
  enabled: boolean;
  tiers: { amount: number; bonus: number }[];
  custom_enabled: boolean;
  custom_min: number;
  bonus_note?: 'member_only' | 'non_member_only' | null;
}

/** HitPay checkout for buying points; the bonus is worked out by the server. */
export const startPointsReload = (token: string, amount: number, useSavedCard = false) =>
  postJson<{ ok: true; checkout_url: string; hold_token: string; bonus: number; paid_by_card?: boolean }>('points-reload-start', token, {
    return_origin: returnOrigin, amount, ...(useSavedCard ? { use_saved_card: true } : {}),
  });

// ── Membership sign-up / extend (web MembershipModal) ────────────────────────

/** get-coins `membership`: present when the business has membership, payment
 *  and self-service sign-up all switched on. */
export interface MembershipConfig {
  enabled: boolean;
  /** RM per sign-up / extension. */
  fee?: number;
  /** Days added per purchase (0 = lifetime). */
  valid_days?: number;
  /** "Show Extend membership button" window, in days before expiry. */
  reminder_days?: number;
  benefits?: string[];
}

/** HitPay checkout (or a saved-card charge) for joining or extending. */
export const startMembership = (token: string, action: 'signup' | 'extend', useSavedCard = false) =>
  postJson<{ ok: true; checkout_url: string; hold_token: string; action: 'signup' | 'extend'; paid_by_card?: boolean }>('membership-start', token, {
    return_origin: returnOrigin, action, ...(useSavedCard ? { use_saved_card: true } : {}),
  });

// ── Customer Service chat (general enquiry, web customer-support) ────────────

export interface SupportThread {
  id: string;
  booking_id: string | null;
  subject: string;
  status: 'pending' | 'open' | 'closed';
  created_at: string;
  opened_at: string | null;
  last_message_at: string | null;
}

export async function supportList(token: string): Promise<{ allowed: boolean; thread: SupportThread | null; messages: ChatMessage[] }> {
  const d = await postJson<{ allowed?: boolean; thread?: SupportThread | null; messages?: ChatMessage[] }>('customer-support', token, { action: 'list' });
  return { allowed: d.allowed !== false, thread: d.thread ?? null, messages: d.messages ?? [] };
}

/** Ask the business to open a chat (sits as a request until they do). */
export const supportRequest = (token: string, body: string, bookingId?: string | null) =>
  postJson<{ thread: SupportThread; messages?: ChatMessage[] }>('customer-support', token, { action: 'request', body, booking_id: bookingId ?? null });

export const supportSend = (token: string, threadId: string, body: string, messageId: string, replyToId?: string | null) =>
  postEarly<{ message: ChatMessage }>('customer-support', token, {
    action: 'send', thread_id: threadId, body, message_id: messageId, ...(replyToId ? { reply_to_id: replyToId } : {}),
  });

export function supportSendImage(token: string, threadId: string, f: { uri: string; name: string }, messageId: string) {
  const form = new FormData();
  form.append('action', 'send-image');
  form.append('thread_id', threadId);
  form.append('message_id', messageId);
  form.append('file', filePart(f));
  return postEarly<{ message: ChatMessage }>('customer-support', token, form);
}

// ── Customer reschedule (2026-12-23) — web customerApi rescheduleDays… ──────
// Date (up to 30 days) → service → time → team member (when offered) → confirm.
export interface RescheduleDay {
  date: string; open: boolean; current: boolean;
  /** Public holiday's name, if it is one. */
  holiday?: string | null;
  /** Per catalog service, its times that day as [hour, 1 free / 0 full]. */
  times?: Array<Array<[number, number]>>;
}
export interface RescheduleCatalog {
  id: string; name: string; name_zh: string | null; pax: number; current: boolean;
  /** Lowest slot price for this customer ("from RM x"); older servers leave it out. */
  from_price?: number | null;
}
export interface RescheduleService extends RescheduleCatalog { list: RescheduleTime[] }
export interface RescheduleTime {
  time: string; label: string; available: boolean; current: boolean;
  cleaners: Array<{ id: string; name: string; label: string }>;
}
export interface ReschedulePrice { old_total: number; new_total: number; paid: number; refund: number; due: number }
const RS = 'customer-reschedule-booking';
export interface RescheduleCalendar {
  days: RescheduleDay[]; catalog?: RescheduleCatalog[]; holidays_open?: boolean;
  current: { date: string; time: string; service_id: string };
}
const fetchRescheduleDays = (token: string, bookingId: string) =>
  postJson<RescheduleCalendar>(RS, token, { booking_id: bookingId, action: 'days' });
// The calendar, asked for as the Reschedule button goes down and used by the
// sheet a moment later. Short-lived: the final step always checks again.
const calendars = new Map<string, { at: number; p: Promise<RescheduleCalendar> }>();
export function rescheduleDays(token: string, bookingId: string): Promise<RescheduleCalendar> {
  const hit = calendars.get(bookingId);
  if (hit && Date.now() - hit.at < 30_000) return hit.p;
  const p = fetchRescheduleDays(token, bookingId);
  calendars.set(bookingId, { at: Date.now(), p });
  p.catch(() => { if (calendars.get(bookingId)?.p === p) calendars.delete(bookingId); })
  return p;
}
export const forgetRescheduleDays = (bookingId: string) => { calendars.delete(bookingId); };
/** A day's services and times from the calendar already loaded (no names yet). */
export function rescheduleDayFromCalendar(cal: RescheduleCalendar, date: string): RescheduleService[] | null {
  const day = cal.days.find(d => d.date === date);
  if (!cal.catalog || !day?.times) return null;
  return cal.catalog
    .map((c, i) => ({
      ...c,
      list: (day.times![i] ?? []).map(([h, free]) => ({
        time: `${String(h).padStart(2, '0')}:00`, label: '', available: free === 1, cleaners: [],
        current: c.current && date === cal.current.date && h === Number(cal.current.time.slice(0, 2)),
      })),
    }))
    .filter(x => x.list.some(l => l.available));
}
/** One day in full: every service, its times, and who is free at each. */
export const rescheduleDay = (token: string, bookingId: string, date: string) =>
  postJson<{ services: RescheduleService[] }>(RS, token, { booking_id: bookingId, action: 'day', date });
export const reschedulePreview = (token: string, bookingId: string, date: string, serviceId: string, time: string) =>
  postJson<{ price: ReschedulePrice }>(RS, token, { booking_id: bookingId, action: 'preview', date, service_id: serviceId, time });
export const rescheduleConfirm = (token: string, bookingId: string, date: string, serviceId: string, time: string, requestedMaidId: string | null) =>
  postJson<{ ok: true; date: string; time: string; price: ReschedulePrice; credit_balance: number | null; team_assigned: boolean }>(
    RS, token, { booking_id: bookingId, action: 'confirm', date, service_id: serviceId, time, requested_maid_id: requestedMaidId });
/** The move a paid, dearer reschedule waits on (applied once its payment settles). */
export type RescheduleMove = { date: string; serviceId: string; time: string; maidId: string | null };
/** Pay the difference for a paid booking moved somewhere dearer; the booking
 *  moves only once this payment settles. Same answer shape as a booking Pay. */
export const reschedulePay = (token: string, bookingId: string, m: RescheduleMove, useSavedCard: boolean) =>
  postJson<{ ok: true; checkout_url?: string; hold_token: string; amount: number; paid_by_card?: boolean }>(RS, token, {
    booking_id: bookingId, action: 'pay', date: m.date, service_id: m.serviceId, time: m.time, requested_maid_id: m.maidId,
    return_origin: returnOrigin, ...(useSavedCard ? { use_saved_card: true } : {}),
  }).then(r => ({ ...r, free: false }));
