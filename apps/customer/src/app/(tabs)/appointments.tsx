// Appt. tab — the web /account "My appointments" card: Upcoming (sort toggle),
// Past and Cancelled, each row with its own actions. Past and Cancelled start
// folded under a header with a count and an arrow (web 6d7b9c2).
import { useQuery } from '@tanstack/react-query';
import { router } from 'expo-router';
import { ArrowUpDown, CalendarDays, ChevronRight, Plus, Star } from 'lucide-react-native';
import { useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { HeroBackground } from '@/components/HeroBackground';
import { BookingRow } from '@/components/BookingRow';
import { CancelFeePaySheet } from '@/components/booking/BookingSheets';
import { CancelSheet } from '@/components/booking/CancelSheet';
import { Notice } from '@/components/ui';
import { canCancel, useCancelBooking } from '@/lib/cancel';
import { usePullRefresh } from '@/lib/usePullRefresh';
import { myReviews } from '@/lib/extras';
import { todayIso } from '@/lib/format';
import { fmtBookingDate, fmtBookingTime, useT } from '@/lib/i18n';
import { useBookings, useCoins, useProfile } from '@/lib/queries';
import { useSession } from '@/lib/session';
import { useDisplaySettings } from '@/lib/settings';
import { tenant } from '@/config/tenant';
import { accent, accentDeep, bf } from '@/lib/theme';

const ink = '#29292f';
const cream = '#f5f2ea';
const gold = '#e9cf9c';

export default function Appointments() {
  const { t, name: sName } = useT();
  const insets = useSafeAreaInsets();
  const { session } = useSession();
  const token = session!.token;
  const q = useBookings();
  const profile = useProfile().data?.customer;
  const settings = useDisplaySettings().data;
  const pointsName = useCoins().data?.points_name ?? '';
  const timeFormat = settings?.timeFormat ?? '12h';
  const reviewsOn = settings?.reviews?.enabled !== false;
  const reviews = useQuery({ queryKey: ['my-reviews'], queryFn: () => myReviews(token), enabled: reviewsOn });
  const cancel = useCancelBooking(token, settings, profile, pointsName);
  const [sort, setSort] = useState<'soonest' | 'latest'>('soonest');
  const scroll = useRef<React.ComponentRef<typeof KeyboardAwareScrollView>>(null);
  /** Each row, measured against the list (rows sit inside folded groups). */
  const rows = useRef<Record<string, React.ComponentRef<typeof View> | null>>({});
  const content = useRef<React.ComponentRef<typeof View>>(null);
  const [tab, setTab] = useState<'upcoming' | 'past' | 'cancelled'>('upcoming');
  const today = todayIso();

  const all = useMemo(() => q.data ?? [], [q.data]);
  const cancelled = all.filter(b => b.status === 'cancelled');
  const active = all.filter(b => b.status !== 'cancelled');
  const upcomingBase = active.filter(b => b.booking_date >= today);
  const upcoming = sort === 'soonest' ? [...upcomingBase].reverse() : upcomingBase;
  const past = active.filter(b => b.booking_date < today);
  const list = tab === 'upcoming' ? upcoming : tab === 'past' ? past : cancelled;
  const next = upcomingBase.length ? upcomingBase[upcomingBase.length - 1] : null;
  const doneCount = active.filter(b => b.status === 'completed' || !!b.team_completed_at).length;
  const reviewBy = Object.fromEntries((reviews.data ?? []).map(r => [r.appointment_id, r]));
  const pendingReviews = reviewsOn && settings?.reviews?.nudge !== false
    ? all.filter(b => b.team_completed_at && b.status !== 'cancelled' && !reviewBy[b.id]) : [];

  const row = (b: (typeof all)[number], opts: { muted?: boolean; cancellable?: boolean; upcoming?: boolean }) => (
    <View key={b.id} ref={r => { rows.current[b.id] = r; }} collapsable={false}>
      <BookingRow b={b} token={token} timeFormat={timeFormat} muted={opts.muted} canAdd={opts.upcoming}
        onCancel={opts.cancellable && canCancel(b) ? cancel.confirm : undefined} cancelling={cancel.busyId === b.id}
        review={reviewBy[b.id]} googleUrl={settings?.reviews?.googleUrl} googleThreshold={settings?.reviews?.googleThreshold} tenantName={tenant.name} />
    </View>
  );

  // The job to review is usually under Past, which starts folded: open it, then scroll.
  const toReview = (b: (typeof all)[number]) => {
    setTab(b.booking_date < today && b.status !== 'cancelled' ? 'past' : 'upcoming');
    setTimeout(() => {
      const r = rows.current[b.id];
      if (r && content.current) r.measureLayout(content.current, (_x, y) => scroll.current?.scrollTo({ y: Math.max(0, y - 80), animated: true }));
    }, 80);
  };

  const pull = usePullRefresh(() => Promise.allSettled([q.refetch(), reviews.refetch()]));
  return (
    <View style={{ flex: 1, backgroundColor: bf.ground }}>
      {/* Just the tab's name on top (no logo bar, no membership strip). */}
      <View style={[styles.top, { paddingTop: insets.top + 12 }]}>
        <Text style={styles.topTitle} accessibilityRole="header">{t('Appointments')}</Text>
      </View>
      <KeyboardAwareScrollView ref={scroll} bottomOffset={48} keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}
        refreshControl={<RefreshControl {...pull} colors={[accent]} />}>
        <View ref={content} collapsable={false} style={{ gap: 20 }}>
        {cancel.msg && <Notice tone={cancel.msg.tone}>{cancel.msg.text}</Notice>}

        {/* Header: what's next, and the counts */}
        <View style={styles.hero}>
          <HeroBackground />
          <Text style={styles.heroKicker}>{t('MY APPOINTMENTS')}</Text>
          <Text style={styles.heroTitle}>
            {next ? t('Next visit') : t('No visit booked')}
          </Text>
          {next ? (
            <View style={styles.nextRow}>
              <CalendarDays size={15} color={gold} strokeWidth={2.2} />
              <Text style={styles.nextText} numberOfLines={1}>{`${fmtBookingDate(next.booking_date)} · ${fmtBookingTime(next.start_time, timeFormat)}`}</Text>
            </View>
          ) : (
            <Text style={styles.heroSub}>{t('Book a visit and it will show here.')}</Text>
          )}
          {next && <Text style={styles.heroSub} numberOfLines={1}>{sName(next.service_name)}</Text>}
          {!next && (
            <Pressable onPress={() => router.push('/book')} style={styles.heroBtn}>
              <Plus size={15} color={ink} strokeWidth={2.6} />
              <Text style={styles.heroBtnText}>{t('Book a visit')}</Text>
            </Pressable>
          )}
          <View style={styles.stats}>
            <Stat n={upcoming.length} label={t('Upcoming')} />
            <View style={styles.statLine} />
            <Stat n={doneCount} label={t('Completed')} />
            <View style={styles.statLine} />
            <Stat n={cancelled.length} label={t('Cancelled')} />
          </View>
        </View>

        {pendingReviews.length > 0 && (
          <Pressable onPress={() => toReview(pendingReviews[0])} style={styles.nudge}>
            <View style={styles.nudgeIcon}><Star size={17} color={ink} fill={ink} strokeWidth={2} /></View>
            <View style={{ flex: 1 }}>
              <Text style={styles.nudgeTitle}>{pendingReviews.length === 1 ? t('How was your service?') : t('How was your {n} recent services?', { n: pendingReviews.length })}</Text>
              <Text style={styles.nudgeSub}>{t('Tap to leave a quick rating — it only takes a second.')}</Text>
            </View>
            <ChevronRight size={18} color={accentDeep} strokeWidth={2.5} />
          </Pressable>
        )}

        {/* Upcoming · Past · Cancelled */}
        <View style={styles.tabs}>
          {([['upcoming', t('Upcoming'), upcoming.length], ['past', t('Past'), past.length], ['cancelled', t('Cancelled'), cancelled.length]] as const).map(([k, label, n]) => {
            const on = tab === k;
            return (
              <Pressable key={k} onPress={() => setTab(k)} style={[styles.tab, on && styles.tabOn]} accessibilityRole="tab" accessibilityState={{ selected: on }}>
                <Text style={[styles.tabText, on && { color: cream }]} numberOfLines={1}>{label}</Text>
                <View style={[styles.tabCount, on && { backgroundColor: gold }]}><Text style={[styles.tabCountText, on && { color: ink }]}>{n}</Text></View>
              </Pressable>
            );
          })}
        </View>

        {q.isPending ? (
          <ActivityIndicator style={{ marginTop: 16 }} color={accent} />
        ) : q.isError ? (
          <Notice tone="error">{(q.error as Error).message}</Notice>
        ) : list.length === 0 ? (
          <View style={styles.empty}>
            <View style={styles.emptyIcon}><CalendarDays size={22} color={accentDeep} strokeWidth={2} /></View>
            <Text style={styles.emptyTitle}>
              {tab === 'upcoming' ? t('No upcoming visits') : tab === 'past' ? t('No past visits yet') : t('No cancelled bookings')}
            </Text>
            {tab === 'upcoming' && (
              <Pressable onPress={() => router.push('/book')} style={styles.emptyBtn}>
                <Text style={styles.emptyBtnText}>{t('Book a visit')}</Text>
              </Pressable>
            )}
          </View>
        ) : (
          <>
            {tab === 'upcoming' && upcoming.length > 1 && (
              <Pressable onPress={() => setSort(x => (x === 'soonest' ? 'latest' : 'soonest'))} style={styles.sort} hitSlop={8}>
                <ArrowUpDown size={13} color={bf.muted} strokeWidth={2.5} />
                <Text style={styles.sortText}>{sort === 'soonest' ? t('Soonest first') : t('Latest first')}</Text>
              </Pressable>
            )}
            <View style={{ gap: 12 }}>
              {list.map(b => row(b, tab === 'upcoming' ? { cancellable: true, upcoming: true } : tab === 'past' ? { muted: false } : {}))}
            </View>
          </>
        )}
        </View>
      </KeyboardAwareScrollView>
      <CancelSheet {...cancel.sheet} />
      {cancel.feeSheet && <CancelFeePaySheet {...cancel.feeSheet} token={token} />}
    </View>
  );
}

