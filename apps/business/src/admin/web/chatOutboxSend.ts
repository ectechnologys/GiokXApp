// How the outbox (./chatOutbox) sends each kind of the office's chat
// messages when the chat it was written in isn't on screen any more — the
// website's lib/chatOutboxSend.ts, office kinds only (the crew and customer
// kinds belong to their own apps). Each does what that chat's own send does,
// with the same id, so a message sent from here arrives like any other.
import { supabase, SUPABASE_URL, SUPABASE_ANON_KEY } from '../supabase'
import { listText } from './chatPreview'
import { isStreamReply, readEarlyJson } from './earlyReply'
import { chatStampNow } from './serverClock'
import { teamChatCall, teamChatSendFile, type TeamCaller } from './teamChat'
import { NOT_NOW, startOutbox, type OutboxFile, type OutboxKind, type OutboxSender, type OutboxEntry } from './chatOutbox'

const isImage = (f: OutboxFile | null) => !!f && (f.type || '').startsWith('image/')
const fileLabel = (f: OutboxFile) => ((f.type || '').startsWith('audio/') ? '🎤 Voice message' : (f.name || '📎 Attachment'))

async function office(): Promise<void> {
  const { data } = await supabase.auth.getSession()
  if (!data.session) throw new Error(NOT_NOW)
}

async function upload(e: OutboxEntry, folder: string, file: OutboxFile): Promise<string> {
  const safe = (file.name || 'file').replace(/[^\w.\-]+/g, '_').slice(-60)
  const path = `${e.tenantId}/${folder}/chat/${Date.now()}-${e.id.slice(0, 8)}${isImage(file) ? '.jpg' : `-${safe}`}`
  const body = await (await fetch(file.uri)).arrayBuffer()
  const { error } = await supabase.storage.from('booking-photos')
    .upload(path, body, { contentType: file.type || 'image/jpeg', cacheControl: '3600', upsert: false })
  if (error) throw error
  return supabase.storage.from('booking-photos').getPublicUrl(path).data.publicUrl
}

async function invokeError(error: unknown, data: unknown): Promise<string | null> {
  if (!error) return (data as { error?: string })?.error ?? null
  try {
    const j = await (error as { context?: Response })?.context?.clone?.().json?.()
    if (j?.error) return String(j.error)
  } catch { /* not JSON */ }
  return String((error as { message?: string })?.message ?? error)
}

