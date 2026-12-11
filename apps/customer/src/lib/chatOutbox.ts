// The chat outbox (web lib/chatOutbox, 2026-11-30): every message on its way
// out, kept on this phone until the server has it.
//
// Send writes the message here first (its words, where it goes, a copy of
// the photo) and announces it to the other side at once; then it goes out —
// booking chats side by side, Customer Service one at a time. With no
// connection it waits, keeping its clock like any message still sending, and
// goes by itself once the connection is back — from whatever screen the app is
// on, and after the app is closed and opened again (up to a day). Only a real
// refusal from the server leaves it red with "Tap to retry".
//
// Every try keeps the message id, and the chat servers keep one copy per id,
// so a message that got through just as the connection dropped is never
// delivered twice.
import { Directory, File, Paths } from 'expo-file-system';
import { useSyncExternalStore } from 'react';
import { AppState } from 'react-native';

import { rememberPreview } from '@/components/chat/preview';
import { SUPABASE_ANON_KEY, SUPABASE_URL } from '@/config/backend';
import { tenant } from '@/config/tenant';
import { isNoConnection } from '@/lib/api';
import {
  chatSend, chatSendImage, supportRequest, supportSend, supportSendImage, type ChatMessage,
} from '@/lib/extras';
import { placeMessage } from '@/lib/live';
import { queryClient } from '@/lib/queries';
import { t as tr } from '@/lib/i18n';

export interface OutboxEntry {
  /** The message id — the server stores it under this. */
  id: string;
  /** The conversation: `b:<booking id>` or `s:support` (the Chats list ids). */
  key: string;
  /** Whose message (customer id): never sent as someone who signed in since. */
  who: string;
  /** The booking, or the support thread (none yet = the first request). */
  appointmentId?: string;
  threadId?: string | null;
  body: string;
  /** This phone's copy of the photo (kept in the app's own folder). */
  photo?: { uri: string; name: string } | null;
  /** The bubble while it waits. */
  msg: ChatMessage;
  at: number;
  state: 'sending' | 'refused';
  reason?: string;
}

const MAX_AGE_MS = 24 * 60 * 60_000;
const RETRY_MS = 5000;
/** A request started while the signal comes and goes can hang without ever
 *  failing: give up on it and try again. */
const TRY_MS = 45_000;

const dir = new Directory(Paths.document, 'chat-outbox');
const store = new File(Paths.document, 'chat-outbox.json');

let entries: OutboxEntry[] = (() => {
  try {
    if (!store.exists) return [];
    const v = JSON.parse(store.textSync());
    const now = Date.now();
    return Array.isArray(v) ? v.filter((e: OutboxEntry) => e?.id && now - (e.at ?? 0) < MAX_AGE_MS) : [];
  } catch { return []; }
})();

// Photo copies of messages already sent were only for this run's bubbles.
try {
  if (dir.exists) {
    const keep = new Set(entries.map(e => e.photo?.uri).filter(Boolean));
    for (const f of dir.list()) if (f instanceof File && !keep.has(f.uri)) f.delete();
  }
} catch { /* ignore */ }

const listeners = new Set<() => void>();
const changed = () => {
  try {
    if (entries.length) store.write(JSON.stringify(entries));
    else if (store.exists) store.delete();
  } catch { /* keep going in memory */ }
  listeners.forEach(f => f());
};

export function onOutbox(f: () => void) { listeners.add(f); return () => { listeners.delete(f); }; }

/** Still on its way from this phone (its live copy is our own announcement). */
export const inOutbox = (id: string) => entries.some(e => e.id === id);

/** Every waiting message, as a value that changes whenever the outbox does
 *  (a new array each time), so screens — memoized by the React Compiler —
 *  redraw on every change instead of keeping a stale list. */
export const useOutboxEntries = () => useSyncExternalStore(onOutbox, () => entries);

export function useOutbox(key: string, who: string) {
  const all = useOutboxEntries();
  const shown = all
    .filter(e => e.key === key && e.who === who)
    .map(e => ({ ...e.msg, pending: e.state === 'sending', failed: e.state === 'refused' ? (e.reason || 'not sent') : null }));
  return {
    /** Server rows first, then what is still on its way. */
    merge: (server: ChatMessage[]) => {
      const ids = new Set(server.map(m => m.id));
      return [...server, ...shown.filter(m => !ids.has(m.id))];
    },
  };
}

