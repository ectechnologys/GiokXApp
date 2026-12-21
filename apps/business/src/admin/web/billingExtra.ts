// The rest of the website's billing hooks (hooks/useData.ts) the Billing page
// needs and web/billing.ts does not carry: quotations, payment vouchers,
// salary slips, the billing report and the billing / customer live updates.
// Copied verbatim from the web. The small private helpers below are copies of
// the ones in web/billing.ts (not exported there). Keep in step with the web.
/* eslint-disable */
import { useEffect } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { supabase } from '../supabase'
import { invalidateBilling } from './billing'
import type { Quotation, PaymentVoucher, SalarySlip } from './types'

// ── Private helpers (copies of web/billing.ts) ──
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

export function useCreateQuotation() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (doc: Partial<Quotation> & { items?: any[] }) => {
      const items = (doc as any).items ?? []
      const fields = toBillingFields(doc as Record<string, any>, 'quotation')
      const { data, error } = await supabase.from('billing_documents').insert(fields).select().single()
      if (error) throw error
      await saveDocItems(data.id, items)
      return fromBillingRow(data, 'quotation')
    },
    onMutate: (vars) => { optimisticPrependBill(qc, 'quotations', vars) },
    onSuccess: () => invalidateBilling(qc),
  })
}

export function useUpdateQuotation() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ id, updates }: { id: string; updates: Partial<Quotation> & { items?: any[] } }) => {
      const items = (updates as any).items ?? []
      const fields = toBillingFields(updates as Record<string, any>, 'quotation')
      const { data, error } = await supabase.from('billing_documents').update(fields).eq('id', id).select().single()
      if (error) throw error
      await saveDocItems(id, items)
      return fromBillingRow(data, 'quotation')
    },
    onMutate: ({ id, updates }) => { optimisticPatchBill(qc, 'quotations', id, updates) },
    onSuccess: () => invalidateBilling(qc),
  })
}

export function useDeleteQuotation() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from('billing_documents').delete().eq('id', id)
      if (error) throw error
    },
    onMutate: (id) => { optimisticRemoveBill(qc, 'quotations', id) },
    onSuccess: () => invalidateBilling(qc),
  })
}

export function useCreatePaymentVoucher() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (doc: Partial<PaymentVoucher> & { items?: any[] }) => {
      const items = (doc as any).items ?? []
      const fields = toBillingFields(doc as Record<string, any>, 'payment_voucher')
      const { data, error } = await supabase.from('billing_documents').insert(fields).select().single()
      if (error) throw error
      await saveDocItems(data.id, items)
      return fromBillingRow(data, 'payment_voucher')
    },
    onMutate: (vars) => { optimisticPrependBill(qc, 'payment_vouchers', vars) },
    onSuccess: () => invalidateBilling(qc),
  })
}

export function useUpdatePaymentVoucher() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ id, updates }: { id: string; updates: Partial<PaymentVoucher> & { items?: any[] } }) => {
      const items = (updates as any).items ?? []
      const fields = toBillingFields(updates as Record<string, any>, 'payment_voucher')
      const { data, error } = await supabase.from('billing_documents').update(fields).eq('id', id).select().single()
      if (error) throw error
      await saveDocItems(id, items)
      return fromBillingRow(data, 'payment_voucher')
    },
    onMutate: ({ id, updates }) => { optimisticPatchBill(qc, 'payment_vouchers', id, updates) },
    onSuccess: () => invalidateBilling(qc),
  })
}

export function useDeletePaymentVoucher() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from('billing_documents').delete().eq('id', id)
      if (error) throw error
    },
    onMutate: (id) => { optimisticRemoveBill(qc, 'payment_vouchers', id) },
    onSuccess: () => invalidateBilling(qc),
  })
}

export function useSalarySlips(tenantId: string, search?: string) {
  return useQuery({
    queryKey: ['salary_slips', tenantId, search],
    queryFn: async () => {
      let q = supabase.from('salary_slips').select('*').eq('tenant_id', tenantId).order('number', { ascending: false })
      if (search) q = q.ilike('employee_name', `%${search}%`)
      const { data, error } = await q
      if (error) throw error
      return (data ?? []) as SalarySlip[]
    },
    enabled: !!tenantId,
  })
}

export function useCreateSalarySlip() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (doc: Partial<SalarySlip>) => {
      const { data, error } = await supabase.from('salary_slips').insert(doc).select().single()
      if (error) throw error
      return data
    },
    onMutate: (vars) => { optimisticPrependBill(qc, 'salary_slips', vars) },
    onSuccess: () => invalidateBilling(qc),
  })
}

export function useUpdateSalarySlip() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ id, updates }: { id: string; updates: Partial<SalarySlip> }) => {
      const { data, error } = await supabase.from('salary_slips').update(updates).eq('id', id).select().single()
      if (error) throw error
      return data
    },
    onMutate: ({ id, updates }) => { optimisticPatchBill(qc, 'salary_slips', id, updates) },
    onSuccess: () => invalidateBilling(qc),
  })
}

export function useDeleteSalarySlip() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from('salary_slips').delete().eq('id', id)
      if (error) throw error
    },
    onMutate: (id) => { optimisticRemoveBill(qc, 'salary_slips', id) },
    onSuccess: () => invalidateBilling(qc),
  })
}


