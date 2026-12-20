// Ported from the website's hooks/useData.ts for the Settings page — the
// hooks web/data.ts doesn't carry yet (team, holidays, off-days, website,
// reviews, domains, integrations, working-hours save). Same queries, query
// keys and cache updates as the web. Keep in step with the web when it changes.
import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { supabase, SUPABASE_ANON_KEY, SUPABASE_URL } from '../supabase'
import type { TenantSite } from './tenantSite'
import { defaultSections, TEMPLATES } from './tenantSite'
import type { StaffMember, WorkingHours } from './types'

// Per-booking grouping returned by the web's useAssignments (cache shape the
// deactivate hook patches).
interface BookingAssignmentGroup {
  team: Array<{ team_member_id: string }>
  send: Array<{ team_member_id: string }>
  pickup: Array<{ team_member_id: string }>
}
// ─── PUBLIC HOLIDAYS ─────────────────────────────────────────────────────────

/** Full holiday list for the tenant — used by the Settings → Public Holidays page
 *  (no date filter; both enabled and disabled rows). The shorter usePublicHolidays
 *  above is what the calendar uses to render only the enabled ones in range. */
export function useAllPublicHolidays(tenantId: string) {
  return useQuery({
    queryKey: ['public-holidays-all', tenantId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('public_holidays')
        .select('id, holiday_date, name, is_enabled')
        .eq('tenant_id', tenantId)
        .order('holiday_date')
      if (error) throw error
      return (data ?? []) as { id: string; holiday_date: string; name: string; is_enabled: boolean }[]
    },
    enabled: !!tenantId,
  })
}

// Cache shapes (kept inline so the optimistic helpers below stay self-contained).
type _HolAll  = { id: string; holiday_date: string; name: string; is_enabled: boolean }
type _HolView = { holiday_date: string; name: string }

// ─── Shared optimistic helpers for public-holidays mutations ────────────────
// The Settings page caches the FULL list (`public-holidays-all`); the calendar
// page caches RANGE-FILTERED views (`public-holidays`, with startDate+endDate in
// the key). Each helper snapshots both before applying the optimistic delta so
// onError can roll back cleanly.

type HolidaySnapshot = {
  prevAll: _HolAll[] | undefined
  prevRanges: Array<[readonly unknown[], _HolView[] | undefined]>
}

/** Snapshot both caches for a tenant. Pause any in-flight fetches first so they
 *  can't clobber our optimistic state. */
async function _snapshotHolidays(qc: QueryClient, tenantId: string): Promise<HolidaySnapshot> {
  await qc.cancelQueries({ queryKey: ['public-holidays-all', tenantId] })
  await qc.cancelQueries({ queryKey: ['public-holidays', tenantId] })
  return {
    prevAll: qc.getQueryData<_HolAll[]>(['public-holidays-all', tenantId]),
    prevRanges: qc.getQueriesData<_HolView[]>({ queryKey: ['public-holidays', tenantId] }),
  }
}

function _rollbackHolidays(qc: QueryClient, tenantId: string, snap: HolidaySnapshot | undefined) {
  if (!snap) return
  if (snap.prevAll !== undefined) qc.setQueryData(['public-holidays-all', tenantId], snap.prevAll)
  snap.prevRanges.forEach(([key, data]) => qc.setQueryData(key, data))
}

function _invalidateHolidays(qc: QueryClient, tenantId: string) {
  qc.invalidateQueries({ queryKey: ['public-holidays-all', tenantId] })
  qc.invalidateQueries({ queryKey: ['public-holidays', tenantId] })
}

/** Walk every cached range query for this tenant and apply `mut` only when the
 *  date falls inside the query's range. The mutator receives the prior cached
 *  array and returns the new array (or the same one to leave untouched). */
function _patchRangeQueries(
  qc: QueryClient,
  tenantId: string,
  inRange: (startDate: string, endDate: string) => boolean,
  mut: (old: _HolView[]) => _HolView[],
) {
  const cache = qc.getQueryCache()
  for (const query of cache.findAll({ queryKey: ['public-holidays', tenantId] })) {
    const [, , startDate, endDate] = query.queryKey as [string, string, string, string]
    if (!inRange(startDate, endDate)) continue
    qc.setQueryData<_HolView[]>(query.queryKey, old => mut(old ?? []))
  }
}

export function useAddPublicHoliday() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ tenantId, holiday_date, name }: { tenantId: string; holiday_date: string; name: string }) => {
      const { error } = await supabase.from('public_holidays')
        .insert({ tenant_id: tenantId, holiday_date, name, is_enabled: true })
      if (error) throw error
    },
    onMutate: async ({ tenantId, holiday_date, name }) => {
      const snap = await _snapshotHolidays(qc, tenantId)
      // Settings-list (full-shape) cache: append a temporary row with a synthetic
      // id so React keys stay stable; the refetch on onSettled replaces it with
      // the real server-generated UUID transparently.
      const tempId = `temp-${Math.random().toString(36).slice(2)}`
      qc.setQueryData<_HolAll[]>(['public-holidays-all', tenantId], old =>
        [...(old ?? []), { id: tempId, holiday_date, name, is_enabled: true }]
          .sort((a, b) => a.holiday_date.localeCompare(b.holiday_date)))
      // Range-view caches (Appointments): only the ranges that contain this date
      // care about it. Insert and re-sort by date so the iteration order matches
      // what the server would return.
      _patchRangeQueries(qc, tenantId,
        (sd, ed) => holiday_date >= sd && holiday_date <= ed,
        old => [...old, { holiday_date, name }].sort((a, b) => a.holiday_date.localeCompare(b.holiday_date)))
      return snap
    },
    onError: (_e, { tenantId }, snap) => _rollbackHolidays(qc, tenantId, snap as HolidaySnapshot | undefined),
    onSettled: (_d, _e, { tenantId }) => _invalidateHolidays(qc, tenantId),
  })
}

