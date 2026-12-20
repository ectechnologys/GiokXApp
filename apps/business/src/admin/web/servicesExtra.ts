// Ported from the website's hooks/useData.ts (services, add-ons and peak
// pricing mutations) and lib/customerRealtime.ts (broadcastTenantPricingChanged)
// for the Services and Add-ons pages — the same tables, query keys, cache
// invalidations and realtime pings as the web admin. Keep in step with the web.
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase, SUPABASE_ANON_KEY, SUPABASE_URL } from '../supabase';
import type { Addon, Service, ServiceTimeSlot } from './types';

// ─── Realtime pings ──────────────────────────────────────────────────────────

function tenantPricingTopic(tenantId: string): string {
  return `tenant-pricing-${tenantId}`
}

/** Admin-side: ping that a tenant's pricing (peak rules, etc.) changed. */
export function broadcastTenantPricingChanged(tenantId: string | null | undefined): void {
  if (!tenantId) return
  void fetch(`${SUPABASE_URL}/realtime/v1/api/broadcast`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      apikey: SUPABASE_ANON_KEY,
      Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
    },
    body: JSON.stringify({
      messages: [{ topic: tenantPricingTopic(tenantId), event: 'changed', payload: {}, private: false }],
    }),
  }).catch(e => console.warn('[tenantPricing] broadcast failed', e))
}

// Ping any customer /booking window open for this tenant so tenant-scoped
// config (add-ons, services, working-hours, booking-window, etc.) refetches
// immediately. Shares the tenant-{id}-settings channel BookingFlowPage
// already subscribes to.
function broadcastTenantChanged(tenantId: string | null | undefined, source: string) {
  if (!tenantId) return
  void fetch(`${SUPABASE_URL}/realtime/v1/api/broadcast`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      apikey: SUPABASE_ANON_KEY,
      Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
    },
    body: JSON.stringify({
      messages: [{
        topic:   `tenant-${tenantId}-settings`,
        event:   'changed',
        payload: { source },
        private: false,
      }],
    }),
  }).catch(e => console.warn(`[${source} broadcast] failed`, e))
}
const broadcastAddonsChanged = (tenantId: string | null | undefined) => broadcastTenantChanged(tenantId, 'addons')

// ─── PEAK / SPECIAL-DAY PRICING ─────────────────────────────────────────────

/** The full row as the web's useData.ts types it (with id / tenant_id). */
export type PeakRuleRow = {
  id: string
  tenant_id: string
  name: string
  start_date: string
  end_date: string
  adjust_type: 'percent' | 'amount'
  adjust_value: number
  member_mode: 'same' | 'exempt' | 'custom' | 'standard'
  member_adjust_value: number | null   // custom member surcharge (member_mode='custom')
  round_up: boolean   // round the final price up to a whole number
  service_ids: string[] | null   // null / empty = all services
  members_exempt: boolean
  is_active: boolean
}

export type PeakRuleInput = Omit<PeakRuleRow, 'id' | 'tenant_id'>

export function useAddPeakRule() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ tenantId, rule }: { tenantId: string; rule: PeakRuleInput }) => {
      const { error } = await supabase.from('peak_pricing_rules').insert({ tenant_id: tenantId, ...rule })
      if (error) throw error
      broadcastTenantPricingChanged(tenantId)   // open booking flows refetch instantly
    },
    onSettled: (_d, _e, { tenantId }) => qc.invalidateQueries({ queryKey: ['peak-pricing-rules', tenantId] }),
  })
}

export function useUpdatePeakRule() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ tenantId, id, patch }: { tenantId: string; id: string; patch: Partial<PeakRuleInput> }) => {
      const { error } = await supabase.from('peak_pricing_rules')
        .update({ ...patch, updated_at: new Date().toISOString() })
        .eq('id', id).eq('tenant_id', tenantId)
      if (error) throw error
      broadcastTenantPricingChanged(tenantId)
    },
    onSettled: (_d, _e, { tenantId }) => qc.invalidateQueries({ queryKey: ['peak-pricing-rules', tenantId] }),
  })
}

export function useDeletePeakRule() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ tenantId, id }: { tenantId: string; id: string }) => {
      const { error } = await supabase.from('peak_pricing_rules').delete().eq('id', id).eq('tenant_id', tenantId)
      if (error) throw error
      broadcastTenantPricingChanged(tenantId)
    },
    onSettled: (_d, _e, { tenantId }) => qc.invalidateQueries({ queryKey: ['peak-pricing-rules', tenantId] }),
  })
}

