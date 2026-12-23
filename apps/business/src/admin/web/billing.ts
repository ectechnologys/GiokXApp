// Ported verbatim from the website's hooks/useData.ts (BILLING section and
// useUpdateBooking): how bills, points and refunds are written. Keep in step
// with the web.
/* eslint-disable */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { supabase, SUPABASE_URL, SUPABASE_ANON_KEY } from '../supabase'
import { rescheduleHoldBack } from './rescheduleRefund'
import { broadcastCustomerChanged } from './customerRealtime'
import { planAllows } from './plans'
import type { Booking, BookingStatus, Invoice, CashBill, Quotation, PaymentVoucher, SalarySlip } from './types'

function toAppointmentsCols(updates: Partial<Booking>): Record<string, any> {
  const alias: Record<string, string> = {
    customer_name:  'guest_name',
    customer_email: 'guest_email',
    customer_phone: 'guest_phone',
    booking_date:   'appointment_date',
    start_time:     'appointment_time',
    unit_number:    'house_unit',
    admin_note:     'admin_notes',
  }
  const out: Record<string, any> = {}
  for (const [k, v] of Object.entries(updates)) {
    // Drop computed/joined fields from the view that don't exist in appointments
    if (['service_name', 'service_price', 'service_duration_minutes', 'service_buffer_minutes', 'end_time', 'total_amount', 'addons', 'assigned_staff'].includes(k)) continue
    out[alias[k] ?? k] = v
  }
  return out
}

export function useUpdateBooking() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ id, updates }: { id: string; updates: Partial<Booking> }) => {
      const { data, error } = await supabase
        .from('appointments')
        .update(toAppointmentsCols(updates))
        .eq('id', id)
        .select('id')
        .single()
      if (error) throw error
      return data
    },
    onMutate: async ({ id, updates }) => {
      await qc.cancelQueries({ queryKey: ['bookings'] })
      const snapshot = qc.getQueriesData<Booking[]>({ queryKey: ['bookings'] })
      // Capture the booking's previous status BEFORE the optimistic mutation so
      // we can also optimistically update the booking-stats counters when status
      // changes (e.g. confirmed → completed bumps Completed up and Confirmed down).
      // Also capture tenant_id so onSuccess can ping the staff dashboard without a
      // separate lookup — booking edits (addon adds, payment changes, status flips)
      // need to push to the same broadcast channel useSaveAssignments uses, otherwise
      // the staff card stays stale until the next refetchOnWindowFocus.
      let prevStatus: BookingStatus | undefined
      let tenantId:   string | undefined
      let customerId: string | undefined
      let customerPhone: string | undefined
      for (const [, list] of snapshot) {
        const found = list?.find(b => b.id === id)
        if (found) {
          prevStatus = found.status
          tenantId = found.tenant_id
          customerId = found.customer_id
          customerPhone = found.customer_phone
          break
        }
      }
      qc.setQueriesData<Booking[]>({ queryKey: ['bookings'] }, old =>
        old?.map(b => b.id === id ? { ...b, ...updates } : b) ?? old
      )
      // If the status changed, also optimistically swing the stats counters.
      const statsSnapshot = qc.getQueriesData<any>({ queryKey: ['booking-stats'] })
      if (updates.status && prevStatus && updates.status !== prevStatus) {
        const nextStatus = updates.status
        qc.setQueriesData<any>({ queryKey: ['booking-stats'] }, (old: any) => {
          if (!old) return old
          const next = { ...old }
          if (prevStatus === 'pending' || prevStatus === 'confirmed' || prevStatus === 'completed') {
            next[prevStatus] = Math.max(0, (old[prevStatus] ?? 0) - 1)
          }
          if (nextStatus === 'pending' || nextStatus === 'confirmed' || nextStatus === 'completed') {
            next[nextStatus] = (old[nextStatus] ?? 0) + 1
          }
          // `total` counts only NON-cancelled bookings, so it must move when a booking
          // crosses the cancelled boundary — otherwise cancelling a booking leaves Total
          // over-counted (e.g. shows "Total 1 / Confirmed 0") until the next refetch.
          if (nextStatus === 'cancelled' && prevStatus !== 'cancelled') {
            next.total = Math.max(0, (old.total ?? 0) - 1)
          } else if (prevStatus === 'cancelled' && nextStatus !== 'cancelled') {
            next.total = (old.total ?? 0) + 1
          }
          return next
        })
      }
      return { snapshot, statsSnapshot, tenantId, customerId, customerPhone }
    },
    onError: (_err, _vars, ctx: any) => {
      ctx?.snapshot?.forEach(([key, data]: [unknown, unknown]) => qc.setQueryData(key as any, data))
      ctx?.statsSnapshot?.forEach(([key, data]: [unknown, unknown]) => qc.setQueryData(key as any, data))
    },
    onSuccess: (_data, { id }, ctx: any) => {
      // Mark bookings stale but DON'T force an IMMEDIATE refetch: the update just
      // wrote to `appointments`, and refetching the `bookings` view right away can
      // read a lagging replica and return the OLD payment_status/status — which
      // overwrites the correct optimistic value and makes the pill visibly flip
      // (e.g. Paid → Unpaid → Paid). The optimistic onMutate value is authoritative.
      qc.invalidateQueries({ queryKey: ['bookings'], refetchType: 'none' })
      qc.invalidateQueries({ queryKey: ['booking-stats'], refetchType: 'none' })
      // Reconcile with the server AFTER the write has had time to reach the read
      // replica, so this refetch returns the NEW value (no flip). Window-focus
      // refetch is off globally, so without this the view would stay optimistic-only.
      setTimeout(() => {
        qc.invalidateQueries({ queryKey: ['bookings'] })
        qc.invalidateQueries({ queryKey: ['booking-stats'] })
      }, 1500)
      qc.invalidateQueries({ queryKey: ['customers'] })
      qc.invalidateQueries({ queryKey: ['customer-prefs'] })
      // Push a realtime ping to the staff dashboard on the SAME channel that
      // useSaveAssignments uses (`tenant-{id}-assignments`). The staff listener
      // is wired to invalidate ['staff-jobs'] on any 'changed' event, so reusing
      // the topic means addon edits, payment changes, status flips etc. all
      // refresh the staff card instantly — without a separate channel or extra
      // subscription on the staff side. Skip if we couldn't resolve the tenant
      // (booking wasn't in cache — happens after a hard refresh before bookings
      // loaded); the next refetchOnWindowFocus catches it.
      const tenantId = ctx?.tenantId as string | undefined
      // Push to the customer's open /account tab so My Appointments
      // updates the moment the admin saves. Direct customer_id when the
      // booking carries one; phone fallback covers older guest bookings.
      const customerId   = ctx?.customerId   as string | undefined
      const customerPhone = ctx?.customerPhone as string | undefined
      if (customerId) {
        broadcastCustomerChanged(customerId)
      } else if (customerPhone && tenantId) {
        void (async () => {
          const tail = customerPhone.replace(/\D/g,'').slice(-8)
          if (!tail) return
          const { data: c } = await supabase.from('customers')
            .select('id').eq('tenant_id', tenantId)
            .ilike('phone', `%${tail}%`).limit(1).maybeSingle()
          if (c?.id) broadcastCustomerChanged(c.id as string)
        })()
      }
      if (!tenantId) return
      void fetch(`${SUPABASE_URL}/realtime/v1/api/broadcast`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          apikey: SUPABASE_ANON_KEY,
          Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
        },
        body: JSON.stringify({
          messages: [
            {
              topic:   `tenant-${tenantId}-assignments`,
              event:   'changed',
              payload: { appointmentId: id, source: 'booking-update' },
              private: false,
            },
            // Also ping the tenant-wide `-appointments` topic that every open
            // /account tab subscribes to. The per-customer `customer-{id}` ping
            // above depends on resolving customer_id — but the `bookings` VIEW
            // exposes only customer_phone, so customerId is ALWAYS undefined and
            // we fall to a phone-tail lookup that misses when the stored phone is
            // formatted differently. This topic needs no such resolution: the
            // customer handler invalidates ['customer-bookings'] on any non
            // staff-status `changed`, so addon add/remove (and every other edit)
            // reflects on the customer profile within ~50ms, no hard refresh.
            {
              topic:   `tenant-${tenantId}-appointments`,
              event:   'changed',
              payload: { appointmentId: id, source: 'booking-update' },
              private: false,
            },
          ],
        }),
      }).catch(e => console.warn('[useUpdateBooking] broadcast failed', e))
    },
  })
}