/** Bulk import — used by the country/state picker. De-dupes against existing
 *  (date + name) so re-importing the same year doesn't pile up duplicates. */
export function useImportPublicHolidays() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ tenantId, rows }: { tenantId: string; rows: Array<{ holiday_date: string; name: string }> }) => {
      if (!rows.length) return { inserted: 0, skipped: 0 }
      const { data: existing } = await supabase
        .from('public_holidays')
        .select('holiday_date, name')
        .eq('tenant_id', tenantId)
      const seen = new Set((existing ?? []).map((r: any) => `${r.holiday_date}|${r.name}`))
      const toInsert = rows.filter(r => !seen.has(`${r.holiday_date}|${r.name}`))
      if (toInsert.length === 0) return { inserted: 0, skipped: rows.length }
      const { error } = await supabase.from('public_holidays')
        .insert(toInsert.map(r => ({ tenant_id: tenantId, holiday_date: r.holiday_date, name: r.name, is_enabled: true })))
      if (error) throw error
      return { inserted: toInsert.length, skipped: rows.length - toInsert.length }
    },
    onMutate: async ({ tenantId, rows }) => {
      const snap = await _snapshotHolidays(qc, tenantId)
      // Dedupe locally against the Settings cache so the optimistic preview
      // shows the same "Imported X new, Y already existed" outcome the server
      // would compute.
      const existingAll = snap.prevAll ?? []
      const seen = new Set(existingAll.map(r => `${r.holiday_date}|${r.name}`))
      const newRows = rows.filter(r => !seen.has(`${r.holiday_date}|${r.name}`))
      if (newRows.length === 0) return snap
      const stamp = (i: number) => `temp-${Math.random().toString(36).slice(2)}-${i}`
      qc.setQueryData<_HolAll[]>(['public-holidays-all', tenantId], old =>
        [...(old ?? []), ...newRows.map((r, i) => ({ id: stamp(i), holiday_date: r.holiday_date, name: r.name, is_enabled: true }))]
          .sort((a, b) => a.holiday_date.localeCompare(b.holiday_date)))
      // Range queries: only add rows that fall inside the cached range.
      _patchRangeQueries(qc, tenantId,
        () => true,                                  // every range gets a chance to absorb new rows
        (old) => {
          const within = newRows.filter(r => {
            // Re-derive range from the closure of _patchRangeQueries — we can't
            // see the queryKey here, but we know the old array's rows are all
            // already in-range, so just merge & dedupe.
            return !old.some(o => o.holiday_date === r.holiday_date && o.name === r.name)
          })
          if (!within.length) return old
          return [...old, ...within.map(r => ({ holiday_date: r.holiday_date, name: r.name }))]
            .sort((a, b) => a.holiday_date.localeCompare(b.holiday_date))
        })
      return snap
    },
    onError: (_e, { tenantId }, snap) => _rollbackHolidays(qc, tenantId, snap as HolidaySnapshot | undefined),
    onSettled: (_d, _e, { tenantId }) => _invalidateHolidays(qc, tenantId),
  })
}

export function useUpdatePublicHoliday() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ tenantId, id, updates }: { tenantId: string; id: string; updates: Partial<{ name: string; is_enabled: boolean; holiday_date: string }> }) => {
      const { error } = await supabase.from('public_holidays').update(updates).eq('id', id).eq('tenant_id', tenantId)
      if (error) throw error
    },
    onMutate: async ({ tenantId, id, updates }) => {
      const snap = await _snapshotHolidays(qc, tenantId)
      // Find the existing row in the settings cache so we know its current shape
      // (we need the old name/date to remove it from range caches if those keys
      // changed, or to add/remove when is_enabled flips).
      const before = snap.prevAll?.find(h => h.id === id)
      const after  = before ? { ...before, ...updates } : null
      // Patch the settings list.
      qc.setQueryData<_HolAll[]>(['public-holidays-all', tenantId], old =>
        (old ?? []).map(h => h.id === id ? { ...h, ...updates } : h)
          .sort((a, b) => a.holiday_date.localeCompare(b.holiday_date)))
      // Patch every range view that previously had OR will now have this row.
      if (before && after) {
        _patchRangeQueries(qc, tenantId,
          (sd, ed) => (before.holiday_date >= sd && before.holiday_date <= ed)
                   || (after.holiday_date  >= sd && after.holiday_date  <= ed),
          old => {
            // Remove the prior representation by (date,name) match.
            const without = old.filter(r => !(r.holiday_date === before.holiday_date && r.name === before.name))
            // Re-add only if the new state is enabled. (Range cache is filtered
            // to is_enabled=true on the server, so disabled rows aren't visible.)
            if (!after.is_enabled) return without
            return [...without, { holiday_date: after.holiday_date, name: after.name }]
              .sort((a, b) => a.holiday_date.localeCompare(b.holiday_date))
          })
      }
      return snap
    },
    onError: (_e, { tenantId }, snap) => _rollbackHolidays(qc, tenantId, snap as HolidaySnapshot | undefined),
    onSettled: (_d, _e, { tenantId }) => _invalidateHolidays(qc, tenantId),
  })
}

