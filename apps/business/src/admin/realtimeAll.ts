// Ported from the website's hooks/useData.ts useRealtimeAll (mounted once by
// SidebarLayout): one tenant-wide subscription that keeps every admin page in
// step the moment a row changes, whichever page is open. Same tables, same
// query keys. The two broadcast topics (`-appointments` from edge functions,
// `-settings` from the tenant's own saves and the platform's Edit Tenant) go
// through the app's shared live socket (lib/live), as admin/web/assignments.ts
// does; the row changes (postgres_changes) through the admin's own client.
// Keep in step with the web when it changes.
/* eslint-disable */
import { useEffect } from 'react'
import { useQueryClient, type QueryClient } from '@tanstack/react-query'
import { useLiveTopics } from '@/lib/live'
import { supabase } from './supabase'
import type { Booking } from './web/types'

/** A NEW booking paints from its own row instead of waiting for every
 *  booking query to come back (web spliceNewBooking). */
async function spliceNewBooking(qc: QueryClient, tenantId: string, id: string) {
  try {
    const { data } = await supabase.from('bookings').select('*').eq('id', id).maybeSingle()
    if (!data) return
    const row = data as Booking
    const date = String((row as { booking_date?: string }).booking_date ?? '')
    for (const entry of qc.getQueryCache().findAll({ queryKey: ['bookings', tenantId] })) {
      const opts = (entry.queryKey as unknown[])[2] as
        { startDate?: string; endDate?: string; status?: string } | undefined
      if (opts?.startDate && date && date < opts.startDate) continue
      if (opts?.endDate && date && date > opts.endDate) continue
      if (opts?.status && opts.status !== (row as { status?: string }).status) continue
      const prev = entry.state.data as Booking[] | undefined
      if (!Array.isArray(prev) || prev.some(b => b.id === row.id)) continue
      qc.setQueryData(entry.queryKey, [...prev, row])
    }
  } catch {
    // Best effort — the invalidation that follows is what guarantees the row.
  }
}

function groups(qc: QueryClient) {
  // Refetch what is in use now (kept pages count); anything else is marked
  // stale and refetches when its screen opens. ('all' reloaded every cached
  // list — e.g. all customers, paged — on each booking change, which kept a
  // budget phone busy for seconds.)
  const inv = (key: string) => qc.invalidateQueries({ queryKey: [key], refetchType: 'active' })
  const invalidateBookingDerived = () => {
    inv('bookings'); inv('booking'); inv('booking-stats')
    inv('booking-redeem-map'); inv('booking-billing-map')
    inv('booking-paid-snapshots'); inv('booking-billed-total')
    inv('booking-pkg-applied'); inv('booking-has-matching-pkg')
    inv('booking-points-redeemed'); inv('booking-rescheduled')
  }
  const invalidateCustomerDerived = () => {
    inv('customers'); inv('customer-membership'); inv('customer-prefs')
    inv('admin-inbox-cust-phones') // chat list names
    inv('customer-coins'); inv('coin-transactions')
  }
  const invalidateBillingDerived = () => {
    inv('invoices'); inv('cash_bills'); inv('quotations'); inv('payment_vouchers')
    inv('salary_slips'); inv('refund_notes'); inv('billing-report')
    inv('booking-billing-map'); inv('booking-paid-snapshots')
    inv('booking-billed-total'); inv('booking-pkg-applied')
    // Customer caches refresh too — points credited/refunded by billingPointsOnSave.
    inv('customers'); inv('customer-coins'); inv('coin-transactions')
  }
  return { inv, invalidateBookingDerived, invalidateCustomerDerived, invalidateBillingDerived }
}