export function memberEarnBase(
  total: number,
  items: Array<{ amount?: number | null; appointment_id?: string | null }> | undefined,
  allIds: string[],
  eligibleIds: Set<string>,
): number {
  const amount = Number(total) || 0
  if (amount <= 0) return 0
  if (allIds.length <= 1) return eligibleIds.size > 0 ? amount : 0
  const tagged = (items ?? []).filter(i =>
    i.appointment_id && allIds.includes(String(i.appointment_id)) && Number(i.amount ?? 0) > 0)
  // Untagged (legacy) items can't be split by booking — fall back to the share
  // of bookings that qualify, which is right when every visit costs the same.
  if (!tagged.length) return Math.round(amount * (eligibleIds.size / allIds.length) * 100) / 100
  const whole = tagged.reduce((s, i) => s + Number(i.amount ?? 0), 0)
  if (whole <= 0) return 0
  const mine = tagged
    .filter(i => eligibleIds.has(String(i.appointment_id)))
    .reduce((s, i) => s + Number(i.amount ?? 0), 0)
  return Math.round(amount * (mine / whole) * 100) / 100
}

// ─── BILLING ─────────────────────────────────────────────────────────────────

/** Map form payload (number/date/total/items) → billing_documents column names */
function toBillingFields(doc: Record<string, any>, docType: string): Record<string, any> {
  const { id: _id, number, date, total, items, payee_name, ...rest } = doc
  const out: Record<string, any> = { ...rest }
  if (number !== undefined) out.document_number = number
  out.document_type = docType
  if (date !== undefined) out.issue_date = date
  if (total !== undefined) out.total_amount = total
  if (payee_name !== undefined) out.customer_name = payee_name
  if (rest.discount_amount !== undefined) out.discount_amount = rest.discount_amount
  if (rest.discount_rate !== undefined) out.discount_rate = rest.discount_rate
  if (rest.points_redeemed !== undefined) out.points_redeemed = rest.points_redeemed
  if (rest.amount_paid !== undefined) out.amount_paid = rest.amount_paid
  return out
}

/** Map a billing_documents row back to Invoice / CashBill / etc. shape */
function fromBillingRow(row: any, docType: string): any {
  const { document_number, document_type: _dt, issue_date, total_amount, billing_document_items, ...rest } = row
  const base = {
    ...rest,
    number: document_number,
    date: issue_date,
    total: total_amount,
    items: (billing_document_items ?? []).map((item: any) => ({
      description: item.description,
      quantity: item.quantity,
      unit_price: item.unit_price,
      amount: item.amount,
      // Per-slot attribution for COMBINED (multi-booking) invoices — carried
      // through reads so an admin edit/save doesn't strip the booking tags
      // that per-slot refund and billed-total math depend on.
      ...(item.appointment_id ? { appointment_id: item.appointment_id } : {}),
      ...(item.is_addon != null ? { is_addon: item.is_addon } : {}),
    })),
  }
  if (docType === 'payment_voucher') {
    const { customer_name, ...without } = base as any
    return { ...without, payee_name: customer_name }
  }
  return base
}

/** Replace all line items for a document */
async function saveDocItems(documentId: string, items: any[]) {
  const { error: delErr } = await supabase.from('billing_document_items').delete().eq('document_id', documentId)
  if (delErr) throw delErr
  if (items?.length) {
    const { error: insErr } = await supabase.from('billing_document_items').insert(
      items.map((item: any, idx: number) => ({
        document_id: documentId,
        description: item.description ?? '',
        quantity: item.quantity ?? 1,
        unit_price: item.unit_price ?? 0,
        amount: item.amount ?? 0,
        sort_order: idx,
        // Per-slot attribution for COMBINED (multi-booking) invoices — kept on
        // insert AND on edit-resave so per-slot refund/billed math stays intact.
        // ALWAYS emit both keys: PostgREST bulk inserts use the UNION of keys
        // across rows, so a row missing a key gets NULL (not the column
        // default) — mixing tagged addon rows with untagged service rows
        // violated is_addon's NOT NULL. false/null match the column defaults.
        appointment_id: item.appointment_id ?? null,
        is_addon: item.is_addon ?? false,
      }))
    )
    if (insErr) throw insErr
  }
}

