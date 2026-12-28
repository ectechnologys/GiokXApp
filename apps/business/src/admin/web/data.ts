// Ported from the website's hooks/useData.ts — the same queries, query keys
// and cache updates, so the app reads and writes exactly what the web admin
// does. Keep these in step with the web when it changes.
import { useMemo } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase, SUPABASE_ANON_KEY, SUPABASE_URL } from '../supabase';
import { planAllows } from './plans';
import { invalidateBilling, withoutDeleting } from './billing';
import { broadcastTenantPricingChanged } from './servicesExtra';
import type { PeakRule } from './peakPricing';
import type { Addon, Booking, BookingStatus, Service, TenantSettings, WorkingHours } from './types';

// ─── BOOKINGS ────────────────────────────────────────────────────────────────

/** The bookings query, shared by useBookings and the calendar's look-ahead
 *  (it loads the period either side before a swipe gets there). */
export function bookingsQuery(tenantId: string, options?: { startDate?: string; endDate?: string; status?: BookingStatus }) {
  return {
    queryKey: ['bookings', tenantId, options] as const,
    queryFn: async () => {
      let q = supabase
        .from('bookings')
        .select('*')
        .eq('tenant_id', tenantId)
        .order('booking_date', { ascending: false })
        .order('start_time', { ascending: true });
      if (options?.startDate) q = q.gte('booking_date', options.startDate);
      if (options?.endDate) q = q.lte('booking_date', options.endDate);
      if (options?.status) q = q.eq('status', options.status);
      const { data, error } = await q;
      if (error) throw error;
      return withoutDeleting((data ?? []) as Booking[]);
    },
  };
}

export function useBookings(tenantId: string, options?: { startDate?: string; endDate?: string; status?: BookingStatus }) {
  return useQuery({ ...bookingsQuery(tenantId, options), enabled: !!tenantId });
}

export function useBookingStats(tenantId: string) {
  return useQuery({
    queryKey: ['booking-stats', tenantId],
    queryFn: async () => {
      // Counted by the database, not by fetching rows: a plain select stops at
      // 1000 rows, so a business past 1000 bookings saw Total stuck at 1000.
      // Cancelled bookings are hidden from the admin dashboard, so they are
      // not counted here either.
      const count = async (status?: string) => {
        let q = supabase.from('bookings').select('id', { count: 'exact', head: true })
          .eq('tenant_id', tenantId).neq('status', 'cancelled');
        if (status) q = q.eq('status', status);
        const { count: n, error } = await q;
        if (error) throw error;
        return n ?? 0;
      };
      const [total, pending, confirmed, completed] = await Promise.all([
        count(), count('pending'), count('confirmed'), count('completed'),
      ]);
      return { total, pending, confirmed, completed };
    },
    enabled: !!tenantId,
  });
}

export function publicHolidaysQuery(tenantId: string, startDate: string, endDate: string) {
  return {
    queryKey: ['public-holidays', tenantId, startDate, endDate] as const,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('public_holidays')
        .select('holiday_date, name')
        .eq('tenant_id', tenantId)
        .eq('is_enabled', true)
        .gte('holiday_date', startDate)
        .lte('holiday_date', endDate);
      if (error) throw error;
      return (data ?? []) as { holiday_date: string; name: string }[];
    },
  };
}

export function usePublicHolidays(tenantId: string, startDate: string, endDate: string) {
  return useQuery({
    queryKey: ['public-holidays', tenantId, startDate, endDate],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('public_holidays')
        .select('holiday_date, name')
        .eq('tenant_id', tenantId)
        .eq('is_enabled', true)
        .gte('holiday_date', startDate)
        .lte('holiday_date', endDate);
      if (error) throw error;
      return (data ?? []) as { holiday_date: string; name: string }[];
    },
    enabled: !!tenantId,
  });
}

// ─── SERVICES / ADD-ONS ──────────────────────────────────────────────────────

export function useServices(tenantId: string) {
  return useQuery({
    queryKey: ['services', tenantId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('services')
        .select('*, service_time_slots(*)')
        .eq('tenant_id', tenantId)
        .order('name');
      if (error) throw error;
      return (data ?? []) as Service[];
    },
    enabled: !!tenantId,
  });
}

