// Booking chats for staff: the same staff-chat function and live topics the
// staff web page uses. A message gets its id and time on the phone, is shown
// at once, announced live to the customer and office (as the web does), and
// then stored by the server under that same id.
import { File } from 'expo-file-system';
import * as ImagePicker from 'expo-image-picker';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import * as SecureStore from 'expo-secure-store';
import { ApiError, SUPABASE_ANON_KEY, SUPABASE_URL } from '@/lib/api';

const FN_BASE = `${SUPABASE_URL}/functions/v1`;

export interface ChatMessage {
  id: string;
  sender_type: 'customer' | 'staff' | 'admin';
  sender_id?: string | null;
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

/** Who is in a booking chat, for @mentions. */
export interface BookingChatPeople { crew: { id: string; name: string; role: string; legs?: string[] }[]; office_name: string; customer_name?: string }

/** "edward (Send & Pick-up)" for each driver on a booking, for the chat
 *  header (2026-12-15; web staffApi driverLine). From the chat's people list,
 *  which every role gets (a driver's own job has no driver lists); else from
 *  the job's lists, passed as "name|name" per leg. */
export function driverLine(
  people: BookingChatPeople | null | undefined,
  fallback: { send: string[]; pickup: string[] },
  label: (leg: 'send' | 'pickup') => string,
): string[] {
  const legs = new Map<string, string[]>();
  const add = (name: string, leg: string) => {
    const l = legs.get(name) ?? [];
    if (leg && !l.includes(leg)) l.push(leg);
    legs.set(name, l);
  };
  const fromChat = (people?.crew ?? []).filter((c) => c.role === 'Driver');
  if (fromChat.length) fromChat.forEach((d) => { add(d.name, ''); (d.legs ?? []).forEach((l) => add(d.name, l)); });
  else {
    fallback.send.forEach((n) => add(n, 'send'));
    fallback.pickup.forEach((n) => add(n, 'pickup'));
  }
  const order = (l: string[]) => [...l].sort((a, b) => (a === 'send' ? -1 : b === 'send' ? 1 : 0));
  return [...legs].map(([name, l]) => (l.length ? `${name} (${order(l).map((x) => label(x as 'send' | 'pickup')).join(' & ')})` : name));
}
export interface ChatReply { enabled: boolean; open: boolean; role_allowed: boolean; messages: ChatMessage[]; people?: BookingChatPeople | null }

export const uuid = () =>
  'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });

/** POST that settles on the function's first line (it answers early, then
 *  finishes storing). XMLHttpRequest, because it reads multipart files by uri. */
export function postEarly<T>(token: string, body: Record<string, unknown> | FormData, fn = 'staff-chat'): Promise<T> {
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
      body.append('early', '1');
      xhr.send(body);
    } else {
      xhr.setRequestHeader('Content-Type', 'application/json');
      xhr.send(JSON.stringify({ early: 1, ...body }));
    }
  });
}

export const chatList = (token: string, bookingId: string) =>
  postEarly<ChatReply>(token, { action: 'list', appointment_id: bookingId });

export const chatSend = (token: string, bookingId: string, body: string, id: string, sentAt: string, replyToId?: string | null, mentions?: string[]) =>
  postEarly<{ message: ChatMessage }>(token, {
    action: 'send', appointment_id: bookingId, body, message_id: id, sent_at: sentAt,
    ...(replyToId ? { reply_to_id: replyToId } : {}), ...(mentions?.length ? { mentions } : {}),
  });

/** Edit / delete my own message, or pin / unpin any (chat-message-edit, as
 *  the web staff page). Resolves with the changed row. */
export async function changeChatMessage(token: string, action: 'edit' | 'delete' | 'pin' | 'unpin', messageId: string, body?: string, days?: 1 | 7 | 30): Promise<ChatMessage> {
  let res: Response;
  try {
    res = await fetch(`${FN_BASE}/chat-message-edit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${token}` },
      body: JSON.stringify({ action, message_id: messageId, ...(body != null ? { body } : {}), ...(days ? { days } : {}) }),
    });
  } catch { throw new Error('No connection'); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data?.error || !data?.message) throw new Error(data?.error || `Could not ${action} the message (${res.status}).`);
  return data.message as ChatMessage;
}

// Expo's fetch wants bytes(); XMLHttpRequest wants uri. Each part has both.
export const filePart = (f: { uri: string; name: string }) =>
  ({ uri: f.uri, name: f.name, type: /\.m4a$/i.test(f.name) ? 'audio/mp4' : 'image/jpeg', bytes: () => new File(f.uri).bytes() }) as unknown as Blob;

