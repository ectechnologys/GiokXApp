// Prices · Coverage · Policy · Reviews — what the company's website shows
// (web PublicSite pricing / coverage / policy / testimonials), opened from the
// four tiles on Home. One screen with a switch along the top.
import { useQuery } from '@tanstack/react-query';
import { router, useLocalSearchParams } from 'expo-router';
import { BadgeCheck, ChevronDown, ChevronLeft, ChevronRight, Clock, MapPin, Star } from 'lucide-react-native';
import { useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Polygon } from 'react-native-svg';

import { tenant } from '@/config/tenant';
import { fmtDuration, getServices, slotMinutes, type ServiceRow } from '@/lib/booking';
import { money } from '@/lib/format';
import { fmtShortDate, useT } from '@/lib/i18n';
import { useDisplaySettings, type CoverageZone } from '@/lib/settings';
import { avgRating, useReviews, useSiteSections, type PolicyItem } from '@/lib/siteInfo';
import { accent, accentDeep, accentSoft, bf } from '@/lib/theme';

export type InfoKind = 'prices' | 'coverage' | 'policy' | 'reviews';
const KINDS: { k: InfoKind; label: string }[] = [
  { k: 'prices', label: 'Prices' }, { k: 'coverage', label: 'Coverage' }, { k: 'policy', label: 'Policy' }, { k: 'reviews', label: 'Reviews' },
];

export default function Info() {
  const { t } = useT();
  const insets = useSafeAreaInsets();
  const { kind } = useLocalSearchParams<{ kind?: string }>();
  const [tab, setTab] = useState<InfoKind>(KINDS.some(x => x.k === kind) ? (kind as InfoKind) : 'prices');

  return (
    <View style={{ flex: 1, backgroundColor: bf.ground }}>
      <View style={[styles.head, { paddingTop: insets.top + 8 }]}>
        <Pressable onPress={() => router.back()} hitSlop={10} style={styles.back} accessibilityLabel={t('Back')}>
          <ChevronLeft size={24} color={bf.ink} strokeWidth={2.2} />
        </Pressable>
        <Text style={styles.headTitle}>{tenant.name}</Text>
      </View>
      <View style={styles.seg}>
        {KINDS.map(x => (
          <Pressable key={x.k} onPress={() => setTab(x.k)} style={[styles.segBtn, tab === x.k && styles.segOn]}>
            <Text style={[styles.segText, tab === x.k && styles.segTextOn]}>{t(x.label)}</Text>
          </Pressable>
        ))}
      </View>
      <ScrollView contentContainerStyle={[styles.body, { paddingBottom: 32 + insets.bottom }]}>
        {tab === 'prices' && <Prices />}
        {tab === 'coverage' && <Coverage />}
        {tab === 'policy' && <Policy />}
        {tab === 'reviews' && <Reviews />}
      </ScrollView>
    </View>
  );
}

const Loading = () => <View style={{ paddingVertical: 40 }}><ActivityIndicator color={bf.muted} /></View>;
const Empty = ({ text }: { text: string }) => <Text style={styles.empty}>{text}</Text>;

// ─── Prices (web pricing section: from the services and their slot prices) ──
function Prices() {
  const { t } = useT();
  const q = useQuery({ queryKey: ['services'], queryFn: getServices, staleTime: 5 * 60_000 });
  if (q.isLoading) return <Loading />;
  const rows = (q.data ?? []).map(s => {
    const slots = s.service_time_slots ?? [];
    const prices = slots.map(x => Number(x.price)).filter(n => n > 0);
    const members = slots.map(x => Number(x.member_price)).filter(n => n > 0);
    return { s, from: prices.length ? Math.min(...prices) : null, member: members.length ? Math.min(...members) : null };
  });
  if (!rows.length) return <Empty text={t('No services listed yet.')} />;
  return (
    <>
      <Text style={styles.lead}>{t('Tap a service to book it. Prices can change on peak days and are confirmed before you pay.')}</Text>
      <View style={styles.list}>
        {rows.map(({ s, from, member }, i) => (
          <Pressable key={s.id} onPress={() => router.push({ pathname: '/book', params: { service: s.id } })}
            style={({ pressed }) => [styles.priceRow, i > 0 && styles.rowLine, pressed && { backgroundColor: bf.hover }]}>
            <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
              <Text style={styles.rowTitle}>{s.name}</Text>
              <View style={styles.meta}><Clock size={13} color={bf.muted} /><Text style={styles.rowSub}>{fmtDuration(slotMinutes(s as ServiceRow))}</Text></View>
            </View>
            <View style={{ alignItems: 'flex-end', gap: 2 }}>
              <Text style={styles.price}>{from != null ? money(from) : '—'}</Text>
              {member != null && member < (from ?? Infinity) && (
                <Text style={styles.member}>{`${t('Members')} ${money(member)}`}</Text>
              )}
            </View>
            <ChevronRight size={17} color={bf.muted2} />
          </Pressable>
        ))}
      </View>
    </>
  );
}

