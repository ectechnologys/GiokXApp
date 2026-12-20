// Ported verbatim from the website's lib/chatQueue.ts (Chats page).
// Keep a burst of chat messages in the order they were typed.
//
// The composer never waits, so three quick messages used to go out as three
// parallel requests. Whichever finished first was stored (and announced) first,
// which is how a reader ended up with B above A — sometimes for a moment, until
// the next refresh, and sometimes for good, because the database's own order
// was wrong. A stress simulation (random phone-network and edge-function
// timing, real adoptChatOrder) showed about a third of fast bursts doing it.
//
// Running each chat's sends one after another fixes both: the stored order is
// the typed order, and the instant copies reach the other side in that order.
//
// Booking chats have since moved to typing stamps (serverClock), so their
// SAVES no longer queue — only their instant copies do. Queued saves each
// waited on the server's push notifications, and a long burst outlasted the
// grace a live bubble is held for. Support chats still queue their saves.
// The bubble on the sender's own screen still appears at once; only the
// network calls queue.
const chains = new Map<string, Promise<void>>()

/**
 * Run `job` after every earlier job queued under `key` has finished
 * (succeeded or failed — a failure must not stall the messages behind it).
 */
export function inOrder<T>(key: string, job: () => Promise<T>): Promise<T> {
  const prev = chains.get(key) ?? Promise.resolve()
  const run = prev.then(job)
  const tail = run.then(() => {}, () => {})
  chains.set(key, tail)
  void tail.then(() => { if (chains.get(key) === tail) chains.delete(key) })
  return run
}
