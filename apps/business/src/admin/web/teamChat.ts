// Ported from the website's lib/teamChat.ts (Chats page), on the admin's
// client. Files are the phone's picked files instead of browser File objects.
// Internal team chat — the client half of the team-chat edge function.
//
// Used by both the admin dashboard (Supabase session) and the staff app (staff
// PIN token). One `useTeamChat` per screen owns the conversation list, the
// reader's private live topic and the read marks; the open conversation
// (TeamChatThread) reads its messages from the same query cache, so a live
// message lands in the list and the open chat at once.
import { useCallback, useEffect, useMemo, useRef } from 'react'
import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { AppState } from 'react-native'
import { supabase, SUPABASE_URL, SUPABASE_ANON_KEY } from '../supabase'
import { subscribeBroadcast } from './liveChannel'
import { chimeThen } from './chatSound'
import { reconcileChat, upsertChatByTime } from './chatMerge'
import { isStreamReply, readEarlyJson } from './earlyReply'
import { applyEditedMessage } from './chatEdit'
import type { Mentionable } from '@/lib/mentions'
import { tell } from '../dialogs'

/** A picked photo or voice note on the phone (the web's File). */
export type PickedFile = { uri: string; name: string; type: string }

export interface TeamMember { id: string; name: string; role: string | null
  /** Their own profile photo (staff-avatar), or null: initials show. */
  avatar?: string | null }
export interface TeamThreadSummary {
  thread_key: string
  last_message_at: string
  last_preview: string | null
  last_sender_type: string | null
  last_sender_id: string | null
  last_sender_name: string | null
}
export interface TeamChatMessage {
  id: string
  thread_key: string
  sender_type: string
  sender_id: string | null
  sender_role: string | null
  sender_name: string
  body: string
  image_url: string | null
  file_url?: string | null
  file_name?: string | null
  file_mime?: string | null
  reply_to_id?: string | null
  created_at: string
  pending?: boolean
  failed?: string | null
  /** Who an unsent message @mentions, kept for its retry (never stored). */
  mentions?: string[]
}
/** An extra group an admin made. `member_ids` are the active members in it;
 *  the office is always in it as well. */
export interface TeamGroup {
  id: string; name: string; member_ids: string[]; created_at: string
  /** The team member who made it; null when the office made it. */
  created_by_member?: string | null
  /** false = a team member's group without the office (admins never see it). */
  include_office?: boolean
}
export interface TeamThreadsResponse {
  me: { side: 'admin' } | { side: 'staff'; id: string }
  members: TeamMember[]
  groups: TeamGroup[]
  /** How the office is shown: the business's name. */
  office_name?: string
  /** A team member's pinned chats, oldest pin first (synced across devices). */
  pins?: string[]
  /** Who is in the Team group: every active member an admin hasn't taken out. */
  team_group_members?: string[]
  threads: TeamThreadSummary[]
  reads: Record<string, string>
  topic: string
}

/** Who is talking to the function. */
export type TeamCaller =
  | { side: 'staff'; token: string; staffId: string }
  | { side: 'admin'; tenantId: string; adminLabel: string }

export const TEAM_GROUP_KEY = 'group'
export const groupKey = (groupId: string) => `grp:${groupId.toLowerCase()}`
export const officeKey = (staffId: string) => `office:${staffId.toLowerCase()}`
export function dmKey(a: string, b: string) {
  const x = a.toLowerCase(), y = b.toLowerCase()
  return x < y ? `dm:${x}:${y}` : `dm:${y}:${x}`
}

/** The list as the screens may rely on it: every array an array, `reads` an
 *  object. 2026-11-20 the staff app crashed on open ("reading 'some'") with a
 *  cached list that had no `threads`, and a crash there locks the whole staff
 *  app, so whatever is in the cache — a restored offline copy, an odd reply —
 *  goes through this before any screen reads it. */