export function useRealtimeCustomers(tenantId: string) {
  const qc = useQueryClient()
  useEffect(() => {
    if (!tenantId) return
    const channel = supabase
      .channel(`rt-customers-${tenantId}-${++rtSeq}`)
      .on('postgres_changes', {
        event: '*',
        schema: 'public',
        table: 'customers',
        filter: `tenant_id=eq.${tenantId}`,
      }, () => {
        qc.invalidateQueries({ queryKey: ['customers'] })
        qc.invalidateQueries({ queryKey: ['customer-membership'] })
        qc.invalidateQueries({ queryKey: ['customer-prefs'] })
        qc.invalidateQueries({ queryKey: ['customer-coins'] })
        qc.invalidateQueries({ queryKey: ['coin-transactions'] })
      })
      .subscribe()
    return () => { supabase.removeChannel(channel) }
  }, [tenantId, qc])
}


export function useRealtimeBilling(tenantId: string) {
  const qc = useQueryClient()
  useEffect(() => {
    if (!tenantId) return
    const channel = supabase
      .channel(`rt-billing-${tenantId}-${++rtSeq}`)
      .on('postgres_changes', {
        event: '*',
        schema: 'public',
        table: 'billing_documents',
        filter: `tenant_id=eq.${tenantId}`,
      }, () => {
        invalidateBilling(qc)
      })
      .on('postgres_changes', {
        event: '*',
        schema: 'public',
        table: 'c_coins_transactions',
        filter: `tenant_id=eq.${tenantId}`,
      }, () => {
        qc.invalidateQueries({ queryKey: ['customers'] })
        qc.invalidateQueries({ queryKey: ['customer-coins'] })
        qc.invalidateQueries({ queryKey: ['customer-prefs'] })
        qc.invalidateQueries({ queryKey: ['coin-transactions'] })
      })
      .subscribe()
    return () => { supabase.removeChannel(channel) }
  }, [tenantId, qc])
}


// ─── BILLING REPORT ──────────────────────────────────────────────────────────

// Shared fetch so both the live report hook AND the CSV export (which can target
// any Today/Week/…/All-Time range on demand) run identical logic.
export type BillingReportRow = { total: number; date: string; payment_status: string; document_type: string; number: string; customer: string }
export async function fetchBillingReport(tenantId: string, startDate: string, endDate: string): Promise<{ totalInvoices: number; collected: number; outstanding: number; raw: BillingReportRow[] }> {
  // Use lt next-day instead of lte to include the full end date
  // (issue_date may be stored as timestamp, so '2026-05-31' < '2026-05-31T08:00:00')
  // IMPORTANT: use local date math, NOT toISOString() which converts to UTC and shifts the day
  const endNext = new Date(endDate + 'T00:00:00')
  endNext.setDate(endNext.getDate() + 1)
  const endNextStr = `${endNext.getFullYear()}-${String(endNext.getMonth() + 1).padStart(2, '0')}-${String(endNext.getDate()).padStart(2, '0')}`
  const { data, error } = await supabase
    .from('billing_documents')
    .select('total_amount, payment_status, issue_date, document_type, document_number, customer_name')
    .eq('tenant_id', tenantId)
    .gte('issue_date', startDate)
    .lt('issue_date', endNextStr)
  if (error) throw error
  const rows = data ?? []
  const totalInvoices = rows.length
  const paidStatuses = ['paid', 'cash']
  const collected   = rows.filter(i => paidStatuses.includes(i.payment_status)).reduce((s, i) => s + (i.total_amount ?? 0), 0)
  const outstanding = rows.filter(i => !paidStatuses.includes(i.payment_status)).reduce((s, i) => s + (i.total_amount ?? 0), 0)
  const normDate = (d: any) => {
    if (!d) return ''
    const s = String(d)
    const m = s.match(/(\d{4}-\d{2}-\d{2})/)
    if (m) return m[1]
    try { const dt = new Date(s); return `${dt.getFullYear()}-${String(dt.getMonth()+1).padStart(2,'0')}-${String(dt.getDate()).padStart(2,'0')}` } catch { return '' }
  }
  const raw: BillingReportRow[] = rows.map(r => ({ total: r.total_amount ?? 0, date: normDate(r.issue_date), payment_status: r.payment_status, document_type: r.document_type, number: (r as any).document_number ?? '', customer: (r as any).customer_name ?? '' }))
  const { data: slips } = await supabase
    .from('salary_slips')
    .select('total, date, status, number, employee_name')
    .eq('tenant_id', tenantId)
    .gte('date', startDate)
    .lt('date', endNextStr)
  for (const s of slips ?? []) {
    raw.push({ total: s.total ?? 0, date: normDate(s.date), payment_status: s.status === 'sent' ? 'paid' : 'unpaid', document_type: 'salary_slip', number: (s as any).number ?? '', customer: (s as any).employee_name ?? '' })
  }
  return { totalInvoices, collected, outstanding, raw }
}

export function useBillingReport(tenantId: string, startDate: string, endDate: string) {
  return useQuery({
    queryKey: ['billing-report', tenantId, startDate, endDate],
    queryFn: () => fetchBillingReport(tenantId, startDate, endDate),
    enabled: !!tenantId && !!startDate && !!endDate,
  })
}

// Each mount gets its own channel: pages kept open together used the same
// name, and supabase.channel() handed back the already-subscribed one (crash).
let rtSeq = 0
