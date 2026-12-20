// From the web's lib/customerRealtime.ts: the ping that refreshes a customer's open /account page.
import { SUPABASE_ANON_KEY, SUPABASE_URL } from '../supabase'
function topicFor(customerId: string): string {
  return `customer-${customerId}`
}

/** Subscribe to admin-broadcast changes for a single customer. Invalidates
 *  all customer-scoped React Query caches whenever the admin updates the
 *  customer's record, coins, packages, or any related row. */
export function broadcastCustomerChanged(
  customerId: string | null | undefined,
  opts?: { balance?: number; txns?: Array<{ amount: number; type?: string; description?: string }> },
): void {
  if (!customerId) return
  // Carry the NEW coin balance + the transaction row(s) just written (points
  // credited by a refund / delete / cancel), so the customer's open /account
  // patches the header chip AND the history instantly — no invalidation refetch.
  const payload: Record<string, unknown> = {}
  if (typeof opts?.balance === 'number') payload.balance = opts.balance
  if (opts?.txns?.length) payload.txns = opts.txns
  void fetch(`${SUPABASE_URL}/realtime/v1/api/broadcast`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      apikey: SUPABASE_ANON_KEY,
      Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
    },
    body: JSON.stringify({
      messages: [{
        topic: topicFor(customerId),
        event: 'changed',
        payload,
        private: false,
      }],
    }),
  }).catch(e => console.warn('[customerRealtime] broadcast failed', e))
}
