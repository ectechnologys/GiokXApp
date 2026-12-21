// Ported from the website's lib/adminChatInbox.ts (Chats page). The read
// times the web keeps in localStorage are kept in the app's own folder.
// Shared state + helpers for the admin "Live chats" inbox sidebar.
//
// Unread is tracked in a tiny external store so the ONE realtime handler that
// already runs on the admin (useRealtimeBookings, tenant-*-appointments) can
// flag incoming messages without the inbox opening a second subscription on the
// same topic (which would conflict). The inbox subscribes to this store instead.
import { useSyncExternalStore } from 'react'
import { supabase } from '../supabase'
import { readCache, writeCache } from '@/lib/cache'

const unread = new Set<string>()
const listeners = new Set<() => void>()
let snapshot: string[] = []
function emit() { snapshot = [...unread]; listeners.forEach(l => l()) }

// Read state for booking chats is shared like the enquiries' (below): the
// newest message time an admin has read, per booking, kept in this browser AND
// on the server (admin_chat_reads, written through mark_admin_chat_read, which
// only moves it forward). The dots used to live in memory only, so a chat read
// on the phone stayed dotted on the laptop, and a refresh lost every dot.
const BK_READ_KEY = 'admin-booking-chat-reads'
// The browser's localStorage: a copy in memory, saved in the app's own folder.
const stored = new Map<string, Record<string, number>>()
function readStore(key: string): Record<string, number> {
  let m = stored.get(key)
  if (!m) { m = readCache<Record<string, number>>(`admin-${key}`) ?? {}; stored.set(key, m) }
  return m
}
function saveStore(key: string, m: Record<string, number>) { stored.set(key, m); writeCache(`admin-${key}`, m) }
function getBookingReads(): Record<string, number> {
  return { ...readStore(BK_READ_KEY) }
}
function rememberBookingRead(id: string, ms: number) {
  if (!id || !(ms > 0)) return
  try {
    // Already known (the usual case on every sweep): no copy, no save.
    if ((readStore(BK_READ_KEY)[id] ?? 0) >= ms) return
    const m = getBookingReads()
    m[id] = ms
    // Bounded: only the most recent few hundred bookings matter.
    const keys = Object.keys(m)
    if (keys.length > 600) for (const k of keys.sort((a, b) => m[a] - m[b]).slice(0, keys.length - 500)) delete m[k]
    saveStore(BK_READ_KEY, m)
  } catch { /* private mode / quota */ }
}
/** True when this booking chat has a message NEWER than what was last read. */
export function bookingChatUnread(id: string, latestMs: number): boolean {
  return latestMs > (readStore(BK_READ_KEY)[id] ?? 0)
}
// When each dot went up, so a sweep that began before a live message arrived
// can't take that message's dot down again.
const bkDotSetAt = new Map<string, number>()

/** Called by the admin realtime handler when a non-admin chat message arrives. */
export function markAdminChatUnread(appointmentId: string) {
  if (appointmentId && !unread.has(appointmentId)) { unread.add(appointmentId); bkDotSetAt.set(appointmentId, Date.now()); emit() }
}
/** Called when the admin opens (or is reading) a booking's chat: clears the
 *  dot here and records the read for every other device and admin. */
export function markAdminChatRead(appointmentId: string, upToMs?: number) {
  if (!appointmentId) return
  const ms = upToMs ?? Date.now()
  rememberBookingRead(appointmentId, ms)
  if (unread.delete(appointmentId)) emit()
  void supabase.rpc('mark_admin_chat_read', { p_appointment_id: appointmentId, p_read_at: new Date(ms).toISOString() })
    .then(() => {}, () => {})
}
/**
 * Fold in what the server says (other devices, other admins) and put the dots
 * where they belong. `latest` is each booking's newest NON-office message;
 * `officeAt` its newest office message — answering a chat means it was read.
 * `since` is when the sweep that fetched these began.
 */
export function syncBookingReads(
  rows: Array<{ appointment_id: string; read_at: string | null }>,
  latest: Map<string, number>,
  officeAt: Map<string, number>,
  since: number,
  /** False when the server's read times couldn't be read: dots are then only
   *  taken down, never put up — an empty answer would otherwise light up
   *  every recent conversation. */
  serverOk = true,
) {
  for (const r of rows) {
    const ms = r.read_at ? Date.parse(r.read_at) : 0
    if (ms) rememberBookingRead(String(r.appointment_id), ms)
  }
  for (const [id, ms] of officeAt) rememberBookingRead(id, ms)
  let changed = false
  for (const id of [...unread]) {
    const l = latest.get(id)
    if (l != null && bookingChatUnread(id, l)) continue
    if ((bkDotSetAt.get(id) ?? 0) >= since) continue
    // No stored message from the customer or crew behind the dot at all: it
    // was raised by a signal for a message that was never kept (a send the
    // server refused) or that this check can't see. Given a minute for a
    // message announced ahead of being stored, then it goes — a dot nothing
    // can clear is the one that "stays unread however often I read it".
    if (l == null && (bkDotSetAt.get(id) ?? 0) > since - 60_000) continue
    unread.delete(id); changed = true
  }
  for (const [id, l] of latest) {
    if (!serverOk) break
    if (unread.has(id) || !bookingChatUnread(id, l)) continue
    unread.add(id); bkDotSetAt.set(id, Date.now()); changed = true
  }
  if (changed) emit()
}
export function useAdminChatUnread(): string[] {
  return useSyncExternalStore(
    (l) => { listeners.add(l); return () => { listeners.delete(l) } },
    () => snapshot,
    () => snapshot,
  )
}

