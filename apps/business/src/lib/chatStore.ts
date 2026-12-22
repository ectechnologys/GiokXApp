// Every booking chat's messages, kept once for the Chats list and the open
// chat alike. Filled by a fetch (staff-chat list) and by the live topic;
// messages this phone is still sending sit beside the server's until it has
// them.
import { useCallback, useEffect, useSyncExternalStore } from 'react';
import { chatList, type ChatMessage, type ChatReply } from '@/lib/chat';
import { editMessage, placeMessage, useLiveTopics } from '@/lib/live';
import { isAuto, isMine, type Msg } from '@/components/chat/format';
import { bookingBanner, isHidden, onReveal, playIncoming } from '@/lib/sounds';
import { readCache, writeCache } from '@/lib/cache';

type Entry = { reply: ChatReply | null; error: string | null; outgoing: ChatMessage[]; live: ChatMessage[] };
const store = new Map<string, Entry>();
const seen = new Map<string, string>();
const subs = new Set<() => void>();
let version = 0;
const changed = () => { version++; subs.forEach((f) => f()); };
const subscribe = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };
onReveal(() => changed());
// A chat not loaded yet this launch starts from the copy saved last time.
const entry = (id: string) => {
  let e = store.get(id);
  if (!e) { e = { reply: readCache<ChatReply>(`chat-${id}`), error: null, outgoing: [], live: [] }; store.set(id, e); }
  return e;
};

export async function refreshChat(token: string, id: string) {
  try {
    const r = await chatList(token, id);
    const e = entry(id);
    // Nothing new (the usual case for a check): don't redraw anything.
    const text = JSON.stringify(r);
    if (text === seen.get(id) && !e.error && !e.outgoing.length && !e.live.length) return;
    seen.set(id, text);
    const ids = new Set(r.messages.map((m) => String(m.id)));
    e.reply = r;
    writeCache(`chat-${id}`, r);
    e.error = null;
    e.outgoing = e.outgoing.filter((m) => !ids.has(String(m.id)));
    e.live = e.live.filter((m) => !ids.has(String(m.id)));
  } catch (err) {
    entry(id).error = (err as Error).message;
  }
  changed();
}

/** This phone's own message: shown now, then updated as it sends. */
export function putOutgoing(id: string, m: ChatMessage) {
  const e = entry(id);
  e.outgoing = placeMessage(e.outgoing.filter((x) => x.id !== m.id), m);
  changed();
}

function onLive(id: string, event: string, m: ChatMessage) {
  if (!m?.id) return;
  const e = entry(id);
  if (event === 'message') {
    // Our own instant copy is already on screen as outgoing.
    if (e.outgoing.some((x) => x.id === m.id)) return;
    // Already on screen from the server list: not new, no sound.
    const known = e.live.some((x) => x.id === m.id) || !!e.reply?.messages.some((x) => x.id === m.id);
    if (!known && !isMine(m as Msg) && !isAuto(m)) playIncoming(`b:${id}`, String(m.id), false, bookingBanner(id, m.sender_name, String(m.body || '')));
    e.live = placeMessage(e.live, m);
  } else if (event === 'edit') {
    e.live = editMessage(e.live, m);
    if (e.reply) e.reply = { ...e.reply, messages: editMessage(e.reply.messages, m) };
  } else return;
  changed();
}

/** An edited / deleted / pinned message from the server, swapped in. */
export function applyBookingEdit(id: string, m: ChatMessage) {
  const e = entry(id);
  e.live = editMessage(e.live, m);
  e.outgoing = editMessage(e.outgoing, m);
  if (e.reply) e.reply = { ...e.reply, messages: editMessage(e.reply.messages, m) };
  changed();
}

/** Messages for a chat: the server's, plus live and outgoing ones it lacks. */
export function messagesOf(id: string): ChatMessage[] {
  const e = entry(id);
  let out = e.reply?.messages ?? [];
  const have = new Set(out.map((m) => String(m.id)));
  for (const m of [...e.live, ...e.outgoing]) if (!have.has(String(m.id))) { out = placeMessage(out, m); have.add(String(m.id)); }
  // One waiting for its chime (lib/sounds) shows with it.
  return out.some((m) => isHidden(String(m.id))) ? out.filter((m) => !isHidden(String(m.id))) : out;
}

export function useChatStore() {
  // The version goes INTO the result: with the React Compiler on, a result
  // built only from this file's own variables counted as never changing, so
  // screens kept their first copy (the staff Chats list stuck on an old line).
  const v = useSyncExternalStore(subscribe, () => version);
  return { get: (id: string) => entry(id), messagesOf, v };
}

/** Keep these chats fresh while mounted: live topics, a fetch on (re)join,
 *  and a timed check as a backstop. */
export function useKeepChats(token: string | undefined, tenantId: string | undefined, ids: string[], everyMs: number) {
  const key = ids.join(',');
  const refreshAll = useCallback(() => {
    if (!token || !key) return;
    for (const id of key.split(',')) void refreshChat(token, id);
  }, [token, key]);
  useEffect(() => {
    // A moment after a screen opens (its saved copy is already showing).
    const first = setTimeout(refreshAll, 450);
    const t = setInterval(refreshAll, everyMs);
    return () => { clearTimeout(first); clearInterval(t); };
  }, [refreshAll, everyMs]);
  const topics = tenantId ? ids.map((id) => `tenant-${tenantId}-chat-${id}`) : [];
  useLiveTopics(topics, (topic, event, payload) => {
    const id = topic.slice(`tenant-${tenantId}-chat-`.length);
    if (event === 'joined') { if (token) void refreshChat(token, id); return; }
    onLive(id, event, payload as ChatMessage);
  });
}
