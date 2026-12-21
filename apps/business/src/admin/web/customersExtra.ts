// The web's Customers-page data, ported verbatim for the app's Customers page:
// the customer hooks from hooks/useData.ts, lib/suspension.ts, lib/race.ts,
// the cleaners from lib/noSpace.ts, lib/nameCase.ts and usePlan from
// components/PlanGate.tsx. Same queries, query keys and invalidations as the
// web; only the DOM input handlers are left out.
/* eslint-disable */
import { useEffect } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { supabase } from '../supabase'
import { fetchAllRows } from './fetchAllRows'
import { broadcastCustomerChanged } from './customerRealtime'
import { useTenant } from './data'
import { effectiveTier, planAllows, tierAllows, type Feature, type Tier } from './plans'
import type { CoinTransaction, Customer, CustomerPackage } from './types'

// ─── lib/suspension.ts ───────────────────────────────────────────────────────

export type BlockKind = 'phone' | 'email' | 'unit'

/** Last 8 digits — the same tail the rest of the app matches phones on, so a
 *  number saved as +60123456789 and 0123456789 resolve to one block. */
export function normPhone(v: string | null | undefined): string {
  const digits = String(v ?? '').replace(/\D/g, '')
  return digits.length >= 8 ? digits.slice(-8) : ''
}

/** Lowercased, trimmed. Gmail additionally ignores dots and +tags, so
 *  bob.smith+jan@gmail.com and bobsmith@gmail.com are ONE address — without
 *  this, a suspended customer re-registers in seconds. */
export function normEmail(v: string | null | undefined): string {
  const raw = String(v ?? '').trim().toLowerCase()
  const at = raw.lastIndexOf('@')
  if (at <= 0) return ''
  let local = raw.slice(0, at)
  const domain = raw.slice(at + 1)
  if (domain === 'gmail.com' || domain === 'googlemail.com') {
    local = local.split('+')[0].replace(/\./g, '')
  } else {
    local = local.split('+')[0]
  }
  return local && domain ? `${local}@${domain}` : ''
}

/** Strip everything that varies between typings of the same place: case,
 *  punctuation, repeated spaces, and the common unit prefixes people add. */
