// Ported verbatim from the website's lib/chatMerge.ts (Chats page).
/**
 * Merge a freshly fetched message list into what is already on screen, KEEPING
 * the on-screen order.
 *
 * Why this exists: a message delivered live carries the SENDER's clock in
 * `created_at`, while the stored row carries the server's. The two clocks
 * disagree, so adopting a fetched ordering wholesale reshuffled the
 * conversation every time it refreshed — the "flipping" the chats used to show.
 *
 * The rules, shared by the admin, staff and customer threads:
 *   • a message already shown keeps its position, refreshed from the stored row
 *   • optimistic local bubbles not stored yet are preserved (see isLocalBubble)
 *   • rows the server no longer has (a cleared chat) are dropped
 *   • genuinely new rows are appended in the order the server returned them
 */
/**
 * A bubble that exists only in this browser until the server confirms it.
 *
 * Checked by PREFIX, so every optimistic id in the app has to use one of these.
 * An id that uses neither is silently deleted by the next poll — that was the
 * WhatsApp admin send, whose `pending-` bubbles vanished mid-flight.
 */
/** How long a message may be on screen without the server having returned it
 *  before it counts as gone. Covers the live announcement arriving ahead of the
 *  stored row, plus a slow poll, and nothing longer. */
const UNSTORED_GRACE_MS = 60_000

/** A bubble that failed to send, or is being retried: only this device has it. */
function isUnsent(m: unknown): boolean {
  const x = m as { failed?: unknown; pending?: unknown }
  return !!(x?.failed || x?.pending)
}

export function isLocalBubble(id: unknown): boolean {
  const s = String(id)
  return s.startsWith('temp-') || s.startsWith('pending-')
}

export function mergeChatMessages<T extends { id: string }>(
  prev: readonly T[] | undefined | null,
  fresh: readonly T[],
): T[] {
  if (!prev?.length) return [...fresh]
  const byId = new Map(fresh.map(m => [m.id, m]))
  const merged = prev
    .filter(m => byId.has(m.id) || isLocalBubble(m.id) || isUnsent(m))
    .map(m => byId.get(m.id) ?? m)
  const shown = new Set(merged.map(m => m.id))
  for (const m of fresh) if (!shown.has(m.id)) merged.push(m)
  return merged
}

/**
 * Add (or refresh) ONE live message without moving anything.
 *
 * Replacing in place matters: dropping the old copy and re-appending pushed a
 * message that was already on screen to the bottom of the thread.
 */
/**
 * Message copies that came inside a push notification (deepLink.ts). They are
 * a snapshot from when the notification was sent, so they may ADD a message
 * the app doesn't have yet, but never overwrite one it has — that could be a
 * newer copy (an edit, a photo that has since been attached). Held by object
 * identity: once any merge has produced a new object, it is an ordinary
 * message again.
 */
const pushCopies = new WeakSet<object>()
export function markPushCopy(msg: unknown) { if (msg && typeof msg === 'object') pushCopies.add(msg) }
const isPushCopy = (msg: unknown) => !!msg && typeof msg === 'object' && pushCopies.has(msg)

export function upsertChatMessage<T extends { id: string }>(list: readonly T[] | undefined | null, msg: T): T[] {
  const prev = (list ?? []).filter(Boolean)
  if (!msg?.id) return prev as T[]
  const at = prev.findIndex(x => x.id === msg.id)
  if (at < 0) return [...prev, msg]
  if (isPushCopy(msg)) return prev as T[]
  const next = prev.slice()
  next[at] = msg
  return next
}

/**
 * upsertChatMessage, but a message not yet on screen goes in by its time
 * instead of at the end: walk back over the messages strictly NEWER than it
 * and slot it in front of them. Nothing already placed moves. For chats whose
 * messages save side by side (team chat), where live copies can arrive in a
 * different order than they were typed.
 */
export function upsertChatByTime<T extends { id: string; created_at?: string | null }>(list: readonly T[] | undefined | null, msg: T): T[] {
  const prev = (list ?? []).filter(Boolean)
  if (!msg?.id) return prev as T[]
  if (prev.some(x => x.id === msg.id)) return upsertChatMessage(prev, msg)
  const t = Date.parse(String(msg.created_at ?? '')) || 0
  let pos = prev.length
  while (pos > 0 && (Date.parse(String(prev[pos - 1]?.created_at ?? '')) || 0) > t) pos--
  if (pos === prev.length) return [...prev, msg]
  return [...prev.slice(0, pos), msg, ...prev.slice(pos)]
}

