// Ported from the website's hooks/useData.ts for the Appointments calendar:
// team & driver assignments (read, save, live), and the calendar's live
// booking refresh. Same queries, query keys, writes and broadcasts as the web.
// Keep in step with the web when it changes.
/* eslint-disable */
import { useEffect } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { supabase, SUPABASE_ANON_KEY, SUPABASE_URL } from '../supabase'
import { useLiveTopics } from '@/lib/live'
import { tell } from '../dialogs'
import type { BookingAssignment } from './types'

// Assignment row joined with the assigned member's name/role (for calendar display).
export interface AssignmentWithMember extends BookingAssignment {
  member_name: string
  member_role: string
  /** The team member the customer chose when booking
   *  (appointments.requested_maid_id) — starred on the calendar card. */
  chosen?: boolean
}
// Per-booking grouping returned by useAssignments.
export interface BookingAssignmentGroup {
  team: AssignmentWithMember[]
  send: AssignmentWithMember[]
  pickup: AssignmentWithMember[]
}

// ─── BOOKING ASSIGNMENTS (team & driver) ───────────────────────────────────────

// Assignments for bookings in a date range, grouped per appointment_id.
export function useAssignments(tenantId: string, startDate: string, endDate: string, enabled = true) {
  return useQuery({
    queryKey: ['assignments', tenantId, startDate, endDate],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('booking_assignments')
        // disambiguate the embed: team_members has two FKs (team_member_id + pickup_driver_id)
        .select('*, team_members!booking_assignments_team_member_id_fkey(full_name, role), appt:appointments!inner(appointment_date, requested_maid_id)')
        .eq('tenant_id', tenantId)
        .gte('appt.appointment_date', startDate)
        .lte('appt.appointment_date', endDate)
      if (error) throw error
      const map = new Map<string, BookingAssignmentGroup>()
      for (const row of (data ?? []) as any[]) {
        const a: AssignmentWithMember = {
          id: row.id, tenant_id: row.tenant_id, appointment_id: row.appointment_id,
          team_member_id: row.team_member_id, kind: row.kind, driver_leg: row.driver_leg,
          pickup_driver_id: row.pickup_driver_id ?? null,
          send_driver_id:   row.send_driver_id   ?? null,
          job_status: row.job_status, created_at: row.created_at,
          member_name: row.team_members?.full_name ?? '', member_role: row.team_members?.role ?? '',
          // The one the customer picked; the other is who the system paired her with.
          chosen: row.kind === 'team' && !!row.appt?.requested_maid_id && row.appt.requested_maid_id === row.team_member_id,
        }
        const g = map.get(a.appointment_id) ?? { team: [], send: [], pickup: [] }
        if (a.kind === 'team') g.team.push(a)
        else if (a.driver_leg === 'send') g.send.push(a)
        else if (a.driver_leg === 'pickup') g.pickup.push(a)
        map.set(a.appointment_id, g)
      }
      return map
    },
    enabled: !!tenantId && !!startDate && !!endDate && enabled,
  })
}