// ─── Coverage (web CoverageMap: the zones, drawn from their outlines) ───────
function Coverage() {
  const { t } = useT();
  const s = useDisplaySettings();
  const zones = s.data?.coverage?.zones ?? [];
  const active = zones.filter(z => z.stage === 'active');
  const soon = zones.filter(z => z.stage === 'coming_soon');
  if (s.isLoading) return <Loading />;
  if (!zones.length) return <Empty text={t('Ask us whether we cover your area.')} />;
  return (
    <>
      <ZoneMap zones={zones} />
      <View style={styles.legend}>
        <View style={styles.legendItem}><View style={[styles.sw, { backgroundColor: accent }]} /><Text style={styles.rowSub}>{t('We clean here')}</Text></View>
        {soon.length > 0 && <View style={styles.legendItem}><View style={[styles.sw, styles.swSoon]} /><Text style={styles.rowSub}>{t('Coming soon')}</Text></View>}
      </View>
      <Text style={styles.secTitle}>{`${t('Areas we serve')} · ${active.length}`}</Text>
      <View style={styles.chips}>
        {active.map(z => (
          <View key={z.id} style={styles.chip}><MapPin size={13} color={accentDeep} /><Text style={styles.chipText}>{z.name.trim()}</Text></View>
        ))}
      </View>
      {soon.length > 0 && (
        <>
          <Text style={styles.secTitle}>{t('Coming soon')}</Text>
          <View style={styles.chips}>
            {soon.map(z => <View key={z.id} style={[styles.chip, styles.chipSoon]}><Text style={[styles.chipText, { color: bf.muted }]}>{z.name.trim()}</Text></View>)}
          </View>
        </>
      )}
      <Text style={styles.note}>{t('When you book, we check your address against these areas.')}</Text>
    </>
  );
}

/** The zones' outlines on a plain ground, fitted to the box (no map tiles). */
function ZoneMap({ zones }: { zones: CoverageZone[] }) {
  const W = 340; const H = 260; const pad = 14;
  const shapes = useMemo(() => {
    const pts = zones.flatMap(z => z.path ?? []);
    if (!pts.length) return [];
    const lats = pts.map(p => p.lat); const lngs = pts.map(p => p.lng);
    const minLat = Math.min(...lats); const maxLat = Math.max(...lats);
    const minLng = Math.min(...lngs); const maxLng = Math.max(...lngs);
    // Longitude shrinks with latitude; keep the shapes' true proportions.
    const kx = Math.cos(((minLat + maxLat) / 2) * Math.PI / 180);
    const spanX = (maxLng - minLng) * kx || 1e-6; const spanY = maxLat - minLat || 1e-6;
    const scale = Math.min((W - pad * 2) / spanX, (H - pad * 2) / spanY);
    const ox = (W - spanX * scale) / 2; const oy = (H - spanY * scale) / 2;
    return zones.map(z => ({
      id: z.id, soon: z.stage === 'coming_soon',
      points: (z.path ?? []).map(p => `${(ox + (p.lng - minLng) * kx * scale).toFixed(1)},${(oy + (maxLat - p.lat) * scale).toFixed(1)}`).join(' '),
    }));
  }, [zones]);
  return (
    <View style={styles.mapBox}>
      <Svg width="100%" height={H} viewBox={`0 0 ${W} ${H}`}>
        {shapes.map(s => (
          <Polygon key={s.id} points={s.points}
            fill={s.soon ? 'rgba(117,114,106,0.08)' : accentSoft}
            stroke={s.soon ? bf.muted2 : accent} strokeWidth={1.6} strokeDasharray={s.soon ? '5,4' : undefined} strokeLinejoin="round" />
        ))}
      </Svg>
    </View>
  );
}

