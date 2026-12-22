// Team chat for staff (web lib/teamChat.ts): the Team group, groups, the
// office and a private chat with each teammate, through the team-chat
// function. One list (threads) for the whole app, live on this person's own
// topic; each open conversation's messages beside it.
import { useEffect, useSyncExternalStore } from 'react';
import { filePart, postEarly, type ChatMessage } from '@/lib/chat';
import { placeMessage, editMessage, useLive } from '@/lib/live';
import type { Mentionable } from '@/lib/mentions';
import { isHidden, onReveal, playIncoming, whenShown, type LiveBanner } from '@/lib/sounds';
import { readCache, writeCache } from '@/lib/cache';

export interface TeamMember { id: string; name: string; role: string | null; avatar?: string | null }
export interface TeamThreadSummary {
  thread_key: string; last_message_at: string; last_preview: string | null
  last_sender_type: string | null; last_sender_id: string | null; last_sender_name: string | null
}
export interface TeamGroup { id: string; name: string; member_ids: string[]; created_at: string; created_by_member?: string | null; include_office?: boolean }
export interface TeamThreads {
  me: { side: 'admin' } | { side: 'staff'; id: string }
  members: TeamMember[]
  groups: TeamGroup[]
  office_name?: string
  pins?: string[]
  team_group_members?: string[]
  threads: TeamThreadSummary[]
  reads: Record<string, string>
  topic: string
}
export type TeamMessage = ChatMessage & { thread_key: string };

/** A team message's drop-down: the same title and text as its push
 *  (team-chat on the server). */
function teamBanner(m: TeamMessage): LiveBanner {
  const office = threads?.office_name || 'Office';
  const sender = (m.sender_type === 'admin' ? office : m.sender_name) || office;
  const key = m.thread_key;
  const group = key.startsWith('grp:') ? threads?.groups.find((g) => groupKey(g.id) === key)?.name ?? 'Group' : null;
  const title = key === TEAM_GROUP_KEY ? `${sender} · ${office} Team` : group ? `${sender} · ${group}` : sender;
  const body = m.image_url && !m.body ? '📷 Photo' : String(m.body || '📎 Attachment');
  return { title, body, url: `/chat/team?key=${encodeURIComponent(key)}` };
}

export const TEAM_GROUP_KEY = 'group';
export const groupKey = (id: string) => `grp:${id.toLowerCase()}`;
export const officeKey = (staffId: string) => `office:${staffId.toLowerCase()}`;
export function dmKey(a: string, b: string) {
  const x = a.toLowerCase(), y = b.toLowerCase();
  return x < y ? `dm:${x}:${y}` : `dm:${y}:${x}`;
}

const call = <T,>(token: string, body: Record<string, unknown>) => postEarly<T>(token, body, 'team-chat');

// ── store ──
// Until the server answers: the list and conversations saved last time.
let threads: TeamThreads | null = readCache<TeamThreads>('team-threads');
let error: { message: string; code?: string } | null = null;
const msgs = new Map<string, TeamMessage[]>();
const seenMsgs = new Map<string, string>();
const subs = new Set<() => void>();
let version = 0;
const changed = () => { version++; subs.forEach((f) => f()); };
onReveal(() => changed());
const subscribe = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };

const arr = <T,>(v: T[] | null | undefined): T[] => (Array.isArray(v) ? v : []);
let seenThreads = '';
export async function refreshThreads(token: string) {
  try {
    const r = await call<TeamThreads>(token, { action: 'threads' });
    if (!r || !Array.isArray(r.threads)) throw new Error('Team chat list came back incomplete');
    // Nothing new (the usual case for a check): don't redraw anything (a
    // redraw of the home underneath an open chat made the keyboard stutter).
    const text = JSON.stringify(r);
    if (text === seenThreads && !error) { void warmThreads(token); return; }
    seenThreads = text;
    threads = { ...r, members: arr(r.members), groups: arr(r.groups), threads: arr(r.threads), reads: r.reads && typeof r.reads === 'object' ? r.reads : {} };
    writeCache('team-threads', threads);
    error = null;
    void warmThreads(token);
  } catch (e) {
    error = { message: (e as Error).message, code: (e as { code?: string }).code };
  }
  changed();
}

// Every conversation with something newer than this phone has is fetched in
// the background (two at a time, newest first), so opening any of them
// shows its messages at once.
let warming = false;
async function warmThreads(token: string) {
  if (warming || !threads) return;
  warming = true;
  try {
    const stale = [...threads.threads]
      .sort((a, b) => (Date.parse(b.last_message_at) || 0) - (Date.parse(a.last_message_at) || 0))
      .slice(0, 40)
      .filter((th) => {
        const have = savedMessages(th.thread_key)?.filter((m) => !m.pending && !m.failed).at(-1);
        return !have || (Date.parse(have.created_at) || 0) < (Date.parse(th.last_message_at) || 0);
      })
      .map((th) => th.thread_key);
    const next = async (): Promise<void> => {
      const key = stale.shift();
      if (!key) return;
      await refreshMessages(token, key);
      return next();
    };
    await Promise.all([next(), next()]);
  } finally {
    warming = false;
  }
}