// Replace all assignments for one booking (delete-then-insert; simplest + correct on save).
export function useSaveAssignments() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (args: {
      tenantId: string; appointmentId: string
      team: Array<{ id: string; pickupDriverId?: string | null; sendDriverId?: string | null }>
      send: string[]; pickup: string[]
      /** Draw the new crew on the calendar at once (onMutate below): the
       *  booking's date and every picked person's name + role. */
      optimistic?: { date: string; people: Record<string, { name: string; role: string }> }
    }) => {
      const { tenantId, appointmentId, team, send, pickup } = args

      // Build the desired set of rows for this booking. send_driver_id mirrors
      // pickup_driver_id: only set on team rows, only meaningful when >1 send driver
      // is assigned (admin picks who drops off whom).
      type Desired = { team_member_id: string; kind: 'team' | 'driver'; driver_leg: 'send' | 'pickup' | null; pickup_driver_id: string | null; send_driver_id: string | null }
      const desired: Desired[] = [
        ...team.map(t => ({ team_member_id: t.id, kind: 'team' as const, driver_leg: null, pickup_driver_id: t.pickupDriverId ?? null, send_driver_id: t.sendDriverId ?? null })),
        ...send.map(id => ({ team_member_id: id, kind: 'driver' as const, driver_leg: 'send' as const, pickup_driver_id: null, send_driver_id: null })),
        ...pickup.map(id => ({ team_member_id: id, kind: 'driver' as const, driver_leg: 'pickup' as const, pickup_driver_id: null, send_driver_id: null })),
      ]

      // Compare against existing — DIFF instead of wipe-and-reinsert. This preserves the
      // original created_at of rows that aren't changing, so adding a pickup driver to a
      // previously-assigned booking doesn't disturb the staff-dashboard sort order of the
      // existing send/team rows for that booking.
      const { data: existing, error: exErr } = await supabase
        .from('booking_assignments')
        .select('id, team_member_id, kind, driver_leg, pickup_driver_id, send_driver_id')
        .eq('tenant_id', tenantId)
        .eq('appointment_id', appointmentId)
      if (exErr) throw exErr

      const key = (r: { team_member_id: string; kind: string; driver_leg: string | null }) =>
        `${r.team_member_id}|${r.kind}|${r.driver_leg ?? ''}`
      const existingByKey = new Map((existing ?? []).map((r: any) => [key(r), r]))
      const desiredKeys = new Set(desired.map(key))

      // Rows to delete: present in existing but not in desired set
      const toDelete = (existing ?? []).filter((e: any) => !desiredKeys.has(key(e)))
      // Rows to insert: desired but not yet existing (these get fresh created_at)
      const toInsert = desired
        .filter(d => !existingByKey.has(key(d)))
        .map(d => ({ tenant_id: tenantId, appointment_id: appointmentId, ...d }))
      // Rows to update: in both, but either pickup_driver_id OR send_driver_id changed
      // (team→pickup or team→send routing edited without otherwise touching the row).
      const toUpdate = desired
        .map(d => ({ d, e: existingByKey.get(key(d)) as any }))
        .filter(({ d, e }) => e && (
          (e.pickup_driver_id ?? null) !== (d.pickup_driver_id ?? null) ||
          (e.send_driver_id   ?? null) !== (d.send_driver_id   ?? null)
        ))
      // All at once (they touch different rows — the unique key is member +
      // kind + leg, and a deleted row's key is never one being inserted). One
      // after another this was up to 3 + N round trips before the dialog closed.
      const results = await Promise.all([
        toDelete.length
          ? supabase.from('booking_assignments').delete().in('id', toDelete.map((r: any) => r.id))
          : Promise.resolve({ error: null }),
        toInsert.length
          ? supabase.from('booking_assignments').insert(toInsert)
          : Promise.resolve({ error: null }),
        ...toUpdate.map(({ d, e }) => supabase
          .from('booking_assignments')
          .update({ pickup_driver_id: d.pickup_driver_id, send_driver_id: d.send_driver_id })
          .eq('id', e.id)),
      ])
      const failed = results.find((r: any) => r.error) as any
      if (failed?.error) throw failed.error
      return args
    },
    // The new crew shows on the calendar the moment Save is tapped; the
    // refetch after the save confirms it (or, on a failure, puts back what
    // is really stored).
    onMutate: async (args) => {
      const o = args.optimistic
      if (!o) return
      // A read already on its way would land with the OLD crew and flick the
      // card back for a moment.
      await qc.cancelQueries({ queryKey: ['assignments'] })
      const now = new Date().toISOString()
      const row = (memberId: string, kind: 'team' | 'driver', leg: 'send' | 'pickup' | null, extra: Partial<AssignmentWithMember> = {}): AssignmentWithMember => ({
        id: `pending-${args.appointmentId}-${memberId}-${kind}-${leg ?? ''}`, tenant_id: args.tenantId, appointment_id: args.appointmentId,
        team_member_id: memberId, kind, driver_leg: leg, pickup_driver_id: null, send_driver_id: null,
        job_status: 'pending', created_at: now,
        member_name: o.people[memberId]?.name ?? '', member_role: o.people[memberId]?.role ?? '',
        ...extra,
      } as AssignmentWithMember)
      for (const [qk, old] of qc.getQueriesData<Map<string, BookingAssignmentGroup>>({ queryKey: ['assignments'] })) {
        if (!(old instanceof Map)) continue
        const [, t, start, end] = qk as unknown as [string, string, string, string]
        if (t !== args.tenantId || o.date < start || o.date > end) continue
        const prev = old.get(args.appointmentId)
        // Keep each person's own row (and its job status) where they stay on.
        const keep = (list: AssignmentWithMember[] | undefined, id: string) => list?.find(a => a.team_member_id === id)
        const next = new Map(old)
        next.set(args.appointmentId, {
          team: args.team.map(t => {
            const was = keep(prev?.team, t.id)
            const routing = { pickup_driver_id: t.pickupDriverId ?? null, send_driver_id: t.sendDriverId ?? null }
            return was ? { ...was, ...routing } : row(t.id, 'team', null, routing)
          }),
          send: args.send.map(id => keep(prev?.send, id) ?? row(id, 'driver', 'send')),
          pickup: args.pickup.map(id => keep(prev?.pickup, id) ?? row(id, 'driver', 'pickup')),
        })
        qc.setQueryData(qk, next)
      }
    },
    // Said here, not by the dialog: it has already closed, and a callback
    // passed to mutate() is dropped once its component is gone.
    onError: (e: any) => {
      qc.invalidateQueries({ queryKey: ['assignments'] })
      void tell(`Team & driver not saved: ${e?.message ?? 'please try again'}`)
    },
    onSuccess: (args) => {
      qc.invalidateQueries({ queryKey: ['assignments'] })
      // Push a realtime ping to the staff dashboard. We use the HTTP broadcast endpoint
      // (not a websocket channel) because:
      //   • staff aren't Supabase-authed, so postgres_changes is blocked by RLS;
      //   • channel.send() requires you to subscribe first, which can hang/race;
      //   • HTTP broadcast is fire-and-forget and posts the event in one request.
      // The payload carries no PII — just an id — and bypasses RLS, so it's safe to be
      // received by any client subscribed to the channel.
      void fetch(`${SUPABASE_URL}/realtime/v1/api/broadcast`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          apikey: SUPABASE_ANON_KEY,
          Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
        },
        body: JSON.stringify({
          messages: [
            // Staff dashboard + admin calendar.
            { topic: `tenant-${args.tenantId}-assignments`,  event: 'changed', payload: { appointmentId: args.appointmentId }, private: false },
            // Customer /account — refreshes the "Assigned crew" list the instant
            // the admin assigns/edits the team & driver (previously it only pinged
            // -assignments, which the customer app doesn't listen to → felt slow).
            { topic: `tenant-${args.tenantId}-appointments`, event: 'changed', payload: { appointmentId: args.appointmentId }, private: false },
          ],
        }),
      }).catch(e => console.warn('[useSaveAssignments] broadcast failed', e))
    },
  })
}