function squash(v: string | null | undefined): string {
  return String(v ?? '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '')
}

/**
 * The address+unit key. Postcode is included because street names repeat across
 * towns, and the unit is what distinguishes households inside one building —
 * blocking a whole condo because one resident was suspended would be wrong.
 *
 * Returns '' when there isn't enough to identify a household; callers must treat
 * an empty key as "no match", never as a wildcard.
 */
export function unitKey(
  postcode: string | null | undefined,
  address: string | null | undefined,
  unit: string | null | undefined,
): string {
  const p = squash(postcode)
  const a = squash(address)
  const u = squash(unit)
  if (!a || !u) return ''
  return `${p}|${a}|${u}`
}

// ─── lib/race.ts ─────────────────────────────────────────────────────────────

export const RACE_OPTIONS = [
  'Malay',
  'Chinese',
  'Indian',
  'Eurasian',
  'Others',
] as const

// ─── lib/noSpace.ts (cleaners) ───────────────────────────────────────────────

export const stripSpaces = (v: string) => v.replace(/[\s​-‍﻿]+/g, '')

/** Digits only, keeping a single leading "+". "+60 (19) 888-8017" → "+60198888017". */
export const cleanPhone = (v: string) => {
  const s = stripSpaces(v)
  return (s.startsWith('+') ? '+' : '') + s.replace(/\D/g, '')
}

/** A usable email or null. Lowercased, spaces stripped; anything that is not
 *  "something@something" — a dash the admin typed to skip the field, "n/a",
 *  "none" — becomes null. Those placeholders were being stored as the email
 *  and then MATCHED on: every booking carrying the same "-" showed up under
 *  whichever customer also had "-". */
export const cleanEmail = (v?: string | null): string | null => {
  const s = stripSpaces(String(v ?? '')).toLowerCase()
  return /^[^@]+@[^@]+$/.test(s) ? s : null
}

/** Digits of a phone for comparison; '' when too short to be a number. */
export const phoneDigits = (v?: string | null): string => {
  const d = String(v ?? '').replace(/\D/g, '')
  return d.length >= 7 ? d : ''
}

// One comparable key for a phone however it was stored: customers keep the
// NATIONAL digits ("165530915" / "0165530915") with the dial code in a
// separate column, while a booking keeps whatever was typed ("+60165530915").
// Digit-for-digit comparison of those never matches, so a brand-new customer's
// only booking showed "Appointments (0)". Returns the dial code + national
// digits ("60165530915"), or '' when there is no usable number.
export const phoneKey = (v?: string | null, dialCode?: string | null): string => {
  const raw = String(v ?? '').trim()
  const digits = raw.replace(/\D/g, '')
  if (digits.length < 7) return ''
  const dial = String(dialCode ?? '').replace(/\D/g, '') || '60'
  if (raw.startsWith('+')) return digits
  if (digits.startsWith('0')) return dial + digits.replace(/^0+/, '')
  if (digits.startsWith(dial) && digits.length > 10) return digits
  return dial + digits
}


// ─── lib/nameCase.ts ─────────────────────────────────────────────────────────
// Name fields: the first letter of every word is capitalised as you type; text
// that arrives in one go (pasted) is put into the same shape even when ALL CAPS.
export const capWords = (s: string) => s.replace(/\b\w/g, c => c.toUpperCase())

export function properName(s: string): string {
  return capWords(s.replace(/\s+/g, ' ').trim().toLowerCase())
}

/** The web's nameFromInput: a paste (inputType insertFromPaste/Drop) is tidied
 *  fully, typing only capitalises word starts. A TextInput has no inputType,
 *  and a keyboard suggestion or autocorrect also drops several letters in at
 *  once ("McDon" → "McDonald "), so a paste here is text arriving in one go
 *  into an empty box, or a chunk of more than one word; a single word from
 *  the suggestion bar is typing, so "McDonald" stays as it is. */
export function nameFromText(next: string, prev: string): string {
  let a = 0
  while (a < prev.length && a < next.length && prev[a] === next[a]) a++
  let b = 0
  while (b < prev.length - a && b < next.length - a && prev[prev.length - 1 - b] === next[next.length - 1 - b]) b++
  const inserted = next.slice(a, next.length - b)
  const pasted = inserted.length > 1 && (!prev.trim() || /\S\s+\S/.test(inserted))
  return pasted ? properName(next) : capWords(next)
}

// ─── components/PlanGate.tsx usePlan ─────────────────────────────────────────

/** The tenant's tier and a feature check. Unknown tenant row → Max (open),
 *  matching the server, which fails open too. */
export function usePlan(tenantId: string | null | undefined) {
  const { data: tenant } = useTenant(tenantId ?? '')
  const tier: Tier = effectiveTier(tenant)
  return {
    tier,
    allows: (f: Feature) => (tenant ? planAllows(tenant, f) : tierAllows('max', f)),
  }
}

// ─── hooks/useData.ts: customers ─────────────────────────────────────────────

export interface CustomerBlock {
  id: string
  tenant_id: string
  kind: 'phone' | 'email' | 'unit'
  value: string
  customer_id: string | null
  reason: string | null
  note: string | null
  active: boolean
  created_at: string
}

export function useCustomerBlocks(tenantId: string, customerId?: string) {
  return useQuery({
    queryKey: ['customer-blocks', tenantId, customerId ?? 'all'],
    enabled: !!tenantId,
    queryFn: async () => {
      let q = supabase.from('customer_blocks').select('*')
        .eq('tenant_id', tenantId).eq('active', true)
        .order('created_at', { ascending: false })
      if (customerId) q = q.eq('customer_id', customerId)
      const { data, error } = await q
      if (error) throw error
      return (data ?? []) as CustomerBlock[]
    },
  })
}

function invalidateBlocks(qc: ReturnType<typeof useQueryClient>) {
  qc.invalidateQueries({ queryKey: ['customer-blocks'] })
  qc.invalidateQueries({ queryKey: ['customers'] })
}

export interface BlockAttempt {
  id: string
  occurred_at: string
  action: string
  matched_kind: 'phone' | 'email' | 'unit'
  matched_value: string
  entered_phone: string | null
  entered_email: string | null
  entered_address: string | null
  entered_unit: string | null
  customer_id: string | null
}

/** Recent refusals. `values` narrows to one customer's blocked identifiers —
 *  an attempt has no customer_id when it was a blocked SIGN-UP, so filtering by
 *  customer alone would hide exactly the attempts worth seeing. */
export function useBlockAttempts(tenantId: string, values?: string[], limit = 50) {
  return useQuery({
    queryKey: ['block-attempts', tenantId, (values ?? []).join(','), limit],
    enabled: !!tenantId && (values === undefined || values.length > 0),
    queryFn: async () => {
      let q = supabase.from('customer_block_attempts').select('*')
        .eq('tenant_id', tenantId)
        .order('occurred_at', { ascending: false })
        .limit(limit)
      if (values?.length) q = q.in('matched_value', values)
      const { data, error } = await q
      if (error) throw error
      return (data ?? []) as BlockAttempt[]
    },
  })
}

export function useSuspendCustomer() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ tenantId, customer, reason, cancelUpcoming }: {
      tenantId: string
      customer: { id: string; phone?: string | null; phone_e164?: string | null; email?: string | null; postcode?: string | null; address?: string | null; unit_number?: string | null }
      reason: string
      cancelUpcoming: boolean
    }) => {
      const rows: Array<Record<string, unknown>> = []
      const phone = normPhone(customer.phone_e164 ?? customer.phone)
      const email = normEmail(customer.email)
      const unit  = unitKey(customer.postcode, customer.address, customer.unit_number)
      // An identifier the customer doesn't have simply isn't blocked — writing an
      // empty value would block every account missing that field.
      if (phone) rows.push({ kind: 'phone', value: phone })
      if (email) rows.push({ kind: 'email', value: email })
      if (unit)  rows.push({ kind: 'unit',  value: unit })

      if (rows.length) {
        const { error } = await supabase.from('customer_blocks').upsert(
          rows.map(r => ({ ...r, tenant_id: tenantId, customer_id: customer.id, reason, active: true })),
          { onConflict: 'tenant_id,kind,value' },
        )
        if (error) throw error
      }
      const { error: sErr } = await supabase.from('customers')
        .update({ status: 'suspended' }).eq('id', customer.id)
      if (sErr) throw sErr

      // Upcoming bookings are a deliberate choice, not a side effect: suspending
      // someone with jobs on the calendar is an operational decision.
      let cancelled = 0
      if (cancelUpcoming) {
        const today = new Date().toISOString().slice(0, 10)
        const { data, error: cErr } = await supabase.from('appointments')
          .update({ status: 'cancelled' })
          .eq('tenant_id', tenantId).eq('customer_id', customer.id)
          .gte('appointment_date', today).neq('status', 'cancelled')
          .select('id')
        if (cErr) throw cErr
        cancelled = (data ?? []).length
      }
      return { blocked: rows.length, cancelled }
    },
    onSuccess: () => invalidateBlocks(qc),
  })
}