/**
 * Swap a "Sending…" placeholder for the stored row, where the placeholder
 * stands. If the live feed already put that row on screen (its broadcast can
 * land before the send call returns), that copy is dropped — otherwise the
 * message showed twice until the chat was reopened.
 */
export function settleSent<T extends { id: string }>(list: readonly T[] | undefined | null, tempId: string, msg: T): T[] {
  const prev = list ?? []
  if (!prev.some(x => x.id === tempId)) return upsertChatMessage(prev, msg)
  // The placeholder itself is never the "other copy": the WhatsApp sends now
  // store under the placeholder's own id (client_id), and dropping every
  // x.id === msg.id deleted the bubble outright — the photo vanished until a
  // poll re-added it at the bottom, below its own caption (2026-11-30).
  return prev.filter(x => x.id === tempId || x.id !== msg.id).map(x => (x.id === tempId ? msg : x))
}

/**
 * When this device first held each message that the server had not yet
 * returned — by THIS device's clock. The grace below used to read the
 * message's own `created_at`, which is the SENDER's clock: a phone running
 * slow made the other side drop its fresh messages as "30 seconds old" and
 * then show them again a moment later.
 */
const heldSince = new Map<string, number>()
function withinGrace(m: { id: string }, now: number): boolean {
  if (isLocalBubble(m.id)) return true
  // A message that failed to send (or is being retried) is this device's own
  // and only it has it: it stays, red, until it is sent or the chat is left.
  if (isUnsent(m)) return true
  let t = heldSince.get(m.id)
  if (t == null) { t = now; heldSince.set(m.id, t) }
  return now - t < UNSTORED_GRACE_MS
}

/**
 * Take the SERVER's order, keeping unsaved bubbles after their on-screen place.
 *
 * Used when a chat is OPENED (or refreshed while nobody is looking at it):
 * every stored row has one clock — the server's — so this is the one order
 * every side agrees on. A message announced live reaches us a moment before
 * its stored row, carrying a real id; it is kept, at the end, in the order it
 * arrived (each sender now sends one message at a time — see chatQueue — so
 * arrival order is typed order), until it is stored or the grace runs out.
 */
export function adoptChatOrder<T extends { id: string }>(
  prev: readonly T[] | undefined | null,
  fresh: readonly T[],
  now: number = Date.now(),
): T[] {
  const stored = new Set(fresh.map(m => m.id))
  // Refreshed from the stored row where we already had it, so nothing a live
  // copy carried (a fetched photo, a delivery tick) is thrown away.
  const byId = new Map((prev ?? []).map(m => [m.id, m]))
  const out = fresh.map(m => ({ ...byId.get(m.id), ...m, failed: undefined, pending: undefined }))
  for (const m of fresh) heldSince.delete(m.id)
  const pending = (prev ?? []).filter(m => !stored.has(m.id) && withinGrace(m, now))
  return [...out, ...pending] as T[]
}

/**
 * Refresh an OPEN chat without moving anything already on screen.
 *
 * Two people typing at the same moment is a race the screen cannot win: the
 * order each side saw is arrival order, the server's is save order, and they
 * differ by a network hop. Re-sorting an open chat to the server's order made
 * bubbles someone was reading jump — a two-way stress test (customer and crew
 * typing bursts together) showed it in most busy conversations. So, like
 * WhatsApp, an open chat only ever grows at the bottom: shown messages keep
 * their place (refreshed from the stored row), unsaved live ones are held for
 * the grace, and rows we never had are added at the end in server order. The
 * next time the chat is opened it takes the server's order (adoptChatOrder).
 */