const BILLING_SELECT = '*, billing_document_items(*)'

function billingSearchFilter(q: any, search: string | undefined) {
  if (!search?.trim()) return q
  const s = search.trim()
  // issue_date is a date column — use range for date match, .or for text columns
  // Only treat as date if it starts with a plausible year (20xx) with optional -MM-DD
  const isDateLike = /^20\d{2}(-\d{2})?(-\d{2})?$/.test(s)
  if (isDateLike) {
    // Partial date: "2026" → gte 2026-01-01, "2026-05" → gte 2026-05-01
    const parts = s.split('-')
    const from = parts.length === 1 ? `${s}-01-01` : parts.length === 2 ? `${s}-01` : s
    const to   = parts.length === 1 ? `${s}-12-31` : parts.length === 2
      ? `${s}-${new Date(+parts[0], +parts[1], 0).getDate()}`  // last day of month
      : s
    return q.gte('issue_date', from).lte('issue_date', to)
  }
  return q.or(`customer_name.ilike.%${s}%,customer_phone.ilike.%${s}%,document_number.ilike.%${s}%`)
}

export function useInvoices(tenantId: string, search?: string) {
  return useQuery({
    queryKey: ['invoices', tenantId, search],
    queryFn: async () => {
      let q = supabase
        .from('billing_documents')
        .select(BILLING_SELECT)
        .eq('tenant_id', tenantId)
        .eq('document_type', 'invoice')
        // Sort by newest-created first so booking-flow invoices (which may
        // use a fallback HP-<token> number format) surface at the top of
        // the list instead of being buried below the sequential IV numbers.
        .order('created_at', { ascending: false })
      q = billingSearchFilter(q, search)
      const { data, error } = await q
      if (error) throw error
      return (data ?? []).map(r => fromBillingRow(r, 'invoice')) as Invoice[]
    },
    enabled: !!tenantId,
  })
}

// ─── REFUND NOTES ("Refunds" billing type) ───────────────────────────────────
// Auto-generated records of money/points credited back to a customer — created
// (when Settings → Billing → "Auto-generate Refund billing" is ON) by the
// mark-refund, cancel and delete flows on the admin side, and by
// customer-cancel-booking on the server side. Never created manually.

export function useRefundNotes(tenantId: string, search?: string) {
  return useQuery({
    queryKey: ['refund_notes', tenantId, search],
    queryFn: async () => {
      let q = supabase
        .from('billing_documents')
        .select(BILLING_SELECT)
        .eq('tenant_id', tenantId)
        .eq('document_type', 'refund_note')
        .order('created_at', { ascending: false })
      q = billingSearchFilter(q, search)
      const { data, error } = await q
      if (error) throw error
      return (data ?? []).map(r => fromBillingRow(r, 'refund_note')) as any[]
    },
    enabled: !!tenantId,
  })
}

export function useDeleteRefundNote() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from('billing_documents').delete().eq('id', id)
      if (error) throw error
    },
    onSuccess: () => invalidateBilling(qc),
  })
}

/** Create a Refund billing document (document_type 'refund_note') recording the
 *  points credited back for a refunded / deleted / cancelled booking. Number
 *  format RF<year-short-k><4-digit-seq> (own sequence), matching the server's
 *  customer-cancel path. Fire-and-forget safe — callers gate on the
 *  billing_refund_doc_enabled setting and swallow failures (a missing refund
 *  record must never block the actual refund). */
export async function createRefundNote(tenantId: string, args: {
  bookingId: string
  customerName?: string | null
  customerPhone?: string | null
  items: Array<{ description: string; amount: number }>
}): Promise<void> {
  const items = args.items.filter(i => Math.abs(i.amount) > 0.001)
  if (!items.length) return
  const total = Math.round(items.reduce((s, i) => s + i.amount, 0) * 100) / 100

  // Bill-to details, same as the invoice: service address off the booking's
  // appointment, and the FULL contact number (country code + national) off the
  // customer record — so the refund document carries a complete BILL TO block.
  const { data: appt } = await supabase.from('appointments')
    .select('house_unit, address, postcode, city, customer_id, guest_phone')
    .eq('id', args.bookingId).maybeSingle()
  const custAddress = [appt?.house_unit, appt?.address, appt?.postcode, appt?.city]
    .map(s => (s ?? '').toString().trim()).filter(Boolean).join(', ')
  let fullPhone = args.customerPhone ?? null
  let custName = args.customerName ?? null
  let custEmail: string | null = null
  // Resolve the customer for the FULL contact block: prefer the appointment's
  // customer_id, but fall back to a PHONE-TAIL match — guest/phone-linked
  // bookings carry a null customer_id, and without this fallback their refund
  // notes lost the email + country-coded phone (address still comes off the
  // appointment). Same fuzzy match the refund/delete credit logic uses.
  const select = 'name, email, phone, phone_country_code, phone_e164'
  let c: any = null
  if (appt?.customer_id) {
    const { data } = await supabase.from('customers').select(select).eq('id', appt.customer_id).maybeSingle()
    c = data
  }
  if (!c) {
    const tail = String(appt?.guest_phone ?? args.customerPhone ?? '').replace(/\D/g, '').slice(-8)
    if (tail) {
      const { data } = await supabase.from('customers').select(select)
        .eq('tenant_id', tenantId).ilike('phone', `%${tail}%`).limit(1).maybeSingle()
      c = data
    }
  }
  if (c) {
    custName = custName ?? c.name ?? null
    custEmail = c.email ?? null
    fullPhone = (c.phone_country_code && c.phone)
      ? `${c.phone_country_code} ${c.phone}`
      : (c.phone_e164 ?? c.phone ?? fullPhone)
  }

  const y = new Date().getFullYear()
  const staticPrefix = `RF${String(y).slice(0, 1)}K${String(y).slice(2)}`
  const { data: existing } = await supabase
    .from('billing_documents').select('document_number')
    .eq('tenant_id', tenantId).eq('document_type', 'refund_note')
    .like('document_number', `${staticPrefix}%`)
  const nums = (existing ?? [])
    .map(r => parseInt(String(r.document_number).slice(staticPrefix.length), 10))
    .filter(n => !isNaN(n) && n > 0)
  const documentNumber = `${staticPrefix}${String(nums.length ? Math.max(...nums) + 1 : 1).padStart(4, '0')}`
  const { data: doc, error } = await supabase.from('billing_documents').insert({
    tenant_id: tenantId,
    document_type: 'refund_note',
    document_number: documentNumber,
    issue_date: new Date().toISOString().slice(0, 10),
    customer_name: custName ?? 'Customer',
    customer_email: custEmail,
    customer_phone: fullPhone,
    customer_address: custAddress || null,
    notes: `booking:[${args.bookingId}]`,
    status: 'sent',
    payment_status: 'refund',
    subtotal: total, tax_rate: 0, tax_amount: 0, total_amount: total,
  }).select('id').single()
  if (error || !doc) { console.warn('[refund-note] insert failed:', error?.message); return }
  const { error: itemErr } = await supabase.from('billing_document_items').insert(
    items.map((it, idx) => ({
      document_id: doc.id, description: it.description, quantity: 1,
      unit_price: it.amount, amount: it.amount, sort_order: idx,
      appointment_id: null, is_addon: false,
    }))
  )
  if (itemErr) console.warn('[refund-note] items failed:', itemErr.message)
}

