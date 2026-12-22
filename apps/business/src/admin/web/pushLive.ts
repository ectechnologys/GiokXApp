// A tapped admin notification carries the message it is about (`live` in its
// data: the LiveCopy list from the website's supabase/functions/_shared/push.ts).
// It is handed over before the chat opens, so the message is already there
// instead of appearing a second later when the chat's fetch lands.
import type { QueryClient } from '@tanstack/react-query'
import { upsertChatByTime } from './chatMerge'
import { injectLive } from './liveChannel'
import { teamMsgsKey, type TeamChatMessage } from './teamChat'
import { readSavedTeam, saveTeam } from './teamSaved'
import { heardFromPush } from '@/lib/sounds'

type LiveCopy = { topic?: string; event?: string; payload?: any }

export function applyPushLive(qc: QueryClient, tenantId: string, raw: unknown) {
  let list: LiveCopy[] = []
  try { list = typeof raw === 'string' ? JSON.parse(raw) : Array.isArray(raw) ? raw : [] } catch { return }
  if (!Array.isArray(list)) return
  for (const l of list) {
    if (!l?.topic || !l.event) continue
    const p = l.payload
    // Already sounded as the notification: no chime again when it's handed in.
    heardFromPush(String(p?.id ?? p?.message?.id ?? ''))
    // A team message: straight into that conversation (or its saved copy,
    // when the app was closed and the conversation isn't loaded yet). Marked
    // old, so the chat still fetches anything else it missed.
    if (l.event === 'message' && p?.id && p.thread_key && tenantId) {
      const key = teamMsgsKey({ side: 'admin', tenantId, adminLabel: 'Office' }, String(p.thread_key))
      const showKey = key.join(':')
      const base = qc.getQueryData<TeamChatMessage[]>(key) ?? readSavedTeam(showKey)
      if (base) {
        const next = upsertChatByTime(base, p as TeamChatMessage)
        qc.setQueryData(key, next, { updatedAt: 0 })
        saveTeam(showKey, next)
      }
    }
    // Everything else (and the team copy too, for the list and the chime)
    // as if it came over the socket.
    injectLive(l.topic, l.event, p)
  }
}