export function keepChatOrder<T extends { id: string }>(
  prev: readonly T[] | undefined | null,
  fresh: readonly T[],
  now: number = Date.now(),
  byTime = false,
): T[] {
  const byId = new Map(fresh.map(m => [m.id, m]))
  const out: T[] = []
  for (const m of prev ?? []) {
    const s = byId.get(m.id)
    if (s) { heldSince.delete(m.id); out.push({ ...m, ...s, failed: undefined, pending: undefined }); continue }
    if (withinGrace(m, now)) out.push(m)
  }
  const shown = new Set(out.map(m => m.id))
  // byTime: a chat whose every message carries the server's clock from the
  // moment it was typed (team chat). A row this screen missed goes in at its
  // time, not at the bottom: the same person on two phones sent from one;
  // the other got everyone else's replies live (or from their notification)
  // but its own owner's only from this refresh, which appended them after
  // later replies (2026-11-28).
  let res = out
  for (const m of fresh) if (!shown.has(m.id)) res = byTime ? upsertChatByTime(res, m as T & { created_at?: string | null }) : [...res, m]
  return res
}

/** Chats on screen right now, and whether each has had its first refresh
 *  since it opened. */
const onScreen = new Map<string, { n: number; settled: boolean }>()

/** Mark a chat as on screen (call from the component showing it); returns
 *  the release. */
export function showingChat(key: string): () => void {
  let e = onScreen.get(key)
  if (!e) { e = { n: 0, settled: false }; onScreen.set(key, e) }
  e.n++
  const entry = e
  let done = false
  return () => {
    if (done) return
    done = true
    entry.n--
    if (entry.n <= 0 && onScreen.get(key) === entry) onScreen.delete(key)
  }
}

/**
 * The one rule every chat refresh uses: the server's order when the chat has
 * just opened or is not on screen; the screen's own order while someone is
 * reading it.
 */
export function reconcileChat<T extends { id: string }>(
  key: string,
  prev: readonly T[] | undefined | null,
  fresh: readonly T[],
  opts?: { byTime?: boolean },
): T[] {
  const e = onScreen.get(key)
  if (e?.settled) return keepSame(prev, keepChatOrder(prev, fresh, Date.now(), !!opts?.byTime))
  if (e) e.settled = true
  return keepSame(prev, adoptChatOrder(prev, fresh))
}

/** Same value, field by field (a nested object — a cart, an ad — by content). */
function sameMsg(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false
  const x = a as Record<string, unknown>, y = b as Record<string, unknown>
  for (const k in x) {
    const p = x[k], q = y[k]
    if (p === q) continue
    if (p && q && typeof p === 'object' && typeof q === 'object') {
      try { if (JSON.stringify(p) === JSON.stringify(q)) continue } catch { /* not comparable */ }
    }
    return false
  }
  for (const k in y) if (!(k in x) && y[k] !== undefined) return false
  return true
}

/**
 * A refresh that changed nothing hands back the very same list (and every
 * unchanged message the very same object), so a poll every few seconds
 * doesn't redraw the whole chat and rewrite its saved copy. What is shown is
 * exactly what the merge produced.
 */
function keepSame<T extends { id: string }>(prev: readonly T[] | undefined | null, next: T[]): T[] {
  if (!prev?.length) return next
  const byId = new Map<string, T>()
  for (const m of prev) byId.set(String(m.id), m)
  let same = prev.length === next.length
  const out = next.map((m, i) => {
    const old = byId.get(String(m.id))
    const keep = old && sameMsg(old, m) ? old : m
    if (same && keep !== prev[i]) same = false
    return keep
  })
  return same ? (prev as T[]) : out
}

// ─── Booking chats: one shared timeline ──────────────────────────────────────
//
// Every booking-chat message carries `created_at` on the SERVER's clock from
// the moment it was typed (see serverClock.ts and _shared/chatStamp.ts), and
// the stored row keeps it. So every screen can slot each message into place by
// that one stamp, and all three screens — customer, crew, office — show the
// same order, during the chat and after reopening it. Keeping each screen's
// own arrival order (keepChatOrder) could not do that: a three-way stress test
// had the screens disagree in 3 of 4 busy chats and reshuffle on reopen.