export function useCashBills(tenantId: string, search?: string) {
  return useQuery({
    queryKey: ['cash_bills', tenantId, search],
    queryFn: async () => {
      let q = supabase
        .from('billing_documents')
        .select(BILLING_SELECT)
        .eq('tenant_id', tenantId)
        .eq('document_type', 'cash_bill')
        .order('document_number', { ascending: false })
      q = billingSearchFilter(q, search)
      const { data, error } = await q
      if (error) throw error
      return (data ?? []).map(r => fromBillingRow(r, 'cash_bill')) as CashBill[]
    },
    enabled: !!tenantId,
  })
}

export function useQuotations(tenantId: string, search?: string) {
  return useQuery({
    queryKey: ['quotations', tenantId, search],
    queryFn: async () => {
      let q = supabase
        .from('billing_documents')
        .select(BILLING_SELECT)
        .eq('tenant_id', tenantId)
        .eq('document_type', 'quotation')
        .order('document_number', { ascending: false })
      q = billingSearchFilter(q, search)
      const { data, error } = await q
      if (error) throw error
      return (data ?? []).map(r => fromBillingRow(r, 'quotation')) as Quotation[]
    },
    enabled: !!tenantId,
  })
}

export function usePaymentVouchers(tenantId: string, search?: string) {
  return useQuery({
    queryKey: ['payment_vouchers', tenantId, search],
    queryFn: async () => {
      let q = supabase
        .from('billing_documents')
        .select(BILLING_SELECT)
        .eq('tenant_id', tenantId)
        .eq('document_type', 'payment_voucher')
        .order('document_number', { ascending: false })
      q = billingSearchFilter(q, search)
      const { data, error } = await q
      if (error) throw error
      return (data ?? []).map(r => fromBillingRow(r, 'payment_voucher')) as PaymentVoucher[]
    },
    enabled: !!tenantId,
  })
}

// ─── Billing points logic ────────────────────────────────────────────────────
// Automatically earn/handle points when a billing document is created or updated.
// This is the SINGLE place that handles all billing-related points.