export function normaliseTeamThreads(d: TeamThreadsResponse | null | undefined): TeamThreadsResponse | undefined {
  if (!d || typeof d !== 'object') return undefined
  const arr = <T,>(v: T[] | undefined | null): T[] => (Array.isArray(v) ? v : [])
  return {
    ...d,
    me: d.me && typeof d.me === 'object' ? d.me : { side: 'admin' },
    members: arr(d.members),
    groups: arr(d.groups),
    threads: arr(d.threads),
    reads: d.reads && typeof d.reads === 'object' ? d.reads : {},
    pins: Array.isArray(d.pins) ? d.pins : undefined,
    team_group_members: Array.isArray(d.team_group_members) ? d.team_group_members : undefined,
  }
}

/** Who can be @mentioned in a group conversation (the Team group or a made
 *  group), and the names that mean the reader. Private chats have nobody to
 *  mention: null. */
// `myName`: a team member's own name. The list the function returns to a
// team member leaves them out, so it cannot be looked up there — without
// it, a mention of the reader was drawn as plain text (2026-11-23).
export function teamMentionables(d: TeamThreadsResponse | undefined, caller: TeamCaller, threadKey: string, myName?: string): { list: Mentionable[]; me: string[] } | null {
  if (!d) return null
  let staffIn: string[]
  let officeIn = true
  if (threadKey === TEAM_GROUP_KEY) staffIn = d.team_group_members ?? d.members.map(m => m.id)
  else if (threadKey.startsWith('grp:')) {
    const g = d.groups.find(x => groupKey(x.id) === threadKey)
    if (!g) return null
    staffIn = g.member_ids
    officeIn = g.include_office !== false
  } else return null
  const office = d.office_name || 'Office'
  const myStaff = caller.side === 'staff' ? caller.staffId.toLowerCase() : null
  const list: Mentionable[] = []
  for (const id of staffIn) {
    if (id.toLowerCase() === myStaff) continue
    const m = d.members.find(x => x.id.toLowerCase() === id.toLowerCase())
    if (m?.name) list.push({ id: `staff:${m.id}`, name: m.name, sub: m.role === 'driver' ? 'Driver' : 'Team' })
  }
  list.sort((a, b) => a.name.localeCompare(b.name))
  if (officeIn && caller.side === 'staff') list.unshift({ id: 'office', name: office, sub: 'Office' })
  const me = caller.side === 'admin' ? [office] : [myName || d.members.find(x => x.id.toLowerCase() === myStaff)?.name || ''].filter(Boolean)
  return { list, me }
}

const callerId = (c: TeamCaller) => (c.side === 'admin' ? `admin:${c.tenantId}` : `staff:${c.staffId}`)
export const teamThreadsKey = (c: TeamCaller) => ['team-chat-threads', callerId(c)]
export const teamMsgsKey = (c: TeamCaller, threadKey: string) => ['team-chat-msgs', callerId(c), threadKey]

export const teamMoreKey = (c: TeamCaller, threadKey: string) => ['team-chat-more', callerId(c), threadKey]

/**
 * The newest page of one team conversation, merged into what is already held
 * (older pages kept). Used by the open chat and by the list's background
 * warm-up, so a chat with something new is up to date before it opens.
 */
export async function fetchTeamMsgs(qc: QueryClient, caller: TeamCaller, threadKey: string): Promise<TeamChatMessage[]> {
  const key = teamMsgsKey(caller, threadKey)
  const showKey = key.join(':')
  const r = await teamChatCall<{ messages: TeamChatMessage[]; more?: boolean }>(caller, { action: 'list', thread_key: threadKey })
  const fresh = r.messages ?? []
  qc.setQueryData(teamMoreKey(caller, threadKey), !!r.more)
  const prev = qc.getQueryData<TeamChatMessage[]>(key) ?? []
  if (!r.more || !fresh.length) return reconcileChat(showKey, prev, fresh, { byTime: true })
  const cut = Date.parse(String(fresh[0].created_at)) || 0
  const older = prev.filter(m => !m.pending && !m.failed && (Date.parse(String(m.created_at)) || 0) < cut)
  const olderIds = new Set(older.map(m => m.id))
  return [...older, ...reconcileChat(showKey, prev.filter(m => !olderIds.has(m.id)), fresh, { byTime: true })]
}