const stampOf = (m: { created_at?: unknown }) => {
  const t = Date.parse(String(m.created_at ?? ''))
  return Number.isFinite(t) ? t : Number.MAX_SAFE_INTEGER
}
/** Timeline order: stamp, then id (as the server sorts). */
function timelineBefore(a: { id: string; created_at?: unknown }, b: { id: string; created_at?: unknown }): number {
  const d = stampOf(a) - stampOf(b)
  if (d) return d
  const x = String(a.id), y = String(b.id)
  return x < y ? -1 : x > y ? 1 : 0
}

/**
 * Add or refresh ONE live message on the timeline. A message already shown is
 * refreshed in place (a blank name never overwrites a real one) and only moves
 * if its stamp changed; a new one is slotted where its stamp says — usually
 * the bottom, a place or two up when someone else typed a moment earlier.
 */
export function placeOnTimeline<T extends { id: string; created_at?: unknown; sender_name?: unknown }>(
  list: readonly T[] | undefined | null,
  msg: T,
): T[] {
  const prev = list ?? []
  const at = prev.findIndex(x => String(x.id) === String(msg.id))
  if (at >= 0 && isPushCopy(msg)) return prev as T[]   // see pushCopies
  let item = msg
  let rest: readonly T[] = prev
  if (at >= 0) {
    const cur = prev[at]
    item = { ...cur, ...msg }
    // A refresh that doesn't say otherwise (the stored copy, an echo) clears
    // "Not sent" / "Sending" — only the sender's own retry sets them.
    const flags = msg as { failed?: unknown; pending?: unknown }
    item = { ...item, failed: flags.failed, pending: flags.pending } as T
    if (!msg.sender_name && cur.sender_name) item = { ...item, sender_name: cur.sender_name }
    if (stampOf(cur) === stampOf(item)) {
      const next = prev.slice(); next[at] = item; return next
    }
    rest = prev.filter((_, i) => i !== at)
  }
  let i = rest.length
  while (i > 0 && timelineBefore(rest[i - 1], item) > 0) i--
  return [...rest.slice(0, i), item, ...rest.slice(i)]
}

/**
 * A fetched booking chat merged with what is on screen, on the timeline:
 * stored rows (refreshed), plus live messages not stored yet (held for the
 * grace, timed on this device), all in stamp order.
 */
export function timelineChat<T extends { id: string; created_at?: unknown }>(
  prev: readonly T[] | undefined | null,
  fresh: readonly T[],
  now: number = Date.now(),
): T[] {
  const byId = new Map((prev ?? []).map(m => [m.id, m]))
  const stored = new Set(fresh.map(m => m.id))
  const out: T[] = fresh.map(m => {
    heldSince.delete(m.id)
    const cur = byId.get(m.id) as (T & { sender_name?: unknown }) | undefined
    // The stored copy wins outright on the send state: a bubble that showed
    // "Not sent" and turns out to be stored is simply sent.
    const merged = { ...cur, ...m, failed: undefined, pending: undefined } as T & { sender_name?: unknown }
    if (cur?.sender_name && !(m as { sender_name?: unknown }).sender_name) merged.sender_name = cur.sender_name
    return merged as T
  })
  for (const m of prev ?? []) if (!stored.has(m.id) && withinGrace(m, now)) out.push(m)
  return out.sort(timelineBefore)
}

/**
 * What a "Not sent" bubble says went wrong — short enough for one line under
 * the message. A dropped connection reads as one, not as the browser's own
 * "Failed to fetch" / "Load failed".
 */
export function sendFailReason(e: unknown): string {
  const raw = String((e as { message?: unknown })?.message ?? e ?? '').replace(/^Send failed:\s*/i, '').trim()
  // "Failed to send a request to the Edge Function" is supabase-js's wording
  // for the same thing — the request never got an answer — and used to be
  // shown to the office raw (2026-11-22).
  // The staff app words it its own way ("No connection — nothing was saved…",
  // lib/staffApi) and iOS says "The network connection was lost" / "…appears
  // to be offline". Read as anything else, the chat outbox filed a staff
  // message as REFUSED and never sent it again (2026-11-30).
  if (!raw || /^no connection\b|failed to fetch|load failed|networkerror|network request failed|network connection was lost|appears to be offline|timed? ?out|aborted|failed to send a request/i.test(raw)) return 'no connection'
  return raw.length > 120 ? `${raw.slice(0, 117)}…` : raw
}
