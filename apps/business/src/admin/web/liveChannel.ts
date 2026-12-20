// Ported from the website's lib/liveChannel.ts (Chats page), on the admin's
// client. Only the browser's visibility/online listeners became AppState.
// One realtime broadcast channel per topic, shared and refcounted.
//
// Two problems made live chat feel slow, and both came from components owning
// their own channel:
//
// 1. `.subscribe()` was called with no status callback. A join that comes back
//    CHANNEL_ERROR or TIMED_OUT then fails SILENTLY and is never retried — the
//    channel object exists, the handler is attached, and nothing ever arrives.
//    Proven on 2026-10-07: a broadcast to the admin's exact thread topic was
//    received in 136ms by a standalone client AND by a second client injected
//    into the admin page, while the page's own channel delivered nothing.
//
// 2. supabase-js keys channels by topic, and two channels on one topic
//    interfere — one of them stops carrying messages, in either direction.
//    `removeChannel` only sends `phx_leave` and returns, so a component that
//    creates its channel in an effect and removes it in the cleanup has the
//    next mount's join overlapping the previous channel's leave, and the
//    survivor can be the dead one. The customer page re-ran that effect every
//    time the chat box was opened (`supportOpen` was a dependency), i.e. right
//    before the customer typed.
//
// Either way the symptom is identical: a channel that reports itself healthy
// and delivers nothing, so messages only appear when the backstop poll next
// runs seconds later. That is the "instant" that wasn't.
//
// So the topic is owned here instead:
//   - exactly one channel per topic, shared by every subscriber;
//   - teardown is DEFERRED, so leaving a thread and coming back reuses the
//     live join instead of racing its own leave;
//   - subscribe() always gets a status callback, and a channel that errors,
//     times out or closes under a live listener is rebuilt with a backoff;
//   - channels are re-armed when the tab wakes or the network returns, which
//     is when a socket is most likely to have died unnoticed.
import { AppState } from 'react-native'
import { supabase } from '../supabase'

type Handler = (payload: any) => void

type Entry = {
  ch: any | null
  /** event name -> every handler listening for it, across all subscribers */
  events: Map<string, Set<Handler>>
  status: string
  attempt: number
  reaper: ReturnType<typeof setTimeout> | null
  retry: ReturnType<typeof setTimeout> | null
  /** Bumped by every build(), so a build that was overtaken while it waited
   *  for the old channel to leave doesn't also create one. */
  gen: number
}

/** How long a channel with no listeners is kept before it is torn down. Long
 *  enough that switching threads, or closing and reopening a chat box, never
 *  leaves and rejoins the same topic. */
const GRACE_MS = 15_000
const MAX_BACKOFF_MS = 10_000

const entries = new Map<string, Entry>()

function listenerCount(e: Entry): number {
  let n = 0
  for (const hs of e.events.values()) n += hs.size
  return n
}

/** Every channel the client still holds for this topic. */
function existingFor(topic: string): any[] {
  const want = `realtime:${topic}`
  return (supabase.getChannels?.() ?? []).filter((c: any) => c?.topic === want || c?.topic === topic)
}

/** Remove anything the client still holds for this topic, and WAIT until it
 *  is gone, so a stale channel can't answer for the new one.
 *
 *  It has to be awaited: supabase.channel(topic) hands back the channel it
 *  already has for that topic, and removeChannel() only takes it off the list
 *  once the leave has gone through. Rebuilding straight after an unawaited
 *  removeChannel() got the OLD, leaving channel back; subscribe() on a channel
 *  that isn't closed does nothing and never calls back, so the topic sat in
 *  JOINING, deaf, until a page refresh (2026-11-20: the laptop's chats stopped
 *  updating after every reconnect while the phone carried on). */
async function dropExisting(topic: string) {
  const old = existingFor(topic)
  if (!old.length) return
  await Promise.all(old.map(c => supabase.removeChannel(c).catch(() => 'error')))
  // A leave that errored leaves the channel on the list: take it off by
  // identity (the library's own removal goes by topic, which would also take
  // a newer channel with it).
  const rt = (supabase as any).realtime
  for (const c of old) {
    try { c.teardown?.() } catch { /* already gone */ }
    if (Array.isArray(rt?.channels)) rt.channels = rt.channels.filter((x: any) => x !== c)
  }
}

function scheduleRetry(topic: string, e: Entry) {
  if (e.retry) return
  const wait = Math.min(MAX_BACKOFF_MS, 400 * 2 ** e.attempt)
  e.attempt += 1
  e.retry = setTimeout(() => {
    e.retry = null
    if (entries.get(topic) !== e || listenerCount(e) === 0) return
    build(topic, e)
  }, wait)
}