export function useDeletePublicHoliday() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ tenantId, id }: { tenantId: string; id: string }) => {
      const { error } = await supabase.from('public_holidays').delete().eq('id', id).eq('tenant_id', tenantId)
      if (error) throw error
    },
    onMutate: async ({ tenantId, id }) => {
      const snap = await _snapshotHolidays(qc, tenantId)
      const removed = snap.prevAll?.find(h => h.id === id)
      qc.setQueryData<_HolAll[]>(['public-holidays-all', tenantId], old =>
        (old ?? []).filter(h => h.id !== id))
      if (removed) {
        _patchRangeQueries(qc, tenantId,
          (sd, ed) => removed.holiday_date >= sd && removed.holiday_date <= ed,
          old => old.filter(r => !(r.holiday_date === removed.holiday_date && r.name === removed.name)))
      }
      return snap
    },
    onError: (_e, { tenantId }, snap) => _rollbackHolidays(qc, tenantId, snap as HolidaySnapshot | undefined),
    onSettled: (_d, _e, { tenantId }) => _invalidateHolidays(qc, tenantId),
  })
}


// ─── TENANT SITE (Website builder) ────────────────────────────────────────────
// One row per tenant; admins read & write their own row via RLS, anonymous
// visitors can SELECT only when `is_published = true`.


export function useTenantSite(tenantId: string) {
  return useQuery({
    queryKey: ['tenant-site', tenantId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('tenant_site')
        .select('*')
        .eq('tenant_id', tenantId)
        .maybeSingle()
      if (error) throw error
      return (data ?? null) as TenantSite | null
    },
    enabled: !!tenantId,
  })
}

/** First-time setup: stamp a row with the chosen template's theme + a default
 *  section layout. Idempotent — calling on an existing row just updates the
 *  template + theme without wiping the tenant's edits.
 *
 *  Optimistic: the cache flips into "site exists" mode synchronously so the
 *  template gallery dismisses and the builder shell renders the moment the
 *  user clicks a template card. On error we restore the prior cache and
 *  bubble the failure so SettingsPage can surface it. */
export function useInitTenantSite() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ tenantId, templateKey }: { tenantId: string; templateKey: string }) => {
      const tpl = TEMPLATES.find(t => t.key === templateKey) ?? TEMPLATES[0]
      // Try to insert; if row already exists, just patch the template / theme.
      const { data: existing } = await supabase
        .from('tenant_site').select('tenant_id').eq('tenant_id', tenantId).maybeSingle()
      if (existing) {
        const { error } = await supabase
          .from('tenant_site')
          .update({ template: tpl.key, theme: { accent: tpl.accent, font: tpl.font }, updated_at: new Date().toISOString() })
          .eq('tenant_id', tenantId)
        if (error) throw error
        return
      }
      const { error } = await supabase.from('tenant_site').insert({
        tenant_id: tenantId,
        template: tpl.key,
        theme: { accent: tpl.accent, font: tpl.font },
        sections: defaultSections(),
      })
      if (error) throw error
    },
    onMutate: async ({ tenantId, templateKey }) => {
      const prev = qc.getQueryData<TenantSite | null>(['tenant-site', tenantId]) ?? null
      const tpl = TEMPLATES.find(t => t.key === templateKey) ?? TEMPLATES[0]
      // Build the optimistic row. If the tenant is repicking a template on an
      // existing site we keep their sections + meta + publish flag — the
      // server-side update only touches template/theme so the optimistic shape
      // must match.
      const optimistic: TenantSite = prev
        ? { ...prev, template: tpl.key as any, theme: { accent: tpl.accent, font: tpl.font as any },
            updated_at: new Date(0).toISOString() }
        : {
            tenant_id: tenantId,
            is_published: false,
            template: tpl.key as any,
            theme: { accent: tpl.accent, font: tpl.font as any },
            meta: { title: '', description: '', og_image_url: '' },
            sections: defaultSections(),
            updated_at: new Date(0).toISOString(),
          }
      qc.setQueryData<TenantSite | null>(['tenant-site', tenantId], optimistic)
      // Cancel after writing — see useUpdateTenantSite for the rationale.
      qc.cancelQueries({ queryKey: ['tenant-site', tenantId] })
      return { prev }
    },
    onError: (_e, { tenantId }, ctx) => {
      if (ctx && 'prev' in ctx) qc.setQueryData(['tenant-site', tenantId], (ctx as any).prev)
    },
    onSettled: (_d, _e, { tenantId }) => qc.invalidateQueries({ queryKey: ['tenant-site', tenantId] }),
  })
}

