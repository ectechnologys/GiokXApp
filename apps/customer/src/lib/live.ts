// Live chat (web lib/liveChannel): the same Supabase Realtime broadcasts the
// web chat listens to, so a message lands the moment it is sent instead of on
// the next check. Listen only — the app never broadcasts.
//
// One socket for the whole app; each topic is joined once however many
// screens listen, and left a little after the last one goes (coming back to
// the same chat reuses the live join). A dropped socket is rebuilt with a
// backoff, and on the way back to the front, since a phone in the background
// is where sockets die unnoticed. After every (re)join the listeners hear
// `joined`, so a screen can fetch whatever was said while it wasn't
// listening. The timed checks stay as a backstop.
import { useEffect, useRef, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';

import { SUPABASE_ANON_KEY, SUPABASE_URL } from '@/config/backend';
import { BANNER_WAIT_MS, CHIME_LAG_MS, playElsewhere, playIncoming, statusNoticeArrived } from '@/lib/push';

type Handler = (payload: any) => void;
type Handlers = Record<string, Handler>;

const URL = `${SUPABASE_URL.replace(/^http/, 'ws')}/realtime/v1/websocket?apikey=${encodeURIComponent(SUPABASE_ANON_KEY)}&vsn=1.0.0`;
const HEARTBEAT_MS = 25_000;
const GRACE_MS = 15_000;
const MAX_BACKOFF_MS = 10_000;

interface Topic { listeners: Set<Handlers>; joined: boolean; joinRef: string | null; reaper: ReturnType<typeof setTimeout> | null }

const topics = new Map<string, Topic>();
let ws: WebSocket | null = null;
let ref = 0;
let beat: ReturnType<typeof setInterval> | null = null;
let retry: ReturnType<typeof setTimeout> | null = null;
let attempt = 0;
/** Heartbeat sent and not answered yet: the socket is dead if the next one is due. */
let waitingBeat: string | null = null;

const next = () => String(++ref);
const send = (topic: string, event: string, payload: object, joinRef?: string | null) => {
  if (ws?.readyState !== WebSocket.OPEN) return null;
  const r = next();
  ws.send(JSON.stringify({ topic, event, payload, ref: r, join_ref: joinRef ?? undefined }));
  return r;
};

function join(name: string, tp: Topic) {
  const r = next();
  tp.joinRef = r;
  tp.joined = false;
  if (ws?.readyState !== WebSocket.OPEN) return;
  ws.send(JSON.stringify({
    topic: `realtime:${name}`,
    event: 'phx_join',
    payload: { config: { broadcast: { ack: false, self: false }, presence: { key: '', enabled: false }, postgres_changes: [], private: false } },
    ref: r,
    join_ref: r,
  }));
}

function dispatch(name: string, event: string, payload: unknown) {
  const tp = topics.get(name);
  if (!tp) return;
  for (const h of tp.listeners) {
    try { h[event]?.(payload); } catch { /* one bad listener doesn't stop the rest */ }
  }
}

function connect() {
  if (ws || !topics.size) return;
  if (retry) { clearTimeout(retry); retry = null; }
  const sock = new WebSocket(URL);
  ws = sock;
  sock.onopen = () => {
    attempt = 0;
    waitingBeat = null;
    for (const [name, tp] of topics) join(name, tp);
    beat = setInterval(() => {
      if (waitingBeat) { sock.close(); return; } // no answer to the last one
      waitingBeat = send('phoenix', 'heartbeat', {});
    }, HEARTBEAT_MS);
  };
  sock.onmessage = e => {
    let m: { topic?: string; event?: string; payload?: any; ref?: string | null };
    try { m = JSON.parse(String(e.data)); } catch { return; }
    if (m.topic === 'phoenix') { if (m.ref && m.ref === waitingBeat) waitingBeat = null; return; }
    const name = (m.topic ?? '').replace(/^realtime:/, '');
    const tp = topics.get(name);
    if (!tp) return;
    if (m.event === 'phx_reply' && m.ref && m.ref === tp.joinRef) {
      if (m.payload?.status === 'ok') { tp.joined = true; dispatch(name, 'joined', null); }
      else setTimeout(() => { if (topics.get(name) === tp) join(name, tp); }, 2000);
      return;
    }
    if (m.event === 'broadcast' && m.payload?.event) dispatch(name, m.payload.event, m.payload.payload);
    if (m.event === 'phx_error' || m.event === 'phx_close') {
      setTimeout(() => { if (topics.get(name) === tp && tp.listeners.size) join(name, tp); }, 2000);
    }
  };
  sock.onclose = () => {
    if (ws !== sock) return;
    ws = null;
    if (beat) { clearInterval(beat); beat = null; }
    for (const tp of topics.values()) tp.joined = false;
    if (!topics.size) return;
    const wait = Math.min(MAX_BACKOFF_MS, 1000 * 2 ** attempt++);
    retry = setTimeout(connect, wait);
  };
  sock.onerror = () => { /* onclose follows */ };
}

// Back to the front: a socket that died in the background is replaced now,
// and one that seems alive is checked with a heartbeat straight away.
AppState.addEventListener('change', s => {
  if (s !== 'active' || !topics.size) return;
  if (!ws) { attempt = 0; connect(); return; }
  if (ws.readyState === WebSocket.OPEN) {
    if (waitingBeat) { ws.close(); return; }
    waitingBeat = send('phoenix', 'heartbeat', {});
  }
});

function listen(name: string, h: Handlers): () => void {
  let tp = topics.get(name);
  if (!tp) {
    tp = { listeners: new Set(), joined: false, joinRef: null, reaper: null };
    topics.set(name, tp);
    if (ws?.readyState === WebSocket.OPEN) join(name, tp);
    else connect();
  }
  if (tp.reaper) { clearTimeout(tp.reaper); tp.reaper = null; }
  tp.listeners.add(h);
  const mine = tp;
  return () => {
    mine.listeners.delete(h);
    if (mine.listeners.size) return;
    mine.reaper = setTimeout(() => {
      if (mine.listeners.size || topics.get(name) !== mine) return;
      topics.delete(name);
      send(`realtime:${name}`, 'phx_leave', {}, mine.joinRef);
      if (!topics.size) ws?.close();
    }, GRACE_MS);
  };
}

/** Listen to one live topic while the screen is up (null = not yet). The
 *  handlers may change every render; the join depends on the topic alone. */
export function useLive(topic: string | null, handlers: Handlers) {
  const h = useRef(handlers);
  useEffect(() => { h.current = handlers; });
  useEffect(() => {
    if (!topic) return;
    const proxy = new Proxy({} as Handlers, { get: (_, ev: string) => (p: unknown) => h.current[ev]?.(p) });
    return listen(topic, proxy);
  }, [topic]);
}

type Msg = { id: string; created_at?: string | null };
const when = (m: Msg) => Date.parse(String(m.created_at ?? '')) || 0;

/** A live message into a chat's messages: the same id is updated in place;
 *  a new one goes in by its time (web placeOnTimeline). */
export function placeMessage<T extends Msg>(list: readonly T[] | undefined, msg: T): T[] {
  const prev = list ?? [];
  const at = prev.findIndex(x => String(x.id) === String(msg.id));
  if (at >= 0) { const next = prev.slice(); next[at] = { ...prev[at], ...msg }; return next; }
  let i = prev.length;
  while (i > 0 && when(prev[i - 1]) > when(msg)) i--;
  return [...prev.slice(0, i), msg, ...prev.slice(i)];
}

/** An edited or deleted message (web applyEditedMessage): only one already shown. */
export function editMessage<T extends Msg>(list: readonly T[] | undefined, msg: Partial<T> & Msg): T[] {
  const prev = list ?? [];
  const at = prev.findIndex(x => String(x.id) === String(msg.id));
  if (at < 0) return prev as T[];
  const next = prev.slice();
  next[at] = { ...prev[at], ...msg };
  return next;
}

// ─── live messages held until the server has them ───────────────────────────
// A live copy can arrive before the server has stored it (the sender's own
// instant announcement, web broadcastBookingChat). A refresh in that moment
// doesn't have it yet, and replacing the list with the refresh made the
// bubble vanish and come back. So a live message is held beside the server's
// list, by chat, until the list has it (or a minute has passed, web's
// live-bubble grace).
const HOLD_MS = 60_000;
type Held = Msg;
const held = new Map<string, Held[]>();
const heldSubs = new Set<() => void>();
const EMPTY: Held[] = [];
let heldAll: ReadonlyMap<string, Held[]> = new Map();
const heldChanged = () => { heldAll = new Map(held); heldSubs.forEach(f => f()); };
const heldSub = (f: () => void) => { heldSubs.add(f); return () => { heldSubs.delete(f); }; };
const holdTimes = new Map<string, number>();
/** Messages kept off screen until their chime starts (holdLive). */
const revealAt = new Map<string, number>();
function reveal(chat: string, ids: string[]) {
  let any = false;
  for (const id of ids) any = revealAt.delete(id) || any;
  if (!any) return;
  held.set(chat, [...(held.get(chat) ?? [])]);
  heldChanged();
}

/** Hold a live message for this chat (`b:<booking>` / `s:support`). */
export function holdLive(chat: string, m: Held) {
  // From the team or customer service (not this customer): the in-app sound.
  // It starts a moment late (a notification sound), so the message waits
  // for it: the bubble and the chime come together (2026-12-17).
  const theirs = (m as { sender_type?: string }).sender_type && (m as { sender_type?: string }).sender_type !== 'customer';
  const id = String(m.id);
  // The chat notice for a team tap (Arrived, Started, Completed): it brings
  // the step's chime and drop-down (lib/push statusNoticeArrived) and shows
  // with them; that chime stands for it, so no message sound too.
  // (Its live copy doesn't name the notice: an automated message, with no
  // sender, that comes while a tap's chime is waiting is taken as it.)
  const auto = (m as { sender_type?: string }).sender_type === 'admin' && !(m as { sender_id?: string | null }).sender_id;
  const notice = (m as { auto_notice?: string | null }).auto_notice ?? (auto ? '*' : null);
  const statusWait = notice && chat.startsWith('b:')
    ? statusNoticeArrived(chat.slice(2), notice, String((m as { sender_name?: string }).sender_name ?? ''), String((m as { body?: string }).body ?? ''))
    : null;
  if (statusWait !== null) {
    revealAt.set(id, Date.now() + statusWait);
    setTimeout(() => reveal(chat, [id]), statusWait);
  } else if (theirs && playIncoming(`${chat}|${m.id}`)) {
    revealAt.set(id, Date.now() + CHIME_LAG_MS);
    setTimeout(() => reveal(chat, [id]), CHIME_LAG_MS);
  } else if (theirs && (m as { sender_id?: string | null }).sender_id && playElsewhere(chat, id, {
    // The same words as its notification (customer-chat / staff-chat).
    title: `New message from ${String((m as { sender_name?: string }).sender_name || 'Team')}`,
    body: String((m as { body?: string }).body || '📷 Photo'),
  })) {
    // Anywhere else: the chime and the drop-down start now (playElsewhere),
    // about 2 s before its notification would bring them; the message's
    // line in the Chats list waits for the chime with them. (Automated
    // notices, with no sender, keep their own alert from the server.)
    revealAt.set(id, Date.now() + BANNER_WAIT_MS);
    setTimeout(() => reveal(chat, [id]), BANNER_WAIT_MS);
  }
  const list = held.get(chat) ?? [];
  held.set(chat, placeMessage(list, m));
  holdTimes.set(`${chat}|${m.id}`, Date.now());
  setTimeout(() => {
    const cur = held.get(chat);
    if (!cur) return;
    const next = cur.filter(x => Date.now() - (holdTimes.get(`${chat}|${x.id}`) ?? 0) < HOLD_MS);
    if (next.length !== cur.length) { held.set(chat, next); heldChanged(); }
  }, HOLD_MS + 100);
  heldChanged();
}

/** An edit to a held message (the server list is edited separately). */
export function editHeld(chat: string, m: Held) {
  const cur = held.get(chat);
  if (!cur?.some(x => String(x.id) === String(m.id))) return;
  held.set(chat, editMessage(cur, m));
  heldChanged();
}

/** The server's messages plus the held live ones it doesn't have yet, by
 *  time. Held ones the server now has are let go. A message waiting for its
 *  chime stays out until then. */
export function useWithHeld<T extends Msg>(chat: string, server: T[]): T[] {
  const mine = useSyncExternalStore(heldSub, () => held.get(chat) ?? EMPTY);
  const ids = new Set(server.map(m => String(m.id)));
  const extra = mine.filter(m => !ids.has(String(m.id)));
  useEffect(() => {
    if (extra.length === mine.length) return;
    // Let go of what the server has now (after this render).
    const keep = (held.get(chat) ?? []).filter(m => !ids.has(String(m.id)));
    held.set(chat, keep);
    heldChanged();
  });
  let out = revealAt.size ? server.filter(m => !revealAt.has(String(m.id))) : server;
  for (const m of extra) if (!revealAt.has(String(m.id))) out = placeMessage(out, m as unknown as T);
  return out;
}

/** Every chat's held live messages (for the Chats list), redrawn on change. */
export const useHeldAll = () => useSyncExternalStore(heldSub, () => heldAll);

/** A chat's server messages with its held live ones, by time (no hook). */
export function withHeld<T extends Msg>(server: T[], extra: readonly Msg[] | undefined): T[] {
  // A message waiting for its chime stays out of the list until then.
  if (revealAt.size) server = server.filter(m => !revealAt.has(String(m.id)));
  if (!extra?.length) return server;
  const ids = new Set(server.map(m => String(m.id)));
  let out = server;
  for (const m of extra) if (!ids.has(String(m.id)) && !revealAt.has(String(m.id))) out = placeMessage(out, m as unknown as T);
  return out;
}

/** Listen to several topics at once (the Chats list: one per open chat). */
export function useLiveTopics(topics: string[], handler: (topic: string, event: string, payload: any) => void) {
  const h = useRef(handler);
  useEffect(() => { h.current = handler; });
  const key = topics.join(',');
  useEffect(() => {
    if (!key) return;
    const offs = key.split(',').map(topic => listen(topic,
      new Proxy({} as Handlers, { get: (_, ev: string) => (p: unknown) => h.current(topic, ev, p) })));
    return () => offs.forEach(off => off());
  }, [key]);
}