/** A photo or a voice note (stored as a file). */
export function chatSendFile(token: string, bookingId: string, f: { uri: string; name: string }, id: string, sentAt: string, replyToId?: string | null) {
  const form = new FormData();
  form.append('action', 'send-image');
  form.append('appointment_id', bookingId);
  form.append('message_id', id);
  form.append('sent_at', sentAt);
  if (replyToId) form.append('reply_to_id', replyToId);
  form.append('file', filePart(f));
  return postEarly<{ message: ChatMessage }>(token, form);
}

/** Announce a message on the booking's live topics straight away, so the
 *  customer and office see it before the server has stored it (web
 *  broadcastBookingChat). The stored copy has the same id. */
const echoChain = new Map<string, Promise<unknown>>();
export function announce(tenantId: string, bookingId: string, msg: ChatMessage) {
  const preview = msg.image_url ? '📷 Photo' : msg.body;
  const notify = { id: msg.id, appointmentId: bookingId, sender_type: 'staff', sender_id: msg.sender_id ?? null, created_at: msg.created_at, preview: { text: String(preview ?? '').slice(0, 160), name: msg.sender_name } };
  const send = () => fetch(`${SUPABASE_URL}/realtime/v1/api/broadcast`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${SUPABASE_ANON_KEY}` },
    body: JSON.stringify({ messages: [
      { topic: `tenant-${tenantId}-chat-${bookingId}`, event: 'message', payload: msg, private: false },
      { topic: `tenant-${tenantId}-appointments`, event: 'chat_message', payload: notify, private: false },
      { topic: `tenant-${tenantId}-assignments`, event: 'chat_message', payload: notify, private: false },
    ] }),
  }).catch(() => {});
  const next = (echoChain.get(bookingId) ?? Promise.resolve()).then(send);
  echoChain.set(bookingId, next);
}

/** A photo straight from the camera or library, untouched (fast). */
export type RawPhoto = { uri: string; width: number; height: number };
export async function takeRawPhoto(source: 'camera' | 'library'): Promise<RawPhoto | null> {
  const perm = source === 'camera'
    ? await ImagePicker.requestCameraPermissionsAsync()
    : await ImagePicker.requestMediaLibraryPermissionsAsync();
  if (!perm.granted) throw new Error(source === 'camera' ? 'Camera permission was not given.' : 'Photo access was not given.');
  const opts: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], quality: 1 };
  const r = source === 'camera' ? await ImagePicker.launchCameraAsync(opts) : await ImagePicker.launchImageLibraryAsync(opts);
  if (r.canceled || !r.assets?.[0]) return null;
  const a = r.assets[0];
  return { uri: a.uri, width: a.width || 0, height: a.height || 0 };
}

/** Long side capped at `size` px, saved as JPEG at `compress` (0–1). */
export async function shrinkPhoto(a: RawPhoto, size = 1600, compress = 0.8): Promise<{ uri: string; name: string }> {
  const long = Math.max(a.width, a.height);
  const ctx = ImageManipulator.manipulate(a.uri);
  if (long > size) ctx.resize(a.width >= a.height ? { width: size } : { height: size });
  const img = await (await ctx.renderAsync()).saveAsync({ compress, format: SaveFormat.JPEG });
  return { uri: img.uri, name: `photo-${Date.now()}.jpg` };
}

/** One photo from the camera or library, long side capped at 1600 px. */
export async function pickPhoto(source: 'camera' | 'library'): Promise<{ uri: string; name: string } | null> {
  const a = await takeRawPhoto(source);
  return a ? shrinkPhoto(a) : null;
}

// ── Read marks: the last message time seen per chat, on this phone ─────────
const READS_KEY = 'giokx.business.chatReads';
let reads: Record<string, string> = {};
const readSubs = new Set<() => void>();
SecureStore.getItemAsync(READS_KEY).then((v) => { if (v) { try { reads = JSON.parse(v); readSubs.forEach((f) => f()); } catch { /* ignore */ } } }).catch(() => {});
export const readsSubscribe = (f: () => void) => { readSubs.add(f); return () => { readSubs.delete(f); }; };
export const readsSnapshot = () => reads;
export function markRead(bookingId: string, at: string) {
  if ((reads[bookingId] ?? '') >= at) return;
  reads = { ...reads, [bookingId]: at };
  readSubs.forEach((f) => f());
  SecureStore.setItemAsync(READS_KEY, JSON.stringify(reads)).catch(() => {});
}