async function billingPointsOnSave(
  doc: any,              // the saved billing document (from fromBillingRow)
  previousPayStatus: string | undefined,
  tenantId: string,
  qc: ReturnType<typeof useQueryClient>,
) {
  const ps = doc.payment_status
  const wasPaid = previousPayStatus === 'paid' || previousPayStatus === 'cash'
  const wasRedemption = previousPayStatus === 'redemption'
  const nowPaid = ps === 'paid' || ps === 'cash'
  const nowRefund = ps === 'refund'

  if (!nowPaid && !nowRefund) return
  if (nowPaid && wasPaid) return

  // Fetch settings for earning percentage
  const settings = qc.getQueryData<any>(['settings', tenantId]) ?? {}
  const earningPct = settings?.earning_percentage != null ? Number(settings.earning_percentage) : 1
  const total = Number(doc.total) || 0

  // Find the customer
  const phone = doc.customer_phone
  const name  = doc.customer_name ?? doc.payee_name
  if (!phone && !name) return

  let cust: any = null
  if (name) {
    const { data } = await supabase.from('customers')
      .select('id,c_coins,is_member,c_coins_start,c_coins_expires')
      .eq('tenant_id', tenantId).ilike('name', name).limit(1).maybeSingle()
    cust = data
  }
  if (!cust && phone) {
    const { data } = await supabase.from('customers')
      .select('id,c_coins,is_member,c_coins_start,c_coins_expires')
      .eq('tenant_id', tenantId)
      .ilike('phone', `%${phone.replace(/\D/g, '').slice(-8)}%`)
      .limit(1).maybeSingle()
    cust = data
  }
  if (!cust) return

  // Which of this bill's bookings earn points, and on how much.
  //
  // The bill names its bookings in its notes as `booking:[uuid]`, one per
  // booking — a combined invoice carries several. Each is judged on ITS OWN
  // date against the customer's membership window, and the earning amount is
  // the qualifying bookings' share of the total (memberEarnBase). Before this,
  // the FIRST booking decided for the whole invoice, so an invoice starting
  // with a non-member day earned nothing even when later visits were inside
  // the window.
  const bookingIds = [...(String(doc.notes ?? '').matchAll(/booking:\[([^\]]+)\]/gi))]
    .map(m => m[1].trim()).filter(Boolean)

  const dateById: Record<string, string> = {}
  if (bookingIds.length) {
    // `bookings` is the SELECT-side view this codebase uses elsewhere; fall
    // back to `appointments` if a row isn't visible through it.
    const { data: bks } = await supabase.from('bookings')
      .select('id, booking_date').in('id', bookingIds)
    for (const b of (bks ?? []) as Array<{ id: string; booking_date: string | null }>) {
      if (b.booking_date) dateById[b.id] = b.booking_date
    }
    const missing = bookingIds.filter(id => !dateById[id])
    if (missing.length) {
      const { data: appts } = await supabase.from('appointments')
        .select('id, booking_date').in('id', missing)
      for (const b of (appts ?? []) as Array<{ id: string; booking_date: string | null }>) {
        if (b.booking_date) dateById[b.id] = b.booking_date
      }
    }
  }

  const memberOn = (bd: string | null | undefined): boolean => {
    if (!bd) return false
    const start   = cust.c_coins_start   as string | null | undefined
    const expires = cust.c_coins_expires as string | null | undefined
    if (!start || !expires) return false  // no window set → don't earn
    const day = bd.slice(0, 10)
    if (day < start.slice(0, 10) || day > expires.slice(0, 10)) return false
    // Past booking → window decides; today/future → also gated by toggle.
    const today = new Date().toISOString().slice(0, 10)
    if (day < today) return true
    return !!cust.is_member
  }

  let earnBase = 0
  if (bookingIds.length) {
    const eligible = new Set(bookingIds.filter(id => memberOn(dateById[id])))
    let items: Array<{ amount: number | null; appointment_id: string | null }> = []
    if (eligible.size && bookingIds.length > 1 && doc.id) {
      const { data } = await supabase.from('billing_document_items')
        .select('amount, appointment_id').eq('document_id', doc.id)
      items = (data ?? []) as typeof items
    }
    earnBase = memberEarnBase(total, items, bookingIds, eligible)
  } else {
    // Freestanding bill with no booking link (rare): the issue date decides.
    earnBase = memberOn((doc.date as string | undefined) ?? null) ? total : 0
  }

  // Rows we actually write — pushed to the customer's /account history instantly (via
  // the broadcast below) so the C Credits chip AND activity list update with no refetch.
  const creditedTxns: Array<{ amount: number; type: string; description: string }> = []

  if (nowPaid && !wasPaid) {
    // Earn points — only on the bookings that fall inside the customer's
    // membership window. A 28 Jun booking on a customer whose membership
    // starts 29 Jun earns nothing, even if the bill is paid today.
    if (earnBase <= 0) return
    if (earningPct <= 0) return
    const earned = Math.round(earnBase * (earningPct / 100) * 100) / 100
    if (earned <= 0) return
    const newBalance = Math.round(((cust.c_coins ?? 0) + earned) * 100) / 100
    const { error } = await supabase.from('customers').update({ c_coins: newBalance }).eq('id', cust.id)
    if (error) return
    const description = `Points earned from ${doc.number}`
    await supabase.from('c_coins_transactions').insert({
      tenant_id: tenantId, customer_id: cust.id,
      amount: earned, type: 'earned', description,
    })
    // Keep the running balance current AND carry the earned row so the customer's open
    // /account patches instantly instead of waiting on a history refetch.
    cust.c_coins = newBalance
    creditedTxns.push({ amount: earned, type: 'earned', description })
  } else if (nowRefund && (wasPaid || wasRedemption)) {
    // Refund — credit paid amount as points + refund redeemed points

    // Already given back when the booking was moved to a cheaper slot: held
    // back here (money first, then redeemed points), never paid twice.
    const hold = await rescheduleHoldBack(doc.notes, cust.id)
    const money = Math.max(0, Math.round((total - hold) * 100) / 100)
    const pointsCut = Math.max(0, Math.round((hold - total) * 100) / 100)

    // 1. Credit the paid amount as points (everyone) — only if there was a paid amount
    if (money > 0 && wasPaid) {
      const creditBalance = Math.round(((cust.c_coins ?? 0) + money) * 100) / 100
      await supabase.from('customers').update({ c_coins: creditBalance }).eq('id', cust.id)
      const description = `Refund credit from ${doc.number}`
      await supabase.from('c_coins_transactions').insert({
        tenant_id: tenantId, customer_id: cust.id,
        amount: money, type: 'earned', description,
      })
      const { data: updated2 } = await supabase.from('customers').select('c_coins').eq('id', cust.id).single()
      cust.c_coins = updated2?.c_coins ?? creditBalance
      creditedTxns.push({ amount: money, type: 'earned', description })
    }

    // 2. Refund redeemed points — check if this billing doc had a "Points Redeemed" line item.
    //    Guard against double-refund: bookings with legacy top-up bills can carry the
    //    Points Redeemed line on multiple bills (one fix in AppointmentsPage now stops
    //    that going forward, but DB rows from before the fix still have duplicates).
    //    Before crediting, look up the booking id embedded in the doc's notes and check
    //    how many active deductions vs refunds already exist; only refund when the
    //    customer's deductions still exceed the refunds for this booking.
    if (doc.id) {
      const { data: lineItems } = await supabase.from('billing_document_items')
        .select('description,amount').eq('document_id', doc.id)
      const redeemItem = lineItems?.find((item: any) => item.description === 'Points Redeemed')
      if (redeemItem && redeemItem.amount < 0) {
        const bookingIdMatch = (doc.notes ?? '').match(/\[([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\]/i)
        const bookingId = bookingIdMatch ? bookingIdMatch[1] : null
        let alreadyRefunded = false
        if (bookingId) {
          const { data: priorTxns } = await supabase.from('c_coins_transactions')
            .select('type').eq('customer_id', cust.id)
            .ilike('description', `%[${bookingId}]%`)
          const deductCount = (priorTxns ?? []).filter((t: any) => t.type === 'deducted').length
          const refundCount = (priorTxns ?? []).filter((t: any) => t.type === 'earned').length
          alreadyRefunded = refundCount >= deductCount
        }
        const refundPoints = Math.max(0, Math.round((Math.abs(redeemItem.amount) - pointsCut) * 100) / 100)
        if (!alreadyRefunded && refundPoints > 0) {
          const { data: freshCust } = await supabase.from('customers').select('c_coins').eq('id', cust.id).single()
          const currentCoins = freshCust?.c_coins ?? cust.c_coins ?? 0
          const newBal = Math.round((currentCoins + refundPoints) * 100) / 100
          await supabase.from('customers').update({ c_coins: newBal }).eq('id', cust.id)
          cust.c_coins = newBal  // keep the running balance current for the broadcast below
          // Include the booking id in the description so the guard above can detect
          // future refund-credit transactions for the same booking.
          const description = bookingId
            ? `Redeemed points refunded from ${doc.number} [${bookingId}]`
            : `Redeemed points refunded from ${doc.number}`
          await supabase.from('c_coins_transactions').insert({
            tenant_id: tenantId, customer_id: cust.id,
            amount: refundPoints, type: 'earned', description,
          })
          creditedTxns.push({ amount: refundPoints, type: 'earned', description })
        }
      }
    }
  }

  // Refresh customer caches — includes customer-prefs for appointment details
  qc.invalidateQueries({ queryKey: ['customers'] })
  qc.invalidateQueries({ queryKey: ['customer-coins'] })
  qc.invalidateQueries({ queryKey: ['customer-prefs'] })
  qc.invalidateQueries({ queryKey: ['coin-transactions'] })
  // Ping the customer's open /account tab WITH the new balance AND the exact rows just
  // written, so the C Credits chip AND the activity history both patch instantly — no
  // refetch wait (which is what made the earned points lag behind the payment).
  broadcastCustomerChanged(cust.id, { balance: cust.c_coins, txns: creditedTxns })
}

// Credit the refund back as points for a bill WITHOUT changing the bill's
// status — used by the "keep invoice on refund" flow (Settings → Billing),
// where a deleted / refunded booking still returns points to the customer
// but the invoice stays Paid/Cash/Redemption. Mirrors the refund branch of
// billingPointsOnSave (money total → points, plus any redeemed points), with
// the same double-refund guard.
export async function refundPointsForDoc(
  doc: any,
  previousPayStatus: string | undefined,
  tenantId: string,
  qc: ReturnType<typeof useQueryClient>,
) {
  const wasPaid = previousPayStatus === 'paid' || previousPayStatus === 'cash'
  const wasRedemption = previousPayStatus === 'redemption'
  if (!wasPaid && !wasRedemption) return
  const total = Number(doc.total) || 0

  const phone = doc.customer_phone
  const name  = doc.customer_name ?? doc.payee_name
  let cust: any = null
  // Authoritative link first (passed from the booking's appointment) — a
  // blank / mismatched invoice phone or a duplicate name can't skip the
  // credit or hit the wrong customer.
  if (doc.customer_id) {
    const { data } = await supabase.from('customers')
      .select('id,c_coins').eq('id', doc.customer_id).maybeSingle()
    cust = data
  }
  if (!cust && !phone && !name) return
  if (!cust && name) {
    const { data } = await supabase.from('customers')
      .select('id,c_coins').eq('tenant_id', tenantId).ilike('name', name).limit(1).maybeSingle()
    cust = data
  }
  if (!cust && phone) {
    const { data } = await supabase.from('customers')
      .select('id,c_coins').eq('tenant_id', tenantId)
      .ilike('phone', `%${phone.replace(/\D/g, '').slice(-8)}%`).limit(1).maybeSingle()
    cust = data
  }
  if (!cust) return

  // The booking id embedded in the bill's notes (`booking:[uuid]`). Idempotency
  // keys on this, NOT the invoice number — numbers get reissued after deletes,
  // so a stale credit for a reused number would wrongly skip this refund.
  const bookingIdMatch0 = (doc.notes ?? '').match(/\[([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\]/i)
  const refundBookingId = bookingIdMatch0 ? bookingIdMatch0[1] : null

  // Rows we actually write — pushed to the customer's history instantly.
  const creditedTxns: Array<{ amount: number; type: string; description: string }> = []

  // 1. Money total comes back as points (paid/cash bills only). Because the
  //    "keep invoice" flow leaves the bill status unchanged, there's no
  //    status flip to stop a second refund — so guard on THIS bill's own prior
  //    credit (document number + booking id). Keying on the number as well as the
  //    booking id lets a re-paid booking's NEW bill still refund while the earlier
  //    bill isn't refunded twice; the [bookingId] suffix keeps deletes-with-reused-
  //    numbers from false-matching a different booking's stale credit.
  // Already given back when the booking was moved to a cheaper slot (see
  // rescheduleRefund.ts): held back, money first, then redeemed points.
  const hold = wasPaid ? await rescheduleHoldBack(doc.notes, cust.id) : 0
  const money = Math.max(0, Math.round((total - hold) * 100) / 100)
  const pointsCut = Math.max(0, Math.round((hold - total) * 100) / 100)
  if (money > 0 && wasPaid) {
    const guard = refundBookingId
      ? supabase.from('c_coins_transactions').select('id').eq('customer_id', cust.id).eq('type', 'earned')
          .eq('description', `Refund credit from ${doc.number} [${refundBookingId}]`).limit(1)
      : supabase.from('c_coins_transactions').select('id').eq('customer_id', cust.id).eq('type', 'earned')
          .eq('description', `Refund credit from ${doc.number}`).limit(1)
    const { data: priorCredit } = await guard
    if (!priorCredit?.length) {
      const creditBalance = Math.round(((cust.c_coins ?? 0) + money) * 100) / 100
      await supabase.from('customers').update({ c_coins: creditBalance }).eq('id', cust.id)
      const description = refundBookingId
        ? `Refund credit from ${doc.number} [${refundBookingId}]`
        : `Refund credit from ${doc.number}`
      await supabase.from('c_coins_transactions').insert({
        tenant_id: tenantId, customer_id: cust.id, amount: money, type: 'earned', description,
      })
      cust.c_coins = creditBalance
      creditedTxns.push({ amount: money, type: 'earned', description })
    }
  }

  // 2. Return any redeemed points (the "Points Redeemed" line), guarding
  //    against double-refund the same way billingPointsOnSave does.
  if (doc.id) {
    const { data: lineItems } = await supabase.from('billing_document_items')
      .select('description,amount').eq('document_id', doc.id)
    const redeemItem = lineItems?.find((item: any) => item.description === 'Points Redeemed')
    if (redeemItem && redeemItem.amount < 0) {
      const bookingIdMatch = (doc.notes ?? '').match(/\[([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\]/i)
      const bookingId = bookingIdMatch ? bookingIdMatch[1] : null
      let alreadyRefunded = false
      if (bookingId) {
        const { data: priorTxns } = await supabase.from('c_coins_transactions')
          .select('type,description').eq('customer_id', cust.id)
          .ilike('description', `%[${bookingId}]%`)
        // Compare REDEMPTION deductions against POINT-refunds only. The money-back
        // credit ("Refund credit from <doc> …") is also an 'earned' row but returns
        // cash, not points — counting it here wrongly marked the redemption as already
        // refunded, so a redeemed booking marked Refund never got its points back.
        const deductCount = (priorTxns ?? []).filter((t: any) => t.type === 'deducted' && /redeem/i.test(String(t.description ?? ''))).length
        const refundCount = (priorTxns ?? []).filter((t: any) => t.type === 'earned' && !String(t.description ?? '').startsWith('Refund credit from')).length
        alreadyRefunded = refundCount >= deductCount
      }
      const refundPoints = Math.max(0, Math.round((Math.abs(redeemItem.amount) - pointsCut) * 100) / 100)
      if (!alreadyRefunded && refundPoints > 0) {
        const { data: freshCust } = await supabase.from('customers').select('c_coins').eq('id', cust.id).single()
        const currentCoins = freshCust?.c_coins ?? cust.c_coins ?? 0
        const newBal = Math.round((currentCoins + refundPoints) * 100) / 100
        await supabase.from('customers').update({ c_coins: newBal }).eq('id', cust.id)
        cust.c_coins = newBal  // keep the running balance current for the broadcast below
        const description = bookingId
          ? `Redeemed points refunded from ${doc.number} [${bookingId}]`
          : `Redeemed points refunded from ${doc.number}`
        await supabase.from('c_coins_transactions').insert({
          tenant_id: tenantId, customer_id: cust.id, amount: refundPoints, type: 'earned', description,
        })
        creditedTxns.push({ amount: refundPoints, type: 'earned', description })
      }
    }
  }

  qc.invalidateQueries({ queryKey: ['customers'] })
  qc.invalidateQueries({ queryKey: ['customer-coins'] })
  qc.invalidateQueries({ queryKey: ['customer-prefs'] })
  qc.invalidateQueries({ queryKey: ['coin-transactions'] })
  // Send the new balance + the written rows so the customer's open /account
  // patches the chip AND the C Credits history instantly (no refetch wait).
  broadcastCustomerChanged(cust.id, { balance: cust.c_coins, txns: creditedTxns })
}

// Invalidate all billing-related queries for real-time cross-tab updates.
// `refetchType: 'all'` makes the refetch happen even on tabs the user isn't currently
// looking at, so by the time they switch to Billing the cache is already current.
export function invalidateBilling(qc: ReturnType<typeof useQueryClient>) {
  const inv = (k: string) => qc.invalidateQueries({ queryKey: [k], refetchType: 'all' })
  inv('invoices'); inv('cash_bills'); inv('quotations'); inv('payment_vouchers')
  inv('salary_slips'); inv('refund_notes'); inv('billing-report')
  inv('customers'); inv('customer-coins'); inv('coin-transactions')
  // Calendar-specific maps derived from billing_documents. Without these the
  // admin calendar card stays on Unpaid until a hard refresh even though the
  // underlying bill was inserted (e.g. by payments-webhook, or by an admin
  // marking Paid on another tab).
  inv('booking-billing-map')
  inv('booking-paid-snapshots')
  inv('booking-billed-total')
  inv('booking-redeem-map')
  inv('booking-pkg-applied')
}

// Optimistically prepend a freshly-created bill to its list cache so the row appears
// the moment the mutation fires, not after the refetch completes.
function optimisticPrependBill(qc: ReturnType<typeof useQueryClient>, listKey: string, payload: any) {
  const tempId = `optimistic-${listKey}-${(payload?.number ?? '')}-${(payload?.total ?? 0)}`
  const optimisticRow = { id: tempId, ...payload }
  qc.setQueriesData<any[]>({ queryKey: [listKey] }, old =>
    old ? [optimisticRow, ...old] : old
  )
  return tempId
}

// Optimistically patch an existing bill in the list cache (e.g. status flip on refund).
function optimisticPatchBill(qc: ReturnType<typeof useQueryClient>, listKey: string, id: string, patch: any) {
  qc.setQueriesData<any[]>({ queryKey: [listKey] }, old =>
    old?.map(r => r.id === id ? { ...r, ...patch } : r) ?? old
  )
}

// Optimistically remove a deleted bill from the list cache.
function optimisticRemoveBill(qc: ReturnType<typeof useQueryClient>, listKey: string, id: string) {
  qc.setQueriesData<any[]>({ queryKey: [listKey] }, old =>
    old?.filter(r => r.id !== id) ?? old
  )
}

export function useCreateInvoice() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (invoice: Partial<Invoice> & { items?: any[]; tenant_id?: string }) => {
      const items = (invoice as any).items ?? []
      const tid = (invoice as any).tenant_id
      const fields = toBillingFields(invoice as Record<string, any>, 'invoice')
      const { data, error } = await supabase.from('billing_documents').insert(fields).select().single()
      if (error) throw error
      await saveDocItems(data.id, items)
      const doc = fromBillingRow(data, 'invoice')
      if (tid) await billingPointsOnSave(doc, undefined, tid, qc)
      return doc
    },
    onMutate: (vars) => {
      optimisticPrependBill(qc, 'invoices', vars)
    },
    onSuccess: () => invalidateBilling(qc),
  })
}

export function useUpdateInvoice() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ id, updates, previousPayStatus, tenantId }: { id: string; updates: Partial<Invoice> & { items?: any[] }; previousPayStatus?: string; tenantId?: string }) => {
      const items = (updates as any).items
      const fields = toBillingFields(updates as Record<string, any>, 'invoice')
      const { data, error } = await supabase.from('billing_documents').update(fields).eq('id', id).select().single()
      if (error) throw error
      if (items != null) await saveDocItems(id, items)
      const doc = fromBillingRow(data, 'invoice')
      if (tenantId) await billingPointsOnSave(doc, previousPayStatus, tenantId, qc)
      return doc
    },
    onMutate: ({ id, updates }) => {
      optimisticPatchBill(qc, 'invoices', id, updates)
    },
    onSuccess: () => invalidateBilling(qc),
  })
}

