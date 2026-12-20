// Ported from the website's components/SubscriptionGate.tsx: stands between
// the signed-in admin and the admin screens.
//   - Holds every page until the company's settings have loaded (pages read
//     them as `settings?.x ?? default`, so opening early showed an account
//     that looked reset); if they can't be read, says so with Try again.
//   - Once the subscription end date has passed, the admin is replaced by an
//     "expired" notice with only Sign out. A company without an end date is
//     never stopped. The tenant row is polled (as the web's useTenant), and
//     the date re-checked once a minute, so a renewal lets them straight back
//     in and an open admin flips to the notice at midnight KL time.
import { useQuery } from '@tanstack/react-query';
import { useEffect, useState, type ReactNode } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { CalendarX2, LogOut, RefreshCw } from 'lucide-react-native';
import { blue } from './ui';
import { supabase } from './supabase';
import { useSettings } from './web/data';
import { fmtSubDate, planLabel, subscriptionState } from './web/subscription';

/** The web's useTenant, with its polling: the row carries the platform's
 *  switches and the subscription, changed from the super admin's app. Same
 *  query key as admin/web/data useTenant, so every reader shares the row. */
function useTenantPolled(tenantId: string) {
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
    staleTime: 15_000,
    refetchInterval: 30_000,
    refetchOnWindowFocus: true,
  });
}

/** The platform's name (web usePlatformSite().brand.name). */
function usePlatformBrand(): string {
  const { data } = useQuery({
    queryKey: ['platform-site-brand'],
    staleTime: 60_000,
    queryFn: async () => {
      const { data } = await supabase.from('platform_site').select('content').eq('id', 'main').maybeSingle();
      const stored = (data as { content?: any } | null)?.content;
      const over = stored && typeof stored === 'object' && stored.brand && typeof stored.brand === 'object' && !Array.isArray(stored.brand) ? stored.brand : {};
      return String({ name: 'CoreX', ...over }.name ?? '');
    },
  });
  return data ?? 'GiokX';
}

export function SubscriptionGate({ tenantId, onSignOut, children }: { tenantId: string; onSignOut: () => void; children: ReactNode }) {
  const { data: tenant, isLoading } = useTenantPolled(tenantId);
  // Re-evaluate the date once a minute; the row itself may not change at all.
  const [, setTick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setTick(t => t + 1), 60_000);
    return () => clearInterval(id);
  }, []);

  // The account's own settings, before ANY screen opens.
  const settings = useSettings(tenantId);

  // Hold the admin until the row is known, so an expired company never gets
  // a glimpse of it. A failed lookup does NOT lock anyone out.
  if (isLoading || (settings.data === undefined && !settings.isError)) {
    return <View style={g.center}><ActivityIndicator size="large" color={blue} /></View>;
  }
  // Never open on defaults: if the settings could not be read, say so.
  if (settings.data === undefined) {
    return (
      <View style={[g.center, { paddingHorizontal: 20 }]}>
        <View style={{ maxWidth: 384, alignItems: 'center' }}>
          <Text style={{ fontSize: 15, fontWeight: '600', color: '#111827', textAlign: 'center' }}>Couldn't load your account</Text>
          <Text style={{ fontSize: 14, color: '#6b7280', marginTop: 6, textAlign: 'center' }}>Check your connection and try again. Nothing has been changed.</Text>
          <Pressable onPress={() => { void settings.refetch(); }} disabled={settings.isFetching}
            style={({ pressed }) => [g.retry, pressed && { backgroundColor: '#1a6fe0' }, settings.isFetching && { opacity: 0.6 }]}>
            {settings.isFetching ? <ActivityIndicator size="small" color="#fff" /> : <RefreshCw size={16} color="#fff" strokeWidth={2.25} />}
            <Text style={{ color: '#fff', fontWeight: '600', fontSize: 14 }}>Try again</Text>
          </Pressable>
        </View>
      </View>
    );
  }
  const sub = subscriptionState(tenant);
  if (sub.state !== 'expired') return <>{children}</>;
  return <ExpiredNotice name={tenant?.name ?? ''} plan={planLabel(sub.plan)} trial={sub.plan === 'trial'} start={sub.start} end={sub.end} onSignOut={onSignOut} />;
}

