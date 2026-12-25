// What happens when the admin changes a booking's status or payment, ported
// verbatim from the web's AppointmentsPage.tsx: bills created on Paid / Cash /
// Redemption, refunds (points back + the Refunds document), the cancellation
// fee, and the customer emails. Browser confirm / alert become phone dialogs.
/* eslint-disable */
import { useQueryClient } from '@tanstack/react-query'
import { format } from 'date-fns'
import { supabase } from '../supabase'
import { rescheduleHoldBack } from './rescheduleRefund'
import { ask, tell } from '../dialogs'
import { isMemberOnDate, priceMemberAddonSet, resolveSlotPrice } from '../calendar'
import { useCreateCashBill, useCreateInvoice, useUpdateBooking, useDeleteBooking, markBookingDeleting, unmarkBookingDeleting, createRefundNote, invalidateBilling, refundPointsForDoc } from './billing'
import { broadcastCustomerChanged } from './customerRealtime'
import { formatBookingId } from './bookingId'
import { notifyBooking } from './notify'
import { applyPeak, peakServiceMember, type PeakRule } from './peakPricing'
import { readSpecialDiscount } from './specialDiscount'
import { computeTax, type TaxMode } from './tax'
import type { Booking, BookingStatus, PaymentStatus, Service } from './types'