/** Patch any subset of TenantSite columns. Heavily used by the builder — every
 *  field edit, section toggle, color swatch and font pick funnels through here,
 *  so optimistic is non-negotiable (the cache must reflect the change before
 *  the user moves the mouse).
 *
 *  Pattern: snapshot → optimistically merge → onError rollback → onSettled
 *  invalidate. Updates land shallowly on the row; callers pre-spread nested
 *  objects (e.g. `theme: { ...site.theme, accent: c }`) so this hook doesn't
 *  need to deep-merge. */
export function useUpdateTenantSite() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ tenantId, updates }: { tenantId: string; updates: Partial<TenantSite> }) => {
      const { error } = await supabase
        .from('tenant_site')
        .update({ ...updates, updated_at: new Date().toISOString() })
        .eq('tenant_id', tenantId)
      if (error) throw error
    },
    onMutate: async ({ tenantId, updates }) => {
      // Patch the cache FIRST, then cancel in-flight queries. The
      // tenant_site realtime subscription is constantly invalidating this
      // key, so if we `await cancelQueries` before writing, every rapid
      // click (variant pill, swatch, toggle) sits behind a refetch — the
      // user perceives this as lag. Writing first means the UI flips this
      // tick; cancelling after stops the in-flight refetch from clobbering
      // the optimistic value when it returns.
      const prev = qc.getQueryData<TenantSite | null>(['tenant-site', tenantId]) ?? null
      if (prev) {
        qc.setQueryData<TenantSite | null>(['tenant-site', tenantId], { ...prev, ...updates })
      }
      // Also patch every cached `['public-site', …]` query so the renderer
      // (if mounted in the same tab) repaints this tick. Cross-tab updates
      // ride the BroadcastChannel below instead of waiting on Postgres
      // realtime — same-origin tabs receive the patch within ~1ms.
      qc.setQueriesData<any>({ queryKey: ['public-site'] }, (old: any) => {
        if (!old || old.tenantId !== tenantId || !old.site) return old
        return { ...old, site: { ...old.site, ...updates } }
      })
      try {
        const bc = new BroadcastChannel(`tenant-site-${tenantId}`)
        bc.postMessage({ kind: 'site-update', tenantId, updates })
        // Defer close so the message flushes to listeners. Closing
        // synchronously after post can race the dispatch on some engines.
        setTimeout(() => bc.close(), 0)
      } catch { /* BroadcastChannel unsupported — realtime will catch it */ }
      qc.cancelQueries({ queryKey: ['tenant-site', tenantId] })
      return { prev }
    },
    onError: (_e, { tenantId }, ctx) => {
      if (ctx && 'prev' in ctx) qc.setQueryData(['tenant-site', tenantId], (ctx as any).prev)
    },
    onSettled: (_d, _e, { tenantId }) => qc.invalidateQueries({ queryKey: ['tenant-site', tenantId] }),
  })
}

// ─── REVIEWS (moderation) ────────────────────────────────────────────────────
//   reviews { id, tenant_id, customer_name, customer_email, rating, review_text,
//             status: 'pending' | 'approved' | 'rejected', created_at, updated_at }
//   RLS: anonymous can submit (INSERT) + read approved rows; admins can manage
//   their own tenant's reviews. The settings UI uses the admin path.

export interface Review {
  id: string
  tenant_id: string | null
  customer_name: string
  customer_email: string | null
  rating: number
  review_text: string
  status: 'pending' | 'approved' | 'rejected'
  created_at: string
  updated_at: string
  /** Verified-review fields — set only when created via the customer-review
   *  edge function (signed-in customer + their completed booking). */
  customer_id?: string | null
  appointment_id?: string | null
  service_name?: string | null
  verified?: boolean
  reply_text?: string | null
  /** Frozen crew snapshot written by the edge function at submission time —
   *  immune to later team-member renames/deletes. */
  crew?: Array<{ role: string; name: string }> | null
  /** Who worked the reviewed booking, for display: the frozen `crew` when
   *  present, else a live-join fallback for pre-snapshot reviews. */
  assignees?: Array<{ role: string; name: string }>
}

export function useReviews(tenantId: string) {
  return useQuery({
    queryKey: ['reviews', tenantId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('reviews')
        .select('*')
        .eq('tenant_id', tenantId)
        .order('created_at', { ascending: false })
      if (error) throw error
      const reviews = (data ?? []) as Array<Review & { crew?: Array<{ role: string; name: string }> | null }>

      // Crew chips: prefer the FROZEN snapshot written at submission time
      // (`crew` column) — review history must not change when a team member is
      // renamed or deleted. Only reviews from before the snapshot column
      // existed fall back to the live assignments join.
      const needLive = reviews.filter(r => !r.crew?.length && r.appointment_id)
      const apptIds = [...new Set(needLive.map(r => r.appointment_id))] as string[]
      const byAppt: Record<string, Array<{ role: string; name: string }>> = {}
      if (apptIds.length) {
        try {
          const { data: asg } = await supabase.from('booking_assignments')
            .select('appointment_id, kind, driver_leg, team_members!booking_assignments_team_member_id_fkey(full_name)')
            .eq('tenant_id', tenantId)
            .in('appointment_id', apptIds)
          for (const r of (asg ?? []) as any[]) {
            const name = r.team_members?.full_name
            if (!name) continue
            const role = r.kind === 'team' ? 'Team'
              : r.driver_leg === 'send'   ? 'Driver · Send'
              : r.driver_leg === 'pickup' ? 'Driver · Pickup'
              : 'Driver'
            ;(byAppt[r.appointment_id as string] ??= []).push({ role, name })
          }
        } catch { /* chips are optional */ }
      }
      return reviews.map(r => ({
        ...r,
        assignees: r.crew?.length ? r.crew : (r.appointment_id ? byAppt[r.appointment_id] ?? [] : undefined),
      }))
    },
    enabled: !!tenantId,
  })
}