function echo(messages: Array<{ topic: string; event: string; payload: unknown }>) {
  void fetch(`${SUPABASE_URL}/realtime/v1/api/broadcast`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${SUPABASE_ANON_KEY}` },
    body: JSON.stringify({ messages: messages.map(m => ({ ...m, private: false })) }),
  }).catch(() => {})
}

const MSG_COLS = 'id, sender_type, sender_id, sender_role, sender_name, body, image_url, file_url, file_name, file_mime, created_at, reply_to_id'

const wa: OutboxSender = async (e, file) => {
  await office()
  let media: Record<string, unknown> = {}
  if (file) media = { media_url: await upload(e, e.threadId!, file), media_mime: file.type || 'application/octet-stream', media_name: file.name || 'file' }
  else if (e.photoUrl) media = { media_url: e.photoUrl, media_mime: 'image/jpeg', media_name: e.photoUrl.split('/').pop()?.split('?')[0] || 'photo.jpg' }
  const { data: raw, error } = await supabase.functions.invoke('whatsapp-send', {
    body: {
      thread_id: e.threadId, body: e.body, admin_label: e.adminLabel || 'Support', client_id: e.id, early: 1,
      ...(e.replyToId ? { reply_to_id: e.replyToId } : {}), ...media,
    },
  })
  const data = isStreamReply(raw) ? await readEarlyJson(raw) : raw
  const err = await invokeError(error, data)
  if (err) throw new Error(err)
  return (data as { message?: unknown })?.message
}

const web: OutboxSender = async (e, file) => {
  await office()
  const media: Record<string, unknown> = file
    ? (isImage(file) ? { image_url: await upload(e, e.threadId!, file) }
      : { file_url: await upload(e, e.threadId!, file), file_name: file.name || 'file', file_mime: file.type || null })
    : e.photoUrl ? { image_url: e.photoUrl } : {}
  const body = file && !isImage(file) ? fileLabel(file) : e.body
  const { data: row, error } = await supabase.from('chat_messages').insert({
    id: e.id, tenant_id: e.tenantId, thread_id: e.threadId, appointment_id: null,
    sender_type: 'admin', sender_name: e.adminLabel || 'Support', body,
    ...media, ...(e.replyToId ? { reply_to_id: e.replyToId } : {}),
  }).select(MSG_COLS).single()
  if (error?.code === '23505') return undefined
  if (error || !row) throw error ?? new Error('Send failed')
  echo([{ topic: `tenant-${e.tenantId}-support-${e.threadId}`, event: 'message', payload: row }])
  void supabase.from('support_threads').update({ last_message_at: (row as any).created_at }).eq('id', e.threadId!)
  void supabase.functions.invoke('push-send', {
    body: { tenantId: e.tenantId, threadId: e.threadId, title: `New message from ${e.adminLabel || 'Support'}`,
      preview: file ? (isImage(file) ? '📷 Photo' : fileLabel(file)) : e.photoUrl ? '📷 Photo' : e.body },
  }).catch(() => {})
  return row
}

const bookingAdmin: OutboxSender = async (e, file) => {
  await office()
  const apt = e.appointmentId!
  const media: Record<string, unknown> = file
    ? (isImage(file) ? { image_url: await upload(e, apt, file) }
      : { file_url: await upload(e, apt, file), file_name: file.name || 'file', file_mime: file.type || null })
    : e.photoUrl ? { image_url: e.photoUrl } : {}
  const body = file && !isImage(file) ? fileLabel(file) : e.body
  const createdAt = chatStampNow(`chat:${apt}`)
  const { data: row, error } = await supabase.from('chat_messages').insert({
    id: e.id, tenant_id: e.tenantId, appointment_id: apt, sender_type: 'admin',
    sender_name: e.adminLabel || 'Support', created_at: createdAt, body,
    ...media, ...(e.replyToId ? { reply_to_id: e.replyToId } : {}),
  }).select(MSG_COLS).single()
  if (error?.code === '23505') return undefined
  if (error || !row) throw error ?? new Error('Send failed')
  const r = row as any
  const notify = { id: r.id, appointmentId: apt, sender_type: 'admin', sender_id: null, created_at: r.created_at, preview: { text: listText(r).slice(0, 160), name: String(r.sender_name ?? '') } }
  echo([
    { topic: `tenant-${e.tenantId}-chat-${apt}`, event: 'message', payload: row },
    { topic: `tenant-${e.tenantId}-appointments`, event: 'chat_message', payload: notify },
    { topic: `tenant-${e.tenantId}-assignments`, event: 'chat_message', payload: notify },
  ])
  try {
    const token = (await supabase.auth.getSession()).data.session?.access_token
    const label = e.adminLabel || 'Support'
    void fetch(`${SUPABASE_URL}/functions/v1/push-send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${token ?? SUPABASE_ANON_KEY}` },
      body: JSON.stringify({
        tenantId: e.tenantId, appointmentId: apt, title: `New message from ${label}`,
        preview: file ? (isImage(file) ? '📷 Photo' : fileLabel(file)) : e.photoUrl ? '📷 Photo' : e.body,
        ...(e.mentions?.length ? { mentions: e.mentions, mentionTitle: `${label} mentioned you` } : {}),
      }),
    }).catch(() => {})
  } catch { /* the message is stored; the notification is a bonus */ }
  return row
}

const team: OutboxSender = async (e, file) => {
  await office()
  const caller: TeamCaller = { side: 'admin', tenantId: e.tenantId!, adminLabel: e.adminLabel || 'Office' }
  const sentAt = chatStampNow(`team:${e.threadKey}`)
  if (file) return (await teamChatSendFile(caller, e.threadKey!, file, e.replyToId, e.id, sentAt)).message
  const r = await teamChatCall<{ message: unknown }>(caller, {
    action: 'send', early: 1, thread_key: e.threadKey, body: e.body, message_id: e.id, sent_at: sentAt,
    ...(e.replyToId ? { reply_to_id: e.replyToId } : {}),
    ...(e.mentions?.length ? { mentions: e.mentions } : {}),
  })
  return r.message
}

export const outboxSenders: Record<OutboxKind, OutboxSender> = { wa, web, 'booking-admin': bookingAdmin, team }

/** Start the admin outbox's sender (safe to call from every chat screen). */
export function startAdminOutbox() { startOutbox(outboxSenders) }
