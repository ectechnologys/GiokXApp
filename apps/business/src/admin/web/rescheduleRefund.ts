// Money a customer reschedule already gave back (2026-12-23) — the admin's
// side of supabase/functions/_shared/reschedule-refund.ts.
//
// Moving a PAID booking to a cheaper slot credits the difference at once
// ("Reschedule refund …", with the booking's appointment_id). The invoice still
// reads the full paid amount, so refunding that invoice later must hold the
// difference back, or it is paid back twice.
import { supabase } from '../supabase'

export const RESCHEDULE_REFUND_PREFIX = 'Reschedule refund'

const ID_RE = /\[([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\]/gi

/** What to hold back from refunding a bill whose notes name these bookings.
 *  Once per booking: when the booking has already had a refund ("Refund credit
 *  from … [id]"), the hold-back was taken then. */
export async function rescheduleHoldBack(notes: string | null | undefined, customerId: string | null | undefined): Promise<number> {
  const ids = [...new Set([...String(notes ?? '').matchAll(ID_RE)].map(m => m[1].toLowerCase()))]
  if (!ids.length) return 0
  const { data } = await supabase.from('c_coins_transactions').select('amount, appointment_id')
    .in('appointment_id', ids).eq('type', 'earned').ilike('description', `${RESCHEDULE_REFUND_PREFIX}%`)
  const byId = new Map<string, number>()
  for (const r of (data ?? []) as Array<{ amount: number; appointment_id: string }>) {
    byId.set(r.appointment_id, (byId.get(r.appointment_id) ?? 0) + Math.max(0, Number(r.amount) || 0))
  }
  let sum = 0
  for (const [id, amt] of byId) {
    if (customerId) {
      const { data: prior } = await supabase.from('c_coins_transactions').select('id')
        .eq('customer_id', customerId).eq('type', 'earned')
        .ilike('description', `Refund credit from %[${id}]%`).limit(1)
      if (prior?.length) continue
    }
    sum += amt
  }
  return Math.round(sum * 100) / 100
}
