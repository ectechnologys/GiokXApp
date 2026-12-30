// Helpers from the web's components/AdminChatInbox.tsx (top of the file):
// phone formatting, the customer and team lookups by phone, Quick Book, the
// WhatsApp send call and the saved copy of each enquiry. Copied as they are,
// with the browser's pieces swapped for the app's.
import { useQuery, type QueryClient } from '@tanstack/react-query';
import { CalendarPlus } from 'lucide-react-native';
import { useMemo, useState } from 'react';
import { Pressable } from 'react-native';

import { cw } from '@/components/chatUi';
import { NewBooking } from '../../NewBooking';
import { supabase } from '../../supabase';
import { isStreamReply, readEarlyJson } from '../../web/earlyReply';
import { fetchAllRows } from '../../web/fetchAllRows';
import { parseQuickReplies } from '../../web/quickReplies';
import { useSettings } from '../../web/data';
import { useStaff } from '../../web/settingsData';
import { listText } from '../../web/chatPreview';

/** "+60123323655" → "+60 12-332 3655" (Malaysian mobiles); anything else as is. */
export function prettyPhone(p?: string | null): string {
  const raw = String(p ?? '').trim();
  const d = raw.replace(/\D/g, '');
  const m = /^60(1\d)(\d+)$/.exec(d);
  if (!m) return raw;
  const [, pre, rest] = m;
  const head = pre === '11' ? rest.slice(0, 4) : rest.slice(0, 3);
  const tail = pre === '11' ? rest.slice(4) : rest.slice(3);
  return tail.length >= 4 ? `+60 ${pre}-${head} ${tail}` : raw;
}

/** How a WhatsApp chat is known when it has no customer record: the number,
 *  else the @username. */
export function waIdent(t: any): string {
  return String(t?.wa_phone ?? '').trim() || (t?.wa_username ? `@${t.wa_username}` : '');
}

// Compare phones by their last 8 digits so country-code / formatting differences
// (booking phone vs stored customer phone) still match.
export const normPhone = (p?: string | null) => (p ?? '').replace(/\D/g, '').slice(-8);

type CustByPhone = Record<string, { member: boolean; display: string; wa: string; name: string; avatar: string | null }>;

/** Every customer of the tenant keyed by the last 8 digits of their phone —
 *  names WhatsApp chats and booking chats from the customer list. Read in pages. */
async function loadCustByPhone(tenantId: string): Promise<CustByPhone> {
  const rows = await fetchAllRows(() => supabase.from('customers')
    .select('id, name, phone, phone_country_code, phone_e164, is_member, c_coins_expires, avatar_url')
    .eq('tenant_id', tenantId).order('id'));
  const map: CustByPhone = {};
  for (const c of rows) {
    // Date-only: an expiry read as UTC midnight made a member lapse mid-morning
    // on their own last day.
    const member = !!c.is_member &&
      (!c.c_coins_expires || String(c.c_coins_expires).slice(0, 10) >= new Date().toISOString().slice(0, 10));
    const display = (c.phone_country_code && c.phone && !String(c.phone).startsWith('+'))
      ? `${String(c.phone_country_code).trim()} ${String(c.phone).trim()}`
      : (c.phone_e164 || c.phone || '');
    // Full international digits for the wa.me link: prefer phone_e164; else
    // country code + local phone (drop any leading 0 on the local part).
    const e164Digits = String(c.phone_e164 ?? '').replace(/\D/g, '');
    const ccDigits = String(c.phone_country_code ?? '').replace(/\D/g, '');
    const localDigits = String(c.phone ?? '').replace(/\D/g, '').replace(/^0+/, '');
    const wa = e164Digits || (ccDigits && localDigits ? ccDigits + localDigits : '');
    const entry = { member, display, wa, name: String(c.name ?? '').trim(), avatar: c.avatar_url || null };
    for (const k of [normPhone(c.phone_e164), normPhone(c.phone)]) {
      if (k && !map[k]?.name) map[k] = entry;
    }
  }
  return map;
}

export function useCustByPhone(tenantId: string, enabled: boolean) {
  return useQuery({
    queryKey: ['admin-inbox-cust-phones', tenantId],
    queryFn: () => loadCustByPhone(tenantId),
    enabled,
    gcTime: Infinity,
    staleTime: 60_000,
    refetchOnWindowFocus: true,
    refetchInterval: 5 * 60_000,
  });
}

/** Team members by the last 8 digits of their phone: a cleaner or driver
 *  messaging the business WhatsApp shows under their nickname, tagged Team
 *  (or Former team once switched off). */