/** Flip a review's status (approve / reject / re-pending). Optimistic so the
 *  row jumps to the correct tab the instant the admin clicks. */
// A review changed (submitted / approved / rejected / replied / deleted). Ping
// the tenant `-reviews` topic so the customer's /account and the public landing
// page refetch live — no hard refresh. Fire-and-forget, same anon broadcast
// endpoint the settings/staff pings use.
export function broadcastReviewsChanged(tenantId: string | null | undefined) {
  if (!tenantId) return
  void fetch(`${SUPABASE_URL}/realtime/v1/api/broadcast`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${SUPABASE_ANON_KEY}` },
    body: JSON.stringify({ messages: [
      { topic: `tenant-${tenantId}-reviews`, event: 'changed', payload: { source: 'reviews' }, private: false },
    ] }),
  }).catch(e => console.warn('[reviews broadcast] failed', e))
}

export function useUpdateReviewStatus() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ tenantId: _tenantId, id, status }: { tenantId: string; id: string; status: Review['status'] }) => {
      const { error } = await supabase
        .from('reviews')
        .update({ status, updated_at: new Date().toISOString() })
        .eq('id', id)
      if (error) throw error
    },
    onMutate: async ({ tenantId, id, status }) => {
      const prev = qc.getQueryData<Review[]>(['reviews', tenantId]) ?? []
      qc.setQueryData<Review[]>(['reviews', tenantId],
        prev.map(r => r.id === id ? { ...r, status, updated_at: new Date().toISOString() } : r))
      qc.cancelQueries({ queryKey: ['reviews', tenantId] })
      return { prev }
    },
    onError: (_e, { tenantId }, ctx) => {
      if (ctx && 'prev' in ctx) qc.setQueryData(['reviews', tenantId], (ctx as any).prev)
    },
    onSettled: (_d, _e, { tenantId }) => {
      qc.invalidateQueries({ queryKey: ['reviews', tenantId] })
      broadcastReviewsChanged(tenantId)
    },
  })
}

/** Owner's public reply to a review — writes reviews.reply_text. Passing an
 *  empty string clears the reply. Admin RLS covers the update. */
export function useReplyReview() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ id, reply }: { tenantId: string; id: string; reply: string }) => {
      const clean = reply.trim().slice(0, 1000)
      const { error } = await supabase.from('reviews')
        .update({ reply_text: clean || null, updated_at: new Date().toISOString() })
        .eq('id', id)
      if (error) throw error
    },
    onMutate: async ({ tenantId, id, reply }) => {
      const prev = qc.getQueryData<Review[]>(['reviews', tenantId]) ?? []
      const clean = reply.trim().slice(0, 1000) || null
      qc.setQueryData<Review[]>(['reviews', tenantId],
        prev.map(r => r.id === id ? { ...r, reply_text: clean } : r))
      qc.cancelQueries({ queryKey: ['reviews', tenantId] })
      return { prev }
    },
    onError: (_e, { tenantId }, ctx) => {
      if (ctx && 'prev' in ctx) qc.setQueryData(['reviews', tenantId], (ctx as any).prev)
    },
    onSettled: (_d, _e, { tenantId }) => {
      qc.invalidateQueries({ queryKey: ['reviews', tenantId] })
      broadcastReviewsChanged(tenantId)
    },
  })
}

export function useDeleteReview() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ id }: { tenantId: string; id: string }) => {
      const { error } = await supabase.from('reviews').delete().eq('id', id)
      if (error) throw error
    },
    onMutate: async ({ tenantId, id }) => {
      const prev = qc.getQueryData<Review[]>(['reviews', tenantId]) ?? []
      qc.setQueryData<Review[]>(['reviews', tenantId], prev.filter(r => r.id !== id))
      qc.cancelQueries({ queryKey: ['reviews', tenantId] })
      return { prev }
    },
    onError: (_e, { tenantId }, ctx) => {
      if (ctx && 'prev' in ctx) qc.setQueryData(['reviews', tenantId], (ctx as any).prev)
    },
    onSettled: (_d, _e, { tenantId }) => {
      qc.invalidateQueries({ queryKey: ['reviews', tenantId] })
      broadcastReviewsChanged(tenantId)
    },
  })
}

// ─── STAFF OFF-DAYS ───────────────────────────────────────────────────────────
//   { id, tenant_id, team_member_id, off_date, note?, created_at }
//   Unique on (tenant_id, team_member_id, off_date) — bulk inserts dedupe via
//   ON CONFLICT DO NOTHING so a partial overlap with existing rows doesn't fail.

export interface StaffOffDay { id: string; tenant_id: string; team_member_id: string; off_date: string; note: string | null; created_at: string }

export function useStaffOffDays(tenantId: string, startDate?: string, endDate?: string) {
  return useQuery({
    queryKey: ['staff-off-days', tenantId, startDate ?? '', endDate ?? ''],
    queryFn: async () => {
      let q = supabase.from('staff_off_days')
        .select('id, tenant_id, team_member_id, off_date, note, created_at')
        .eq('tenant_id', tenantId)
        .order('off_date')
      if (startDate) q = q.gte('off_date', startDate)
      if (endDate)   q = q.lte('off_date', endDate)
      const { data, error } = await q
      if (error) throw error
      return (data ?? []) as StaffOffDay[]
    },
    enabled: !!tenantId,
  })
}

/** Bulk-add: every (memberId × date) pair becomes a row. Rows already present
 *  (same tenant_id + team_member_id + off_date) are skipped server-side via the
 *  unique constraint + ON CONFLICT DO NOTHING. */
export function useAddStaffOffDays() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ tenantId, memberIds, dates, note }: { tenantId: string; memberIds: string[]; dates: string[]; note?: string }) => {
      if (!memberIds.length || !dates.length) return { inserted: 0 }
      const rows = memberIds.flatMap(m => dates.map(d => ({ tenant_id: tenantId, team_member_id: m, off_date: d, note: note ?? null })))
      const { error, data } = await supabase
        .from('staff_off_days')
        .upsert(rows, { onConflict: 'tenant_id,team_member_id,off_date', ignoreDuplicates: true })
        .select('id')
      if (error) throw error
      return { inserted: (data ?? []).length }
    },
    onMutate: async ({ tenantId, memberIds, dates, note }) => {
      await qc.cancelQueries({ queryKey: ['staff-off-days', tenantId] })
      const prev = qc.getQueriesData<StaffOffDay[]>({ queryKey: ['staff-off-days', tenantId] })
      // Insert into every cached range query — the patch helper dedupes by the
      // same composite key the DB uses, so it stays in sync with the server.
      const cache = qc.getQueryCache()
      for (const query of cache.findAll({ queryKey: ['staff-off-days', tenantId] })) {
        const [, , sd, ed] = query.queryKey as [string, string, string, string]
        qc.setQueryData<StaffOffDay[]>(query.queryKey, old => {
          const existing = old ?? []
          const seen = new Set(existing.map(r => `${r.team_member_id}|${r.off_date}`))
          const adds: StaffOffDay[] = []
          for (const m of memberIds) for (const d of dates) {
            if (sd && d < sd) continue
            if (ed && d > ed) continue
            const key = `${m}|${d}`
            if (seen.has(key)) continue
            seen.add(key)
            adds.push({ id: `temp-${Math.random().toString(36).slice(2)}`, tenant_id: tenantId, team_member_id: m, off_date: d, note: note ?? null, created_at: new Date().toISOString() })
          }
          if (!adds.length) return existing
          return [...existing, ...adds].sort((a, b) => a.off_date.localeCompare(b.off_date))
        })
      }
      return { prev }
    },
    onError: (_e, { tenantId }, ctx: any) => {
      ctx?.prev?.forEach(([key, data]: any) => qc.setQueryData(key, data))
      qc.invalidateQueries({ queryKey: ['staff-off-days', tenantId] })
    },
    onSettled: (_d, _e, { tenantId }) => qc.invalidateQueries({ queryKey: ['staff-off-days', tenantId] }),
  })
}

export function useDeleteStaffOffDay() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ tenantId, id }: { tenantId: string; id: string }) => {
      const { error } = await supabase.from('staff_off_days').delete().eq('id', id).eq('tenant_id', tenantId)
      if (error) throw error
    },
    onMutate: async ({ tenantId, id }) => {
      await qc.cancelQueries({ queryKey: ['staff-off-days', tenantId] })
      const prev = qc.getQueriesData<StaffOffDay[]>({ queryKey: ['staff-off-days', tenantId] })
      prev.forEach(([key, data]) => {
        if (data) qc.setQueryData(key, data.filter(r => r.id !== id))
      })
      return { prev }
    },
    onError: (_e, { tenantId }, ctx: any) => {
      ctx?.prev?.forEach(([key, data]: any) => qc.setQueryData(key, data))
      qc.invalidateQueries({ queryKey: ['staff-off-days', tenantId] })
    },
    onSettled: (_d, _e, { tenantId }) => qc.invalidateQueries({ queryKey: ['staff-off-days', tenantId] }),
  })
}

// ─── SERVICES ────────────────────────────────────────────────────────────────

function broadcastStaffChanged(tenantId: string | null | undefined) {
  if (!tenantId) return
  const payload = { source: 'staff-changed' }
  void fetch(`${SUPABASE_URL}/realtime/v1/api/broadcast`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${SUPABASE_ANON_KEY}` },
    body: JSON.stringify({ messages: [
      { topic: `tenant-${tenantId}-appointments`, event: 'changed', payload, private: false },
      { topic: `tenant-${tenantId}-assignments`,  event: 'changed', payload, private: false },
    ] }),
  }).catch(e => console.warn('[staff-changed broadcast] failed', e))
}