export function useDeleteInvoice() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from('billing_documents').delete().eq('id', id)
      if (error) throw error
    },
    onMutate: (id) => { optimisticRemoveBill(qc, 'invoices', id) },
    onSuccess: () => invalidateBilling(qc),
  })
}

export function useCreateCashBill() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (doc: Partial<CashBill> & { items?: any[]; tenant_id?: string }) => {
      const items = (doc as any).items ?? []
      const tid = (doc as any).tenant_id
      const fields = toBillingFields(doc as Record<string, any>, 'cash_bill')
      const { data, error } = await supabase.from('billing_documents').insert(fields).select().single()
      if (error) throw error
      await saveDocItems(data.id, items)
      const result = fromBillingRow(data, 'cash_bill')
      if (tid) await billingPointsOnSave(result, undefined, tid, qc)
      return result
    },
    onMutate: (vars) => {
      optimisticPrependBill(qc, 'cash_bills', vars)
    },
    onSuccess: () => invalidateBilling(qc),
  })
}

export function useUpdateCashBill() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ id, updates, previousPayStatus, tenantId }: { id: string; updates: Partial<CashBill> & { items?: any[] }; previousPayStatus?: string; tenantId?: string }) => {
      const items = (updates as any).items
      const fields = toBillingFields(updates as Record<string, any>, 'cash_bill')
      const { data, error } = await supabase.from('billing_documents').update(fields).eq('id', id).select().single()
      if (error) throw error
      if (items != null) await saveDocItems(id, items)
      const result = fromBillingRow(data, 'cash_bill')
      if (tenantId) await billingPointsOnSave(result, previousPayStatus, tenantId, qc)
      return result
    },
    onMutate: ({ id, updates }) => {
      optimisticPatchBill(qc, 'cash_bills', id, updates)
    },
    onSuccess: () => invalidateBilling(qc),
  })
}

