// Ported verbatim from the website's hooks/useData.ts for Settings → Working
// Hours → Smart day setup: useApplyDayPlan and the settings broadcast it sends.
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { supabase, SUPABASE_ANON_KEY, SUPABASE_URL } from '../supabase'
import type { ServiceTimeSlot } from './types'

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


/**
 * Smart day setup's "Apply": per service, insert the new time rows and delete
 * the replaced ones by id. Rows that stay are not touched (unlike the service
 * modal, which rewrites every row), so their ids, prices and maxes survive.
 * New rows go in before old ones come out: a failure half-way leaves an extra
 * time, never a service with none.
 */
export function useApplyDayPlan() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ tenantId, services }: {
      tenantId: string
      services: Array<{ serviceId: string; add: Omit<ServiceTimeSlot, 'id' | 'created_at' | 'service_id'>[]; removeIds: string[] }>
    }) => {
      for (const s of services) {
        if (s.add.length) {
          const { error } = await supabase.from('service_time_slots')
            .insert(s.add.map(a => ({ ...a, service_id: s.serviceId, tenant_id: tenantId })))
          if (error) throw error
        }
        if (s.removeIds.length) {
          const { error } = await supabase.from('service_time_slots').delete().in('id', s.removeIds)
          if (error) throw error
        }
      }
      return { tenantId }
    },
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ['services'] })
      broadcastTenantChanged(r.tenantId, 'services')
    },
  })
}
