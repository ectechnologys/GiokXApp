// Ported verbatim from the website's lib/serverClock.ts (Chats page).
// The server's clock, as seen from this device.
//
// Booking-chat messages are stamped the moment they are typed, on the
// SERVER's time, so every screen (customer, crew, office) can slot every
// message into the same place — see supabase/functions/_shared/chatStamp.ts.
// A phone's own clock can be seconds or minutes off, so the offset to the
// server is measured here, NTP-style, against customer-chat's `time` action:
// the server reports when the request arrived and when it answered, which
// cancels its own processing time out of the estimate. The sample with the
// shortest round trip is the most accurate one and is the one kept.
import { SUPABASE_URL, SUPABASE_ANON_KEY } from '../supabase'

let offset = 0
let bestRtt = Infinity
let syncedAt = 0
let syncing: Promise<void> | null = null
const RESYNC_MS = 30 * 60_000

/** Milliseconds since the epoch on the server's clock (best estimate). */
export function serverNow(): number {
  if (!syncing || Date.now() - syncedAt > RESYNC_MS) void syncServerClock()
  return Date.now() + offset
}

async function sample(): Promise<void> {
  const t0 = Date.now()
  const res = await fetch(`${SUPABASE_URL}/functions/v1/customer-chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${SUPABASE_ANON_KEY}` },
    body: JSON.stringify({ action: 'time' }),
  })
  const t1 = Date.now()
  const d = await res.json().catch(() => null)
  const tIn = Number(d?.t_in), tOut = Number(d?.t_out)
  if (!res.ok || !Number.isFinite(tIn) || !Number.isFinite(tOut)) return
  const rtt = (t1 - t0) - (tOut - tIn)
  if (rtt < 0 || rtt > 10_000) return
  if (rtt < bestRtt) { bestRtt = rtt; offset = ((tIn - t0) + (tOut - t1)) / 2 }
}

/** Measure the offset (three samples, keep the tightest). Safe to call often:
 *  it runs once per half hour at most, and failures leave the last estimate. */
export function syncServerClock(): Promise<void> {
  if (syncing && Date.now() - syncedAt <= RESYNC_MS) return syncing
  syncedAt = Date.now()
  bestRtt = Infinity
  syncing = (async () => {
    for (let i = 0; i < 3; i++) { try { await sample() } catch { /* offline: keep the last estimate */ } }
  })()
  return syncing
}

const lastStamp = new Map<string, number>()
/**
 * The stamp for a message being typed now in chat `key`: the server's time,
 * and always after this device's previous message in that chat, so one
 * person's quick messages can never tie or swap.
 */
export function chatStampNow(key: string): string {
  const t = Math.max(Math.round(serverNow()), (lastStamp.get(key) ?? 0) + 1)
  lastStamp.set(key, t)
  return new Date(t).toISOString()
}