export function useSaveIntegration() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ tenantId, provider, patch }: {
      tenantId: string; provider: string
      patch: { enabled?: boolean; account?: string; secret?: string; config?: Record<string, unknown> }
    }) => {
      const row: Record<string, unknown> = { tenant_id: tenantId, provider, updated_at: new Date().toISOString() }
      // Only send the secret when one was actually typed, so saving the toggle
      // can never blank an existing password.
      for (const [k, v] of Object.entries(patch)) if (v !== undefined && v !== '') row[k] = v
      if (patch.enabled !== undefined) row.enabled = patch.enabled
      const { error } = await supabase.from('tenant_integrations')
        .upsert(row, { onConflict: 'tenant_id,provider' })
      if (error) throw error
    },
    onSuccess: (_d, v) => qc.invalidateQueries({ queryKey: ['integration', v.tenantId, v.provider] }),
  })
}

/**
 * The tenant's live custom domains, as plain hostname strings.
 *
 * Its own key, and it coerces every row to a string: a crash report showed
 * this list arriving as {domain, status} row objects even though the query
 * that owned the old key mapped them to strings, so the render blew up on an
 * object child. The mechanism was never pinned down — so this no longer
 * depends on being the only writer of its key, and cannot pass a non-string
 * to JSX whatever lands in the cache.
 */