// ─── Policy (the website's policy section, plus the cancellation fee rule) ──
function Policy() {
  const { t, lang } = useT();
  const q = useSiteSections();
  const fee = useDisplaySettings().data?.cancelFee;
  const [open, setOpen] = useState<number | null>(0);
  if (q.isLoading) return <Loading />;
  const sec = (q.data ?? []).find(s => s.type === 'policy' && s.visible !== false);
  const items = ((sec?.data?.items ?? []) as PolicyItem[]).filter(x => x?.title || x?.body);
  const feeLine = fee?.enabled && fee.amount > 0
    ? t('Cancelling less than {h} hours before your booking costs {fee}.', { h: fee.hours, fee: money(fee.amount) })
      + (fee.waiveMember ? ` ${t('Members cancel free.')}` : '')
    : null;
  if (!items.length && !feeLine) return <Empty text={t('No policies published yet.')} />;
  return (
    <>
      {feeLine && (
        <View style={styles.feeBox}><Text style={styles.feeTitle}>{t('Cancellation fee')}</Text><Text style={styles.feeText}>{feeLine}</Text></View>
      )}
      <View style={styles.list}>
        {items.map((it, i) => {
          const title = (lang === 'zh' && it.title_zh) || it.title;
          const body = (lang === 'zh' && it.body_zh) || it.body;
          const isOpen = open === i;
          return (
            <View key={i} style={i > 0 && styles.rowLine}>
              <Pressable onPress={() => setOpen(isOpen ? null : i)} style={styles.polHead}>
                <Text style={[styles.rowTitle, { flex: 1 }]}>{title}</Text>
                <ChevronDown size={18} color={bf.muted} style={{ transform: [{ rotate: isOpen ? '180deg' : '0deg' }] }} />
              </Pressable>
              {isOpen && <Text style={styles.polBody}>{body}</Text>}
            </View>
          );
        })}
      </View>
    </>
  );
}

// ─── Reviews (approved reviews, as on the website) ──────────────────────────
function Stars({ n, size = 15 }: { n: number; size?: number }) {
  return (
    <View style={{ flexDirection: 'row', gap: 2 }}>
      {[1, 2, 3, 4, 5].map(i => <Star key={i} size={size} color="#e0a526" fill={i <= Math.round(n) ? '#e0a526' : 'transparent'} strokeWidth={1.8} />)}
    </View>
  );
}