// ─── queue ──────────────────────────────────────────────────────────────────
let token: string | null = null;
let customer: string | null = null;
/** Sends on their way right now, by message id. */
const inflight = new Set<string>();
/** Sends waiting out a no-connection pause: woken when the app comes back. */
const wakers = new Set<() => void>();

/** Signed in (or out): the sender works for whoever is signed in now. */
export function setOutboxSession(t: string | null, who: string | null) {
  token = t; customer = who;
  if (t) kick();
}

AppState.addEventListener('change', s => { if (s === 'active') { [...wakers].forEach(w => w()); kick(); } });

export function queueMessage(e: Omit<OutboxEntry, 'at' | 'state' | 'photo'> & { photo?: { uri: string; name: string } | null }) {
  let photo = e.photo ?? null;
  if (photo) {
    // The picked photo sits in the cache, which the phone may clear: keep a copy.
    try {
      if (!dir.exists) dir.create({ idempotent: true, intermediates: true });
      const copy = new File(dir, `${e.id}${/\.m4a$/i.test(photo.name) ? '.m4a' : '.jpg'}`);
      if (copy.exists) copy.delete();
      new File(photo.uri).copy(copy);
      photo = { uri: copy.uri, name: photo.name };
    } catch { /* send from where it is */ }
  }
  const entry: OutboxEntry = { ...e, photo, at: Date.now(), state: 'sending' };
  entries = [...entries.filter(x => x.id !== e.id), entry];
  changed();
  echo(entry);
  kick();
}

/** Tap to retry on a refused message: send it again, as now. */
export function retryMessage(id: string) {
  entries = entries.map(e => (e.id === id ? { ...e, state: 'sending' as const, reason: undefined, at: Date.now() } : e));
  changed();
  const e = entries.find(x => x.id === id);
  if (e) echo(e);
  kick();
}

export function dropMessage(id: string) {
  const e = entries.find(x => x.id === id);
  entries = entries.filter(x => x.id !== id);
  forgetPhoto(e);
  changed();
}

const forgetPhoto = (e?: OutboxEntry) => {
  if (!e?.photo || !e.photo.uri.startsWith(dir.uri)) return;
  try { const f = new File(e.photo.uri); if (f.exists) f.delete(); } catch { /* ignore */ }
};

const withTimeout = <T,>(p: Promise<T>) => new Promise<T>((res, rej) => {
  const tm = setTimeout(() => rej(new Error('Network timeout')), TRY_MS);
  p.then(v => { clearTimeout(tm); res(v); }, err => { clearTimeout(tm); rej(err); });
});

function go(t: string, e: OutboxEntry): Promise<{ message?: ChatMessage } | unknown> {
  // The message it answers rides on the waiting bubble (msg.reply_to_id).
  const reply = e.msg.reply_to_id ?? null;
  if (e.key === 's:support') {
    if (e.photo && e.threadId) return supportSendImage(t, e.threadId, e.photo, e.id);
    return e.threadId ? supportSend(t, e.threadId, e.body, e.id, reply) : supportRequest(t, e.body);
  }
  const b = e.appointmentId!;
  return e.photo ? chatSendImage(t, b, e.photo, e.id, e.msg.created_at, reply) : chatSend(t, b, e.body, e.id, e.msg.created_at, reply);
}