export function useUnsuspendCustomer() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ tenantId, customerId }: { tenantId: string; customerId: string }) => {
      // Deactivate rather than delete: the history of who was blocked, and why,
      // is worth keeping even after they are let back in.
      const { error } = await supabase.from('customer_blocks')
        .update({ active: false })
        .eq('tenant_id', tenantId).eq('customer_id', customerId).eq('active', true)
      if (error) throw error
      const { error: sErr } = await supabase.from('customers')
        .update({ status: 'active' }).eq('id', customerId)
      if (sErr) throw sErr
    },
    onSuccess: () => invalidateBlocks(qc),
  })
}

/** Lift ONE identifier — the new-tenant case: the address is freed while the
 *  previous occupant's phone and email stay blocked. */
export function useUnblockIdentifier() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ id }: { id: string }) => {
      const { error } = await supabase.from('customer_blocks').update({ active: false }).eq('id', id)
      if (error) throw error
    },
    onSuccess: () => invalidateBlocks(qc),
  })
}

export function useCustomers(tenantId: string, search?: string) {
  return useQuery({
    queryKey: ['customers', tenantId, search],
    queryFn: async () => {
      // All of them, not the first 1,000 (fetchAllRows).
      const customers = await fetchAllRows<Customer>(() => {
        let q = supabase
          .from('customers')
          .select('*')
          .eq('tenant_id', tenantId)
          .order('created_at', { ascending: false })
          .order('id')
        if (search) {
          q = q.or(`name.ilike.%${search}%,email.ilike.%${search}%,phone.ilike.%${search}%`)
        }
        return q
      })
      // Whole days, never a moment in time. `new Date('2026-09-19') < new Date()`
      // treats that expiry as UTC midnight — 8am in Malaysia — so from 8am on
      // their LAST day every member was switched off here, a day early. With a
      // 1-day membership that wiped it within hours of the customer paying.
      const today = new Date().toISOString().slice(0, 10)
      const day = (v: unknown) => String(v ?? '').slice(0, 10)

      // Auto-turn off expired memberships. Once c_coins_expires is past
      // we flip is_member=false in the DB so the customer surfaces as a
      // regular Active row (badge, Crown, C Coins card, and preferences
      // all drop away). Historical bookings resolve via their own dated
      // fields, so they still price correctly even after this flip.
      // The expiry date is the LAST day of membership, so it only lapses the
      // day AFTER it.
      const expiredMembers = customers.filter(c =>
        c.is_member && c.c_coins_expires && day(c.c_coins_expires) < today
      )
      for (const c of expiredMembers) {
        supabase.from('customers').update({ is_member: false }).eq('id', c.id).then()
        c.is_member = false
      }

      // Auto-turn off released restrictions
      // Same for a restriction: the release date is its last restricted day.
      const releasedRestricted = customers.filter(c =>
        c.is_restricted && c.restricted_release && day(c.restricted_release) < today
      )
      for (const c of releasedRestricted) {
        supabase.from('customers').update({ is_restricted: false }).eq('id', c.id).then()
        c.is_restricted = false
      }

      return customers
    },
    enabled: !!tenantId,
  })
}