export function useBookingActions({ tenantId, bookings, services, tenantSettings, membershipMap, redeemMap, bookingBilledTotalMap, setSelectedBooking }: {
  tenantId: string
  bookings: Booking[]
  services: Service[]
  tenantSettings: any
  membershipMap: Record<string, any>
  redeemMap: Record<string, number>
  bookingBilledTotalMap: Record<string, number>
  setSelectedBooking: (b: Booking | null) => void
}) {
  const deleteBooking = useDeleteBooking()
  const qc = useQueryClient()
  const updateBooking = useUpdateBooking()
  const createInvoice = useCreateInvoice()
  const createCashBill = useCreateCashBill()
  const memberAddonMode = (tenantSettings?.member_special_addon_mode ?? 'all') as 'single' | 'all'
  const alert = (m: string) => { void tell(m) }

  const refundBookingBills = async (bookingId: string, opts?: { cancelFee?: number }): Promise<number> => {
    // Authoritative customer link off the appointment — passed to the points
    // refund so a blank / mismatched invoice phone can't skip the credit.
    const { data: apptRow } = await supabase.from('appointments')
      .select('customer_id').eq('id', bookingId).maybeSingle()
    const { data: matchDocs } = await supabase.from('billing_documents')
      .select('id,document_type,payment_status,document_number,customer_name,customer_phone,notes,subtotal,total_amount,created_at,billing_document_items(id,appointment_id,amount,description)')
      .eq('tenant_id', tenantId)
      .in('payment_status', ['paid', 'cash', 'redemption'])
      .ilike('notes', `%[${bookingId}]%`)
    // Per-slot share for COMBINED (multi-booking) invoices: line items tagged
    // with >1 distinct appointment_ids. Refunding ONE booking must only touch
    // ITS lines — the other slots stay billed and the invoice shrinks, exactly
    // like the delete flow.
    const classifyDoc = (d: any) => {
      const items = ((d.billing_document_items ?? []) as Array<{ id: string; appointment_id: string | null; amount: number; description: string }>)
      const taggedIds = [...new Set(items.map(it => it.appointment_id).filter(Boolean))] as string[]
      const combined = taggedIds.length > 1
      const slotItems = items.filter(it => it.appointment_id === bookingId)
      const slotSum = Math.round(slotItems.reduce((s, it) => s + Number(it.amount ?? 0), 0) * 100) / 100
      // Combined-invoice line items are PRE-tax; scale a slot's share up to its
      // TAX-INCLUSIVE amount so the refund returns exactly what was paid (tax
      // included). Single-booking bills already refund total_amount (tax-incl).
      const sub = Number(d.subtotal ?? 0)
      const tot = Number(d.total_amount ?? 0)
      const taxScale = sub > 0 && tot > 0 ? tot / sub : 1
      const slotSumWithTax = Math.round(slotSum * taxScale * 100) / 100
      return { combined, slotItems, slotSum, slotSumWithTax, taggedIds }
    }

    // A booking can be refunded, re-paid (a NEW bill), then refunded again. Each
    // refund writes "Refund credit from <docNumber> [bookingId]" (and, for redeemed
    // points, "Redeemed points refunded from <docNumber> [bookingId]"). A bill whose
    // number already appears there was refunded in an EARLIER pass — skip it here so
    // we don't refund (or list on the Refunds note) the same bill twice. Matching on
    // the exact document number keeps the already-refunded OLD bill distinct from the
    // freshly re-paid one, which the previous booking-id-only guard could not.
    // number → most-recent refund-credit timestamp for this booking.
    const refundedAt = new Map<string, string>()
    // Already credited back when the customer moved this booking to a cheaper
    // slot (rescheduleRefund.ts) — held back below, never paid twice.
    let rsHold = 0
    {
      let guardCustId = (apptRow?.customer_id as string | null) ?? null
      if (!guardCustId) {
        const anyPhone = (matchDocs ?? []).map(d => d.customer_phone).find(Boolean)
        const tail = anyPhone ? String(anyPhone).replace(/\D/g, '').slice(-8) : ''
        if (tail) {
          const { data } = await supabase.from('customers')
            .select('id').eq('tenant_id', tenantId).ilike('phone', `%${tail}%`).limit(1).maybeSingle()
          guardCustId = (data?.id as string | undefined) ?? null
        }
      }
      if (guardCustId) {
        rsHold = await rescheduleHoldBack(`[${bookingId}]`, guardCustId)
        const { data: priorCredits } = await supabase.from('c_coins_transactions')
          .select('description, created_at').eq('customer_id', guardCustId).eq('type', 'earned')
          .ilike('description', `%from %[${bookingId}]%`)
        for (const t of priorCredits ?? []) {
          const m = String(t.description ?? '').match(/from (\S+) \[/)
          if (!m) continue
          const ts = String((t as any).created_at ?? '')
          const prev = refundedAt.get(m[1])
          if (!prev || ts > prev) refundedAt.set(m[1], ts)
        }
      }
    }
    // A bill is "already refunded" ONLY if a refund credit for its number was written
    // AT OR AFTER that bill's own creation. A credit that PREDATES the bill belongs to
    // an older, since-deleted bill that happened to reuse the same document number
    // (numbers get reissued after deletes) — so it must NOT block the current bill.
    const docsToRefund = (matchDocs ?? []).filter(d => {
      const ts = refundedAt.get(d.document_number)
      return !(ts && String((d as any).created_at ?? '') <= ts)
    })

    let rsLeft = rsHold
    for (const matchDoc of docsToRefund) {
      const prevPayStatus = matchDoc.payment_status
      const c = classifyDoc(matchDoc)
      try {
        if (c.combined) {
          // ── COMBINED invoice: refund only this booking's share ──────────────
          // Money share = the slot's net rows (service + add-ons − its redeem);
          // redeemed share = the slot's own "Points Redeemed" rows.
          const slotRedeem = Math.round(c.slotItems
            .filter(it => it.description === 'Points Redeemed')
            .reduce((s, it) => s + Math.abs(Number(it.amount ?? 0)), 0) * 100) / 100
          const wantMoney = (prevPayStatus === 'paid' || prevPayStatus === 'cash') && c.slotSum > 0
          if (wantMoney || slotRedeem > 0) {
            const custId = apptRow?.customer_id as string | null
            let cust: { id: string; c_coins: number } | null = null
            if (custId) {
              const { data } = await supabase.from('customers').select('id,c_coins').eq('id', custId).maybeSingle()
              cust = data as any
            }
            if (!cust && matchDoc.customer_phone) {
              const tail = String(matchDoc.customer_phone).replace(/\D/g, '').slice(-8)
              if (tail) {
                const { data } = await supabase.from('customers')
                  .select('id,c_coins').eq('tenant_id', tenantId).ilike('phone', `%${tail}%`).limit(1).maybeSingle()
                cust = data as any
              }
            }
            if (cust) {
              // Collect the rows we actually write, to push them to the
              // customer's history instantly along with the new balance.
              const creditedTxns: Array<{ amount: number; type: string; description: string }> = []
              // 1. Money share back as points — guarded on THIS bill's own prior
              //    credit (document number + booking id), so a re-paid booking's
              //    new bill still gets refunded while the old one isn't refunded twice.
              const takeMoney = wantMoney ? Math.min(rsLeft, c.slotSumWithTax) : 0
              rsLeft = Math.round((rsLeft - takeMoney) * 100) / 100
              const moneyAmt = Math.round((c.slotSumWithTax - takeMoney) * 100) / 100
              if (wantMoney && moneyAmt > 0) {
                const { data: priorCredit } = await supabase.from('c_coins_transactions')
                  .select('id').eq('customer_id', cust.id).eq('type', 'earned')
                  .eq('description', `Refund credit from ${matchDoc.document_number} [${bookingId}]`).limit(1)
                if (!priorCredit?.length) {
                  const newBal = Math.round(((cust.c_coins ?? 0) + moneyAmt) * 100) / 100
                  await supabase.from('customers').update({ c_coins: newBal }).eq('id', cust.id)
                  cust.c_coins = newBal
                  const description = `Refund credit from ${matchDoc.document_number} [${bookingId}]`
                  await supabase.from('c_coins_transactions').insert({
                    tenant_id: tenantId, customer_id: cust.id, amount: moneyAmt, type: 'earned', description,
                  })
                  creditedTxns.push({ amount: moneyAmt, type: 'earned', description })
                }
              }
              // 2. The slot's redeemed points back — only while this booking's
              //    deductions still outnumber its refunds (same guard as
              //    billingPointsOnSave / the delete flow).
              if (slotRedeem > 0) {
                const { data: txns } = await supabase.from('c_coins_transactions')
                  .select('type,description').eq('customer_id', cust.id).ilike('description', `%[${bookingId}]%`)
                // Redemption deductions vs POINT-refunds only — the money "Refund credit
                // from …" credit is also 'earned' but returns cash, not points.
                const deducts = (txns ?? []).filter(t => t.type === 'deducted' && /redeem/i.test(String(t.description ?? ''))).length
                const refunds = (txns ?? []).filter(t => t.type === 'earned' && !String(t.description ?? '').startsWith('Refund credit from')).length
                const takePts = Math.min(rsLeft, slotRedeem)
                rsLeft = Math.round((rsLeft - takePts) * 100) / 100
                const ptsAmt = Math.round((slotRedeem - takePts) * 100) / 100
                if (deducts > refunds && ptsAmt > 0) {
                  const newBal = Math.round(((cust.c_coins ?? 0) + ptsAmt) * 100) / 100
                  await supabase.from('customers').update({ c_coins: newBal }).eq('id', cust.id)
                  cust.c_coins = newBal
                  const description = `Redeemed points refunded from ${matchDoc.document_number} [${bookingId}]`
                  await supabase.from('c_coins_transactions').insert({
                    tenant_id: tenantId, customer_id: cust.id, amount: ptsAmt, type: 'earned', description,
                  })
                  creditedTxns.push({ amount: ptsAmt, type: 'earned', description })
                }
              }
              // cust.c_coins is the running post-credit balance — send it + the
              // new rows so the customer's /account patches chip + history instantly.
              broadcastCustomerChanged(cust.id, { balance: cust.c_coins, txns: creditedTxns })
            }
          }
          // The invoice itself stays untouched — status, lines and total keep
          // their paid record; the credit above is the refund.
        } else {
          // Single-booking bill: refund points directly; invoice stays as-is.
          await refundPointsForDoc({
            id: matchDoc.id,
            number: matchDoc.document_number,
            customer_name: matchDoc.customer_name,
            customer_phone: matchDoc.customer_phone,
            customer_id: apptRow?.customer_id ?? null,
            notes: matchDoc.notes,
            total: matchDoc.total_amount,
          }, prevPayStatus, tenantId, qc)
        }
      } catch (err) {
        console.error(`Failed to refund bill ${matchDoc.document_number} (${matchDoc.id}):`, err)
      }
    }
    // Settings → Billing → "Auto-generate Refund billing": record what was
    // credited back as a Refunds document (Billing → Refunds). Best-effort —
    // a failed record must never block the refund itself.
    if (tenantSettings?.billing_refund_doc_enabled === true && docsToRefund.length > 0) {
      try {
        const items: Array<{ description: string; amount: number }> = []
        const bk = formatBookingId(bookingId)  // BK-XXXXXXXX for the line descriptions
        // The SAME redeemed points can appear as a "Points Redeemed" line on more than
        // one of the booking's bills (the redemption bill AND any later re-pay bill that
        // shows the offset). The actual credit only happens once (guarded), so record the
        // returned points ONCE on the note too — otherwise it would double-count.
        let redeemedNoted = false
        for (const d of docsToRefund) {
          const c = classifyDoc(d)
          // COMBINED docs: record only THIS booking's share (its own lines);
          // single-booking docs record the whole document as before.
          const docItems = ((d.billing_document_items ?? []) as Array<{ appointment_id: string | null; amount: number; description: string }>)
          const scopeItems = c.combined ? c.slotItems : docItems
          if (d.payment_status === 'paid' || d.payment_status === 'cash') {
            const amt = c.combined ? c.slotSumWithTax : (Number(d.total_amount) || 0)
            if (amt > 0) items.push({ description: `Refund credit · ${d.document_number} · ${bk}`, amount: amt })
          }
          // Redeemed points on this doc (redemption bills, or partial-redeem
          // rows on a paid bill) — scoped to the slot for combined docs.
          const redeemed = scopeItems
            .filter(it => it.description === 'Points Redeemed')
            .reduce((s, it) => s + Math.abs(Number(it.amount ?? 0)), 0)
          if (redeemed > 0 && !redeemedNoted) {
            items.push({ description: `Redeemed points returned · ${d.document_number} · ${bk}`, amount: redeemed })
            redeemedNoted = true
          }
        }
        // Withheld cancellation fee → a NEGATIVE line so the Refunds document
        // reads +refund − fee = net credited, matching the customer flow.
        // Credited back already at a reschedule → a NEGATIVE line, so the
        // document reads what actually went back now.
        if (rsHold > 0) items.push({ description: `Refunded earlier at reschedule · ${bk}`, amount: -rsHold })
        if ((opts?.cancelFee ?? 0) > 0) items.push({ description: `Cancellation fee · ${bk}`, amount: -(opts!.cancelFee!) })
        const first = docsToRefund[0]
        await createRefundNote(tenantId, {
          bookingId,
          customerName: first?.customer_name,
          customerPhone: first?.customer_phone,
          items,
        })
      } catch (err) {
        console.warn('Refund-note generation failed:', err)
      }
    }
    // Refresh every billing list + report (Refunds tab included) plus the booking
    // maps, so a Refunds document created just above shows up instantly on THIS
    // admin — no hard refresh. (The admin never receives its own `-appointments`
    // broadcast, so the direct invalidation is what makes it immediate here.)
    invalidateBilling(qc)
    return docsToRefund.length
  }

  // Cancellation fee (Settings → Bookings → Cancellation Fee), applied to ADMIN
  // cancel/delete the same way the customer flow does — but the admin is ASKED
  // each time (an admin cancel is often business-initiated), so nothing is
  // charged without an explicit choice. Capped at what's actually refundable, so
  // an unpaid booking never incurs a fee.
  const cancelFeeFor = (b: Booking | null | undefined): { applicable: boolean; amount: number; fromRefund: boolean } => {
    const enabled = tenantSettings?.booking_cancel_fee_enabled === true
    const amount  = Math.max(0, Number(tenantSettings?.booking_cancel_fee_amount ?? 0))
    if (!b || !enabled || amount <= 0) return { applicable: false, amount: 0, fromRefund: false }
    // "Waive for members": a member on the booking date is never charged.
    if (tenantSettings?.booking_cancel_fee_waive_member === true) {
      const tail = String(b.customer_phone ?? '').replace(/\D/g, '').slice(-8)
      const memberOnDate = (b.member_at_booking === true || b.member_at_booking === false)
        ? b.member_at_booking
        : isMemberOnDate(membershipMap[tail], b.booking_date ?? '')
      if (memberOnDate) return { applicable: false, amount: 0, fromRefund: false }
    }
    const feeHours = Number(tenantSettings?.booking_cancel_fee_hours ?? 24)
    // Naive-local booking start (admin clock ≈ tenant timezone), same window rule
    // as the customer flow: within the window when the start is nearer than the
    // configured lead time (or feeHours ≤ 0 = charge on any cancellation).
    const startMs   = new Date(`${b.booking_date}T${String(b.start_time ?? '00:00').slice(0, 5)}`).getTime()
    const hoursUntil = Number.isFinite(startMs) ? (startMs - Date.now()) / 3_600_000 : Infinity
    const within    = feeHours <= 0 ? true : hoursUntil <= feeHours
    if (!within) return { applicable: false, amount: 0, fromRefund: false }
    // PAID/refundable → withhold from the refund, capped at it. UNPAID (nothing
    // to refund) → charge the full fee from the customer's account credit, matching
    // the customer-side cancellation flow. chargeCancelFee deducts from c_coins
    // either way (clamped at their balance).
    const gross = (bookingBilledTotalMap[b.id] ?? 0) + (redeemMap[b.id] ?? 0)
    if (gross > 0) return { applicable: true, amount: Math.min(amount, Math.round(gross * 100) / 100), fromRefund: true }
    return { applicable: true, amount, fromRefund: false }
  }
  // Resolve the customer record for a booking (by customer_id, else phone tail).
  const findBookingCustomer = async (b: Booking): Promise<{ id: string; c_coins: number } | null> => {
    const { data: apptRow } = await supabase.from('appointments').select('customer_id').eq('id', b.id).maybeSingle()
    const custId = (apptRow?.customer_id as string | null) ?? null
    if (custId) { const { data } = await supabase.from('customers').select('id,c_coins').eq('id', custId).maybeSingle(); if (data) return data as any }
    if (b.customer_phone) {
      const tail = String(b.customer_phone).replace(/\D/g, '').slice(-8)
      if (tail) { const { data } = await supabase.from('customers').select('id,c_coins').eq('tenant_id', tenantId).ilike('phone', `%${tail}%`).limit(1).maybeSingle(); if (data) return data as any }
    }
    return null
  }
  // Deduct the fee from the customer's balance + log a "Cancellation fee […]" row.
  const chargeCancelFee = async (b: Booking, feeAmount: number) => {
    const fee = Math.round(feeAmount * 100) / 100
    if (fee <= 0) return
    const cust = await findBookingCustomer(b)
    if (!cust) return
    const newBal = Math.max(0, Math.round(((cust.c_coins ?? 0) - fee) * 100) / 100)
    await supabase.from('customers').update({ c_coins: newBal }).eq('id', cust.id)
    const description = `Cancellation fee [${b.id}]`
    await supabase.from('c_coins_transactions').insert({ tenant_id: tenantId, customer_id: cust.id, amount: -fee, type: 'deducted', description })
    broadcastCustomerChanged(cust.id, { balance: newBal, txns: [{ amount: -fee, type: 'deducted', description }] })
  }
  // Ask the admin whether to charge the fee (only when one applies), then resolve
  // the amount to charge. For a CREDIT fee (unpaid booking), STOP the cancellation
  // when the customer's credit can't cover it — a partial deduction is never made.
  // Returns { blocked } so callers abort the cancel entirely.
  const resolveCancelFee = async (b: Booking | null | undefined): Promise<{ feeToCharge: number; blocked: boolean }> => {
    const fee = cancelFeeFor(b)
    if (!fee.applicable || !b) return { feeToCharge: 0, blocked: false }
    const cur = tenantSettings?.currency ?? 'RM'
    const charge = await ask(
      `This booking is within the cancellation-fee window.\n\n` +
      `Charge the ${cur}${fee.amount.toFixed(2)} cancellation fee? It will be ${fee.fromRefund ? 'withheld from the refund' : "deducted from the customer's account credit"}.\n\n` +
      `OK = charge fee    ·    Cancel = waive`)
    if (!charge) return { feeToCharge: 0, blocked: false }
    // Credit fee: require enough balance, or stop the cancel (admin can't reload
    // for the customer). The admin can retry and waive, or the customer tops up.
    if (!fee.fromRefund) {
      const cust = await findBookingCustomer(b)
      const bal = Math.max(0, Number(cust?.c_coins ?? 0))
      if (bal < fee.amount) {
        await tell(
          `Not enough account credit to charge the cancellation fee — cancellation stopped.\n\n` +
          `The customer has ${cur}${bal.toFixed(2)} but the fee is ${cur}${fee.amount.toFixed(2)}.\n\n` +
          `Ask them to top up, or cancel again and choose "waive".`)
        return { feeToCharge: 0, blocked: true }
      }
    }
    return { feeToCharge: fee.amount, blocked: false }
  }

  const handleStatusChange  = async (id: string, status: BookingStatus) => {
    // Ask about the cancellation fee BEFORE the status flips (the refund runs
    // right after), so the admin decides on a booking that still exists. A
    // credit fee the customer can't cover STOPS the cancel (blocked).
    const feeBooking  = bookings.find(b => b.id === id) ?? null
    let feeToCharge = 0
    if (status === 'cancelled') {
      const r = await resolveCancelFee(feeBooking)
      if (r.blocked) return
      feeToCharge = r.feeToCharge
    }
    await updateBooking.mutateAsync({ id, updates: { status } })
    // Cancelling a booking refunds its settled bills the same way a refund /
    // delete does (points back; invoice kept or flipped per the setting).
    if (status === 'cancelled') {
      await refundBookingBills(id, { cancelFee: feeToCharge })
      if (feeToCharge > 0 && feeBooking) await chargeCancelFee(feeBooking, feeToCharge)
    }
    // Notification emails (best-effort; the tenant's settings gate delivery).
    if (status === 'confirmed') void notifyBooking(tenantId, 'booking_confirmed', id)
    if (status === 'cancelled') void notifyBooking(tenantId, 'booking_cancelled', id)
    if (status === 'completed') void notifyBooking(tenantId, 'job_complete', id)
  }
  const handlePaymentChange = async (id: string, payment_status: PaymentStatus) => {
    // Snapshot previous status BEFORE the optimistic mutation overwrites it.
    // wasPackage (below) needs the old value to decide whether to deduct the
    // package amount from the addon-balance bill. Reading bookings.find() after
    // mutateAsync would always see the new status due to optimistic update.
    const prevPaymentStatus = bookings.find(b => b.id === id)?.payment_status
    await updateBooking.mutateAsync({ id, updates: { payment_status } })

    // Auto-generate billing when marking as paid/cash/redemption
    if (payment_status === 'paid' || payment_status === 'cash' || payment_status === 'redemption') {
      const booking = bookings.find(b => b.id === id)
        ?? (await supabase.from('appointments').select('*').eq('id', id).maybeSingle()).data as any
      if (!booking) return
      if (!booking.customer_name && booking.guest_name) booking.customer_name = booking.guest_name
      if (!booking.customer_email && booking.guest_email) booking.customer_email = booking.guest_email
      if (!booking.customer_phone && booking.guest_phone) booking.customer_phone = booking.guest_phone
      if (!booking.booking_date && booking.appointment_date) booking.booking_date = booking.appointment_date
      if (!booking.start_time && booking.appointment_time) booking.start_time = booking.appointment_time
      const svc = services.find(s => s.id === booking.service_id)
      const b = booking as any

      let custMem: any = null
      const phone = booking.customer_phone?.trim()
      if (phone) {
        const { data } = await supabase.from('customers')
          .select('is_member,c_coins_start,c_coins_expires')
          .eq('tenant_id', tenantId)
          .ilike('phone', `%${phone.replace(/\D/g, '').slice(-8)}%`)
          .limit(1).maybeSingle()
        custMem = data
      }
      const memberOnDate = booking.member_at_booking ?? isMemberOnDate(custMem ?? {}, booking.booking_date ?? '')
      const { data: peakRulesRows } = await supabase.from('peak_pricing_rules')
        .select('name,start_date,end_date,adjust_type,adjust_value,member_adjust_value,member_mode,round_up,service_ids,members_exempt,is_active')
        .eq('tenant_id', tenantId).eq('is_active', true)
      const emReg = peakServiceMember(booking.booking_date ?? '', booking.service_id, memberOnDate, (peakRulesRows ?? []) as PeakRule[])
      const price = applyPeak(resolveSlotPrice(svc, booking.start_time ?? '', emReg), booking.booking_date ?? '', booking.service_id, memberOnDate, (peakRulesRows ?? []) as PeakRule[])

      const addonIds: string[] = b.selected_addon_ids ?? []
      let addonItems: Array<{ description: string; quantity: number; unit_price: number; amount: number }> = []
      if (addonIds.length > 0) {
        const { data: addons } = await supabase.from('service_addons').select('id,name,price,is_member_special,member_price').in('id', addonIds)
        // Order by addonIds (pick order) — `.in()` returns DB order, but 'single'
        // mode gives the member price to the FIRST-picked special.
        const byId = new Map((addons ?? []).map((a: any) => [a.id, a]))
        const rows = addonIds.map(id => byId.get(id)).filter(Boolean).map((a: any) => ({ id: a.id, name: a.name ?? 'Add-on', price: Number(a.price ?? 0), is_member_special: a.is_member_special === true, member_price: Number(a.member_price ?? 0) }))
        // Add-ons follow their own member flag when set (a member's add-on stays
        // member-priced even if the SERVICE was settled as non-member); else the service's.
        const addonMember = (b.addons_member ?? memberOnDate) as boolean
        const eff = priceMemberAddonSet(rows, addonMember, memberAddonMode)
        addonItems = rows.map(a => {
          const p = eff.get(a.id) ?? a.price
          return { description: a.name, quantity: 1, unit_price: p, amount: p }
        })
      }
      const items = [
        // Same `Service · date · BK-…` label the server-generated invoices use,
        // so single-booking bills read identically wherever they were created.
        { description: [svc?.name ?? 'Service', String(booking.booking_date ?? '').slice(0, 10), formatBookingId(id)].filter(Boolean).join(' · '), quantity: 1, unit_price: price, amount: price },
        ...addonItems,
      ]
      // Special Discount frozen on the booking. Netted off the total here and
      // carried as discount_amount on the document, so the invoice prints
      // Subtotal → Discount → Total rather than a shrunken service line.
      const sdMark = Math.max(0, Number(b.special_discount_amount ?? 0) || 0)
      // The rate, so the invoice can print "Discount (50%)". 0 for a flat amount.
      const sdMarkCfg = readSpecialDiscount(tenantSettings as any)
      const sdMarkRate = sdMarkCfg.type === 'percentage' ? sdMarkCfg.value : 0
      const total = Math.max(0, Math.round((items.reduce((s, i) => s + i.amount, 0) - sdMark) * 100) / 100)

      // Check redeemed points for this booking
      let redeemedAmount = 0
      // Money already refunded for this booking (paid/cash bills credited back as
      // points on a prior refund). The refunded invoice KEEPS its 'paid' status, so
      // without this it would still count as `priorPaidTotal` below and net the new
      // bill to zero — meaning re-marking Paid/Cash after a refund generates nothing.
      let refundedMoney = 0
      // The booking's own customer first — the refund credit is written to
      // that one (refundBookingBills). A phone-tail match could land on another
      // account, see no refund, and net a re-marked Paid/Cash to zero: no bill
      // after Cash → Refund → Paid (2026-12-05).
      let cust2: { id: string } | null = b.customer_id ? { id: String(b.customer_id) } : null
      if (!cust2 && phone) {
        const { data } = await supabase.from('customers')
          .select('id').eq('tenant_id', tenantId)
          .ilike('phone', `%${phone.replace(/\D/g, '').slice(-8)}%`)
          .limit(1).maybeSingle()
        cust2 = data as { id: string } | null
      }
      {
        if (cust2) {
          // Get net active redeemed amount (redemption deductions minus point-refunds).
          // Order chronologically so `deducts[last]` is the NEWEST redemption — without
          // this the DB returns rows in arbitrary order, and a booking with more than one
          // redemption (e.g. redeem 30, refund, redeem 31) could bill against the stale
          // 30 instead of the current 31, landing 1 short on the balance.
          const { data: txns } = await supabase.from('c_coins_transactions')
            .select('amount,type,description').eq('customer_id', cust2.id)
            .ilike('description', `%[${id}]%`)
            .order('created_at', { ascending: true })
          // Only REDEMPTION deductions count here — a "Cancellation fee" is also a
          // 'deducted' row but isn't redeemed points.
          const deducts = (txns ?? [])
            .filter(t => t.type === 'deducted' && /redeem/i.test(String(t.description ?? '')))
            .map(t => Math.abs(t.amount))
          // Point-refunds only. The money-back credit ("Refund credit from <doc> …")
          // is ALSO an 'earned' row but returns paid MONEY, not redeemed points — so
          // counting it here wrongly made deducts look already-refunded, dropping the
          // "Points Redeemed" line and leaving a full-price invoice tagged redemption.
          const refundCount = (txns ?? [])
            .filter(t => t.type === 'earned' && !String(t.description ?? '').startsWith('Refund credit from'))
            .length
          // Only count the latest active deduction (deductions > refunds means last deduction is active)
          if (deducts.length > refundCount) {
            redeemedAmount = deducts[deducts.length - 1]
          }
          // The money-back credit is written as "Refund credit from <doc> [bookingId]"
          // by both the single and combined refund paths — sum it to offset prior paid.
          refundedMoney = (txns ?? [])
            .filter(t => t.type === 'earned' && String(t.description ?? '').startsWith('Refund credit from'))
            .reduce((s, t) => s + Math.abs(Number(t.amount) || 0), 0)
        }
      }

      // Check if previous status was package — only bill addon balance.
      // Use the pre-mutation snapshot so optimistic updates don't fool us.
      const wasPackage = prevPaymentStatus === 'package'

      // Sum of bills already finalised against this booking. If positive, we're billing
      // an addon top-up for a previously paid booking — subtract that from the new bill so
      // we only charge the delta, and surface it as a "Previously paid" deduction line so
      // the receipt shows the full math.
      //
      // Pull line items along with the bill totals so we can detect any prior "Package
      // Applied" entries. When the package was previously applied via a top-up bill's
      // line item (the first transition from package→cash/paid embeds it), subsequent
      // top-ups need to subtract that historical package value too — otherwise the new
      // bill's total includes the package portion that's already been settled by the
      // package session, ballooning the chunk (e.g. 207 → 147 instead of 30).
      //
      // Redemption also needs special care: when a redemption bill already exists, its
      // total_amount equals the redeemed points value, so subtracting BOTH
      // `redeemedAmount` and the redemption bill would double-count. Split the priors by
      // method and use max(redeemBillSum, redeemedAmount) for the redemption portion.
      const { data: priorBills } = await supabase.from('billing_documents')
        .select('total_amount,payment_status,billing_document_items(amount,description,appointment_id)')
        .eq('tenant_id', tenantId)
        .ilike('notes', `%[${id}]%`)
        .in('payment_status', ['paid', 'cash', 'redemption'])
      // A COMBINED (multi-slot) invoice carries EVERY slot's total, but this booking
      // only owns its own line items. Counting the whole invoice total here would make
      // `priorPaidTotal` dwarf the single-slot bill and net it to zero — so a refunded
      // slot could never be re-billed. Use the slot's share (its own appointment_id-
      // tagged items) for combined invoices; the full total for single-booking bills.
      const priorPaidShare = (b: any) => {
        const items = ((b.billing_document_items ?? []) as Array<{ amount: number; appointment_id: string | null }>)
        const taggedIds = [...new Set(items.map(it => it.appointment_id).filter(Boolean))]
        if (taggedIds.length > 1) {
          return Math.round(items.filter(it => it.appointment_id === id)
            .reduce((s, it) => s + Number(it.amount ?? 0), 0) * 100) / 100
        }
        return Number(b.total_amount ?? 0)
      }
      const priorPaidNonRedeem = Math.max(0, (priorBills ?? [])
        .filter((b: any) => b.payment_status !== 'redemption')
        .reduce((sum: number, b: any) => sum + priorPaidShare(b), 0) - refundedMoney)
      const priorPaidRedeem = (priorBills ?? [])
        .filter((b: any) => b.payment_status === 'redemption')
        .reduce((sum: number, b: any) => sum + Number(b.total_amount ?? 0), 0)
      const priorPkgApplied = (priorBills ?? []).reduce((sum: number, b: any) => {
        const pkgItems = ((b as any).billing_document_items ?? [])
          .filter((it: any) => (it.description ?? '').toLowerCase().includes('package applied'))
        return sum + pkgItems.reduce((s: number, it: any) => s + Math.abs(Number(it.amount ?? 0)), 0)
      }, 0)
      const redemptionSettled = Math.max(priorPaidRedeem, redeemedAmount)
      // Use the immediate transition's price when we're leaving package right now;
      // otherwise fall back to whatever was historically applied via prior bill items.
      const packageDeduction = Math.max(wasPackage ? price : 0, priorPkgApplied)
      const priorPaidTotal = priorPaidNonRedeem + redemptionSettled

      const isFullRedeem = payment_status === 'redemption' && redeemedAmount >= total
      // Partial redemption also generates a redemption billing doc (with total = 0 —
      // no money changed hands). The balance that's still due is handled by a later
      // top-up bill when the user marks Paid/Cash on the Balance Due row.
      const isPartialRedeem = payment_status === 'redemption' && redeemedAmount > 0 && redeemedAmount < total
      const isRedemptionBill = isFullRedeem || isPartialRedeem
      const billingTotal = isRedemptionBill ? 0 : Math.max(0, total - packageDeduction - priorPaidTotal)
      const taxRate = tenantSettings?.tax_rate ?? 0
      // Honour tax mode + round-up (was hard-coded exclusive with no round-up).
      const { tax: taxAmount, total: totalWithTax } = computeTax(
        billingTotal, taxRate, (tenantSettings?.tax_mode ?? 'exclusive') as TaxMode, (tenantSettings as any)?.tax_round_up === true)

      // Nothing left to bill (e.g. user re-clicked Mark as Cash on a fully paid booking
      // with no new addons). Skip the duplicate insert. Redemption bills (full or
      // partial) bypass this guard since their total_amount is intentionally 0.
      if (billingTotal <= 0.001 && !isRedemptionBill) {
        qc.invalidateQueries({ queryKey: ['booking-redeem-map'] })
        qc.invalidateQueries({ queryKey: ['booking-billing-map'] })
      qc.invalidateQueries({ queryKey: ['booking-paid-snapshots'] })
        // This exit was silent, so "no bill was created" had no explanation.
        if (total <= 0.001) {
          alert(`No bill was created: this booking's price works out to ${tenantSettings?.currency ?? 'RM'}0.\n\nCheck that its service (${svc?.name ?? 'not found'}) still has a price for ${String(booking.start_time ?? '').slice(0, 5) || 'this time'} in Services.`)
        } else if (wasPackage || packageDeduction > 0) {
          // Package-covered booking with nothing extra to bill — expected.
        } else {
          alert(`No new bill was created: earlier bills already cover this booking (${tenantSettings?.currency ?? 'RM'}${priorPaidTotal.toFixed(2)} of ${tenantSettings?.currency ?? 'RM'}${total.toFixed(2)}).\n\nIf one of those was refunded, choose Refund on it first — or tell us, since a refund should have freed it.`)
        }
        return
      }

      // Build billing items.
      // Clean add-on top-up on an already-PAID booking (no package, no redemption):
      // itemize EXACTLY like the customer self-add invoice (finalizeBookingAddon) —
      // the already-paid service + prior add-ons show at RM0.00 and only the NEW
      // add-ons carry a price. No "Previously paid" deduction line. This makes an
      // admin-added top-up look identical to a customer-added one.
      const isPaidAddonTopUp = priorPaidNonRedeem > 0 && priorPaidRedeem === 0 &&
        redeemedAmount === 0 && !wasPackage && !isRedemptionBill
      let billingItems: typeof items
      if (isPaidAddonTopUp) {
        const svcName = svc?.name ?? 'Service'
        const specialDesc = new Set(['Previously paid', 'Previously redeemed', 'Package Applied', 'Points Redeemed', 'Balance Top-Up', 'Balance Top-Up after Reschedule'])
        // Multiset of add-on line names already billed on prior paid/cash bills, so
        // an add-on that was paid before shows at RM0 and only genuinely-new ones
        // are priced. Skip the service line and the synthetic deduction lines.
        const priorAddonNames: string[] = []
        for (const pb of (priorBills ?? []) as any[]) {
          if (pb.payment_status === 'redemption') continue
          for (const it of (pb.billing_document_items ?? [])) {
            const d = String(it.description ?? '')
            // Service lines now read `Service · date · BK-…` (legacy bills carry the
            // bare name) — recognize both so they never count as prior ADD-ONS.
            if (Number(it.amount ?? 0) <= 0 || specialDesc.has(d) || d === svcName || d.includes('BK-')) continue
            priorAddonNames.push(d)
          }
        }
        const remaining = [...priorAddonNames]
        const alreadyPaid = (name: string) => { const i = remaining.indexOf(name); if (i >= 0) { remaining.splice(i, 1); return true } return false }
        billingItems = [
          { description: [svcName, String(booking.booking_date ?? '').slice(0, 10), formatBookingId(id)].filter(Boolean).join(' · '), quantity: 1, unit_price: 0, amount: 0 },
          ...addonItems.map(a => alreadyPaid(a.description) ? { ...a, unit_price: 0, amount: 0 } : a),
        ]
        // What the add-ons don't explain is a change in the service's own price —
        // a customer reschedule to a dearer date/service. Its own line, so the
        // bill never reads RM0.00 items adding up to a non-zero total.
        const linesSum = billingItems.reduce((s, it) => s + Number(it.amount ?? 0), 0)
        const diff = Math.round((billingTotal - linesSum) * 100) / 100
        if (diff > 0.005) {
          const { data: ra } = await supabase.from('appointments').select('customer_reschedule_count').eq('id', id).maybeSingle()
          const label = Number((ra as any)?.customer_reschedule_count ?? 0) > 0 ? 'Balance Top-Up after Reschedule' : 'Balance Top-Up'
          billingItems = [...billingItems, { description: label, quantity: 1, unit_price: diff, amount: diff }]
        }
      } else {
        billingItems = items
        // Redemption offset — always labelled "Points Redeemed" so the receipt reads
        // "settled by points". Whether this bill records the redemption itself (no prior
        // redemption bill) or reflects points already redeemed on a prior bill, the line
        // is the same. Refunding the SAME redeemed points twice is prevented by the
        // cross-document guard in refundPointsForDoc / refundBookingBills (a refund only
        // fires while a booking's redemption deductions still outnumber its point-refunds),
        // and the Refunds note dedupes the returned-points line per booking.
        const hasPriorRedemptionBill = (priorBills ?? []).some((b: any) => b.payment_status === 'redemption')
        const redeemLineAmt = (redeemedAmount > 0 && !hasPriorRedemptionBill) ? redeemedAmount : redemptionSettled
        if (redeemLineAmt > 0) {
          billingItems = [...billingItems, { description: 'Points Redeemed', quantity: 1, unit_price: -redeemLineAmt, amount: -redeemLineAmt }]
        }
        if (wasPackage) {
          billingItems = [...billingItems, { description: 'Package Applied', quantity: 1, unit_price: -price, amount: -price }]
        }
        // MONEY previously paid (net of refunds) only — the redemption portion is shown
        // separately above (as "Points Redeemed" / "Previously redeemed"), so lumping it
        // into "Previously paid" here would both double-deduct and mislabel points as cash.
        if (priorPaidNonRedeem > 0) {
          billingItems = [...billingItems, { description: 'Previously paid', quantity: 1, unit_price: -priorPaidNonRedeem, amount: -priorPaidNonRedeem }]
        }
      }

      // Generate document number (always invoice for redemption)
      const isCash = payment_status === 'cash'
      const fmtKey  = isCash ? 'cashbill' : 'invoice'
      const defaultPrefix = isCash ? (tenantSettings?.cashbill_prefix ?? 'CB') : (tenantSettings?.invoice_prefix ?? 'IV')
      const fmtCfg = tenantSettings?.pdf_template_config?.number_format?.[fmtKey]
      const sep     = fmtCfg?.separator ?? ''
      const padding = fmtCfg?.padding   ?? 4
      const inclYr  = fmtCfg?.include_year ?? true
      const yrFmt   = fmtCfg?.year_format  ?? 'short-k'
      const pfx     = fmtCfg?.prefix ?? defaultPrefix
      const yearStr = (() => {
        if (!inclYr) return ''
        const y = new Date().getFullYear()
        if (yrFmt === 'full')  return String(y)
        if (yrFmt === 'short') return String(y).slice(2)
        return String(y).slice(0, 1) + 'K' + String(y).slice(2)
      })()
      const docType = isCash ? 'cash_bill' : 'invoice'
      const { data: existing } = await supabase
        .from('billing_documents').select('document_number')
        .eq('tenant_id', tenantId).eq('document_type', docType)
      const staticPrefix = `${pfx}${sep}${yearStr}${sep}`
      const nums = (existing ?? []).map(r => {
        let tail = r.document_number
        if (tail.startsWith(staticPrefix)) tail = tail.slice(staticPrefix.length)
        else { tail = tail.replace(/^[A-Za-z\-]+/, '').replace(/^[\-\/]/, '').replace(/^\d{0,1}K?\d{2,4}/, '').replace(/^[\-\/]/, '') }
        return parseInt(tail, 10)
      }).filter(n => !isNaN(n) && n > 0)
      const next = nums.length ? Math.max(...nums) + 1 : 1
      const docNumber = `${staticPrefix}${String(next).padStart(padding, '0')}`

      // Get full customer details (country code + address)
      let fullPhone = booking.customer_phone ?? ''
      let custAddress = ''
      if (phone) {
        const { data: custFull } = await supabase.from('customers')
          .select('phone_country_code,phone,address,unit_number,postcode,city')
          .eq('tenant_id', tenantId)
          .ilike('phone', `%${phone.replace(/\D/g, '').slice(-8)}%`)
          .limit(1).maybeSingle()
        if (custFull) {
          const cc = custFull.phone_country_code ?? '+60'
          const ph = custFull.phone ?? booking.customer_phone ?? ''
          fullPhone = ph.startsWith('+') ? ph : `${cc} ${ph}`
          custAddress = [custFull.unit_number, custFull.address, custFull.postcode, custFull.city].filter(Boolean).join(', ')
        }
      }

      const billingPayload = {
        tenant_id: tenantId,
        number: docNumber,
        date: format(new Date(), 'yyyy-MM-dd'),
        customer_name: booking.customer_name,
        customer_email: booking.customer_email,
        customer_phone: fullPhone,
        customer_address: custAddress,
        notes: `booking:[${id}]`,
        status: 'draft' as const,
        payment_status: isRedemptionBill ? 'redemption' : payment_status,
        items: billingItems,
        subtotal: Math.round((billingTotal + sdMark) * 100) / 100,
        ...(sdMark > 0 ? { discount_amount: sdMark, ...(sdMarkRate > 0 ? { discount_rate: sdMarkRate } : {}) } : {}),
        tax_rate: taxRate,
        tax_amount: taxAmount,
        total: totalWithTax,
      }

      if (isCash) {
        await createCashBill.mutateAsync(billingPayload as any)
      } else {
        await createInvoice.mutateAsync(billingPayload as any)
      }
      qc.invalidateQueries({ queryKey: ['booking-redeem-map'] })
      qc.invalidateQueries({ queryKey: ['booking-billing-map'] })
      qc.invalidateQueries({ queryKey: ['booking-paid-snapshots'] })
      // The just-created bill carries the "Package Applied" line when wasPackage was true.
      // Invalidate the detail-modal's pkg-applied probe so it picks up the new line item
      // instantly instead of waiting 60s for the staleTime to expire.
      qc.invalidateQueries({ queryKey: ['booking-pkg-applied', id] })
      // Same reason — refresh the prior-billed-total probe so the modal's addon Balance Due
      // hides as soon as the top-up bill is recorded.
      qc.invalidateQueries({ queryKey: ['booking-billed-total', id] })
    }

    // Mark associated billing as refund — billing hooks handle all point logic.
    // A booking can have multiple finalised bills (original + addon top-ups), so refund
    // every one of them. Each update is awaited individually inside a try/catch so a
    // single failure (network blip, RLS, malformed row) can't halt the loop and leave
    // the remaining bills stuck as Paid/Cash — exactly the symptom the user reported
    // when the 2nd addon's bill wasn't getting refunded.
    if (payment_status === 'refund') {
      // Credit points back; keep or flip the invoice per the tenant setting.
      const refunded = await refundBookingBills(id)
      // Nothing to refund used to finish silently, which read as "Refund is
      // broken" (2026-12-05: a booking marked Cash/Paid whose bill was never
      // created). Say so — the redeemed-points path in the modal is separate.
      if (refunded === 0) {
        alert('No paid or cash bill was found for this booking, so no money was refunded and no Refunds document was created.\n\nThe booking is marked Refund. If it was paid, create its bill first (choose Cash or Paid), then choose Refund again.')
      }
    }
  }
  // The modal fires this without waiting, so a failure here (e.g. the bill
  // insert being refused) vanished: the booking read Cash/Paid with no bill
  // behind it, and a later Refund had nothing to refund (2026-12-05). Report
  // it and put the payment back to what it was.
  const handlePaymentChangeSafe = async (id: string, payment_status: PaymentStatus) => {
    const prev = bookings.find(b => b.id === id)?.payment_status
    try {
      await handlePaymentChange(id, payment_status)
    } catch (err) {
      console.error('Payment change failed:', err)
      const msg = (err as any)?.message ?? String(err)
      if (prev && prev !== payment_status && (payment_status === 'paid' || payment_status === 'cash' || payment_status === 'redemption')) {
        try { await updateBooking.mutateAsync({ id, updates: { payment_status: prev } }) } catch { /* reported below */ }
      }
      invalidateBilling(qc)
      qc.invalidateQueries({ queryKey: ['booking-paid-snapshots'] })
      alert(`The payment change didn't save: ${msg}\n\n${prev && prev !== payment_status ? `The payment was put back to "${prev}".` : ''} Please try again.`)
    }
  }

  const handleDelete = async (id: string) => {
    if (!(await ask('Delete this booking?'))) return

    // Snapshot the booking BEFORE the optimistic remove, so the background refund
    // work has the data it needs after we drop it from the cache.
    const cachedBooking = bookings.find(b => b.id === id) ?? null
    // Cancellation fee: ask now, while the booking + its billed snapshot still
    // exist (the optimistic clear below drops them). A credit fee the customer
    // can't cover STOPS the delete (blocked). 0 = waive / not applicable.
    const feeResolved = await resolveCancelFee(cachedBooking)
    if (feeResolved.blocked) return
    const feeToCharge = feeResolved.feeToCharge

    // Optimistic UI: close the modal and drop the card from the calendar instantly.
    // The booking-paid-snapshots cache also drops its entry so the badge calc doesn't
    // briefly count the about-to-be-refunded bills.
    // Marked as deleting first, so that while the refunds run in the background a
    // refetch triggered by ANOTHER delete can't pull this card back onto the
    // calendar for a moment (the flicker when deleting several in a row).
    markBookingDeleting(id)
    setSelectedBooking(null)
    qc.setQueriesData<Booking[]>({ queryKey: ['bookings'] }, old => old?.filter(b => b.id !== id) ?? old)
    qc.setQueriesData<any>({ queryKey: ['booking-paid-snapshots', tenantId] }, (old: any) => {
      if (!old) return old
      const { [id]: _b, ...billedTotal } = old.billedTotal ?? {}
      const { [id]: _t, ...billedTax   } = old.billedTax   ?? {}
      const { [id]: _ts, ...billedSubtotal } = old.billedSubtotal ?? {}
      const { [id]: _tr, ...billedTaxRate } = old.billedTaxRate ?? {}
      const { [id]: _tm, ...billedTaxMode } = old.billedTaxMode ?? {}
      const { [id]: _p, ...pkgApplied  } = old.pkgApplied  ?? {}
      const { [id]: _r, ...breakdown   } = old.breakdown   ?? {}
      const { [id]: _bl, ...bills      } = old.bills       ?? {}
      const { [id]: _bs, ...billedServices } = old.billedServices ?? {}
      // Preserve every sub-map in the snapshot — dropping `bills` here
      // crashed the detail modal on the next click (TypeError reading
      // properties of undefined).
      return { billedTotal, billedTax, billedSubtotal, billedTaxRate, billedTaxMode, pkgApplied, breakdown, bills, billedServices }
    })
    // Optimistically drop the booking from the sidebar's stats counters so the
    // Total / Pending / Confirmed / Completed numbers tick down in the same paint
    // as the card disappears. Without this, the stats query refetches in the
    // background but the user briefly sees the old count.
    if (cachedBooking) {
      qc.setQueriesData<any>({ queryKey: ['booking-stats', tenantId] }, (old: any) => {
        if (!old) return old
        const status = cachedBooking.status
        return {
          total:     Math.max(0, (old.total     ?? 0) - 1),
          pending:   Math.max(0, (old.pending   ?? 0) - (status === 'pending'   ? 1 : 0)),
          confirmed: Math.max(0, (old.confirmed ?? 0) - (status === 'confirmed' ? 1 : 0)),
          completed: Math.max(0, (old.completed ?? 0) - (status === 'completed' ? 1 : 0)),
        }
      })
    }
    // Linked invoices always KEEP their status/content on delete (the old
    // "Keep invoice status on refund" toggle was removed — permanently on);
    // the credit below is the refund, recorded as a Refunds document.

    // Background: refund any paid bills, revert package, refund redeemed points,
    // then actually delete the row. Wrapped so any rejection doesn't break the
    // surrounding handler — the optimistic UI stays consistent because the bookings
    // query will refetch on the deleteBooking mutation's onSuccess regardless.
    void (async () => {
      const booking = cachedBooking
        ?? (await supabase.from('appointments').select('*').eq('id', id).maybeSingle()).data as any
      if (booking) {
          // Resolve the customer whose points to refund. Prefer the
          // appointment's customer_id — it's the authoritative link for a
          // signed-in booking, and the `bookings` view doesn't expose it, so
          // read it straight off the row. Fall back to the phone lookup for
          // guest bookings. Using customer_id fixes paid bookings whose
          // guest_phone was blank or didn't match the customers.phone format,
          // which used to make `cust` null and silently skip the whole refund.
          const { data: apptRow } = await supabase.from('appointments')
            .select('customer_id, guest_phone').eq('id', id).maybeSingle()
          let cust: { id: string; c_coins: number } | null = null
          if (apptRow?.customer_id) {
            const { data } = await supabase.from('customers')
              .select('id,c_coins').eq('id', apptRow.customer_id).maybeSingle()
            cust = data as any
          }
          if (!cust) {
            const phone = (booking.customer_phone ?? booking.guest_phone ?? apptRow?.guest_phone ?? '').trim().replace(/\D/g, '').slice(-8)
            if (phone) {
              const { data } = await supabase.from('customers')
                .select('id,c_coins').eq('tenant_id', tenantId)
                .ilike('phone', `%${phone}%`).limit(1).maybeSingle()
              cust = data as any
            }
          }
          if (cust) {
          // 1. Revert package session if any — independent of the refund
          // math, so it runs concurrently with the lookups below.
          const packageRevert = (async () => {
            if (!booking.service_id) return
            const { data: pkgs } = await supabase.from('customer_packages')
              .select('id,used_sessions')
              .eq('customer_id', cust.id)
              .eq('service_id', booking.service_id)
            for (const pkg of pkgs ?? []) {
              const { data: usage } = await supabase.from('customer_package_usages')
                .select('id').eq('package_id', pkg.id)
                .eq('used_date', booking.booking_date ?? '')
                .limit(1)
              if (usage?.length) {
                await supabase.from('customer_package_usages').delete().eq('id', usage[0].id)
                await supabase.from('customer_packages')
                  .update({ used_sessions: Math.max(0, (pkg.used_sessions ?? 1) - 1) })
                  .eq('id', pkg.id)
                break
              }
            }
          })()

          // 2+3. One parallel sweep instead of the old per-bill sequential
          // read-modify-write chain (which took seconds of round-trips before
          // the points landed back): fetch the linked bills and the latest
          // redemption deduction together, apply the WHOLE refund (money +
          // redeemed points) as a single balance write, then flip bill
          // statuses / insert history rows concurrently.
          const [{ data: docs }, { data: latestDeduct }] = await Promise.all([
            supabase.from('billing_documents')
              .select('id,document_number,total_amount,subtotal,payment_status,notes,billing_document_items(id,appointment_id,amount)')
              .eq('tenant_id', tenantId)
              .ilike('notes', `%[${id}]%`),
            supabase.from('c_coins_transactions')
              .select('amount').eq('customer_id', cust.id).eq('type', 'deducted')
              .ilike('description', `%[${id}]%`)
              .order('created_at', { ascending: false })
              .limit(1),
          ])

          // Classify each linked bill: a COMBINED (multi-slot) invoice has line
          // items tagged with appointment_id for more than one booking. For those
          // we refund ONLY this slot's share (its own line items) and later shrink
          // the invoice; single-booking bills refund their whole total as before.
          const classify = (d: any) => {
            const items = ((d.billing_document_items ?? []) as Array<{ id: string; appointment_id: string | null; amount: number }>)
            const taggedIds = [...new Set(items.map(it => it.appointment_id).filter(Boolean))] as string[]
            const combined = taggedIds.length > 1
            const slotItems = items.filter(it => it.appointment_id === id)
            const slotSum = Math.round(slotItems.reduce((s, it) => s + Number(it.amount ?? 0), 0) * 100) / 100
            // Combined-invoice lines are PRE-tax; scale this slot's share up to
            // its TAX-INCLUSIVE amount (total_amount / subtotal) so the delete
            // refund returns exactly what was paid, tax included.
            const sub = Number(d.subtotal ?? 0)
            const tot = Number(d.total_amount ?? 0)
            const taxScale = sub > 0 && tot > 0 ? tot / sub : 1
            const slotSumWithTax = Math.round(slotSum * taxScale * 100) / 100
            const amt = combined ? slotSumWithTax : (Number(d.total_amount) || 0)
            return { combined, slotItems, slotSum, taggedIds, amt }
          }
          // Money refund: paid/cash bill totals (or this slot's share) come back as points.
          const paidDocs = (docs ?? [])
            .filter(d => (d.payment_status === 'paid' || d.payment_status === 'cash'))
            .map(d => ({ d, ...classify(d) }))
            .filter(x => x.amt > 0)
          // Idempotency keyed on the BOOKING id, not the invoice number.
          // Invoice numbers get REISSUED after deletes, so a stale "Refund
          // credit from <number>" for a since-reused number would wrongly
          // make this fresh paid booking look already-refunded and skip the
          // credit entirely. This booking gets one money refund; if a
          // "Refund credit …[id]" row already exists (a prior mark-refund /
          // cancel), skip. Otherwise credit every linked paid/cash bill.
          let moneyDocs = paidDocs
          if (paidDocs.length) {
            const { data: priorCredit } = await supabase.from('c_coins_transactions')
              .select('id').eq('customer_id', cust.id).eq('type', 'earned')
              .ilike('description', `Refund credit from %[${id}]%`).limit(1)
            if (priorCredit?.length) moneyDocs = []
          }
          let moneyRefund = moneyDocs.reduce((s, x) => s + x.amt, 0)

          // Redeemed-points refund: the latest deduction — but only if this
          // booking's redeemed points haven't already been returned (a prior
          // refund/cancel). Same guard billingPointsOnSave uses: refund only
          // while deductions still outnumber refunds.
          let redeemedAmt = Math.abs(latestDeduct?.[0]?.amount ?? 0)
          if (redeemedAmt > 0) {
            const { data: bookingTxns } = await supabase.from('c_coins_transactions')
              .select('type,description').eq('customer_id', cust.id).ilike('description', `%[${id}]%`)
            // Redemption deductions vs POINT-refunds only — the money "Refund credit
            // from …" credit is also 'earned' but returns cash, not points, so it must
            // not count toward "redeemed points already returned".
            const deductCount = (bookingTxns ?? []).filter(t => t.type === 'deducted' && /redeem/i.test(String(t.description ?? ''))).length
            const refundCount = (bookingTxns ?? []).filter(t => t.type === 'earned' && !String(t.description ?? '').startsWith('Refund credit from')).length
            if (refundCount >= deductCount) redeemedAmt = 0
          }
          // Already credited back when the customer moved this booking to a
          // cheaper slot (rescheduleRefund.ts): money first, then points.
          {
            let left = await rescheduleHoldBack(`[${id}]`, cust.id)
            if (left > 0) {
              const r2 = (n: number) => Math.round(n * 100) / 100
              moneyDocs = moneyDocs.map(x => { const take = Math.min(left, x.amt); left = r2(left - take); return { ...x, amt: r2(x.amt - take) } })
                .filter(x => x.amt > 0.001)
              moneyRefund = moneyDocs.reduce((s, x) => s + x.amt, 0)
              if (left > 0) redeemedAmt = Math.max(0, r2(redeemedAmt - left))
            }
          }

          if (moneyRefund > 0 || redeemedAmt > 0) {
            const { data: freshCust } = await supabase.from('customers')
              .select('c_coins').eq('id', cust.id).single()
            const currentCoins = Number(freshCust?.c_coins ?? cust.c_coins ?? 0)
            const newBalance = Math.round((currentCoins + moneyRefund + redeemedAmt) * 100) / 100
            await supabase.from('customers').update({ c_coins: newBalance }).eq('id', cust.id)
            // Balance is live — ping the customer's /account NOW (with the new
            // balance AND the exact history rows) instead of after the delete
            // mutation finishes, so their chip + C Credits history update the
            // instant the points are back, no refetch wait.
            broadcastCustomerChanged(cust.id, {
              balance: newBalance,
              txns: [
                ...moneyDocs.map(x => ({ amount: x.amt, type: 'earned', description: `Refund credit from ${x.d.document_number} [${id}]` })),
                ...(redeemedAmt > 0 ? [{ amount: redeemedAmt, type: 'earned', description: `Points refund from deleted booking [${id}]` }] : []),
              ],
            })
          }

          await Promise.all([
            // Tag with the booking [id] so a later refund/delete detects it
            // (invoice numbers get reissued, so the number alone isn't safe).
            ...moneyDocs.map(x => supabase.from('c_coins_transactions').insert({
              tenant_id: tenantId, customer_id: cust.id,
              amount: x.amt, type: 'earned',
              description: `Refund credit from ${x.d.document_number} [${id}]`,
            })),
            ...(redeemedAmt > 0 ? [supabase.from('c_coins_transactions').insert({
              tenant_id: tenantId, customer_id: cust.id,
              amount: redeemedAmt, type: 'earned',
              description: `Points refund from deleted booking [${id}]`,
            })] : []),
            // Linked bills stay untouched — the credits above are the refund,
            // and the Refunds document below records it.
            packageRevert,
          ])

          // Settings → Billing → "Auto-generate Refund billing": record the
          // delete's credit as a Refunds document. moneyDocs already carry the
          // per-slot share for combined invoices, so the record matches exactly
          // what was refunded. Best-effort — never blocks the delete.
          if (tenantSettings?.billing_refund_doc_enabled === true && (moneyRefund > 0 || redeemedAmt > 0)) {
            try {
              await createRefundNote(tenantId, {
                bookingId: id,
                customerName: booking.customer_name ?? booking.guest_name,
                customerPhone: booking.customer_phone ?? booking.guest_phone,
                items: [
                  ...moneyDocs.map(x => ({ description: `Refund credit · ${x.d.document_number} · ${formatBookingId(id)}`, amount: x.amt })),
                  ...(redeemedAmt > 0 ? [{ description: `Redeemed points returned · ${formatBookingId(id)}`, amount: redeemedAmt }] : []),
                  // Withheld cancellation fee as a negative line → net on the doc.
                  ...(feeToCharge > 0 ? [{ description: `Cancellation fee · ${formatBookingId(id)}`, amount: -feeToCharge }] : []),
                ],
              })
            } catch (err) {
              console.warn('Refund-note generation failed:', err)
            }
          }

            qc.invalidateQueries({ queryKey: ['customer-packages'] })
            // Refresh billing lists + report (Refunds tab included) plus customer/
            // booking caches so the Refunds document created just above appears on
            // THIS admin instantly — no hard refresh.
            invalidateBilling(qc)
          }
      }

      // Withhold the cancellation fee (if the admin chose to charge it) AFTER the
      // refund credited — chargeCancelFee re-reads the balance, so it nets the
      // fee off the just-returned credits. Done before the appointment row is
      // deleted so the customer lookup still resolves.
      if (feeToCharge > 0 && cachedBooking) await chargeCancelFee(cachedBooking, feeToCharge)

      // Cancellation email — sent BEFORE the row is deleted so the server can
      // still read the booking to fill the template (best-effort).
      await notifyBooking(tenantId, 'booking_cancelled', id).catch(() => {})

      await deleteBooking.mutateAsync(id)
    })().catch((e: any) => {
      // A failed delete used to be swallowed here. The card had already been
      // removed from the cache optimistically, so the calendar showed it gone
      // while the row was still in the database — and the next view to fetch
      // fresh (month, say) showed it again. Worse, nobody was told.
      unmarkBookingDeleting(id)
      void qc.invalidateQueries({ queryKey: ['bookings'] })
      void qc.invalidateQueries({ queryKey: ['booking-stats'] })
      alert(`Could not delete this booking: ${e?.message ?? e}`)
    })
  }

  return { handleStatusChange, handlePaymentChangeSafe, handleDelete, refundBookingBills, updateBooking }
}