async function errorText(res: Response | undefined, fallback: string) {
  try { const j = await res?.json(); return j?.error || fallback } catch { return fallback }
}

/** One JSON call to team-chat. */
export async function teamChatCall<T>(caller: TeamCaller, body: Record<string, unknown>): Promise<T> {
  if (caller.side === 'staff') {
    const res = await fetch(`${SUPABASE_URL}/functions/v1/team-chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${caller.token}` },
      body: JSON.stringify(body),
    })
    const data = await readEarlyJson(res).catch(() => ({}))
    if (!res.ok || data?.error) {
      const e = new Error(data?.error || `Request failed (${res.status})`) as Error & { code?: string }
      e.code = data?.code
      throw e
    }
    return data as T
  }
  const { data: raw, error } = await supabase.functions.invoke('team-chat', {
    body: { ...body, tenant_id: caller.tenantId, admin_label: caller.adminLabel },
  })
  // An early reply comes back as the stream itself (lib/earlyReply).
  const data = isStreamReply(raw) ? await readEarlyJson(raw) : raw
  if (error) {
    const ctx = (error as { context?: Response }).context
    let code: string | undefined, msg = error.message
    try { const j = await ctx?.clone().json(); code = j?.code; msg = j?.error || msg } catch { /* keep message */ }
    const e = new Error(msg) as Error & { code?: string }
    e.code = code
    throw e
  }
  if ((data as { error?: string })?.error) throw new Error((data as { error: string }).error)
  return data as T
}