export function useAddons(tenantId: string) {
  return useQuery({
    queryKey: ['addons', tenantId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('service_addons')
        .select('*, addon_service_assignments(service_id)')
        .eq('tenant_id', tenantId)
        .order('name');
      if (error) throw error;
      return (data ?? []) as Addon[];
    },
    enabled: !!tenantId,
  });
}

// ─── SETTINGS / TENANT ───────────────────────────────────────────────────────

export function useSettings(tenantId: string) {
  return useQuery({
    queryKey: ['settings', tenantId],
    queryFn: async () => {
      // app_settings is a key-value store: id=key, value={value: ...}
      const { data, error } = await supabase.from('app_settings').select('*').eq('tenant_id', tenantId);
      if (error) throw error;
      const settings: Record<string, any> = { tenant_id: tenantId };
      for (const row of data ?? []) settings[row.id] = row.value?.value ?? row.value;
      return settings as TenantSettings;
    },
    enabled: !!tenantId,
  });
}

/** Settings whose value may ride on the public settings broadcast (copied from the web). */
const BROADCASTABLE = ['maid_picker_enabled', 'maid_picker_audience', 'pair_senior_junior', 'staff_job_window_days', 'bookings_paused', 'customer_booking_from'] as const;
function pickValues(updates: Partial<TenantSettings>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of BROADCASTABLE) if (k in updates) out[k] = (updates as Record<string, unknown>)[k];
  return out;
}

export function useUpdateSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ tenantId, updates }: { tenantId: string; updates: Partial<TenantSettings> }) => {
      // Through the admin-save-settings function, as on the web (a plain
      // insert of a brand-new key is blocked by the database rules).
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) throw new Error('Not signed in');
      const res = await fetch(`${SUPABASE_URL}/functions/v1/admin-save-settings`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${session.access_token}` },
        body: JSON.stringify({ tenantId, updates }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok || body?.error) throw new Error(body?.error ?? `Save failed (${res.status})`);
      return updates;
    },
    onMutate: async ({ tenantId, updates }) => {
      await qc.cancelQueries({ queryKey: ['settings', tenantId] });
      const previous = qc.getQueryData(['settings', tenantId]);
      qc.setQueryData(['settings', tenantId], (old: any) => ({ ...(old ?? {}), ...updates }));
      return { previous, tenantId };
    },
    onError: (_e, _v, ctx: any) => {
      if (ctx?.previous !== undefined) qc.setQueryData(['settings', ctx.tenantId], ctx.previous);
    },
    onSettled: (_d, _e, { tenantId, updates }) => {
      qc.invalidateQueries({ queryKey: ['settings', tenantId] });
      qc.invalidateQueries({ queryKey: ['bookings'] });
      invalidateBilling(qc);
      // Tax / currency → the pricing ping, so open customer booking pages reprice at once (as the web).
      const PRICING_KEYS = ['tax_rate', 'tax_mode', 'tax_name', 'currency'];
      if (Object.keys(updates).some((k) => PRICING_KEYS.includes(k))) broadcastTenantPricingChanged(tenantId);
      // Realtime ping to open customer /booking pages so they re-read the tenant config (as the web).
      void fetch(`${SUPABASE_URL}/realtime/v1/api/broadcast`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${SUPABASE_ANON_KEY}` },
        body: JSON.stringify({
          messages: [{
            topic: `tenant-${tenantId}-settings`,
            event: 'changed',
            // Strictly allow-listed values only: this topic is public.
            payload: { keys: Object.keys(updates), values: pickValues(updates) },
            private: false,
          }],
        }),
      }).catch((e) => console.warn('[useUpdateSettings] broadcast failed', e));
    },
  });
}

export function useWorkingHours(tenantId: string) {
  return useQuery({
    queryKey: ['working_hours', tenantId],
    queryFn: async () => {
      const { data, error } = await supabase.from('working_hours').select('*').eq('tenant_id', tenantId).order('day_of_week');
      if (error) throw error;
      // The column is is_enabled; the app type calls it is_active (as on the web).
      return ((data ?? []) as any[]).map((row) => ({ ...row, is_active: row.is_enabled ?? row.is_active ?? true })) as WorkingHours[];
    },
    enabled: !!tenantId,
  });
}