// ── Customer enquiries (support threads) ──────────────────────────────────────
// Kept in their OWN set: the booking set above doubles as the inbox's list of
// conversations, and a thread id dropped in there would be drawn as a booking.
const supportUnread = new Set<string>()
const supportListeners = new Set<() => void>()
let supportSnapshot: string[] = []
function emitSupport() { supportSnapshot = [...supportUnread]; supportListeners.forEach(l => l()) }

// Read state persists in localStorage — the newest message time the admin has
// SEEN per thread — so unread survives a page refresh, which the in-memory set
// above did not.
const SUP_READ_KEY = 'admin-support-reads'
function getSupportReads(): Record<string, number> {
  return { ...readStore(SUP_READ_KEY) }
}
/** True when this thread has a message NEWER than what the admin last read. */
export function supportThreadUnread(threadId: string, latestMs: number): boolean {
  return latestMs > (readStore(SUP_READ_KEY)[threadId] ?? 0)
}

// When each dot went up, so a sweep that started BEFORE a live message
// arrived can't take that message's dot down again.
const dotSetAt = new Map<string, number>()
export function markSupportUnread(threadId: string) {
  if (threadId && !supportUnread.has(threadId)) { supportUnread.add(threadId); dotSetAt.set(threadId, Date.now()); emitSupport() }
}
function rememberRead(threadId: string, ms: number) {
  try {
    if ((readStore(SUP_READ_KEY)[threadId] ?? 0) >= ms) return
    const m = getSupportReads()
    m[threadId] = ms
    saveStore(SUP_READ_KEY, m)
  } catch { /* private mode / quota */ }
}
/** Clear the dot AND persist that everything up to `upToMs` (default: now) has
 *  been read, so a later refresh doesn't resurrect it.
 *
 *  Persisted twice: in this browser, and on the thread itself
 *  (support_threads.admin_read_at) so the admin's OTHER devices, and the other
 *  admins, see it read too. localStorage alone left a chat read on the phone
 *  still dotted on the laptop. The server value only ever moves forward.
 *  `local` skips the server write where the server already did it (our own
 *  replies: whatsapp-send and the webhook's echo set it). */
export function markSupportRead(threadId: string, upToMs?: number, opts?: { local?: boolean }) {
  const ms = upToMs ?? Date.now()
  rememberRead(threadId, ms)
  if (supportUnread.delete(threadId)) emitSupport()
  if (!opts?.local && threadId) {
    const iso = new Date(ms).toISOString()
    void supabase.from('support_threads').update({ admin_read_at: iso })
      .eq('id', threadId).or(`admin_read_at.is.null,admin_read_at.lt."${iso}"`)
      .then(() => {}, () => {})
  }
}
/** Fold read times from the server (other devices, other admins) into this
 *  browser's, then take down any dot they cover. `latest` is each thread's
 *  newest customer message; `since` is when the sweep that fetched it began. */
export function applyServerReads(
  rows: Array<{ id: string; admin_read_at: string | null }>,
  latest: Map<string, number>,
  since: number,
) {
  for (const r of rows) {
    const ms = r.admin_read_at ? Date.parse(r.admin_read_at) : 0
    if (ms) rememberRead(String(r.id), ms)
  }
  let changed = false
  for (const [tid, latestMs] of latest) {
    if (!supportUnread.has(tid) || supportThreadUnread(tid, latestMs)) continue
    if ((dotSetAt.get(tid) ?? 0) >= since) continue
    supportUnread.delete(tid); changed = true
  }
  if (changed) emitSupport()
}
/** Drop dots for threads that are not on the inbox list any more — hidden
 *  (WhatsApp unlinked), cleared, past the list's limit, or deleted. A dot the
 *  admin cannot click is a count that never goes down. */
export function pruneSupportUnread(keep: Set<string>) {
  let changed = false
  for (const id of [...supportUnread]) {
    if (!keep.has(id)) { supportUnread.delete(id); changed = true }
  }
  if (changed) emitSupport()
}
/** Seed the in-memory dots from what's persisted as unread — called on load so
 *  a refresh shows the dot for anything the admin hasn't read yet. */