export function useTenantLiveDomainNames(tenantId: string) {
  return useQuery({
    queryKey: ['tenant-live-domain-names', tenantId],
    queryFn: async () => {
      const { data } = await supabase.from('tenant_domains')
        .select('domain, status').eq('tenant_id', tenantId)
      return (data ?? [])
        .filter((r: any) => (r?.status ?? 'pending') === 'active')
        .map((r: any) => String(r?.domain ?? ''))
        .filter(Boolean)
        .sort((a: string, b: string) => a.length - b.length)
    },
    enabled: !!tenantId,
    staleTime: 30_000,
  })
}

export function useTenantDomains(tenantId: string) {
  return useQuery({
    queryKey: ['tenant-domains', tenantId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('tenant_domains')
        .select('domain')
        .eq('tenant_id', tenantId)
      if (error) throw error
      return (data ?? []).map(r => r.domain as string)
    },
    enabled: !!tenantId,
  })
}

// ─── TEAM ─────────────────────────────────────────────────────────────────────

export function useStaff(tenantId: string) {
  return useQuery({
    queryKey: ['staff', tenantId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('staff_members')
        .select('*')
        .eq('tenant_id', tenantId)
        .order('full_name')
      if (error) throw error
      return (data ?? []) as StaffMember[]
    },
    enabled: !!tenantId,
  })
}

// Whitelist of writable team_members columns (reads come through the staff_members view).
function toTeamMembersCols(m: Partial<StaffMember>): Record<string, any> {
  const allowed: (keyof StaffMember)[] = ['tenant_id', 'full_name', 'legal_name', 'phone', 'email', 'role', 'is_active', 'position', 'login_pin', 'ic_number', 'vehicle_number', 'seniority', 'last_working_date', 'avatar_url']
  const out: Record<string, any> = {}
  for (const k of allowed) if (m[k] !== undefined) out[k] = m[k]
  return out
}

export function useCreateStaff() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (member: Partial<StaffMember>) => {
      const { data, error } = await supabase.from('team_members').insert(toTeamMembersCols(member)).select().single()
      if (error) throw error
      return data
    },
    onSuccess: (data: any) => {
      qc.invalidateQueries({ queryKey: ['staff'] })
      broadcastStaffChanged(data?.tenant_id)
    },
  })
}

export function useUpdateStaff() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ id, updates }: { id: string; updates: Partial<StaffMember> }) => {
      const { data, error } = await supabase.from('team_members').update(toTeamMembersCols(updates)).eq('id', id).select().single()
      if (error) throw error
      return data
    },
    onSuccess: (data: any) => {
      qc.invalidateQueries({ queryKey: ['staff'] })
      broadcastStaffChanged(data?.tenant_id)
    },
  })
}

export function useDeleteStaff() {
  const qc = useQueryClient()
  return useMutation({
    // Grab tenant_id BEFORE the delete so we can broadcast afterwards.
    mutationFn: async (id: string) => {
      const { data: row } = await supabase.from('team_members').select('tenant_id').eq('id', id).maybeSingle()
      const { error } = await supabase.from('team_members').delete().eq('id', id)
      if (error) throw error
      return { tenant_id: (row as any)?.tenant_id as string | undefined }
    },
    onSuccess: ({ tenant_id }) => {
      qc.invalidateQueries({ queryKey: ['staff'] })
      broadcastStaffChanged(tenant_id)
    },
  })
}