/** A photo, file or voice note. */
export async function teamChatSendFile(caller: TeamCaller, threadKey: string, file: PickedFile, replyToId?: string | null, messageId?: string, sentAt?: string): Promise<{ message: TeamChatMessage }> {
  const form = new FormData()
  form.append('action', 'send-file')
  form.append('thread_key', threadKey)
  form.append('file', { uri: file.uri, name: file.name, type: file.type } as any)
  if (replyToId) form.append('reply_to_id', replyToId)
  // Stored under the bubble's own id, so its live copy replaces it in place.
  if (messageId) form.append('message_id', messageId)
  if (sentAt) form.append('sent_at', sentAt)
  form.append('early', '1')   // reply as soon as it is stored (lib/earlyReply)
  if (caller.side === 'staff') {
    const res = await fetch(`${SUPABASE_URL}/functions/v1/team-chat`, {
      method: 'POST',
      headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${caller.token}` },
      body: form,
    })
    const data = await readEarlyJson(res).catch(() => ({}))
    if (!res.ok || data?.error) throw new Error(data?.error || `Send failed (${res.status})`)
    return data
  }
  form.append('tenant_id', caller.tenantId)
  form.append('admin_label', caller.adminLabel)
  const { data, error } = await supabase.functions.invoke('team-chat', { body: form })
  if (error) throw new Error(await errorText((error as { context?: Response }).context, error.message))
  return (isStreamReply(data) ? await readEarlyJson(data) : data) as { message: TeamChatMessage }
}

/** Create (no id) or edit a group. Admin only. */
export function saveTeamGroup(caller: TeamCaller, g: { id?: string | null; name: string; member_ids: string[]; include_office?: boolean }) {
  return teamChatCall<{ group: TeamGroup }>(caller, { action: 'group-save', group_id: g.id ?? '', name: g.name, member_ids: g.member_ids, include_office: g.include_office === true })
}
/** Set who is in the Team group (everyone else is taken out). Admin only. */
export function saveTeamGroupMembers(caller: TeamCaller, memberIds: string[]) {
  return teamChatCall<{ team_group_members: string[] }>(caller, { action: 'team-group-save', member_ids: memberIds })
}
/** Delete a group and every message in it. Admin only. */
export function deleteTeamGroup(caller: TeamCaller, id: string) {
  return teamChatCall<{ ok: boolean }>(caller, { action: 'group-delete', group_id: id })
}

/** Is this conversation's newest message unread for me? */
export function teamThreadUnread(me: TeamThreadsResponse['me'], t: TeamThreadSummary | undefined, readAt: string | undefined): boolean {
  if (!t) return false
  const mine = me.side === 'admin' ? t.last_sender_type === 'admin' : t.last_sender_id === me.id
  if (mine) return false
  return (Date.parse(t.last_message_at) || 0) > (Date.parse(readAt ?? '') || 0)
}

function previewOf(m: TeamChatMessage) {
  if (m.image_url && !m.body) return '📷 Photo'
  return m.body || '📎 Attachment'
}

/** A message was edited or deleted: swap it in the open chat, and in the
 *  list's last line when it was the last message. Never adds a bubble or
 *  counts as new. */
export function applyTeamEdit(qc: QueryClient, caller: TeamCaller, m: TeamChatMessage) {
  qc.setQueryData<TeamChatMessage[]>(teamMsgsKey(caller, m.thread_key), old => (old ? applyEditedMessage(old, m as any) : old))
  qc.setQueryData<TeamThreadsResponse>(teamThreadsKey(caller), old => {
    if (!old || !Array.isArray(old.threads)) return old
    const prev = old.threads.find(t => t.thread_key === m.thread_key)
    if (!prev || Date.parse(prev.last_message_at) !== Date.parse(m.created_at)) return old
    return { ...old, threads: old.threads.map(t => (t === prev ? { ...t, last_preview: previewOf(m) } : t)) }
  })
}

/** Put a message into the open-chat cache and the list summary. */
export function applyTeamMessage(qc: QueryClient, caller: TeamCaller, m: TeamChatMessage) {
  // By time, not by arrival: messages now save side by side, so their live
  // copies can land in any order (each carries the time it was typed).
  qc.setQueryData<TeamChatMessage[]>(teamMsgsKey(caller, m.thread_key), old => (old ? upsertChatByTime(old, m) : old))
  qc.setQueryData<TeamThreadsResponse>(teamThreadsKey(caller), old => {
    if (!old || !Array.isArray(old.threads)) return old
    const prev = old.threads.find(t => t.thread_key === m.thread_key)
    if (prev && (Date.parse(prev.last_message_at) || 0) > (Date.parse(m.created_at) || 0)) return old
    const next: TeamThreadSummary = {
      thread_key: m.thread_key, last_message_at: m.created_at, last_preview: previewOf(m),
      last_sender_type: m.sender_type, last_sender_id: m.sender_id, last_sender_name: m.sender_name,
    }
    return { ...old, threads: [...old.threads.filter(t => t.thread_key !== m.thread_key), next] }
  })
}

/**
 * The conversation list, live updates and read marks for one screen.
 * `openKey` is the conversation on screen: what arrives there is read at once.
 */
export function useTeamChat(caller: TeamCaller | null, opts: { enabled: boolean; openKey: string | null; chimeSide: 'admin' | 'staff' }) {
  const qc = useQueryClient()
  const on = !!caller && opts.enabled
  const q = useQuery<TeamThreadsResponse>({
    queryKey: caller ? teamThreadsKey(caller) : ['team-chat-threads', 'none'],
    queryFn: async () => {
      const r = await teamChatCall<TeamThreadsResponse>(caller!, { action: 'threads' })
      if (!r || !Array.isArray(r.threads)) throw new Error('Team chat list came back incomplete')
      return r
    },
    select: d => normaliseTeamThreads(d) as TeamThreadsResponse,
    enabled: on,
    staleTime: 20_000,
    // Backstop for a live message that never arrived (a dead socket).
    refetchInterval: 30_000,
    retry: (n, e) => (e as { code?: string })?.code !== 'team_disabled' && n < 2,
  })
  const data = q.data

  const openRef = useRef(opts.openKey)
  openRef.current = opts.openKey
  const callerRef = useRef(caller)
  callerRef.current = caller

  /** Mark read up to `at` (default now): on screen at once, then on the server. */
  const markRead = useCallback((threadKey: string, at?: string) => {
    const c = callerRef.current
    if (!c) return
    const iso = at ?? new Date().toISOString()
    let moved = false
    qc.setQueryData<TeamThreadsResponse>(teamThreadsKey(c), old => {
      if (!old) return old
      if ((Date.parse(old.reads?.[threadKey] ?? '') || 0) >= (Date.parse(iso) || 0)) return old
      moved = true
      return { ...old, reads: { ...old.reads, [threadKey]: iso } }
    })
    if (moved) void teamChatCall(c, { action: 'read', thread_key: threadKey, at: iso }).catch(() => {})
  }, [qc])

  // Live messages on this reader's private topic.
  const topic = data?.topic ?? null
  const me = data?.me
  const meRef = useRef(me)
  meRef.current = me
  useEffect(() => {
    if (!topic) return
    return subscribeBroadcast(topic, {
      message: (p: TeamChatMessage) => {
        const c = callerRef.current
        if (!p?.id || !p.thread_key || !c) return
        const m = meRef.current
        const mine = m?.side === 'admin' ? p.sender_type === 'admin' : p.sender_id === (m as { id?: string })?.id
        if (mine) { applyTeamMessage(qc, c, p); return }
        const here = openRef.current === p.thread_key && AppState.currentState === 'active'
        chimeThen(opts.chimeSide, `team-${p.id}`, here, () => {
          applyTeamMessage(qc, c, p)
          if (openRef.current === p.thread_key && AppState.currentState === 'active') markRead(p.thread_key, p.created_at)
        })
      },
      // A message edited or deleted (by anyone in it, or this person on
      // another device): swap it in place, no chime.
      edit: (p: TeamChatMessage) => {
        const c = callerRef.current
        if (p?.id && p.thread_key && c) applyTeamEdit(qc, c, p)
      },
      // Pins changed on another of this member's devices.
      pins: (p: { pins?: string[] }) => {
        const c = callerRef.current
        if (!c || !Array.isArray(p?.pins)) return
        qc.setQueryData<TeamThreadsResponse>(teamThreadsKey(c), old => (old ? { ...old, pins: p.pins!.map(String) } : old))
      },
      // A group was made, edited or deleted: reload the list.
      groups: () => {
        const c = callerRef.current
        if (c) void qc.invalidateQueries({ queryKey: teamThreadsKey(c) })
      },
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [topic, qc, markRead])

  const byKey = useMemo(() => new Map((data?.threads ?? []).map(t => [t.thread_key, t])), [data])
  const unread = useCallback((key: string) => !!data && teamThreadUnread(data.me, byKey.get(key), data.reads[key]), [data, byKey])
  const anyUnread = useMemo(() => !!data && data.threads.some(t => teamThreadUnread(data.me, t, data.reads[t.thread_key])), [data])
  const disabled = (q.error as { code?: string } | null)?.code === 'team_disabled'

  /** Is this conversation still one I can open? (A deleted group, or one I
   *  was taken out of, is not.) */
  const exists = useCallback((key: string) => {
    if (!data) return true
    // A member taken out of the Team group loses it.
    if (key === TEAM_GROUP_KEY) return data.me.side === 'admin' || !data.team_group_members || data.team_group_members.includes(data.me.id)
    if (!key.startsWith('grp:')) return true
    return (data.groups ?? []).some(g => groupKey(g.id) === key)
  }, [data])

  /** Save a team member's pins: on screen at once, then on the server, which
   *  passes them to their other devices. */
  const savePins = useCallback((next: string[]) => {
    const c = callerRef.current
    if (!c) return
    const prev = qc.getQueryData<TeamThreadsResponse>(teamThreadsKey(c))?.pins
    qc.setQueryData<TeamThreadsResponse>(teamThreadsKey(c), old => (old ? { ...old, pins: next } : old))
    void teamChatCall(c, { action: 'pins-save', pins: next }).catch(e => {
      qc.setQueryData<TeamThreadsResponse>(teamThreadsKey(c), old => (old ? { ...old, pins: prev ?? [] } : old))
      void tell(`Could not save the pin: ${(e as Error)?.message ?? e}`)
    })
  }, [qc])

  return { data, loading: q.isLoading, disabled, byKey, unread, anyUnread, markRead, exists, refetch: q.refetch, savePins }
}