// ─── the instant copy for the other side (web broadcastBookingChat) ─────────
// The moment a text is sent, it is announced on the chat's live topic, so the
// team and the office see it before the server has stored it (the server's
// own copy follows with the same id and merges without a flicker). Best
// effort: it never holds up or breaks the send. One after another per chat,
// so a quick burst reaches the other side in the order typed.
const echoChain = new Map<string, Promise<unknown>>();
function echo(e: OutboxEntry) {
  if (e.photo) return; // a photo has nothing to show until it is uploaded
  const { pending: _p, failed: _f, ...msg } = e.msg;
  const tid = tenant.tenantId;
  let messages: { topic: string; event: string; payload: unknown; private: false }[];
  if (e.key === 's:support') {
    if (!e.threadId) return;
    messages = [
      { topic: `tenant-${tid}-support-${e.threadId}`, event: 'message', payload: msg, private: false },
      { topic: `tenant-${tid}-support`, event: 'message', payload: { threadId: e.threadId, message: msg }, private: false },
    ];
  } else {
    const apt = e.appointmentId!;
    const notify = { id: msg.id, appointmentId: apt, sender_type: 'customer', sender_id: e.who, created_at: msg.created_at };
    messages = [
      { topic: `tenant-${tid}-chat-${apt}`, event: 'message', payload: msg, private: false },
      { topic: `tenant-${tid}-appointments`, event: 'chat_message', payload: notify, private: false },
      { topic: `tenant-${tid}-assignments`, event: 'chat_message', payload: notify, private: false },
    ];
  }
  const send = () => fetch(`${SUPABASE_URL}/realtime/v1/api/broadcast`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${SUPABASE_ANON_KEY}` },
    body: JSON.stringify({ messages }),
  }).catch(() => {});
  const next = (echoChain.get(e.key) ?? Promise.resolve()).then(send);
  echoChain.set(e.key, next);
}

/** Starts every send that can go now, oldest first. Booking chats send side
 *  by side, as the web does — each carries the time it was typed, which
 *  places it — so a quick burst doesn't queue behind each reply. Customer
 *  Service keeps one at a time (its order is the order stored). */
function kick() {
  const t = token;
  if (!t) return;
  const ready = entries
    .filter(x => x.state === 'sending' && x.who === customer && !inflight.has(x.id))
    .sort((a, b) => a.at - b.at);
  let supportBusy = entries.some(x => x.key === 's:support' && inflight.has(x.id));
  for (const e of ready) {
    if (e.key === 's:support') { if (supportBusy) continue; supportBusy = true; }
    void attempt(t, e);
  }
}

/** The kept copy of a photo or voice message (queueMessage) is still being
 *  written for a moment after the copy call returns: sent then, it goes as 0
 *  bytes, fails, and waits the 5 s retry. Wait (at most 2 s) for its size. */
async function written(uri: string) {
  for (let i = 0; i < 40; i++) {
    try { if (new File(uri).size > 0) return; } catch { /* not there yet */ }
    await new Promise(r => setTimeout(r, 50));
  }
}

async function attempt(t: string, e: OutboxEntry) {
  inflight.add(e.id);
  try {
    if (e.photo) await written(e.photo.uri);
    const r = await withTimeout(go(t, e));
    if (e.photo && e.msg.image_url) rememberPreview((r as { message?: ChatMessage } | undefined)?.message?.image_url, e.photo.uri);
    const stored = (r as { message?: ChatMessage } | undefined)?.message;
    // Sent: the tick shows now (as the web), not after a second round trip.
    // The stored copy goes straight into the chat before the waiting bubble
    // leaves, so nothing blinks; a refresh then confirms it in the background.
    const key = e.key === 's:support' ? ['support'] : ['chat', e.appointmentId];
    const done: ChatMessage = { ...e.msg, ...(stored ?? {}), pending: false, failed: null };
    queryClient.setQueryData(key, (old: any) => (old && Array.isArray(old.messages) ? { ...old, messages: placeMessage(old.messages, done) } : old));
    void queryClient.invalidateQueries({ queryKey: key });
    entries = entries.filter(x => x.id !== e.id);
    // Keep the photo file: the bubble now shows it from this copy.
    changed();
  } catch (err) {
    if (!entries.some(x => x.id === e.id)) return; // removed meanwhile
    if (isNoConnection(err)) {
      // No connection: wait, then try again (sooner when the app comes back).
      await new Promise<void>(res => {
        const w = () => { clearTimeout(tm); wakers.delete(w); res(); };
        const tm = setTimeout(w, RETRY_MS);
        wakers.add(w);
      });
      return;
    }
    const reason = (err as Error)?.message || tr('Could not send — please try again.');
    entries = entries.map(x => (x.id === e.id ? { ...x, state: 'refused' as const, reason } : x));
    changed();
  } finally {
    inflight.delete(e.id);
    kick();
  }
}
