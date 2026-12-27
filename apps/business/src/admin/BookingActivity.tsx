// Booking activity — the same dropdown as the web admin's calendar toolbar
// (web src/components/BookingActivity.tsx): what happened to bookings (made,
// cancelled, rescheduled, paid, job started / done, deleted) and who did it.
// Read from public.booking_activity, filled by DB triggers. Live over realtime
// and the tenant's appointments broadcast. Tap a line to open the booking.
import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { format, formatDistanceToNowStrict, parseISO } from 'date-fns';
import { History, X } from 'lucide-react-native';
import { readCache, writeCacheNow } from '@/lib/cache';
import { supabase } from './supabase';
import { subscribeBroadcast } from './web/liveChannel';
import { formatBookingId } from './web/bookingId';
import { useAdminDark } from './theme/dark';
import { blue, gray, Key } from './ui';
import type { Booking } from './web/types';

interface ActivityRow {
  id: string;
  appointment_id: string | null;
  kind: string;
  actor: string;
  actor_name: string | null;
  customer_name: string | null;
  service_name: string | null;
  booking_date: string | null;
  booking_time: string | null;
  detail: Record<string, any>;
  created_at: string;
}

const PAGE = 30;

const FILTERS = [
  { id: 'all', label: 'All', kinds: null },
  { id: 'new', label: 'New', kinds: ['new_booking'] },
  { id: 'cancelled', label: 'Cancelled', kinds: ['cancelled', 'deleted'] },
  { id: 'rescheduled', label: 'Rescheduled', kinds: ['rescheduled'] },
  { id: 'payments', label: 'Payments', kinds: ['paid', 'refunded', 'unpaid', 'card_declined'] },
] as const;
type FilterId = typeof FILTERS[number]['id'];

const KIND: Record<string, { label: string; dot: string }> = {
  new_booking: { label: 'New booking', dot: '#2563eb' },
  cancelled: { label: 'Cancelled', dot: '#dc2626' },
  deleted: { label: 'Deleted', dot: '#7f1d1d' },
  rescheduled: { label: 'Rescheduled', dot: '#d97706' },
  confirmed: { label: 'Confirmed', dot: '#0891b2' },
  restored: { label: 'Restored', dot: '#0891b2' },
  paid: { label: 'Paid', dot: '#16a34a' },
  refunded: { label: 'Refunded', dot: '#9333ea' },
  unpaid: { label: 'Marked unpaid', dot: '#6b7280' },
  card_declined: { label: 'Card declined', dot: '#b91c1c' },
  job_started: { label: 'Job started', dot: '#0d9488' },
  job_done: { label: 'Job completed', dot: '#15803d' },
};

function title(r: ActivityRow): string {
  if (r.kind === 'paid') {
    const ps = r.detail?.payment_status;
    if (ps === 'cash') return 'Paid (cash)';
    if (ps === 'redemption') return 'Paid with credits';
  }
  if (r.kind === 'card_declined') {
    const amt = typeof r.detail?.amount === 'number' ? ` · RM ${r.detail.amount.toFixed(2)}` : '';
    return `${r.detail?.outcome === 'unknown' ? 'Card charge unclear' : 'Card declined'}${amt}`;
  }
  return KIND[r.kind]?.label ?? r.kind;
}
function fmtTime(t?: string | null, fmt: '12h' | '24h' = '12h'): string {
  if (!t) return '';
  const [h, m] = t.split(':').map(Number);
  if (Number.isNaN(h)) return t;
  const mm = String(m || 0).padStart(2, '0');
  if (fmt === '24h') return `${String(h).padStart(2, '0')}:${mm}`;
  return `${((h + 11) % 12) + 1}:${mm} ${h < 12 ? 'AM' : 'PM'}`;
}
function fmtDate(d?: string | null): string {
  if (!d) return '';
  try { return format(parseISO(d), 'EEE d MMM'); } catch { return d; }
}
function by(r: ActivityRow): string {
  const who = r.actor_name?.trim();
  switch (r.actor) {
    case 'customer': return 'by customer';
    case 'admin': return who ? `by admin · ${who}` : 'by admin';
    case 'staff': return who ? `by ${who}` : 'by staff';
    case 'online': return 'online payment';
    case 'system': return r.kind === 'paid' ? 'auto-charged card' : 'by system';
    default: return '';
  }
}
function detail(r: ActivityRow, fmt: '12h' | '24h'): string {
  const d = r.detail ?? {};
  if (r.kind === 'rescheduled' && d.from_date) {
    return `${fmtDate(d.from_date)} ${fmtTime(d.from_time, fmt)} → ${fmtDate(d.to_date)} ${fmtTime(d.to_time, fmt)}`;
  }
  const when = [fmtDate(r.booking_date), fmtTime(r.booking_time, fmt)].filter(Boolean).join(', ');
  return [r.service_name, when].filter(Boolean).join(' · ');
}