function ExpiredNotice({ name, plan, trial, start, end, onSignOut }: {
  name: string; plan: string; trial: boolean; start: string | null; end: string | null; onSignOut: () => void;
}) {
  const brand = usePlatformBrand();
  const strong = { fontWeight: '700' as const, color: '#0e1425' };
  return (
    <View style={[g.center, { backgroundColor: '#f7f9ff', paddingHorizontal: 20, paddingVertical: 40 }]}>
      <View style={g.card}>
        <View style={g.icon}><CalendarX2 size={24} color="#ef4444" strokeWidth={2} /></View>
        <Text style={g.title}>{trial ? 'Free trial ended' : 'Subscription expired'}</Text>
        <Text style={g.body}>
          {name ? <><Text style={strong}>{name}</Text>'s</> : 'This'} {trial ? plan : `${plan.toLowerCase()} subscription`} ended on{' '}
          <Text style={strong}>{fmtSubDate(end)}</Text>. Contact {brand} to {trial ? 'subscribe' : 'renew'}, then sign in again.
        </Text>
        <View style={g.rows}>
          <View style={g.row}><Text style={g.k}>Billing</Text><Text style={g.v}>{plan}</Text></View>
          <View style={g.row}><Text style={g.k}>Started</Text><Text style={g.v}>{fmtSubDate(start)}</Text></View>
          <View style={g.row}><Text style={g.k}>Expired</Text><Text style={[g.v, { color: '#dc2626' }]}>{fmtSubDate(end)}</Text></View>
        </View>
        <Pressable onPress={onSignOut} style={({ pressed }) => [g.signOut, pressed && { backgroundColor: '#f9fafb' }]}>
          <LogOut size={16} color="#374151" strokeWidth={2} />
          <Text style={{ color: '#374151', fontWeight: '600', fontSize: 14 }}>Sign out</Text>
        </Pressable>
      </View>
    </View>
  );
}

const g = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: '#fff' },
  retry: { marginTop: 16, flexDirection: 'row', alignItems: 'center', gap: 8, borderRadius: 12, backgroundColor: '#1f80ff', paddingHorizontal: 16, paddingVertical: 10 },
  card: {
    width: '100%', maxWidth: 448, backgroundColor: '#fff', borderRadius: 24, borderWidth: 1, borderColor: '#e8ecf5', padding: 32,
    shadowColor: '#2563eb', shadowOpacity: 0.18, shadowRadius: 30, shadowOffset: { width: 0, height: 20 }, elevation: 6,
  },
  icon: { width: 48, height: 48, borderRadius: 16, backgroundColor: '#fef2f2', alignItems: 'center', justifyContent: 'center', marginBottom: 16 },
  title: { fontSize: 22, fontWeight: '800', letterSpacing: -0.44, color: '#0e1425' },
  body: { color: '#5a6478', fontSize: 14, marginTop: 8, lineHeight: 20 },
  rows: { marginTop: 20, borderRadius: 12, backgroundColor: '#f9fafb', borderWidth: 1, borderColor: '#f3f4f6', paddingHorizontal: 16, paddingVertical: 12, gap: 4 },
  row: { flexDirection: 'row', justifyContent: 'space-between' },
  k: { fontSize: 14, color: '#6b7280' },
  v: { fontSize: 14, fontWeight: '500', color: '#1f2937' },
  signOut: { marginTop: 24, width: '100%', flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, borderRadius: 12, borderWidth: 1, borderColor: '#e5e7eb', backgroundColor: '#fff', paddingVertical: 12 },
});