// ─── REAL-TIME SUBSCRIPTIONS ─────────────────────────────────────────────────

/** Web useRealtimeBookings: appointment row changes (postgres_changes) plus the
 *  tenant's `-appointments` broadcast (edge-function writes), through the
 *  app's shared live socket (lib/live = the web's lib/liveChannel). The web's
 *  chat chime / unread flag on `chat_message` belongs to the Live chats inbox,
 *  which the app keeps elsewhere; here it only refreshes the conversation list. */
export function useRealtimeBookings(tenantId: string) {
  const qc = useQueryClient()
  useEffect(() => {
    if (!tenantId) return
    const invalidate = () => {
      qc.invalidateQueries({ queryKey: ['bookings', tenantId] })
      qc.invalidateQueries({ queryKey: ['booking-stats', tenantId] })
      qc.invalidateQueries({ queryKey: ['booking-billing-map'] })
      qc.invalidateQueries({ queryKey: ['booking-paid-snapshots'] })
      qc.invalidateQueries({ queryKey: ['admin-inbox-crew', tenantId] })
      qc.invalidateQueries({ queryKey: ['assignments'] })
    }
    const pg = supabase
      .channel(`rt-appointments-${tenantId}-${++rtSeq}`)
      .on('postgres_changes', {
        event: '*',
        schema: 'public',
        table: 'appointments',
        filter: `tenant_id=eq.${tenantId}`,
      }, invalidate)
      .subscribe()
    return () => { supabase.removeChannel(pg) }
  }, [tenantId, qc])
  useLiveTopics(tenantId ? [`tenant-${tenantId}-appointments`] : [], (_topic, event) => {
    if (event === 'changed') {
      qc.invalidateQueries({ queryKey: ['bookings', tenantId] })
      qc.invalidateQueries({ queryKey: ['booking-stats', tenantId] })
      qc.invalidateQueries({ queryKey: ['booking-billing-map'] })
      qc.invalidateQueries({ queryKey: ['booking-paid-snapshots'] })
      qc.invalidateQueries({ queryKey: ['admin-inbox-crew', tenantId] })
      qc.invalidateQueries({ queryKey: ['assignments'] })
    } else if (event === 'chat_message') {
      qc.invalidateQueries({ queryKey: ['admin-inbox-convos', tenantId] })
    }
  })
}

/** Web useRealtimeAssignments: the `tenant-<id>-assignments` broadcast (every
 *  crew / status / photo write path pings it). */
export function useRealtimeAssignments(tenantId: string) {
  const qc = useQueryClient()
  useLiveTopics(tenantId ? [`tenant-${tenantId}-assignments`] : [], (_topic, event) => {
    if (event !== 'changed') return
    qc.invalidateQueries({ queryKey: ['assignments'] })
    // Also bump bookings since attachment uploads, addon edits, payment
    // changes etc. broadcast on this same topic and affect the calendar card.
    qc.invalidateQueries({ queryKey: ['bookings'] })
    qc.invalidateQueries({ queryKey: ['admin-inbox-crew', tenantId] })
  })
}

// Each mount gets its own channel: pages kept open together used the same
// name, and supabase.channel() handed back the already-subscribed one (crash).
let rtSeq = 0