// ─── SERVICES ────────────────────────────────────────────────────────────────

export function useSaveServiceWithSlots() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({
      service,
      slots,
      tenantId,
      existingServiceId,
    }: {
      service: Partial<Service>
      slots: Omit<ServiceTimeSlot, 'id' | 'created_at'>[]
      tenantId: string
      existingServiceId?: string
    }) => {
      let serviceId: string
      if (existingServiceId) {
        const { error } = await supabase.from('services').update(service).eq('id', existingServiceId)
        if (error) throw error
        serviceId = existingServiceId
        const { error: delError } = await supabase.from('service_time_slots').delete().eq('service_id', serviceId)
        if (delError) throw delError
      } else {
        const { data, error } = await supabase.from('services').insert({ ...service, tenant_id: tenantId }).select().single()
        if (error) throw error
        serviceId = (data as Service).id
      }
      if (slots.length > 0) {
        const { error: slotError } = await supabase.from('service_time_slots').insert(
          slots.map(s => ({ ...s, service_id: serviceId, tenant_id: tenantId }))
        )
        if (slotError) throw slotError
      }
      return { serviceId, tenantId }
    },
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ['services'] })
      broadcastTenantChanged(r.tenantId, 'services')
    },
  })
}

export function useUpdateService() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ id, updates }: { id: string; updates: Partial<Service> }) => {
      const { data, error } = await supabase.from('services').update(updates).eq('id', id).select().single()
      if (error) throw error
      return data
    },
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ['services'] })
      broadcastTenantChanged((r as { tenant_id?: string } | null)?.tenant_id, 'services')
    },
  })
}

export function useDeleteService() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (id: string) => {
      // Look up tenant_id BEFORE the delete so we can broadcast afterwards.
      const { data: row } = await supabase.from('services').select('tenant_id').eq('id', id).maybeSingle()
      const { error } = await supabase.from('services').delete().eq('id', id)
      if (error) throw error
      return { tenantId: (row as { tenant_id: string } | null)?.tenant_id ?? null }
    },
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ['services'] })
      broadcastTenantChanged(r.tenantId, 'services')
    },
  })
}

// ─── ADD-ONS ─────────────────────────────────────────────────────────────────

export function useSaveAddonWithAssignments() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({
      addon,
      serviceIds,
      tenantId,
      existingAddonId,
    }: {
      addon: Partial<Addon>
      serviceIds: string[]
      tenantId: string
      existingAddonId?: string
    }) => {
      let addonId: string
      const payload = { ...addon, tenant_id: tenantId }
      if (existingAddonId) {
        const { error } = await supabase.from('service_addons').update(payload).eq('id', existingAddonId)
        if (error) throw error
        addonId = existingAddonId
        const { error: delErr } = await supabase.from('addon_service_assignments').delete().eq('addon_id', addonId)
        if (delErr) throw delErr
      } else {
        const { data, error } = await supabase.from('service_addons').insert(payload).select().single()
        if (error) throw error
        addonId = (data as Addon).id
      }
      if (serviceIds.length > 0) {
        const { error: assignErr } = await supabase.from('addon_service_assignments').insert(
          serviceIds.map(sid => ({ addon_id: addonId, service_id: sid }))
        )
        if (assignErr) throw assignErr
      }
      return { addonId, tenantId }
    },
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ['addons'] })
      broadcastAddonsChanged(r.tenantId)
    },
  })
}

export function useUpdateAddon() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ id, updates }: { id: string; updates: Partial<Addon> }) => {
      // Fetch tenant_id first so we can broadcast afterwards; the caller
      // only knows the addon id, not which tenant it belongs to.
      const { data: row } = await supabase.from('service_addons').select('tenant_id').eq('id', id).maybeSingle()
      const { error } = await supabase.from('service_addons').update(updates).eq('id', id)
      if (error) throw error
      return { tenantId: (row as { tenant_id: string } | null)?.tenant_id ?? null }
    },
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ['addons'] })
      broadcastAddonsChanged(r.tenantId)
    },
  })
}

export function useDeleteAddon() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (id: string) => {
      const { data: row } = await supabase.from('service_addons').select('tenant_id').eq('id', id).maybeSingle()
      await supabase.from('addon_service_assignments').delete().eq('addon_id', id)
      const { error } = await supabase.from('service_addons').delete().eq('id', id)
      if (error) throw error
      return { tenantId: (row as { tenant_id: string } | null)?.tenant_id ?? null }
    },
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ['addons'] })
      broadcastAddonsChanged(r.tenantId)
    },
  })
}
