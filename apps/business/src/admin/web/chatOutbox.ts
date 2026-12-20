// The chat outbox — the website's lib/chatOutbox.ts for the admin chats in the
// app. Every message on its way out is kept on this phone until the server
// has it: written here the moment Send is pressed, before any network. The
// chat's own send goes ahead as before; when it lands, the entry goes. When
// it fails for want of a connection, the entry waits — and the sender below
// sends it as soon as the connection is back (the app returning to the
// front, and every 15 s while anything waits), whatever screen is open.
//
// Changes from the web: entries are kept with lib/cache (the app's own
// folder) instead of localStorage, and a photo / file / voice note is a copy
// of the phone file in the app's documents folder instead of IndexedDB bytes.
import { AppState } from 'react-native'
import { Directory, File, Paths } from 'expo-file-system'
import { readCache, writeCache } from '@/lib/cache'
import { sendFailReason } from './chatMerge'

export type OutboxKind =
  | 'wa'             // office → WhatsApp customer (whatsapp-send)
  | 'web'            // office → website enquiry (support thread)
  | 'booking-admin'  // office in a booking chat
  | 'team'           // team chat (office side)

/** A phone file: where it is, what it is called, what it is. */
export type OutboxFile = { uri: string; name: string; type: string }

export interface OutboxEntry {
  id: string
  /** The conversation (the web's draftKey): where it is shown while waiting. */
  key: string
  kind: OutboxKind
  at: number
  touched: number
  state: 'sending' | 'waiting' | 'refused'
  reason?: string
  session: string
  tenantId?: string
  threadId?: string
  appointmentId?: string
  threadKey?: string
  adminLabel?: string
  teamSide?: 'admin' | 'staff'
  body: string
  replyToId?: string | null
  mentions?: string[]
  photoUrl?: string
  /** A photo or file from this phone; its copy is kept under `id`. */
  file?: { name: string; type: string; uri?: string } | null
  display: Record<string, unknown>
}

const STORE = 'admin-chat-outbox'
const MAX_AGE_MS = 24 * 60 * 60_000
const STALE_SENDING_MS = 60_000
const SESSION = Math.random().toString(36).slice(2)
const filesDir = new Directory(Paths.document, 'admin-chat-outbox')

// ─── storage ────────────────────────────────────────────────────────────────
let cache: Record<string, OutboxEntry> | null = null
function load(): Record<string, OutboxEntry> {
  if (cache) return cache
  const v = readCache<Record<string, OutboxEntry>>(STORE)
  cache = v && typeof v === 'object' ? v : {}
  const now = Date.now()
  for (const [id, e] of Object.entries(cache)) {
    if (!e || now - (e.at ?? 0) > MAX_AGE_MS) { delete cache[id]; fileDelete(e); continue }
    if (e.state === 'refused' && sendFailReason(e.reason ?? '') === 'no connection') { e.state = 'waiting'; delete e.reason }
  }
  return cache
}
function save() { writeCache(STORE, load()) }

function fileDelete(e: OutboxEntry | undefined) {
  if (!e?.file?.uri) return
  try { const f = new File(e.file.uri); if (f.exists) f.delete() } catch { /* already gone */ }
}
/** Keep a copy of the picked file: the picker's own copy can be cleared. */
async function fileKeep(id: string, file: OutboxFile): Promise<void> {
  try {
    if (!filesDir.exists) filesDir.create({ intermediates: true, idempotent: true })
    const ext = (file.name.match(/\.[a-z0-9]{1,6}$/i)?.[0] ?? '')
    const dest = new File(filesDir, `${id.replace(/[^a-z0-9-]/gi, '_')}${ext}`)
    if (dest.exists) dest.delete()
    await new File(file.uri).copy(dest)
    const e = load()[id]
    if (e?.file) { e.file.uri = dest.uri; save() } else if (!e) dest.delete()
  } catch {
    // Not copied: point at the original, which is usually still there.
    const e = load()[id]
    if (e?.file && !e.file.uri) { e.file.uri = file.uri; save() }
  }
}

// ─── events ─────────────────────────────────────────────────────────────────
export type OutboxEvent =
  | { type: 'change' }
  | { type: 'sent'; id: string; message?: unknown; byOutbox?: boolean }
  | { type: 'refused'; id: string; reason: string }
let listeners: Array<(e: OutboxEvent) => void> = []
function emit(e: OutboxEvent) { for (const f of listeners) { try { f(e) } catch { /* one bad listener */ } } }
export function onOutbox(fn: (e: OutboxEvent) => void): () => void {
  listeners.push(fn)
  return () => { listeners = listeners.filter(f => f !== fn) }
}

// ─── what the chats call ────────────────────────────────────────────────────
const inflight = new Set<string>()