export async function refreshMessages(token: string, key: string) {
  try {
    const r = await call<{ messages: TeamMessage[] }>(token, { action: 'list', thread_key: key });
    const server = arr(r.messages);
    // Nothing new (the usual case for a check): don't redraw anything.
    const text = JSON.stringify(server);
    const cur = msgs.get(key);
    if (text === seenMsgs.get(key) && cur && !cur.some((m) => m.pending || m.failed)) return;
    seenMsgs.set(key, text);
    const ids = new Set(server.map((m) => String(m.id)));
    // Keep what this phone is still sending (or failed to).
    const local = (msgs.get(key) ?? []).filter((m) => (m.pending || m.failed) && !ids.has(String(m.id)));
    let out = server;
    for (const m of local) out = placeMessage(out, m);
    msgs.set(key, out);
    writeCache(`team-${key}`, server);
    changed();
  } catch { /* the next check tries again */ }
}

const previewOf = (m: TeamMessage) => (m.image_url && !m.body ? '📷 Photo' : m.body || '📎 Attachment');

/** A message into its conversation and the list's last line. */
export function applyTeamMessage(m: TeamMessage) {
  if (!m?.id || !m.thread_key) return;
  const cur = savedMessages(m.thread_key);
  if (cur) msgs.set(m.thread_key, placeMessage(cur, m));
  if (threads && !m.pending && !m.failed) {
    const prev = threads.threads.find((t) => t.thread_key === m.thread_key);
    if (!prev || (Date.parse(prev.last_message_at) || 0) <= (Date.parse(m.created_at) || 0)) {
      const next: TeamThreadSummary = { thread_key: m.thread_key, last_message_at: m.created_at, last_preview: previewOf(m), last_sender_type: m.sender_type, last_sender_id: m.sender_id ?? null, last_sender_name: m.sender_name };
      threads = { ...threads, threads: [...threads.threads.filter((t) => t.thread_key !== m.thread_key), next] };
    }
  }
  changed();
}

function applyEdit(m: TeamMessage) {
  const cur = savedMessages(m.thread_key);
  if (cur) msgs.set(m.thread_key, editMessage(cur, m));
  changed();
}

export function markTeamRead(token: string, key: string, at?: string) {
  if (!threads) return;
  const iso = at ?? new Date().toISOString();
  if ((Date.parse(threads.reads[key] ?? '') || 0) >= (Date.parse(iso) || 0)) return;
  threads = { ...threads, reads: { ...threads.reads, [key]: iso } };
  changed();
  void call(token, { action: 'read', thread_key: key, at: iso }).catch(() => {});
}

export function savePins(token: string, next: string[]) {
  if (!threads) return;
  const prev = threads.pins ?? [];
  threads = { ...threads, pins: next };
  changed();
  void call(token, { action: 'pins-save', pins: next }).catch(() => { if (threads) { threads = { ...threads, pins: prev }; changed(); } });
}

export const saveGroup = (token: string, g: { id?: string | null; name: string; member_ids: string[]; include_office: boolean }) =>
  call<{ group: TeamGroup }>(token, { action: 'group-save', group_id: g.id ?? '', name: g.name, member_ids: g.member_ids, include_office: g.include_office });
export const deleteGroup = (token: string, id: string) => call<{ ok: boolean }>(token, { action: 'group-delete', group_id: id });

export const teamSend = (token: string, key: string, body: string, id: string, sentAt: string, replyToId?: string | null, mentions?: string[]) =>
  call<{ message: TeamMessage }>(token, {
    action: 'send', thread_key: key, body, message_id: id, sent_at: sentAt,
    ...(replyToId ? { reply_to_id: replyToId } : {}), ...(mentions?.length ? { mentions } : {}),
  });

/** Edit / delete my own message, or pin / unpin any; the change is applied here. */
export async function teamChange(token: string, key: string, action: 'edit' | 'delete' | 'pin' | 'unpin', messageId: string, body?: string, days?: 1 | 7 | 30) {
  const r = await call<{ message: TeamMessage }>(token, {
    action, thread_key: key, message_id: messageId, ...(body != null ? { body } : {}), ...(days ? { days } : {}),
  });
  if (r?.message) applyEdit({ ...r.message, thread_key: r.message.thread_key || key });
}

/** Who can be @mentioned in a group conversation (the Team group or a made
 *  group), and the names that mean me (web teamMentionables). Private
 *  chats have nobody to mention: null. */