export function seedSupportUnread(entries: Array<{ threadId: string; latestMs: number }>) {
  let changed = false
  for (const e of entries) {
    if (e.threadId && supportThreadUnread(e.threadId, e.latestMs) && !supportUnread.has(e.threadId)) {
      supportUnread.add(e.threadId); dotSetAt.set(e.threadId, Date.now()); changed = true
    }
  }
  if (changed) emitSupport()
}
export function useSupportUnread(): string[] {
  return useSyncExternalStore(
    (l) => { supportListeners.add(l); return () => { supportListeners.delete(l) } },
    () => supportSnapshot,
    () => supportSnapshot,
  )
}

// ── Client copy of the server chat-open rule (supabase/functions/_shared/chat.ts
// is Deno-only, so we mirror the ~12 pure lines). Open ⇔ chat enabled AND the
// allowed-role assignments are actively engaged. ───────────────────────────────
export type ChatMode = 'team' | 'driver' | 'both'
export type CloseMode = 'on_complete' | 'after_end_3h' | 'end_of_day'
function allowedRolesFor(mode: ChatMode): string[] {
  return mode === 'both' ? ['cleaner', 'driver'] : mode === 'driver' ? ['driver'] : ['cleaner']
}
const ACTIVE = new Set(['arrived', 'in_progress'])
// Two mutually-exclusive modes, mirroring the server:
//   • STATUS mode (timeMode=false): open only when the crew engages.
//   • TIME mode (timeMode=true): open strictly by the pre-booking window
//     (`timeOpen`) for a staffed, unfinished booking — taps don't open it.
export function computeChatOpen(mode: ChatMode, enabled: boolean, rows: { job_status: string; role: string }[], timeOpen = false, timeMode = false, closeMode: CloseMode = 'on_complete', pastClose = false): boolean {
  if (!enabled) return false
  const roles = allowedRolesFor(mode)
  const allowed = rows.filter(r => roles.includes(r.role))
  if (allowed.length === 0) return false
  const cleaners = allowed.filter(r => r.role === 'cleaner')
  const timeClose = closeMode === 'after_end_3h' || closeMode === 'end_of_day'
  if (timeMode) {
    if (timeClose) return timeOpen && !pastClose
    const finished = cleaners.length > 0
      ? cleaners.every(r => r.job_status === 'done')
      : allowed.every(r => r.job_status === 'done')
    return timeOpen && !finished
  }
  const engaged = allowed.some(r => r.job_status !== 'pending')
  if (timeClose) return engaged && !pastClose
  if (cleaners.length > 0) return engaged && !cleaners.every(r => r.job_status === 'done')
  return allowed.some(r => ACTIVE.has(r.job_status))
}

// Client mirror of the server's loadChatTiming — computed from the booking
// schedule in the admin's local tz (which runs in the tenant's timezone). Returns
// { timeOpen, pastClose } for the given close mode.
export function chatCloseTiming(
  bookingDate?: string | null, startTime?: string | null, durationMin?: number | null,
  openBeforeMin = 0, closeMode: CloseMode = 'on_complete', nowMs = Date.now(),
): { timeOpen: boolean; pastClose: boolean } {
  const timeClose = closeMode === 'after_end_3h' || closeMode === 'end_of_day'
  if ((!(openBeforeMin > 0) && !timeClose) || !bookingDate) return { timeOpen: false, pastClose: false }
  const start = new Date(`${bookingDate}T${String(startTime || '00:00').slice(0, 5)}:00`).getTime()
  if (!isFinite(start)) return { timeOpen: false, pastClose: false }
  // Same fallback as the server (appointments.duration_minutes, default 4h).
  const endMs = start + (Number(durationMin) || 240) * 60_000
  let closeAt = endMs
  if (closeMode === 'after_end_3h') closeAt = endMs + 3 * 3_600_000
  else if (closeMode === 'end_of_day') {
    const d = new Date(`${bookingDate}T00:00:00`); d.setDate(d.getDate() + 1); closeAt = d.getTime()
  }
  const upper = timeClose && isFinite(closeAt) ? closeAt : endMs
  return {
    timeOpen: nowMs >= start - openBeforeMin * 60_000 && nowMs <= upper,
    pastClose: timeClose && isFinite(closeAt) ? nowMs >= closeAt : false,
  }
}

// Is NOW inside the "open N min before start → +8h" window for a booking? The
// admin's browser runs in the tenant's timezone, so a local wall-clock compare
// is accurate. openBeforeMin<=0 (feature off) → always false.
export function chatTimeOpen(bookingDate?: string | null, startTime?: string | null, openBeforeMin = 0, nowMs = Date.now()): boolean {
  if (!(openBeforeMin > 0) || !bookingDate) return false
  const t = new Date(`${bookingDate}T${String(startTime || '00:00').slice(0, 5)}:00`).getTime()
  if (!isFinite(t)) return false
  return nowMs >= t - openBeforeMin * 60_000 && nowMs <= t + 8 * 3_600_000
}