function Stat({ n, label }: { n: number; label: string }) {
  return (
    <View style={{ flex: 1, alignItems: 'center', gap: 1 }}>
      <Text style={styles.statNum}>{n}</Text>
      <Text style={styles.statLabel} numberOfLines={1}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  top: { paddingHorizontal: 20, paddingBottom: 4, backgroundColor: bf.ground },
  topTitle: { fontSize: 28, fontWeight: '800', color: bf.ink, letterSpacing: -0.5 },
  content: { padding: 16, paddingTop: 12, paddingBottom: 32, gap: 16 },
  hero: { backgroundColor: ink, borderRadius: 22, padding: 18, gap: 6, overflow: 'hidden' },
  heroKicker: { color: gold, fontSize: 11.5, fontWeight: '800', letterSpacing: 1.4 },
  heroTitle: { color: cream, fontSize: 22, fontWeight: '800', letterSpacing: -0.3 },
  heroSub: { color: 'rgba(245,242,234,0.72)', fontSize: 13.5, lineHeight: 19 },
  nextRow: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  nextText: { color: cream, fontSize: 15, fontWeight: '700', flexShrink: 1 },
  heroBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start', backgroundColor: gold, borderRadius: 999, paddingHorizontal: 14, paddingVertical: 8, marginTop: 4 },
  heroBtnText: { color: ink, fontSize: 14, fontWeight: '800' },
  stats: { flexDirection: 'row', alignItems: 'center', marginTop: 10, paddingTop: 12, borderTopWidth: 1, borderTopColor: 'rgba(245,242,234,0.12)' },
  statLine: { width: 1, height: 26, backgroundColor: 'rgba(245,242,234,0.12)' },
  statNum: { color: cream, fontSize: 20, fontWeight: '800', fontVariant: ['tabular-nums'] },
  statLabel: { color: 'rgba(245,242,234,0.6)', fontSize: 11.5, fontWeight: '600' },
  nudge: { flexDirection: 'row', alignItems: 'center', gap: 12, borderRadius: 18, padding: 14, backgroundColor: 'rgba(195,164,111,0.14)', borderWidth: 1, borderColor: 'rgba(195,164,111,0.35)' },
  nudgeIcon: { width: 36, height: 36, borderRadius: 18, backgroundColor: gold, alignItems: 'center', justifyContent: 'center' },
  nudgeTitle: { fontSize: 15, fontWeight: '800', color: bf.ink },
  nudgeSub: { fontSize: 13, color: bf.muted, marginTop: 1 },
  tabs: { flexDirection: 'row', gap: 6, backgroundColor: '#fff', borderRadius: 999, borderWidth: 1, borderColor: bf.line, padding: 4 },
  tab: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, height: 38, borderRadius: 999 },
  tabOn: { backgroundColor: ink },
  tabText: { fontSize: 13.5, fontWeight: '700', color: bf.ink3, flexShrink: 1 },
  tabCount: { minWidth: 20, height: 20, borderRadius: 10, paddingHorizontal: 5, backgroundColor: bf.hover, alignItems: 'center', justifyContent: 'center' },
  tabCountText: { fontSize: 11.5, fontWeight: '800', color: bf.ink3, fontVariant: ['tabular-nums'] },
  sort: { flexDirection: 'row', alignItems: 'center', gap: 5, alignSelf: 'flex-end', marginBottom: -4 },
  sortText: { fontSize: 12.5, fontWeight: '700', color: bf.muted },
  empty: { alignItems: 'center', gap: 10, backgroundColor: '#fff', borderRadius: 20, borderWidth: 1, borderColor: bf.line, paddingVertical: 28, paddingHorizontal: 20 },
  emptyIcon: { width: 48, height: 48, borderRadius: 16, backgroundColor: 'rgba(195,164,111,0.16)', alignItems: 'center', justifyContent: 'center' },
  emptyTitle: { fontSize: 15, fontWeight: '700', color: bf.ink3 },
  emptyBtn: { backgroundColor: ink, borderRadius: 999, paddingHorizontal: 18, paddingVertical: 9, marginTop: 2 },
  emptyBtnText: { color: cream, fontSize: 14, fontWeight: '700' },
});