function build(topic: string, e: Entry) {
  const gen = ++e.gen
  // Detach from the old channel first, so its CLOSED callback (our own
  // removal) is ignored rather than read as a failure to retry.
  e.ch = null
  e.status = 'JOINING'
  void dropExisting(topic).then(() => {
    if (entries.get(topic) !== e || e.gen !== gen || listenerCount(e) === 0) return
    join(topic, e)
  })
}

function join(topic: string, e: Entry) {
  const ch = supabase.channel(topic, { config: { broadcast: { self: false } } })
  // Bindings are fixed at join time, so every event this topic has a listener
  // for is attached before subscribing.
  for (const [event, hs] of e.events) {
    ch.on('broadcast', { event }, (m: any) => {
      const payload = m?.payload
      // A copy: a handler may unsubscribe while being called.
      for (const h of Array.from(hs)) {
        try { h(payload) } catch (err) { console.error(`[live] ${topic} ${event} handler failed`, err) }
      }
    })
  }
  e.ch = ch
  ch.subscribe((status: string) => {
    // A late callback from a channel we have already replaced or dropped.
    if (entries.get(topic) !== e || e.ch !== ch) return
    e.status = status
    if (status === 'SUBSCRIBED') { e.attempt = 0; return }
    // CLOSED also reports our own deliberate teardown, so rebuild only while
    // something is still listening on this topic.
    if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
      if (listenerCount(e) > 0) scheduleRetry(topic, e)
    }
  })
}

/**
 * Listen to broadcast events on `topic`. Returns the unsubscribe.
 *
 * Pass every event this subscriber needs in ONE call — `{ message: fn, status:
 * fn }` — so the topic is joined once with both bindings rather than rejoined
 * when the second event shows up.
 *
 * Handlers are held by reference, so keep them stable (a ref that is updated
 * each render) and depend only on the topic. Re-subscribing on every change of
 * a value the handler reads is what caused the leave/join race in the first
 * place.
 */
export function subscribeBroadcast(topic: string, handlers: Record<string, Handler>): () => void {
  replayInjected(topic, handlers, () => done)
  let e = entries.get(topic)
  if (!e) {
    e = { ch: null, events: new Map(), status: 'IDLE', attempt: 0, reaper: null, retry: null, gen: 0 }
    entries.set(topic, e)
  }
  const entry = e
  if (entry.reaper) { clearTimeout(entry.reaper); entry.reaper = null }

  let needsRejoin = false
  for (const [event, h] of Object.entries(handlers)) {
    if (!entry.events.has(event)) { entry.events.set(event, new Set()); needsRejoin = true }
    entry.events.get(event)!.add(h)
  }
  if (!entry.ch || needsRejoin) {
    entry.attempt = 0
    build(topic, entry)
  }

  let done = false   // also read by the replay above, a tick later
  return () => {
    if (done) return
    done = true
    for (const [event, h] of Object.entries(handlers)) {
      const hs = entry.events.get(event)
      if (!hs) continue
      hs.delete(h)
      // The event keeps its (empty) set: dropping it would make the next
      // subscriber look like a new event and force a rejoin.
    }
    if (listenerCount(entry) > 0) return
    if (entry.reaper) clearTimeout(entry.reaper)
    entry.reaper = setTimeout(() => {
      if (entries.get(topic) !== entry || listenerCount(entry) > 0) return
      entries.delete(topic)
      entry.gen++
      if (entry.retry) clearTimeout(entry.retry)
      const ch = entry.ch
      entry.ch = null
      if (ch) void supabase.removeChannel(ch)
    }, GRACE_MS)
  }
}

// ─── Copies handed over by a push notification ───────────────────────────────
//
// A chat notification carries the live update the server broadcast (see
// LiveCopy in supabase/functions/_shared/push.ts). It is delivered here as if
// it had come over the socket — to whoever is listening now, and, for a short
// while, to anyone who starts listening: the chat a tap opens subscribes a
// moment AFTER the copy has been handed over.
const INJECTED_MS = 2 * 60_000
const injected = new Map<string, Array<{ event: string; payload: any; at: number; key: string; replay: boolean }>>()
const keyOf = (event: string, p: any) => `${event}:${String(p?.id ?? p?.message?.id ?? '')}`

function recentInjected(topic: string) {
  const now = Date.now()
  const list = (injected.get(topic) ?? []).filter(r => now - r.at < INJECTED_MS)
  if (list.length) injected.set(topic, list); else injected.delete(topic)
  return list
}