// Set/reset a staff member's login PIN (the existing plaintext team_members.login_pin).
export function useSetStaffPin() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ memberId, pin }: { memberId: string; pin: string }) => {
      const { error } = await supabase.from('team_members').update({ login_pin: pin }).eq('id', memberId)
      if (error) throw error
      return { memberId, pin }
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['staff'] }),
  })
}

// Switch a staff account OFF (resigned / fired) AND detach them from UPCOMING jobs.
// - is_active → false (hides from pickers, blocks login, triggers force-logout).
// - Their booking_assignments for bookings from `today` onward that AREN'T already
//   completed are deleted, so they vanish from future job cards.
// - PAST bookings and any already-completed job keep their assignment row untouched,
//   so historical records (who did what) stay intact for reference.
// `today` is the tenant-local date (YYYY-MM-DD) computed by the caller.
export function useDeactivateStaff() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ tenantId, staffId, today }: { tenantId: string; staffId: string; today: string }) => {
      const { error: uErr } = await supabase
        .from('team_members').update({ is_active: false }).eq('id', staffId).eq('tenant_id', tenantId)
      if (uErr) throw uErr

      const { data: rows, error: rErr } = await supabase
        .from('booking_assignments')
        .select('id, appointment_id, job_status, appt:appointments!inner(appointment_date)')
        .eq('tenant_id', tenantId)
        .eq('team_member_id', staffId)
        .gte('appt.appointment_date', today)   // today onward only — past stays intact
      if (rErr) throw rErr

      // Keep any already-completed job even if it's today's (it's history now).
      const toRemove = (rows ?? []).filter((r: any) => r.job_status !== 'done')
      const affectedAppts = [...new Set(toRemove.map((r: any) => r.appointment_id as string))]
      if (toRemove.length) {
        const { error: dErr } = await supabase
          .from('booking_assignments').delete().in('id', toRemove.map((r: any) => r.id))
        if (dErr) throw dErr
      }
      return { tenantId, staffId, affectedAppts }
    },
    onSuccess: ({ tenantId, staffId, affectedAppts }) => {
      // Optimistically drop the removed staff from EVERY cached assignments query
      // so the calendar settles to its final state in one render — no dependence on
      // a racing refetch, which is what made the assignee chip flicker on/off.
      const affected = new Set(affectedAppts)
      qc.setQueriesData<Map<string, BookingAssignmentGroup>>({ queryKey: ['assignments'] }, old => {
        if (!old) return old
        const next = new Map(old)
        for (const apptId of affected) {
          const g = next.get(apptId)
          if (!g) continue
          next.set(apptId, {
            team:   g.team.filter(a => a.team_member_id !== staffId),
            send:   g.send.filter(a => a.team_member_id !== staffId),
            pickup: g.pickup.filter(a => a.team_member_id !== staffId),
          })
        }
        return next
      })
      qc.invalidateQueries({ queryKey: ['staff'] })
      // ONE broadcast (not one per booking) so other admin tabs + live staff
      // dashboards do a single refetch round — repeated pings were causing the
      // chip to flash as each round resolved at a slightly different time.
      void fetch(`${SUPABASE_URL}/realtime/v1/api/broadcast`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${SUPABASE_ANON_KEY}` },
        body: JSON.stringify({ messages: [
          // Staff dashboards + admin calendar drop the unassigned rows.
          { topic: `tenant-${tenantId}-assignments`,  event: 'changed', payload: { source: 'staff-deactivated' }, private: false },
          // Customer /account "Assigned crew" refreshes (the staff is gone from
          // their upcoming bookings).
          { topic: `tenant-${tenantId}-appointments`, event: 'changed', payload: { source: 'staff-deactivated' }, private: false },
        ] }),
      }).catch(e => console.warn('[useDeactivateStaff] broadcast failed', e))
    },
  })
}

export function useUpdateWorkingHours() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ tenantId, hours }: { tenantId: string; hours: Partial<WorkingHours>[] }) => {
      // Two bugs that used to break this:
      //   1. The app sends `is_active`, but the DB column is `is_enabled` — translate on the way out.
      //   2. The unique key on this table is (day_of_week, tenant_id), not the primary
      //      key `id`. Without `onConflict` Supabase tries to match by PK, falls through
      //      to INSERT, and hits the unique constraint. Spelling the conflict target
      //      explicitly makes upsert update in place.
      const payload = hours.map(h => {
        const { is_active, id: _ignored, ...rest } = h as any
        return { ...rest, tenant_id: tenantId, is_enabled: is_active ?? true }
      })
      const { data, error } = await supabase
        .from('working_hours')
        .upsert(payload, { onConflict: 'tenant_id,day_of_week' })
        .select()
      if (error) throw error
      return data
    },
    onSuccess: (_, { tenantId }) => {
      qc.invalidateQueries({ queryKey: ['working_hours', tenantId] })
      // Broadcast on the same tenant-{id}-settings channel that
      // BookingFlowPage listens on, so open customer windows re-fetch
      // the tenant config + per-date availability immediately (no hard
      // refresh).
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
            payload: { source: 'working_hours' },
            private: false,
          }],
        }),
      }).catch(e => console.warn('[useUpdateWorkingHours] broadcast failed', e))
    },
  })
}