const seenKey = (tenantId: string) => `booking-activity-seen-${tenantId}`;

function useActivity(tenantId: string, filter: FilterId) {
  const kinds = FILTERS.find((f) => f.id === filter)?.kinds ?? null;
  return useInfiniteQuery({
    queryKey: ['booking-activity', tenantId, filter],
    enabled: !!tenantId,
    initialPageParam: 0,
    queryFn: async ({ pageParam }) => {
      let q = supabase.from('booking_activity').select('*')
        .eq('tenant_id', tenantId)
        .order('created_at', { ascending: false })
        .range(pageParam, pageParam + PAGE - 1);
      if (kinds) q = q.in('kind', kinds as unknown as string[]);
      // Job started / completed lines are not shown.
      else q = q.not('kind', 'in', '(job_started,job_done)');
      const { data, error } = await q;
      if (error) throw error;
      return (data ?? []) as ActivityRow[];
    },
    getNextPageParam: (last, all) => (last.length < PAGE ? undefined : all.length * PAGE),
    staleTime: 30_000,
    refetchInterval: 60_000,
  });
}

export function BookingActivityButton({ tenantId, timeFormat = '12h', onOpenBooking }: {
  tenantId: string;
  timeFormat?: '12h' | '24h';
  onOpenBooking: (b: Booking) => void;
}) {
  const qc = useQueryClient();
  const dark = useAdminDark();
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState<FilterId>('all');
  const [seenAt, setSeenAt] = useState<string>(() => readCache<string>(seenKey(tenantId)) ?? '');
  const [missing, setMissing] = useState<string | null>(null);
  const [opening, setOpening] = useState<string | null>(null);

  const all = useActivity(tenantId, 'all');
  const list = useActivity(tenantId, filter);
  const rows = useMemo(() => (list.data?.pages ?? []).flat(), [list.data]);
  const newest = all.data?.pages?.[0]?.[0]?.created_at;
  const unread = useMemo(() => {
    if (!seenAt) return 0;
    return (all.data?.pages?.[0] ?? []).filter((r) => r.created_at > seenAt).length;
  }, [all.data, seenAt]);

  const saveSeen = (v: string) => { setSeenAt(v); writeCacheNow(seenKey(tenantId), v); };
  // First visit: nothing counts as new.
  useEffect(() => { if (!seenAt && newest) saveSeen(newest); }, [newest, seenAt]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!tenantId) return;
    let t: ReturnType<typeof setTimeout> | null = null;
    const nudge = () => {
      if (t) clearTimeout(t);
      t = setTimeout(() => { void qc.invalidateQueries({ queryKey: ['booking-activity', tenantId] }); }, 700);
    };
    const ch = supabase.channel(`rt-booking-activity-${tenantId}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'booking_activity', filter: `tenant_id=eq.${tenantId}` }, nudge)
      .subscribe();
    const off = subscribeBroadcast(`tenant-${tenantId}-appointments`, { changed: nudge });
    return () => { if (t) clearTimeout(t); void supabase.removeChannel(ch); off(); };
  }, [tenantId, qc]);

  const show = () => {
    setMissing(null); setOpen(true);
    void qc.invalidateQueries({ queryKey: ['booking-activity', tenantId] });
  };
  const close = () => { setOpen(false); if (newest && newest > seenAt) saveSeen(newest); };

  const openRow = async (r: ActivityRow) => {
    if (!r.appointment_id || opening) return;
    setMissing(null); setOpening(r.id);
    try {
      const { data } = await supabase.from('bookings').select('*').eq('id', r.appointment_id).maybeSingle();
      if (!data) { setMissing(r.id); return; }
      close();
      onOpenBooking(data as Booking);
    } finally {
      setOpening(null);
    }
  };

  const c = dark
    ? { card: '#161b22', line: '#232a34', ink: '#e6edf3', sub: '#c2cbd6', mute: '#6e7681', chip: '#1f2630', chipOn: blue, fresh: 'rgba(31,128,255,0.12)' }
    : { card: '#fff', line: gray[100], ink: gray[800], sub: gray[700], mute: gray[400], chip: gray[100], chipOn: blue, fresh: 'rgba(219,234,254,0.5)' };
  const panelW = Math.min(420, width - 16);

  return (
    <>
      <Key onPress={show} style={{ width: 32, height: 32 }} label="Booking activity" tone={open ? 'on' : 'plain'}>
        <History size={16} color={open ? '#fff' : (dark ? '#e6edf3' : '#262c38')} strokeWidth={2} />
        {unread > 0 && (
          <View style={s.badge} pointerEvents="none">
            <Text style={s.badgeText}>{unread >= PAGE ? `${PAGE}+` : unread}</Text>
          </View>
        )}
      </Key>
      <Modal visible={open} transparent animationType="fade" onRequestClose={close} statusBarTranslucent supportedOrientations={['portrait', 'landscape']}>
        <Pressable style={s.veil} onPress={close} />
        <View style={[s.panel, { backgroundColor: c.card, borderColor: c.line, width: panelW, top: insets.top + 56, maxHeight: height - insets.top - insets.bottom - 72 }]}>
          <View style={s.head}>
            <Text style={[s.headText, { color: c.ink }]}>Booking activity</Text>
            <Pressable onPress={close} hitSlop={10} accessibilityLabel="Close" style={{ marginLeft: 'auto', padding: 2 }}>
              <X size={18} color={c.mute} />
            </Pressable>
          </View>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }} contentContainerStyle={s.chips}>
            {FILTERS.map((f) => {
              const on = filter === f.id;
              return (
                <Pressable key={f.id} onPress={() => { setFilter(f.id); setMissing(null); }}
                  style={[s.chip, { backgroundColor: on ? c.chipOn : c.chip }]}>
                  <Text style={[s.chipText, { color: on ? '#fff' : c.sub }]}>{f.label}</Text>
                </Pressable>
              );
            })}
          </ScrollView>
          <ScrollView style={{ borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.line }} keyboardShouldPersistTaps="handled">
            {list.isLoading ? (
              <ActivityIndicator style={{ paddingVertical: 36 }} color={blue} />
            ) : list.isError ? (
              <Text style={[s.empty, { color: c.mute }]}>Could not load the activity.</Text>
            ) : rows.length === 0 ? (
              <Text style={[s.empty, { color: c.mute }]}>No activity yet.</Text>
            ) : rows.map((r) => {
              const fresh = !!seenAt && r.created_at > seenAt;
              const who = by(r);
              return (
                <Pressable key={r.id} onPress={() => void openRow(r)} disabled={!r.appointment_id}
                  style={({ pressed }) => [s.row, { borderBottomColor: c.line, backgroundColor: pressed ? c.chip : fresh ? c.fresh : 'transparent' }]}>
                  <View style={[s.dot, { backgroundColor: KIND[r.kind]?.dot ?? '#6b7280' }]} />
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 8 }}>
                      <Text style={[s.title, { color: c.ink }]}>{title(r)}</Text>
                      <Text style={[s.ref, { color: c.mute }]}>{formatBookingId(r.appointment_id)}</Text>
                      <Text style={[s.ago, { color: c.mute }]} numberOfLines={1}>
                        {formatDistanceToNowStrict(parseISO(r.created_at), { addSuffix: true })}
                      </Text>
                    </View>
                    <Text style={[s.name, { color: c.sub }]} numberOfLines={1}>{r.customer_name || 'Customer'}</Text>
                    <Text style={[s.sub, { color: gray[500] }]} numberOfLines={1}>{detail(r, timeFormat)}</Text>
                    {(who || missing === r.id || opening === r.id) ? (
                      <Text style={[s.by, { color: c.mute }]}>
                        {opening === r.id ? 'Opening…' : missing === r.id ? 'This booking no longer exists.' : who}
                      </Text>
                    ) : null}
                  </View>
                </Pressable>
              );
            })}
            {list.hasNextPage && (
              <Pressable onPress={() => void list.fetchNextPage()} disabled={list.isFetchingNextPage} style={s.more}>
                <Text style={{ color: blue, fontSize: 14 }}>{list.isFetchingNextPage ? 'Loading…' : 'Show more'}</Text>
              </Pressable>
            )}
          </ScrollView>
        </View>
      </Modal>
    </>
  );
}

const s = StyleSheet.create({
  badge: { position: 'absolute', top: -6, right: -6, minWidth: 18, height: 18, paddingHorizontal: 4, borderRadius: 9, backgroundColor: '#ef4444', alignItems: 'center', justifyContent: 'center' },
  badgeText: { color: '#fff', fontSize: 10, fontWeight: '700' },
  veil: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(0,0,0,0.25)' },
  panel: { position: 'absolute', alignSelf: 'center', borderRadius: 16, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden', elevation: 12, shadowColor: '#000', shadowOpacity: 0.2, shadowRadius: 16, shadowOffset: { width: 0, height: 6 } },
  head: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingTop: 12, paddingBottom: 8 },
  headText: { fontSize: 14, fontWeight: '600' },
  chips: { gap: 6, paddingHorizontal: 12, paddingBottom: 8 },
  chip: { paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999 },
  chipText: { fontSize: 12, fontWeight: '500' },
  empty: { textAlign: 'center', paddingVertical: 36, fontSize: 14 },
  row: { flexDirection: 'row', gap: 12, paddingHorizontal: 16, paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth },
  dot: { width: 8, height: 8, borderRadius: 4, marginTop: 6 },
  title: { fontSize: 14, fontWeight: '600' },
  ref: { fontSize: 11, fontFamily: 'monospace' },
  ago: { fontSize: 11, marginLeft: 'auto' },
  name: { fontSize: 13 },
  sub: { fontSize: 12 },
  by: { fontSize: 11 },
  more: { paddingVertical: 14, alignItems: 'center' },
});