export function useRealtimeAll(tenantId: string) {
  const qc = useQueryClient()
  useEffect(() => {
    if (!tenantId) return
    const { inv, invalidateBookingDerived, invalidateCustomerDerived, invalidateBillingDerived } = groups(qc)

    const channel = supabase
      .channel(`rt-all-${tenantId}`)
      // ── Appointments / bookings ──
      .on('postgres_changes', {
        event: '*', schema: 'public', table: 'appointments',
        filter: `tenant_id=eq.${tenantId}`,
      }, (payload: { eventType?: string; new?: Record<string, unknown> }) => {
        const id = (payload?.new as { id?: string } | undefined)?.id
        if (payload?.eventType === 'INSERT' && id) void spliceNewBooking(qc, tenantId, String(id))
        invalidateBookingDerived()
      })
      // ── Customers + their coin transactions ──
      .on('postgres_changes', {
        event: '*', schema: 'public', table: 'customers',
        filter: `tenant_id=eq.${tenantId}`,
      }, () => {
        invalidateCustomerDerived()
        inv('booking-redeem-map'); inv('booking-points-redeemed')
      })
      .on('postgres_changes', {
        event: '*', schema: 'public', table: 'c_coins_transactions',
        filter: `tenant_id=eq.${tenantId}`,
      }, () => {
        invalidateCustomerDerived()
        inv('booking-redeem-map'); inv('booking-points-redeemed')
        // A reschedule refund ("Returned as credit") is written just after the
        // booking moves, so the booking's own change came too early for it.
        inv('booking-rescheduled')
      })
      // ── Billing documents + their line items ──
      .on('postgres_changes', {
        event: '*', schema: 'public', table: 'billing_documents',
        filter: `tenant_id=eq.${tenantId}`,
      }, () => { invalidateBillingDerived() })
      .on('postgres_changes', {
        event: '*', schema: 'public', table: 'billing_document_items',
      }, () => { invalidateBillingDerived() })
      // ── Services ──
      .on('postgres_changes', {
        event: '*', schema: 'public', table: 'services',
        filter: `tenant_id=eq.${tenantId}`,
      }, () => { inv('services') })
      .on('postgres_changes', {
        event: '*', schema: 'public', table: 'service_time_slots',
      }, () => { inv('services') })
      // ── Addons ──
      .on('postgres_changes', {
        event: '*', schema: 'public', table: 'service_addons',
        filter: `tenant_id=eq.${tenantId}`,
      }, () => { inv('addons') })
      .on('postgres_changes', {
        event: '*', schema: 'public', table: 'addon_service_assignments',
      }, () => { inv('addons') })
      // ── Customer packages + their usage history ──
      .on('postgres_changes', {
        event: '*', schema: 'public', table: 'customer_packages',
        filter: `tenant_id=eq.${tenantId}`,
      }, () => { inv('customer-packages'); inv('booking-has-matching-pkg') })
      .on('postgres_changes', {
        event: '*', schema: 'public', table: 'customer_package_usages',
        filter: `tenant_id=eq.${tenantId}`,
      }, () => { inv('customer-packages'); inv('booking-has-matching-pkg'); inv('booking-pkg-applied') })
      // ── Payments (whichever page is open when a checkout lands) ──
      .on('postgres_changes', {
        event: '*', schema: 'public', table: 'payment_events',
        filter: `tenant_id=eq.${tenantId}`,
      }, () => { inv('payment-history') })
      // ── Team / staff ──
      .on('postgres_changes', {
        event: '*', schema: 'public', table: 'team_members',
        filter: `tenant_id=eq.${tenantId}`,
      }, () => { inv('staff') })
      // ── Tenant settings ──
      .on('postgres_changes', {
        event: '*', schema: 'public', table: 'app_settings',
        filter: `tenant_id=eq.${tenantId}`,
      }, () => { inv('settings') })
      // ── Public holidays ──
      .on('postgres_changes', {
        event: '*', schema: 'public', table: 'public_holidays',
        filter: `tenant_id=eq.${tenantId}`,
      }, () => { inv('public-holidays') })
      // ── Tenant website ──
      .on('postgres_changes', {
        event: '*', schema: 'public', table: 'tenant_site',
        filter: `tenant_id=eq.${tenantId}`,
      }, () => { inv('tenant-site'); inv('public-site') })
      // ── Reviews ──
      .on('postgres_changes', {
        event: '*', schema: 'public', table: 'reviews',
        filter: `tenant_id=eq.${tenantId}`,
      }, () => { inv('reviews'); inv('public-site') })
      .subscribe((status: string) => {
        // A table missing from the supabase_realtime publication rejects the
        // WHOLE channel and every page silently stops live-updating.
        if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          console.error(`[useRealtimeAll] channel ${status} — cross-tab live updates are OFF. ` +
            'Check that every table bound here is in the supabase_realtime publication.')
        }
      })

    return () => { void supabase.removeChannel(channel) }
  }, [tenantId, qc])

  // Broadcast fallback — writes made by an edge function under the service
  // role (a customer self-cancel, the payments webhook, …) also broadcast
  // `changed` on the tenant's `-appointments` topic. And the `-settings`
  // topic: the tenant's own saves, and the PLATFORM withdrawing a feature
  // from super admin → Edit Tenant, which nothing else here would notice.
  useLiveTopics(tenantId ? [`tenant-${tenantId}-appointments`, `tenant-${tenantId}-settings`] : [], (topic, event) => {
    if (event !== 'changed') return
    const { inv, invalidateBookingDerived, invalidateCustomerDerived, invalidateBillingDerived } = groups(qc)
    if (topic.endsWith('-settings')) { inv('tenant'); inv('settings'); return }
    invalidateBookingDerived(); invalidateBillingDerived(); invalidateCustomerDerived()
    // Chats Active / Closed split — a chat moves to Closed the instant the team completes.
    qc.invalidateQueries({ queryKey: ['admin-inbox-crew', tenantId] })
    qc.invalidateQueries({ queryKey: ['assignments'] })
  })
}
