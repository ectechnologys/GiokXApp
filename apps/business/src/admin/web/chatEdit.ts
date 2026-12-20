// Ported verbatim from the website's lib/chatEdit.ts (Chats page), on the admin's client.
// Edit or delete your own chat message (customer, booking and office chats),
// through the chat-message-edit function. The Team chat has its own table and
// goes through team-chat instead (see teamChat.ts).
//
// Whoever is signed in is who it is: a staff or customer token is passed in;
// the office uses its Supabase session.
import { supabase, SUPABASE_URL, SUPABASE_ANON_KEY } from '../supabase'

const FN = `${SUPABASE_URL}/functions/v1/chat-message-edit`

export type EditedMessage = {
  id: string
  body?: string | null
  image_url?: string | null
  file_url?: string | null
  file_name?: string | null
  file_mime?: string | null
  edited_at?: string | null
  deleted_at?: string | null
  [k: string]: unknown
}

/**
 * `who` is a staff / customer token, or `{ tenantId }` for the office.
 * Resolves with the changed row; rejects with a message fit to show.
 */
export async function changeChatMessage(
  who: { token: string } | { tenantId: string },
  action: 'edit' | 'delete' | 'pin' | 'unpin',
  messageId: string,
  body?: string,
  days?: 1 | 7 | 30,
): Promise<EditedMessage> {
  let bearer: string
  let tenantId: string | undefined
  if ('token' in who) bearer = who.token
  else {
    const { data } = await supabase.auth.getSession()
    bearer = data.session?.access_token ?? ''
    tenantId = who.tenantId
  }
  const res = await fetch(FN, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${bearer}` },
    body: JSON.stringify({ action, message_id: messageId, ...(body != null ? { body } : {}), ...(days ? { days } : {}), ...(tenantId ? { tenant_id: tenantId } : {}) }),
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok || data?.error || !data?.message) throw new Error(data?.error || `Could not ${action} the message (${res.status}).`)
  return data.message as EditedMessage
}

/** Pin for `days`, or unpin (null). */
export const pinChatMessage = (who: { token: string } | { tenantId: string }, messageId: string, days: 1 | 7 | 30 | null) =>
  changeChatMessage(who, days ? 'pin' : 'unpin', messageId, undefined, days ?? undefined)

/**
 * Swap an edited / deleted message into a list — only if it is already there
 * (an edit never adds a bubble) and only forward (an older copy arriving late
 * must not undo a delete).
 */
export function applyEditedMessage<T extends { id: string }>(list: readonly T[] | undefined | null, msg: EditedMessage): T[] {
  const prev = list ?? []
  const at = prev.findIndex(x => String(x.id) === String(msg.id))
  if (at < 0) return prev as T[]
  const cur = prev[at] as T & { deleted_at?: string | null; edited_at?: string | null }
  if (cur.deleted_at && !msg.deleted_at) return prev as T[]
  if (!msg.deleted_at && cur.edited_at && msg.edited_at && cur.edited_at > msg.edited_at) return prev as T[]
  const next = prev.slice()
  next[at] = { ...cur, ...msg } as T
  return next
}