/** Deliver a broadcast that arrived some other way than the socket.
 *  `replay`: also hand it to whoever subscribes in the next 2 minutes — only
 *  for a CONVERSATION's own topic (the chat a tap opens). A list-level signal
 *  ("new message in booking X") must never be replayed: every re-subscribe
 *  put the unread dot back on a chat that had just been read. */
export function injectLive(topic: string, event: string, payload: any, replay = true) {
  const list = recentInjected(topic)
  const key = keyOf(event, payload)
  if (list.some(r => r.key === key)) return          // already handed over
  list.push({ event, payload, at: Date.now(), key, replay })
  injected.set(topic, list.slice(-20))
  for (const h of Array.from(entries.get(topic)?.events.get(event) ?? [])) {
    try { h(payload) } catch (err) { console.error(`[live] ${topic} ${event} injected handler failed`, err) }
  }
}

function replayInjected(topic: string, handlers: Record<string, Handler>, isDone: () => boolean) {
  const list = recentInjected(topic)
  if (!list.length) return
  // A tick later, so the subscriber has finished setting up (its refs,
  // its initial state) before the first message reaches it.
  setTimeout(() => {
    if (isDone()) return
    for (const r of list) {
      if (!r.replay) continue
      const h = handlers[r.event]
      if (!h) continue
      try { h(r.payload) } catch (err) { console.error(`[live] ${topic} ${r.event} replay failed`, err) }
    }
  }, 0)
}

/**
 * Announce something on `topic` through the shared channel — fire and forget.
 *
 * Returns false when the topic has no joined channel, which is the honest
 * answer: nothing was sent, and the receiver's own poll will have to cover it.
 */
export function sendBroadcast(topic: string, event: string, payload: unknown): boolean {
  const e = entries.get(topic)
  if (!e?.ch || e.status !== 'SUBSCRIBED') return false
  try {
    void e.ch.send({ type: 'broadcast', event, payload })
    return true
  } catch {
    return false
  }
}

/** Every topic's join state. Exposed for diagnosis — a dead channel used to be
 *  invisible from outside the page, which is why it went unfound for so long.
 *  Topic names are already known to the page, and no payload is kept. */
export function liveChannelStates(): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [topic, e] of entries) out[topic] = `${e.status}/${listenerCount(e)}`
  return out
}

/** Re-arm anything that isn't joined. A socket dropped while the tab slept, or
 *  while the network was away, is the common way a channel dies unnoticed. */
function rearm() {
  for (const [topic, e] of entries) {
    if (listenerCount(e) === 0 || e.status === 'SUBSCRIBED' || e.retry) continue
    e.attempt = 0
    build(topic, e)
  }
}

/** Is the socket really alive? After the phone sleeps the realtime socket
 *  is usually dead but still reports itself open, and every channel still says
 *  SUBSCRIBED — so rearm() saw nothing to do and live messages stopped until
 *  the library's own heartbeat noticed, up to ~25 s later (2026-11-20: a
 *  message announced on the lock screen showed ~10 s after opening the app).
 *  So on waking, one heartbeat goes out at once; a healthy socket answers in a
 *  few hundred ms. Still unanswered after PROBE_MS → a second heartbeat call,
 *  which the library treats as a timeout: it drops the socket, reconnects and
 *  rejoins every channel. */
const PROBE_MS = 2_000
const PROBE_AFTER_HIDDEN_MS = 3_000
function probeSocket() {
  const rt = (supabase as any).realtime
  if (!rt?.sendHeartbeat || !rt.isConnected?.()) return
  // Only when no heartbeat is outstanding: calling it while one is pending is
  // what the library treats as a timeout, and that tore down a HEALTHY socket.
  // An outstanding one is simply checked after PROBE_MS instead.
  if (!rt.pendingHeartbeatRef) { try { void rt.sendHeartbeat() } catch { return } }
  setTimeout(() => {
    try { if (rt.pendingHeartbeatRef && rt.isConnected?.()) void rt.sendHeartbeat() } catch { /* ignore */ }
  }, PROBE_MS)
}

// The app's version of the page's visibility / online listeners: coming
// back to the front re-checks the socket and rejoins anything not joined.
let hiddenAt = 0
AppState.addEventListener('change', st => {
  if (st !== 'active') { if (!hiddenAt) hiddenAt = Date.now(); return }
  const away = hiddenAt ? Date.now() - hiddenAt : 0
  hiddenAt = 0
  if (away >= PROBE_AFTER_HIDDEN_MS) probeSocket()
  rearm()
})