export function useCustomer(id: string) {
  return useQuery({
    queryKey: ['customer', id],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('customers')
        .select('*')
        .eq('id', id)
        .single()
      if (error) throw error
      return data as Customer
    },
    enabled: !!id,
  })
}

export function useCreateCustomer() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (customer: Partial<Customer>) => {
      const { data, error } = await supabase
        .from('customers')
        .insert(customer)
        .select()
        .single()
      if (error) throw error
      return data as Customer
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['customers'] })
      qc.invalidateQueries({ queryKey: ['admin-inbox-cust-phones'] })
      qc.invalidateQueries({ queryKey: ['customer-prefs'] })
      qc.invalidateQueries({ queryKey: ['customer-coins'] })
      qc.invalidateQueries({ queryKey: ['bookings'] })
    },
  })
}

export function useUpdateCustomer() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ id, updates }: { id: string; updates: Partial<Customer> }) => {
      const { data, error } = await supabase
        .from('customers')
        .update(updates)
        .eq('id', id)
        .select()
        .single()
      if (error) throw error
      return data as Customer
    },
    onSuccess: (data, vars) => {
      qc.invalidateQueries({ queryKey: ['customers'] })
      qc.invalidateQueries({ queryKey: ['admin-inbox-cust-phones'] })
      qc.invalidateQueries({ queryKey: ['customer-membership'] })
      qc.invalidateQueries({ queryKey: ['customer-prefs'] })
      qc.invalidateQueries({ queryKey: ['customer-coins'] })
      qc.invalidateQueries({ queryKey: ['coin-transactions'] })
      qc.invalidateQueries({ queryKey: ['bookings'] })
      // Push to the customer's open /account or /booking tab so the
      // membership / address edit lands without a refresh.
      broadcastCustomerChanged(vars.id)
    },
  })
}

export function useDeleteCustomer() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from('customers').delete().eq('id', id)
      if (error) throw error
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['customers'] })
      qc.invalidateQueries({ queryKey: ['admin-inbox-cust-phones'] })
      qc.invalidateQueries({ queryKey: ['customer-prefs'] })
      qc.invalidateQueries({ queryKey: ['customer-coins'] })
      qc.invalidateQueries({ queryKey: ['bookings'] })
    },
  })
}

// ─── COIN TRANSACTIONS ───────────────────────────────────────────────────────

export function useCoinTransactions(customerId: string) {
  return useQuery({
    queryKey: ['coin-transactions', customerId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('c_coins_transactions')
        .select('*')
        .eq('customer_id', customerId)
        .order('created_at', { ascending: false })
      if (error) throw error
      return (data ?? []) as CoinTransaction[]
    },
    enabled: !!customerId,
  })
}