export function useStaffByPhone(tenantId: string) {
  const { data: staff } = useStaff(tenantId);
  return useMemo(() => {
    const map: Record<string, { name: string; active: boolean }> = {};
    for (const m of (staff ?? []) as any[]) {
      const k = normPhone(m.phone);
      if (!k || !m.full_name) continue;
      if (map[k]?.active) continue;
      map[k] = { name: String(m.full_name).trim(), active: m.is_active !== false };
    }
    return map;
  }, [staff]);
}

/** The web hooks/useData useQuickReplies. */
export function useQuickReplies(tenantId: string | undefined | null) {
  const { data } = useSettings(tenantId ?? '');
  return useMemo(() => parseQuickReplies((data as any)?.quick_replies), [data]);
}

/** Quick Book: a calendar-plus button in a chat's header that opens New
 *  Booking with this customer already in it. */
export function QuickBookButton({ tenantId, phone, name }: { tenantId: string; phone?: string | null; name?: string | null }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Pressable onPress={() => setOpen(true)} accessibilityLabel="New booking for this customer" hitSlop={4}
        style={({ pressed }) => [{ width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' }, pressed && { backgroundColor: 'rgba(0,0,0,0.05)' }]}>
        <CalendarPlus size={19} color={cw.accent} strokeWidth={2.1} />
      </Pressable>
      {open && <NewBooking tenantId={tenantId} prefill={{ phone: phone ?? undefined, name: name ?? undefined }} onClose={() => setOpen(false)} />}
    </>
  );
}

export function fmtDateTime(dateStr?: string, timeStr?: string, tf: '12h' | '24h' = '12h'): string {
  const out: string[] = [];
  if (dateStr) {
    const d = new Date(`${dateStr}T00:00:00`);
    if (!isNaN(d.getTime())) {
      const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
      const MO = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
      out.push(`${WD[d.getDay()]}, ${d.getDate()} ${MO[d.getMonth()]} ${d.getFullYear()}`);
    }
  }
  if (timeStr) {
    const [hRaw, mRaw] = String(timeStr).split(':');
    const h = Number(hRaw), m = Number(mRaw) || 0;
    if (!isNaN(h)) {
      if (tf === '24h') out.push(`${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`);
      else out.push(`${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}`);
    }
  }
  return out.join(' · ');
}

/** "19 Dec" (en-GB day + short month). */
export const dayMonth = (dateStr: string) => {
  const d = new Date(`${dateStr}T00:00:00`);
  return `${d.getDate()} ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getMonth()]}`;
};

/** Why a whatsapp-send call failed, in the function's own words. */
export async function fnErrorText(error: unknown, data: unknown): Promise<string | null> {
  if (!error) return (data as any)?.error ? String((data as any).error) : null;
  try {
    const j = await (error as any)?.context?.clone?.().json?.();
    if (j?.error) return String(j.error);
  } catch { /* not JSON — fall back to the message */ }
  return String((error as any)?.message ?? error);
}

/** One WhatsApp send (asked for the stored message as soon as it exists). */
export async function waSend(body: Record<string, unknown>): Promise<{ data: any; error: unknown }> {
  const { data, error } = await supabase.functions.invoke('whatsapp-send', { body: { ...body, early: 1 } });
  return { data: isStreamReply(data) ? await readEarlyJson(data) : data, error };
}

/** Visit length in minutes from a `bookings` row (start_time + this = end). */
export function durationMinOf(b: any): number | null {
  if (!b) return null;
  const n = Number(b.duration_minutes) || Number(b.service_duration_minutes) || (Number(b.duration_hrs) || 0) * 60;
  return n > 0 ? n : null;
}

// Each WhatsApp / enquiry conversation keeps a copy of its newest messages in
// the query cache, so opening a chat shows it AT ONCE and only the catch-up
// runs in the background.
export type ThreadCache = { messages: any[]; oldest: string | null; hasEarlier: boolean };
export const THREAD_CACHE_MAX = 200;
export const SUPPORT_THREAD_COLS = 'id, customer_id, booking_id, subject, status, created_at, last_message_at, channel, wa_phone, wa_username, wa_window_expires_at, customers(name, phone, phone_country_code, avatar_url)';
export const threadCacheKey = (tenantId: string, threadId: string) => ['support-thread-msgs', tenantId, threadId];
const isSettledMsg = (m: any) => !String(m?.id ?? '').startsWith('temp-') && !m?.pending && !m?.failed;
export function toThreadCache(messages: any[], oldest: string | null, hasEarlier: boolean): ThreadCache {
  const kept = messages.filter(isSettledMsg);
  if (kept.length <= THREAD_CACHE_MAX) return { messages: kept, oldest, hasEarlier };
  const tail = kept.slice(-THREAD_CACHE_MAX);
  return { messages: tail, oldest: tail[0]?.created_at ?? oldest, hasEarlier: true };
}

/** A picked photo / voice note on the phone (the web's File). */
export type PhoneFile = { uri: string; name: string; type: string };

/** Upload a file from the phone to the booking-photos bucket; its public URL. */
export async function uploadChatFile(path: string, file: PhoneFile): Promise<string> {
  const body = await (await fetch(file.uri)).arrayBuffer();
  const { error } = await supabase.storage.from('booking-photos')
    .upload(path, body, { contentType: file.type || 'application/octet-stream', cacheControl: '3600', upsert: false });
  if (error) throw error;
  return supabase.storage.from('booking-photos').getPublicUrl(path).data.publicUrl;
}

/** A random id, as crypto.randomUUID. */
export const uuid = () =>
  (globalThis.crypto as any)?.randomUUID?.() ?? 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });

// ── The chat list's details, loaded before the Chats page opens ──
// Opened cold, the list waited for these (last messages, booking names,
// customers) and showed "Loading chats…" (2026-12-23). AdminChatGlobal loads
// them soon after the admin starts and keeps them fresh, so the list is
// already there when the page opens. Kept (gcTime Infinity) while away.

export type ThreadPreviews = Record<string, { text: string; at: string; from: string; st?: string | null }>;
/** The newest message of each enquiry / WhatsApp chat. */
export async function loadSupportPreviews(tenantId: string, qc: QueryClient): Promise<ThreadPreviews> {
  const { data, error } = await supabase.from('chat_messages')
    .select('thread_id, body, image_url, file_name, file_mime, created_at, sender_type, delivery_status')
    .eq('tenant_id', tenantId).not('thread_id', 'is', null)
    .order('created_at', { ascending: false }).limit(300);
  if (error) throw error;
  const out: ThreadPreviews = {};
  for (const m of (data ?? []) as any[]) {
    const id = String(m.thread_id);
    if (out[id]) continue;
    out[id] = { text: listText(m), at: m.created_at, from: m.sender_type, st: m.delivery_status ?? null };
  }
  const prev = qc.getQueryData<ThreadPreviews>(['support-previews', tenantId]) ?? {};
  for (const [id, p] of Object.entries(prev)) {
    if (!out[id] || Date.parse(p.at) > Date.parse(out[id].at)) out[id] = p;
  }
  return out;
}

/** One page of older WhatsApp / website chats, below `before` (the list's
 *  first load holds only the newest 200), with each one's last message. */
export const OLDER_THREADS_PAGE = 50;
export async function loadOlderThreads(tenantId: string, before: string): Promise<{ threads: any[]; previews: ThreadPreviews; done: boolean; before: string }> {
  const { data, error } = await supabase.from('support_threads').select(SUPPORT_THREAD_COLS)
    .eq('tenant_id', tenantId).lt('last_message_at', before)
    .order('last_message_at', { ascending: false }).order('id', { ascending: false }).limit(OLDER_THREADS_PAGE);
  if (error) throw error;
  const threads = (data ?? []) as any[];
  const previews: ThreadPreviews = {};
  const ids = threads.map(t => String(t.id));
  const cols = 'thread_id, body, image_url, file_name, file_mime, created_at, sender_type, delivery_status';
  const put = (m: any) => {
    const id = String(m.thread_id);
    if (!previews[id]) previews[id] = { text: listText(m), at: m.created_at, from: m.sender_type, st: m.delivery_status ?? null };
  };
  if (ids.length) {
    const { data: msgs } = await supabase.from('chat_messages').select(cols)
      .eq('tenant_id', tenantId).in('thread_id', ids).order('created_at', { ascending: false }).limit(1500);
    for (const m of (msgs ?? []) as any[]) put(m);
    // A long chat can fill that read by itself: the rest one by one.
    await Promise.all(ids.filter(id => !previews[id]).map(async id => {
      const { data: one } = await supabase.from('chat_messages').select(cols)
        .eq('tenant_id', tenantId).eq('thread_id', id).order('created_at', { ascending: false }).limit(1);
      if (one?.[0]) put(one[0]);
    }));
  }
  const last = threads[threads.length - 1]?.last_message_at;
  return { threads, previews, done: threads.length < OLDER_THREADS_PAGE, before: last ?? before };
}

