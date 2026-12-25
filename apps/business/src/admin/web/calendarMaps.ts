// The calendar's billing lookups, ported verbatim from the web's
// AppointmentsPage.tsx: customer memberships, redeemed points per booking,
// each booking's bill status, and what each booking has been billed. The card
// badges and the status / payment actions read these, exactly as on the web.
/* eslint-disable */
import { useQuery } from '@tanstack/react-query'
import { supabase } from '../supabase'
import { readAll } from './readAll'
import { fetchAllRows } from './fetchAllRows'

export function useCalendarMaps(tenantId: string) {
  const { data: membershipMap = {} } = useQuery({
    queryKey: ['customer-membership', tenantId],
    queryFn: async () => {
      // All customers, not the first 1,000 (fetchAllRows).
      const data = await fetchAllRows(() => supabase
        .from('customers')
        .select('id, phone, is_member, c_coins, c_coins_start, c_coins_expires, preferred_staff, alternative_cleaner, free_provide, phone_country_code')
        .eq('tenant_id', tenantId)
        .order('id'))
      const map: Record<string, {
        is_member: boolean
        c_coins?: number
        c_coins_start?: string
        c_coins_expires?: string
        preferred_staff?: string
        alternative_cleaner?: string
        free_provide?: string
        phone_country_code?: string
      }> = {}
      // Key by the last 8 digits of phone, same matching used everywhere else in the
      // app. Booking.customer_phone often carries the country code (e.g. "+60 12977…")
      // while customers.phone is the national number — exact-string keying would miss.
      for (const c of (data ?? [])) {
        const digits = (c.phone ?? '').replace(/\D/g, '').slice(-8)
        if (digits) map[digits] = {
          is_member: c.is_member,
          c_coins: c.c_coins,
          c_coins_start: c.c_coins_start,
          c_coins_expires: c.c_coins_expires,
          preferred_staff: c.preferred_staff,
          alternative_cleaner: c.alternative_cleaner,
          free_provide: c.free_provide,
          phone_country_code: c.phone_country_code,
        }
      }
      return map
    },
    enabled: !!tenantId,
    staleTime: 5 * 60 * 1000,
  })
  // Fetch redeemed points + billing status for ALL bookings at once
  const { data: redeemMap = {}, isFetched: _redeemMapReady } = useQuery({
    queryKey: ['booking-redeem-map', tenantId],
    queryFn: async () => {
      // Fetch every "deducted" coin transaction for this tenant, ordered newest first,
      // then collapse to the most recent active deduction per booking. We do NOT filter
      // by the current bookings list — that introduced a race where the query ran while
      // bookings was still loading and returned an empty map. The modal/card filter
      // by lookup, so extra entries (refunded bookings, paid bookings that previously
      // redeemed and have been zeroed out) are harmless. We DO subtract subsequent
      // "earned" refunds for the same booking so net active redemption is correct.
      // Match BOTH the redemption deductions ("Points redeemed for booking …") AND the
      // point-refunds ("Redeemed points refunded from …" / "Points refund from …"). The
      // old '%booking%[%' filter only caught the deductions — the refunds say "redeemed"/
      // "points refund", NOT "booking", so they were dropped and a refunded redemption
      // still looked active (doubling the reconstructed service price on paid bills).
      const txns = await readAll<{ amount: number; type: string; description: string | null; created_at: string }>((from, to) =>
        supabase.from('c_coins_transactions')
          .select('amount,type,description,created_at').eq('tenant_id', tenantId)
          .in('type', ['deducted', 'earned'])
          .or('description.ilike.%redeem%,description.ilike.%points refund%')
          .order('created_at', { ascending: false }).order('id', { ascending: false })
          .range(from, to))
      // Count per-booking deductions and point-refunds; if deductions > refunds the
      // latest deduction amount is the active redemption.
      const deducts: Record<string, number[]> = {}
      const refunds: Record<string, number> = {}
      for (const tx of txns ?? []) {
        const match = tx.description?.match(/\[([a-f0-9-]+)\]/)
        if (!match) continue
        const id = match[1]
        const desc = String(tx.description ?? '')
        // Only REDEMPTION deductions (not cancellation fees), and only POINT-refunds
        // (the money "Refund credit from …" credit is 'earned' too but returns cash).
        if (tx.type === 'deducted' && /redeem/i.test(desc)) {
          (deducts[id] ??= []).push(Math.abs(tx.amount))
        } else if (tx.type === 'earned' && !desc.startsWith('Refund credit from')) {
          refunds[id] = (refunds[id] ?? 0) + 1
        }
      }
      const map: Record<string, number> = {}
      for (const id of Object.keys(deducts)) {
        const ds = deducts[id]
        const rs = refunds[id] ?? 0
        // Ordered newest first; the latest deduction is index 0. It's active iff
        // there are more deductions than refunds.
        if (ds.length > rs) map[id] = ds[0]
      }
      return map
    },
    staleTime: 5000,
  })
  // Track which bookings have a billing doc (to distinguish full vs partial redeem)
  const { data: bookingBillingMap = {}, isFetched: _billingMapReady } = useQuery({
    // Tenant-wide (every bill, not just this week's), so NOT keyed by the
    // dates on screen: it used to be read again in full — and the badges
    // held back until it was — every time the calendar moved a day.
    queryKey: ['booking-billing-map', tenantId],
    queryFn: async () => {
      const docs = await readAll<{ notes: string | null; payment_status: string; created_at: string }>((from, to) =>
        supabase.from('billing_documents')
          .select('notes,payment_status,created_at').eq('tenant_id', tenantId)
          .ilike('notes', '%booking:%[%')
          .order('created_at', { ascending: true }).order('id', { ascending: true })
          .range(from, to))
      // Group by booking ID — prefer latest non-refund status
      const map: Record<string, string> = {}
      for (const d of docs ?? []) {
        const match = d.notes?.match(/\[([a-f0-9-]+)\]/)
        if (!match) continue
        const id = match[1]
        // Non-refund status always wins over refund
        if (d.payment_status !== 'refund' || !map[id]) {
          map[id] = d.payment_status
        }
      }
      return map
    },
    staleTime: 5000,
  })

  // Tenant-wide per-booking snapshots: total finalised billed amount AND the sum of any
  // "Package Applied" line items. The calendar card uses billedTotal to flag addon
  // balance due; the modal uses both as seed values so it can open with the final
  // layout already in place and avoid query-resolution flicker.
  const { data: bookingPaidSnapshots = { billedTotal: {}, billedTax: {}, billedSubtotal: {}, billedTaxRate: {}, billedTaxMode: {}, pkgApplied: {}, breakdown: {}, bills: {}, billedServices: {} as Record<string, string[]> }, isFetched: paidSnapshotsReady, dataUpdatedAt: snapshotsAt } = useQuery({
    queryKey: ['booking-paid-snapshots', tenantId],   // tenant-wide: see booking-billing-map
    queryFn: async () => {
      const docs = await readAll<any>((from, to) =>
        supabase.from('billing_documents')
          .select('id,document_number,notes,subtotal,total_amount,tax_rate,tax_amount,payment_status,created_at,billing_document_items(amount,description,appointment_id)')
          .eq('tenant_id', tenantId)
          .ilike('notes', '%booking:%[%')
          .in('payment_status', ['paid', 'cash', 'redemption'])
          .order('created_at', { ascending: true }).order('id', { ascending: true })
          .range(from, to))
      // Refunded (invoice, booking) slots. A refund KEEPS the paid bill's status but
      // writes "Refund credit from <docNumber> [bookingId]" — so without excluding
      // these, a refunded slot still shows as a Balance Paid row and inflates the
      // billed total (e.g. a slot refunded then re-paid would show BOTH payments).
      // Track the LATEST credit timestamp per slot: a bill counts as refunded only when
      // its credit was written AT OR AFTER the bill's own creation. A credit that
      // predates the bill belongs to an older, since-deleted bill that reused the same
      // document number (numbers get reissued after deletes) and must NOT hide the live
      // bill — otherwise a re-paid booking shows a phantom "Balance Due".
      const refundTxns = await readAll<{ description: string | null; created_at: string }>((from, to) =>
        supabase.from('c_coins_transactions')
          .select('description, created_at').eq('tenant_id', tenantId)
          .ilike('description', 'Refund credit from %[%]%')
          .order('created_at', { ascending: true }).order('id', { ascending: true })
          .range(from, to))
      const refundedAt = new Map<string, string>()
      for (const t of refundTxns ?? []) {
        const m = String(t.description ?? '').match(/Refund credit from (\S+) \[([a-f0-9-]+)\]/i)
        if (!m) continue
        const key = `${m[1]}|${m[2]}`
        const ts = String((t as any).created_at ?? '')
        const prev = refundedAt.get(key)
        if (!prev || ts > prev) refundedAt.set(key, ts)
      }
      const isRefunded = (docNumber: string, bid: string, billCreatedAt: string) => {
        const ts = refundedAt.get(`${docNumber}|${bid}`)
        return !!(ts && String(billCreatedAt ?? '') <= ts)
      }
      const billedTotal: Record<string, number> = {}
      // Per-booking tax ACTUALLY billed (from the invoice's stored tax_amount),
      // so the detail modal shows the real tax figure — and shows none for a
      // booking paid before tax existed (no retroactive tax).
      const billedTax:   Record<string, number> = {}
      // Per-booking PRE-tax subtotal (invoice's stored subtotal / slot lines), so
      // the detail modal can show a round-up total's top-up as its own line
      // instead of folding it into the service price.
      const billedSubtotal: Record<string, number> = {}
      // The tax RATE and MODE this booking was actually billed at, read off its
      // invoice. A paid booking must keep displaying with the tax it was charged
      // — so later flipping the tenant's tax setting (inclusive⇄exclusive, or the
      // rate) never retroactively re-prices bookings made before the change.
      const billedTaxRate: Record<string, number> = {}
      const billedTaxMode: Record<string, 'inclusive' | 'exclusive'> = {}
      const pkgApplied:  Record<string, number> = {}
      const breakdown:   Record<string, { paid: number; cash: number; redemption: number }> = {}
      // Per-bill list so the modal can show one Balance Paid row per actual bill,
      // not per method — separate addon top-ups using the same method stay separate.
      const bills: Record<string, Array<{ id: string; payment_status: 'paid' | 'cash' | 'redemption'; total_amount: number }>> = {}
      // What each booking's LATEST bill was for — lets the price lock tell a
      // membership change from the office changing the SERVICE after payment.
      const billedServices: Record<string, string[]> = {}
      const attribute = (id: string, amt: number, ps: 'paid' | 'cash' | 'redemption', billId: string, items: any[]) => {
        billedServices[id] = billedServiceNames(items)
        billedTotal[id] = (billedTotal[id] ?? 0) + amt
        breakdown[id] ??= { paid: 0, cash: 0, redemption: 0 }
        breakdown[id][ps] += amt
        ;(bills[id] ??= []).push({ id: billId, payment_status: ps, total_amount: amt })
        for (const item of items) {
          if ((item.description ?? '').toLowerCase().includes('package applied')) {
            pkgApplied[id] = (pkgApplied[id] ?? 0) + Math.abs(Number(item.amount ?? 0))
          }
        }
      }
      for (const d of docs ?? []) {
        const ps = d.payment_status as 'paid' | 'cash' | 'redemption'
        const items = ((d as any).billing_document_items ?? []) as Array<{ amount: number; description: string; appointment_id: string | null }>
        const taggedIds = [...new Set(items.map(it => it.appointment_id).filter(Boolean))] as string[]
        const docNumber = (d as any).document_number as string
        // This invoice's tax rate + mode, frozen at billing time. Inclusive when
        // the tax was embedded in the price (total equals subtotal); exclusive
        // when it was added on top (total = subtotal + tax).
        const docRate = Number((d as any).tax_rate ?? 0)
        const docMode: 'inclusive' | 'exclusive' =
          (Number((d as any).tax_amount ?? 0) > 0.001 && Math.abs(Number((d as any).total_amount ?? 0) - Number((d as any).subtotal ?? 0)) < 0.01)
            ? 'inclusive' : 'exclusive'
        if (taggedIds.length > 1) {
          // COMBINED (multi-slot) invoice — split each slot's share by its own
          // line items so a booking is credited only its portion, not the whole.
          // Line items are PRE-tax, but the doc total includes tax; scale each
          // slot up to its TAX-INCLUSIVE share (proportional to its pre-tax sum)
          // so a booking's billedTotal carries its own tax — otherwise the
          // modal's per-slot tax (billed − pre-tax) reads 0 for combined bills.
          const docTotal = Number(d.total_amount ?? 0)
          const docTax = Number((d as any).tax_amount ?? 0)
          const preTaxSum = items.reduce((s, it) => s + Number(it.amount ?? 0), 0)
          const taxScale = preTaxSum > 0 && docTotal > 0 ? docTotal / preTaxSum : 1
          for (const bid of taggedIds) {
            if (isRefunded(docNumber, bid, (d as any).created_at)) continue  // this slot was refunded
            const slotItems = items.filter(it => it.appointment_id === bid)
            const slotPreTax = slotItems.reduce((s, it) => s + Number(it.amount ?? 0), 0)
            const slotAmt = Math.round(slotPreTax * taxScale * 100) / 100
            if (docTax > 0 && preTaxSum > 0) billedTax[bid] = (billedTax[bid] ?? 0) + Math.round(docTax * slotPreTax / preTaxSum * 100) / 100
            billedSubtotal[bid] = (billedSubtotal[bid] ?? 0) + Math.round(slotPreTax * 100) / 100
            billedTaxRate[bid] = docRate; billedTaxMode[bid] = docMode
            attribute(bid, slotAmt, ps, `${(d as any).id}:${bid}`, slotItems)
          }
        } else {
          // Single-booking invoice — whole total to the notes-first booking id.
          const match = d.notes?.match(/\[([a-f0-9-]+)\]/)
          if (!match) continue
          if (isRefunded(docNumber, match[1], (d as any).created_at)) continue  // this bill was refunded
          billedTax[match[1]] = (billedTax[match[1]] ?? 0) + Number((d as any).tax_amount ?? 0)
          billedSubtotal[match[1]] = (billedSubtotal[match[1]] ?? 0) + Number((d as any).subtotal ?? items.reduce((s, it) => s + Number(it.amount ?? 0), 0))
          billedTaxRate[match[1]] = docRate; billedTaxMode[match[1]] = docMode
          attribute(match[1], Number(d.total_amount ?? 0), ps, (d as any).id, items)
        }
      }
      // Paid / Cash just tapped, bill not written yet: keep counting it, so a
      // re-read in that gap can't flip the card Paid → Unpaid → Paid (web parity).
      for (const [id, pb] of pendingPaidBills) {
        if (Date.now() - pb.at > 20_000 || (billedTotal[id] ?? 0) >= pb.expect - 0.01) { pendingPaidBills.delete(id); continue }
        const keep = billedServices[id]
        attribute(id, pb.chunk, pb.ps, `optimistic-${id}`, [])
        if (keep) billedServices[id] = keep
      }
      return { billedTotal, billedTax, billedSubtotal, billedTaxRate, billedTaxMode, pkgApplied, breakdown, bills, billedServices }
    },
    staleTime: 5000,
  })
  // Bookings the customer rescheduled (customer-reschedule-booking): a paid one
  // is NOT price-locked to its bill — dearer shows a Balance Due, cheaper shows
  // the credit returned (refund). Web AppointmentsPage rescheduledMap.
  const { data: rescheduledMap = {} } = useQuery({
    queryKey: ['booking-rescheduled', tenantId],
    queryFn: async () => {
      const { data: rows } = await supabase.from('appointments')
        .select('id').eq('tenant_id', tenantId).gt('customer_reschedule_count', 0)
      const map: Record<string, { refund: number }> = {}
      for (const r of rows ?? []) map[(r as any).id] = { refund: 0 }
      const ids = Object.keys(map)
      if (ids.length) {
        const { data: tx } = await supabase.from('c_coins_transactions')
          .select('appointment_id,amount').eq('tenant_id', tenantId)
          .in('appointment_id', ids).ilike('description', 'Reschedule refund%')
        for (const t of tx ?? []) {
          const m = map[(t as any).appointment_id]
          if (m) m.refund = Math.round((m.refund + Math.abs(Number((t as any).amount) || 0)) * 100) / 100
        }
      }
      return map
    },
    enabled: !!tenantId,
    staleTime: 5000,
  })
  return {
    membershipMap, redeemMap, _redeemMapReady, bookingBillingMap, _billingMapReady,
    bookingPaidSnapshots, paidSnapshotsReady, snapshotsAt, rescheduledMap,
  }
}