export function teamMentionables(key: string, myId: string, myName: string): { list: Mentionable[]; me: string[] } | null {
  const d = threads;
  if (!d) return null;
  let staffIn: string[];
  let officeIn = true;
  if (key === TEAM_GROUP_KEY) staffIn = d.team_group_members ?? d.members.map((m) => m.id);
  else if (key.startsWith('grp:')) {
    const g = d.groups.find((x) => groupKey(x.id) === key);
    if (!g) return null;
    staffIn = g.member_ids;
    officeIn = g.include_office !== false;
  } else return null;
  const me = myId.toLowerCase();
  const list: Mentionable[] = [];
  for (const id of staffIn) {
    if (id.toLowerCase() === me) continue;
    const m = d.members.find((x) => x.id.toLowerCase() === id.toLowerCase());
    if (m?.name) list.push({ id: `staff:${m.id}`, name: m.name, sub: m.role === 'driver' ? 'Driver' : 'Team' });
  }
  list.sort((a, b) => a.name.localeCompare(b.name));
  if (officeIn) list.unshift({ id: 'office', name: d.office_name || 'Office', sub: 'Office' });
  return { list, me: [myName || d.members.find((x) => x.id.toLowerCase() === me)?.name || ''].filter(Boolean) };
}

export function teamSendFile(token: string, key: string, f: { uri: string; name: string }, id: string, sentAt: string, replyToId?: string | null) {
  const form = new FormData();
  form.append('action', 'send-file');
  form.append('thread_key', key);
  form.append('message_id', id);
  form.append('sent_at', sentAt);
  if (replyToId) form.append('reply_to_id', replyToId);
  form.append('file', filePart(f));
  return postEarly<{ message: TeamMessage }>(token, form, 'team-chat');
}

/** Is this conversation's newest message unread for me? */
export function teamUnread(key: string, myId: string) {
  const t = threads?.threads.find((x) => x.thread_key === key);
  if (!t || !threads) return false;
  if (String(t.last_sender_id ?? '').toLowerCase() === myId.toLowerCase()) return false;
  return (Date.parse(t.last_message_at) || 0) > (Date.parse(threads.reads[key] ?? '') || 0);
}

export function useTeamStore() {
  // The version goes INTO the result: with the React Compiler on, a result
  // built only from this file's own variables counted as never changing, so
  // screens kept their first copy (the staff Chats list stuck on an old line).
  const v = useSyncExternalStore(subscribe, () => version);
  return { threads, error, messagesOf: shownMessages, v };
}

/** What the screen shows: one waiting for its chime (lib/sounds) shows with it. */
function shownMessages(key: string): TeamMessage[] | null {
  const m = savedMessages(key);
  return m && m.some((x) => isHidden(String(x.id))) ? m.filter((x) => !isHidden(String(x.id))) : m;
}

/** A conversation's messages: this launch's, else the ones saved last time. */
function savedMessages(key: string): TeamMessage[] | null {
  let m = msgs.get(key);
  if (!m) {
    const saved = readCache<TeamMessage[]>(`team-${key}`);
    if (!saved) return null;
    m = saved;
    msgs.set(key, m);
  }
  return m;
}

/** The list, kept fresh while mounted: live on my topic, checked every 30 s. */
export function useKeepTeam(token: string | undefined, openKey: string | null, myId: string | undefined) {
  useEffect(() => {
    if (!token) return;
    const first = setTimeout(() => void refreshThreads(token), 0);
    const t = setInterval(() => void refreshThreads(token), 30_000);
    return () => { clearTimeout(first); clearInterval(t); };
  }, [token]);
  const topic = useSyncExternalStore(subscribe, () => threads?.topic ?? null);
  useLive(topic, {
    message: (m: TeamMessage) => {
      const mine = String(m?.sender_id ?? '').toLowerCase() === String(myId ?? '').toLowerCase();
      // Only a team member's id is checked: the office's messages are never mine.
      // (The sound first: a message waiting for its chime is kept off screen.)
      if (m?.id && m.thread_key && !(mine && m.sender_type === 'staff')) playIncoming(`t:${m.thread_key}`, String(m.id), false, teamBanner(m));
      // The thread and its line in the list show with the chime.
      whenShown(String(m?.id ?? ''), () => applyTeamMessage({ ...m, pending: false, failed: null }));
      if (!mine && token && openKey && m.thread_key === openKey) markTeamRead(token, openKey, m.created_at);
    },
    edit: (m: TeamMessage) => { if (m?.id && m.thread_key) applyEdit(m); },
    pins: (p: { pins?: string[] }) => { if (threads && Array.isArray(p?.pins)) { threads = { ...threads, pins: p.pins.map(String) }; changed(); } },
    groups: () => { if (token) void refreshThreads(token); },
    joined: () => { if (token) void refreshThreads(token); },
  });
}