function Reviews() {
  const { t } = useT();
  const q = useReviews();
  if (q.isLoading) return <Loading />;
  const rs = q.data ?? [];
  if (!rs.length) return <Empty text={t('No reviews yet.')} />;
  const avg = avgRating(rs) ?? 0;
  return (
    <>
      <View style={styles.score}>
        <Text style={styles.scoreNum}>{avg.toFixed(1)}</Text>
        <View style={{ gap: 4 }}>
          <Stars n={avg} size={18} />
          <Text style={styles.rowSub}>{t('{n} reviews from customers', { n: rs.length })}</Text>
        </View>
      </View>
      {rs.map((r, i) => (
        <View key={i} style={styles.review}>
          <View style={styles.revHead}>
            <Stars n={r.rating} />
            <Text style={styles.rowSub}>{fmtShortDate(r.created_at)}</Text>
          </View>
          {!!r.review_text && <Text style={styles.revText}>{r.review_text}</Text>}
          <View style={styles.meta}>
            <Text style={styles.revName}>{r.customer_name || t('Customer')}</Text>
            {r.verified && <><BadgeCheck size={14} color={bf.good} /><Text style={[styles.rowSub, { color: bf.good }]}>{t('Verified')}</Text></>}
            {!!r.service_name && <Text style={styles.rowSub} numberOfLines={1}>{`· ${r.service_name}`}</Text>}
          </View>
          {!!r.reply_text && (
            <View style={styles.reply}><Text style={styles.replyWho}>{t('Reply from {name}', { name: tenant.name })}</Text><Text style={styles.replyText}>{r.reply_text}</Text></View>
          )}
        </View>
      ))}
    </>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12, paddingBottom: 8, backgroundColor: bf.ground },
  back: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
  headTitle: { fontSize: 18, fontWeight: '700', color: bf.ink },
  seg: { flexDirection: 'row', marginHorizontal: 16, marginBottom: 6, backgroundColor: '#ece8dd', borderRadius: 12, padding: 3 },
  segBtn: { flex: 1, paddingVertical: 9, borderRadius: 9, alignItems: 'center' },
  segOn: { backgroundColor: '#fff', boxShadow: '0 1px 3px rgba(20,20,15,0.12)' },
  segText: { fontSize: 14, fontWeight: '600', color: bf.muted },
  segTextOn: { color: bf.ink },
  body: { padding: 16, gap: 14 },
  lead: { fontSize: 14, color: bf.muted, lineHeight: 20 },
  empty: { textAlign: 'center', color: bf.muted, fontSize: 15, paddingVertical: 40 },
  list: { backgroundColor: '#fff', borderRadius: 18, borderWidth: 1, borderColor: bf.line, overflow: 'hidden' },
  rowLine: { borderTopWidth: 1, borderTopColor: bf.line },
  priceRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 14, paddingVertical: 13 },
  rowTitle: { fontSize: 15.5, fontWeight: '700', color: bf.ink },
  rowSub: { fontSize: 13, color: bf.muted },
  meta: { flexDirection: 'row', alignItems: 'center', gap: 5, flexWrap: 'wrap' },
  price: { fontSize: 15.5, fontWeight: '800', color: bf.ink, fontVariant: ['tabular-nums'] },
  member: { fontSize: 12.5, fontWeight: '700', color: accentDeep, fontVariant: ['tabular-nums'] },
  mapBox: { backgroundColor: '#fff', borderRadius: 18, borderWidth: 1, borderColor: bf.line, padding: 8 },
  legend: { flexDirection: 'row', gap: 16 },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  sw: { width: 14, height: 14, borderRadius: 4 },
  swSoon: { borderWidth: 1.5, borderColor: bf.muted2, borderStyle: 'dashed' },
  secTitle: { fontSize: 16, fontWeight: '800', color: bf.ink, marginTop: 4 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 5, backgroundColor: '#fff', borderWidth: 1, borderColor: bf.line, borderRadius: 999, paddingHorizontal: 11, paddingVertical: 7 },
  chipSoon: { borderStyle: 'dashed', backgroundColor: 'transparent' },
  chipText: { fontSize: 14, fontWeight: '600', color: bf.ink2 },
  note: { fontSize: 13, color: bf.muted },
  feeBox: { backgroundColor: '#f6ecd6', borderRadius: 16, borderWidth: 1, borderColor: '#e8d6ae', padding: 14, gap: 4 },
  feeTitle: { fontSize: 15, fontWeight: '800', color: '#5a4520' },
  feeText: { fontSize: 14, color: '#5a4520', lineHeight: 20 },
  polHead: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 14, paddingVertical: 14 },
  polBody: { fontSize: 14.5, color: bf.ink3, lineHeight: 21, paddingHorizontal: 14, paddingBottom: 14, marginTop: -4 },
  score: { flexDirection: 'row', alignItems: 'center', gap: 14, backgroundColor: '#fff', borderRadius: 18, borderWidth: 1, borderColor: bf.line, padding: 16 },
  scoreNum: { fontSize: 40, fontWeight: '800', color: bf.ink, letterSpacing: -1, fontVariant: ['tabular-nums'] },
  review: { backgroundColor: '#fff', borderRadius: 18, borderWidth: 1, borderColor: bf.line, padding: 14, gap: 8 },
  revHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  revText: { fontSize: 15, color: bf.ink2, lineHeight: 21 },
  revName: { fontSize: 13.5, fontWeight: '700', color: bf.ink },
  reply: { backgroundColor: bf.raised, borderRadius: 12, padding: 10, gap: 3 },
  replyWho: { fontSize: 12.5, fontWeight: '700', color: accentDeep },
  replyText: { fontSize: 14, color: bf.ink3, lineHeight: 19 },
});