/** Service names a bill was for: the text before " · " on its lines
 *  ("1 Maid 2 Hour · 2026-12-27 · BK-…"). Same as the web's AppointmentsPage. */
export function billedServiceNames(items: Array<{ description?: string | null }>): string[] {
  const out: string[] = []
  for (const it of items ?? []) {
    const d = String(it?.description ?? '')
    const i = d.indexOf(' · ')
    if (i > 0) out.push(d.slice(0, i).trim())
  }
  return out
}

/** True when the booking's latest bill names a known service and none of those is
 *  the booking's current service — i.e. the office changed the service after
 *  payment. Unknown (no bill, old bill wording, service renamed) reads as unchanged. */
export function serviceChangedSinceBill(billed: string[] | undefined, currentName: string | undefined | null, services: Array<{ name?: string | null }>): boolean {
  if (!billed?.length || !currentName) return false
  const norm = (x: string) => x.replace(/\s+/g, ' ').trim().toLowerCase()
  const known = new Set((services ?? []).map(s => norm(String(s?.name ?? ''))))
  const billedSvcs = billed.map(norm).filter(n => known.has(n))
  if (!billedSvcs.length) return false
  return !billedSvcs.includes(norm(currentName))
}

/** Paid / Cash taps whose bill is still being written (see the snapshot query). */
export const pendingPaidBills = new Map<string, { expect: number; chunk: number; ps: 'paid' | 'cash'; at: number }>()