export function useTenant(tenantId: string) {
  return useQuery({
    queryKey: ['tenant', tenantId],
    queryFn: async () => {
      const { data, error } = await supabase.from('tenants').select('*').eq('id', tenantId).maybeSingle();
      if (error) throw error;
      return data as {
        id: string; name: string; subdomain: string | null; is_active: boolean;
        plan?: string | null; subscription_plan?: string | null; subscription_start?: string | null; subscription_end?: string | null;
      } | null;
    },
    enabled: !!tenantId,
  });
}

export function useIntegration(tenantId: string, provider: string) {
  return useQuery({
    queryKey: ['integration', tenantId, provider],
    enabled: !!tenantId,
    queryFn: async () => {
      const { data, error } = await supabase.from('tenant_integrations')
        .select('id, enabled, account, config, updated_at, secret')
        .eq('tenant_id', tenantId).eq('provider', provider).maybeSingle();
      if (error) throw error;
      if (!data) return null;
      const { secret, ...rest } = data as any;
      return { ...rest, has_secret: !!secret } as { id: string; enabled: boolean; account: string | null; config: Record<string, unknown>; updated_at: string; has_secret: boolean };
    },
  });
}

/** The tenant's public site: its own domain when it has one (and the plan
 *  allows it), else the built-in <subdomain>.giokx.com. */
export function useTenantPublicUrl(tenantId: string) {
  const { data: tenant } = useTenant(tenantId);
  const { data: rows = [] } = useQuery({
    queryKey: ['tenant-public-url-domains', tenantId],
    queryFn: async () => {
      const { data } = await supabase.from('tenant_domains').select('domain, status').eq('tenant_id', tenantId);
      return (data ?? []) as Array<{ domain: string; status: string | null }>;
    },
    enabled: !!tenantId,
    staleTime: 60_000,
  });
  return useMemo(() => {
    const pick = (list: typeof rows) => {
      const names = list.map((r) => r.domain);
      return names.filter((d) => !(d.startsWith('www.') && names.includes(d.slice(4))))[0];
    };
    const preferred = planAllows(tenant, 'custom_domain')
      ? pick(rows.filter((r) => (r.status ?? 'pending') === 'active')) ?? pick(rows)
      : undefined;
    if (preferred) return `https://${preferred}`;
    return tenant?.subdomain ? `https://${tenant.subdomain}.giokx.com` : '';
  }, [rows, tenant]);
}

/** Who is on the team: the off-day chip in the calendar's day header. */
export function staffOffDaysQuery(tenantId: string, startDate: string, endDate: string) {
  return {
    queryKey: ['staff-off-days', tenantId, startDate, endDate] as const,
    queryFn: async () => {
      const { data, error } = await supabase.from('staff_off_days').select('id, tenant_id, team_member_id, off_date, note, created_at')
        .eq('tenant_id', tenantId).order('off_date').gte('off_date', startDate).lte('off_date', endDate);
      if (error) throw error;
      return (data ?? []) as { id: string; team_member_id: string; off_date: string }[];
    },
  };
}

export function useStaffOffDays(tenantId: string, startDate?: string, endDate?: string) {
  return useQuery({
    queryKey: ['staff-off-days', tenantId, startDate ?? '', endDate ?? ''],
    queryFn: async () => {
      let q = supabase.from('staff_off_days').select('id, tenant_id, team_member_id, off_date, note, created_at').eq('tenant_id', tenantId).order('off_date');
      if (startDate) q = q.gte('off_date', startDate);
      if (endDate) q = q.lte('off_date', endDate);
      const { data, error } = await q;
      if (error) throw error;
      return (data ?? []) as { id: string; team_member_id: string; off_date: string }[];
    },
    enabled: !!tenantId,
  });
}

export function usePeakPricingRules(tenantId: string) {
  return useQuery({
    queryKey: ['peak-pricing-rules', tenantId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('peak_pricing_rules')
        .select('id, tenant_id, name, start_date, end_date, adjust_type, adjust_value, member_adjust_value, member_mode, round_up, service_ids, members_exempt, is_active')
        .eq('tenant_id', tenantId)
        .order('start_date')
      if (error) throw error
      return (data ?? []) as PeakRule[]
    },
    enabled: !!tenantId,
  })
}