export function queueSend(e: Omit<OutboxEntry, 'at' | 'touched' | 'state' | 'session' | 'file'> & { at?: number }, file?: OutboxFile | null): void {
  const c = load()
  const now = Date.now()
  const prior = c[e.id]
  c[e.id] = {
    ...e,
    at: prior?.at ?? e.at ?? now, touched: now, state: 'sending', session: SESSION,
    file: file ? { name: file.name || 'file', type: file.type || 'application/octet-stream', uri: prior?.file?.uri } : (prior?.file ?? null),
  }
  inflight.add(e.id)
  save()
  if (file && !prior?.file?.uri) void fileKeep(e.id, file)
  emit({ type: 'change' })
}

export function sendDone(id: string, message?: unknown, byOutbox = false): void {
  inflight.delete(id)
  const c = load()
  if (c[id]) { fileDelete(c[id]); delete c[id]; save() }
  emit({ type: 'sent', id, message, byOutbox })
}

export function sendFailed(id: string, err: unknown): void {
  inflight.delete(id)
  const c = load()
  const e = c[id]
  const reason = sendFailReason(err)
  if (e) {
    if (reason === 'no connection') { e.state = 'waiting'; delete e.reason }
    else { e.state = 'refused'; e.reason = reason }
    e.touched = Date.now()
    save()
  }
  if (reason === 'no connection') { emit({ type: 'change' }); schedule() }
  else emit({ type: 'refused', id, reason })
}

export function outboxFor(key: string | null | undefined): OutboxEntry[] {
  if (!key) return []
  return Object.values(load()).filter(e => e.key === key).sort((a, b) => a.at - b.at)
}
export function outboxHas(id: string): boolean { return !!load()[id] }
export function outboxSending(id: string): boolean {
  const e = load()[id]
  return !!e && (inflight.has(id) || running.has(id))
}
export function retryOutbox(id: string): void {
  const e = load()[id]
  if (!e) return
  e.state = 'waiting'; delete e.reason; e.touched = Date.now()
  save(); emit({ type: 'change' }); void flushOutbox()
}
export function removeOutbox(id: string): void {
  inflight.delete(id)
  const c = load()
  if (c[id]) { fileDelete(c[id]); delete c[id]; save() }
  emit({ type: 'change' })
}
/** The kept copy of a waiting photo or file. */
export function outboxFile(id: string): OutboxFile | null {
  const e = load()[id]
  if (!e?.file?.uri) return null
  try { if (!new File(e.file.uri).exists) return null } catch { return null }
  return { uri: e.file.uri, name: e.file.name, type: e.file.type }
}

// ─── the sender ─────────────────────────────────────────────────────────────
export const NOT_NOW = 'outbox:not-now'
export type OutboxSender = (e: OutboxEntry, file: OutboxFile | null) => Promise<unknown>
let senders: Partial<Record<OutboxKind, OutboxSender>> = {}
const running = new Set<string>()
let busy = false
let again = false

function due(e: OutboxEntry, now: number): boolean {
  if (e.state === 'refused' || inflight.has(e.id) || running.has(e.id)) return false
  if (e.state === 'waiting') return true
  return e.session !== SESSION && now - (e.touched ?? 0) > STALE_SENDING_MS
}

export async function flushOutbox(): Promise<void> {
  if (busy) { again = true; return }
  busy = true
  try {
    do {
      again = false
      const now = Date.now()
      const list = Object.values(load()).filter(e => due(e, now)).sort((a, b) => a.at - b.at)
      const blocked = new Set<string>(Object.values(load()).filter(x => inflight.has(x.id)).map(x => x.key))
      for (const e of list) {
        if (blocked.has(e.key)) continue
        const send = senders[e.kind]
        if (!send || !load()[e.id]) continue
        running.add(e.id)
        e.touched = Date.now(); e.session = SESSION; save()
        emit({ type: 'change' })
        try {
          const file = e.file ? outboxFile(e.id) : null
          if (e.file && !file) throw new Error('This photo is no longer on this device.')
          const message = await send(e, file)
          running.delete(e.id)
          sendDone(e.id, message, true)
        } catch (err) {
          running.delete(e.id)
          blocked.add(e.key)
          if (String((err as Error)?.message ?? err) === NOT_NOW) { emit({ type: 'change' }); continue }
          const reason = sendFailReason(err)
          if (reason === 'no connection') {
            const cur = load()[e.id]
            if (cur) { cur.state = 'waiting'; cur.touched = Date.now(); save() }
            emit({ type: 'change' })
            return
          }
          sendFailed(e.id, reason)
        }
      }
    } while (again)
  } finally { busy = false }
}

let soon: ReturnType<typeof setTimeout> | undefined
function schedule() {
  clearTimeout(soon)
  soon = setTimeout(() => { void flushOutbox() }, 3_000)
}

let started = false
/** Start the sender (once). It runs when the app comes back to the front,
 *  and every 15 s while anything waits. */
export function startOutbox(s: Partial<Record<OutboxKind, OutboxSender>>): void {
  senders = s
  if (started) return
  started = true
  const kick = () => {
    if (AppState.currentState !== 'active') return
    if (Object.values(load()).some(e => e.state !== 'refused')) void flushOutbox()
  }
  AppState.addEventListener('change', kick)
  setInterval(kick, 15_000)
  setTimeout(kick, 2_000)
}