export function useAdjustCoins() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({
      customerId, tenantId, amount, type, description, reason, currentCoins,
    }: {
      customerId: string; tenantId: string; amount: number
      type: 'earned' | 'deducted' | 'adjusted'
      description?: string; reason?: string; currentCoins: number
    }) => {
      const delta = type === 'deducted' ? -Math.abs(amount) : Math.abs(amount)
      const newBalance = Math.max(0, currentCoins + delta)
      const { error } = await supabase
        .from('customers')
        .update({ c_coins: newBalance })
        .eq('id', customerId)
      if (error) throw error
      await supabase.from('c_coins_transactions').insert({
        tenant_id: tenantId, customer_id: customerId,
        amount: delta, type, description, reason,
      })
      return newBalance
    },
    onSuccess: (_balance, vars) => {
      qc.invalidateQueries({ queryKey: ['customers'] })
      qc.invalidateQueries({ queryKey: ['admin-inbox-cust-phones'] })
      qc.invalidateQueries({ queryKey: ['coin-transactions'] })
      qc.invalidateQueries({ queryKey: ['customer-coins'] })
      qc.invalidateQueries({ queryKey: ['customer-prefs'] })
      broadcastCustomerChanged(vars.customerId)
    },
  })
}

// ─── CUSTOMER PACKAGES ───────────────────────────────────────────────────────

export function useCustomerPackages(customerId: string, tenantId: string) {
  return useQuery({
    queryKey: ['customer-packages', customerId],
    queryFn: async () => {
      // Fetch packages
      const { data: pkgs, error } = await supabase
        .from('customer_packages')
        .select('*, service:services(name)')
        .eq('customer_id', customerId)
        .eq('tenant_id', tenantId)
        .order('created_at', { ascending: false })
      if (error) { console.warn('customer_packages:', error.message); return [] }
      if (!pkgs?.length) return []

      // Fetch usages separately (FK relationship may not exist in schema cache)
      const pkgIds = pkgs.map((p: any) => p.id)
      const { data: allUsages } = await supabase
        .from('customer_package_usages')
        .select('*')
        .in('package_id', pkgIds)
        .order('used_date', { ascending: true })

      const usageMap: Record<string, any[]> = {}
      for (const u of allUsages ?? []) {
        if (!usageMap[u.package_id]) usageMap[u.package_id] = []
        usageMap[u.package_id].push(u)
      }

      return pkgs.map((p: any) => ({
        ...p,
        service_name: p.service_name ?? p.service?.name ?? 'Service',
        usages: usageMap[p.id] ?? [],
      })) as CustomerPackage[]
    },
    enabled: !!customerId,
  })
}

export function useTickPackage() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({
      packageId, tenantId, tickDate,
    }: { packageId: string; tenantId: string; tickDate: string }) => {
      // Pull customer_id alongside used_sessions so we can broadcast
      // afterwards without a second round-trip.
      const { data: pkg, error: fetchErr } = await supabase
        .from('customer_packages')
        .select('used_sessions, customer_id')
        .eq('id', packageId)
        .single()
      if (fetchErr) throw fetchErr
      const { error: usageErr } = await supabase
        .from('customer_package_usages')
        .insert({ package_id: packageId, tenant_id: tenantId, used_date: tickDate, is_manual: true })
      if (usageErr) throw usageErr
      const { error: updateErr } = await supabase
        .from('customer_packages')
        .update({ used_sessions: ((pkg as any).used_sessions ?? 0) + 1 })
        .eq('id', packageId)
      if (updateErr) throw updateErr
      return { customerId: (pkg as any).customer_id as string }
    },
    onSuccess: (out) => {
      qc.invalidateQueries({ queryKey: ['customer-packages'] })
      broadcastCustomerChanged(out?.customerId)
    },
  })
}

export function useDeleteCustomerPackage() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (id: string) => {
      // Capture customer_id BEFORE the delete so we can broadcast after —
      // once the row is gone there's nothing left to point at.
      const { data: pkg } = await supabase
        .from('customer_packages').select('customer_id').eq('id', id).maybeSingle()
      await supabase.from('customer_package_usages').delete().eq('package_id', id)
      const { error } = await supabase.from('customer_packages').delete().eq('id', id)
      if (error) throw error
      return { customerId: (pkg as any)?.customer_id as string | undefined }
    },
    onSuccess: (out) => {
      qc.invalidateQueries({ queryKey: ['customer-packages'] })
      broadcastCustomerChanged(out?.customerId)
    },
  })
}

// ─── hooks/useData.ts useRealtimeCustomers ───────────────────────────────────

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


// Each mount gets its own channel: pages kept open together used the same
// name, and supabase.channel() handed back the already-subscribed one (crash).
let rtSeq = 0