/** Older booking chats, below `before` (the first load reads only the
 *  newest 500 booking messages): ids not in `have`, newest first. */
export async function loadOlderConvos(tenantId: string, before: string, have: Set<string>): Promise<InboxConvos & { done: boolean; before: string }> {
  const ids: string[] = [];
  const last: InboxConvos['last'] = {};
  let cursor = before;
  let done = false;
  // Pages of messages can belong to chats already listed: read on until
  // something new turns up (or three pages).
  for (let i = 0; i < 3 && !ids.length && !done; i++) {
    const { data, error } = await supabase.from('chat_messages')
      .select('appointment_id, created_at, body, image_url, file_name, file_mime, sender_type, sender_name')
      .eq('tenant_id', tenantId).not('appointment_id', 'is', null).lt('created_at', cursor)
      .order('created_at', { ascending: false }).order('id', { ascending: false }).limit(500);
    if (error) throw error;
    const rows = (data ?? []) as any[];
    done = rows.length < 500;
    for (const r of rows) {
      const id = String(r.appointment_id);
      if (have.has(id) || last[id]) continue;
      ids.push(id);
      last[id] = { text: listText(r), at: r.created_at, from: r.sender_type, name: String(r.sender_name ?? '') };
    }
    cursor = rows[rows.length - 1]?.created_at ?? cursor;
  }
  return { ids, last, done, before: cursor };
}

export type InboxConvos = { ids: string[]; last: Record<string, { text: string; at: string; from: string; name: string }> };
/** Booking chats with messages, newest first, and the last message of each. */
export async function loadInboxConvos(tenantId: string): Promise<InboxConvos> {
  const { data } = await supabase.from('chat_messages')
    .select('appointment_id, created_at, body, image_url, file_name, file_mime, sender_type, sender_name')
    .eq('tenant_id', tenantId)
    .not('appointment_id', 'is', null)
    .order('created_at', { ascending: false }).order('id', { ascending: false })
    .limit(500);
  const seen = new Set<string>(); const ids: string[] = [];
  const last: InboxConvos['last'] = {};
  for (const r of (data ?? []) as any[]) {
    if (r.appointment_id && !seen.has(r.appointment_id)) {
      seen.add(r.appointment_id); ids.push(r.appointment_id);
      last[r.appointment_id] = { text: listText(r), at: r.created_at, from: r.sender_type, name: String(r.sender_name ?? '') };
    }
  }
  return { ids, last };
}

/** The bookings behind booking chats, by id. */
export async function loadInboxBookings(ids: string[]): Promise<Record<string, any>> {
  if (!ids.length) return {};
  const { data } = await supabase.from('bookings')
    .select('id, customer_name, customer_phone, service_name, booking_date, start_time, duration_minutes, service_duration_minutes, duration_hrs, member_at_booking')
    .in('id', ids);
  const m: Record<string, any> = {};
  for (const b of (data ?? []) as any[]) m[b.id] = b;
  return m;
}
/** Bookings loaded ahead, and which ids were asked for (a deleted booking
 *  is asked for and simply not there). */
export type InboxBookingSeed = { asked: string[]; byId: Record<string, any> };
export const inboxSeedKey = (tenantId: string) => ['admin-inbox-bookings-seed', tenantId];

/** Load (or refresh) everything the chat list draws from. */
export async function warmChatList(qc: QueryClient, tenantId: string, chatEnabled: boolean) {
  const keep = { gcTime: Infinity, staleTime: 0 } as const;
  const jobs: Promise<unknown>[] = [
    qc.fetchQuery({ queryKey: ['support-previews', tenantId], queryFn: () => loadSupportPreviews(tenantId, qc), ...keep }),
    qc.fetchQuery({ queryKey: ['admin-inbox-cust-phones', tenantId], queryFn: () => loadCustByPhone(tenantId), ...keep }),
  ];
  if (chatEnabled) {
    jobs.push(qc.fetchQuery({ queryKey: ['admin-inbox-convos', tenantId], queryFn: () => loadInboxConvos(tenantId), ...keep })
      .then(async (c) => {
        const ids = (c as InboxConvos).ids;
        const byId = await loadInboxBookings(ids);
        qc.setQueryData<InboxBookingSeed>(inboxSeedKey(tenantId), { asked: ids, byId });
      }));
  }
  await Promise.allSettled(jobs);
}