export function useDeleteCashBill() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from('billing_documents').delete().eq('id', id)
      if (error) throw error
    },
    onMutate: (id) => { optimisticRemoveBill(qc, 'cash_bills', id) },
    onSuccess: () => invalidateBilling(qc),
  })
}



// ── Booking delete (web useData.ts) ──
const deletingBookings = new Set<string>()
export const markBookingDeleting   = (id: string) => { deletingBookings.add(id) }
export const unmarkBookingDeleting = (id: string) => { deletingBookings.delete(id) }
export const withoutDeleting = <T extends { id: string }>(rows: T[]): T[] =>
  deletingBookings.size ? rows.filter(r => !deletingBookings.has(r.id)) : rows

export function useDeleteBooking() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (id: string) => {
      // Capture tenant_id + customer info BEFORE the delete so we can
      // ping both the staff dashboard AND the customer's /account tab
      // — otherwise a deleted booking lingers on either side until the
      // next refetch.
      let tenantId: string | undefined
      let customerId: string | undefined
      let customerPhone: string | undefined
      for (const [, list] of qc.getQueriesData<Booking[]>({ queryKey: ['bookings'] })) {
        const found = list?.find(b => b.id === id)
        if (found) {
          tenantId = found.tenant_id
          customerId = found.customer_id
          customerPhone = found.customer_phone
          break
        }
      }
      // The caller (AppointmentsPage.handleDelete) optimistically REMOVES the
      // booking from the ['bookings'] cache before calling this — so the loop
      // above finds nothing and tenantId/customerId stay undefined, which killed
      // the onSuccess broadcasts and left the booking lingering on the customer's
      // /account. The appointment row still EXISTS here (delete hasn't run yet),
      // so read its tenant/customer straight from the DB as a fallback.
      if (!tenantId) {
        const { data: a } = await supabase.from('appointments')
          .select('tenant_id, customer_id, guest_phone').eq('id', id).maybeSingle()
        if (a) {
          tenantId = a.tenant_id as string
          customerId = (a.customer_id as string | null) ?? undefined
          customerPhone = (a.guest_phone as string | null) ?? undefined
        }
      }
      // `.select()` so we can see WHAT was deleted. A delete that row-level
      // security blocks does not error in Postgres — it matches zero rows and
      // returns success, so the booking vanished from the calendar, came back
      // on the next refetch, and nothing was ever reported. Zero rows is a
      // failure here, and is raised as one.
      const { data: gone, error } = await supabase.from('appointments')
        .delete().eq('id', id).select('id')
      if (error) throw error
      if (!gone || gone.length === 0) {
        throw new Error(
          'The database did not delete this booking — it matched no row you are allowed to delete. ' +
          'This is usually a missing DELETE policy on `appointments` for admins.',
        )
      }
      return { tenantId, customerId, customerPhone }
    },
    // Failed → let it come back. The caller removes the row from the cache
    // optimistically, so without this refetch the calendar keeps showing a
    // booking as deleted that the database still has.
    onError: (_e, id) => {
      unmarkBookingDeleting(id)
      void qc.invalidateQueries({ queryKey: ['bookings'] })
      void qc.invalidateQueries({ queryKey: ['booking-stats'] })
    },
    onSuccess: (res, id) => {
      // Released only once the refetch that follows has landed: clearing it any
      // earlier lets an in-flight response re-add the row for a frame.
      void qc.invalidateQueries({ queryKey: ['bookings'] }).finally(() => unmarkBookingDeleting(id))
      qc.invalidateQueries({ queryKey: ['booking-stats'] })
      qc.invalidateQueries({ queryKey: ['customers'] })
      // Customer-side ping so My Appointments drops the deleted row
      // immediately on /account.
      if (res?.customerId) {
        broadcastCustomerChanged(res.customerId)
      } else if (res?.customerPhone && res?.tenantId) {
        void (async () => {
          const tail = res.customerPhone!.replace(/\D/g,'').slice(-8)
          if (!tail) return
          const { data: c } = await supabase.from('customers')
            .select('id').eq('tenant_id', res.tenantId!)
            .ilike('phone', `%${tail}%`).limit(1).maybeSingle()
          if (c?.id) broadcastCustomerChanged(c.id as string)
        })()
      }
      const tenantId = res?.tenantId
      if (!tenantId) return
      void fetch(`${SUPABASE_URL}/realtime/v1/api/broadcast`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          apikey: SUPABASE_ANON_KEY,
          Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
        },
        body: JSON.stringify({
          messages: [
            {
              topic:   `tenant-${tenantId}-assignments`,
              event:   'changed',
              payload: { appointmentId: id, source: 'booking-delete' },
              private: false,
            },
            // Tenant-wide `-appointments` topic every open /account tab listens on.
            // The per-customer ping above needs customer_id, which the `bookings`
            // VIEW doesn't expose (always undefined → fragile phone-tail fallback).
            // This topic needs no resolution: the customer handler invalidates
            // ['customer-bookings'] on any non staff-status `changed`, so a deleted
            // booking drops off /account within ~50ms, no hard refresh.
            {
              topic:   `tenant-${tenantId}-appointments`,
              event:   'changed',
              payload: { appointmentId: id, source: 'booking-delete' },
              private: false,
            },
          ],
        }),
      }).catch(e => console.warn('[useDeleteBooking] broadcast failed', e))
    },
  })
}
