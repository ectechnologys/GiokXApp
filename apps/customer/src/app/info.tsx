// Prices · Coverage · Policy · Reviews — what the company's website shows
// (web PublicSite pricing / coverage / policy / testimonials), opened from the
// four tiles on Home. Each tile opens its own page (/info?kind=…), titled
// for that section, with no switch to the others.
import { router, useLocalSearchParams } from 'expo-router';
import { BadgeCheck, CalendarX, ChevronDown, ChevronLeft, Clock, Crown, FileText, MapPin, MessageCircle, RotateCcw, ShieldCheck, Star } from 'lucide-react-native';
import { useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { HeroBackground } from '@/components/HeroBackground';
import { CoverageChecker } from '@/components/CoverageCheck';
import { PriceList } from '@/components/PriceList';
import { tenant } from '@/config/tenant';
import { fmtShortDate, useT } from '@/lib/i18n';
import { useDisplaySettings } from '@/lib/settings';
import { avgRating, useReviews, useSiteSections, type PolicyItem } from '@/lib/siteInfo';
import { accent, accentDeep, bf } from '@/lib/theme';

const ink = '#29292f';
const cream = '#f5f2ea';
const gold = '#e9cf9c';

export type InfoKind = 'prices' | 'coverage' | 'policy' | 'reviews';
const KINDS: { k: InfoKind; label: string }[] = [
  { k: 'prices', label: 'Price list' }, { k: 'coverage', label: 'Coverage' }, { k: 'policy', label: 'Policy' }, { k: 'reviews', label: 'Reviews' },
];

export default function Info() {
  const { t } = useT();
  const insets = useSafeAreaInsets();
  const { kind } = useLocalSearchParams<{ kind?: string }>();
  const [hold, setHold] = useState(false);
  const page = KINDS.find(x => x.k === kind) ?? KINDS[0];
  const tab = page.k;

  return (
    <View style={{ flex: 1, backgroundColor: bf.ground }}>
      <View style={[styles.head, { paddingTop: insets.top + 8 }]}>
        <Pressable onPress={() => router.back()} hitSlop={10} style={styles.back} accessibilityLabel={t('Back')}>
          <ChevronLeft size={24} color={bf.ink} strokeWidth={2.2} />
        </Pressable>
        <Text style={styles.headTitle}>{t(page.label)}</Text>
      </View>
      <KeyboardAwareScrollView bottomOffset={48} keyboardShouldPersistTaps="handled" scrollEnabled={!hold} contentContainerStyle={[styles.body, { paddingBottom: 32 + insets.bottom }]}>
        {tab === 'prices' && <Prices />}
        {tab === 'coverage' && <Coverage onTouching={setHold} />}
        {tab === 'policy' && <Policy />}
        {tab === 'reviews' && <Reviews />}
      </KeyboardAwareScrollView>
    </View>
  );
}

const Loading = () => <View style={{ paddingVertical: 40 }}><ActivityIndicator color={bf.muted} /></View>;
const Empty = ({ text }: { text: string }) => <Text style={styles.empty}>{text}</Text>;

// ─── Prices (web pricing section: from the services and their slot prices) ──
const Prices = () => <PriceList />;

// ─── Coverage (the sign-in sheet's area check: address, map, answer) ──────
function Coverage({ onTouching }: { onTouching: (on: boolean) => void }) {
  const { t } = useT();
  const s = useDisplaySettings();
  if (s.isLoading) return <Loading />;
  const zones = s.data?.coverage?.zones ?? [];
  const live = zones.filter(z => z.stage === 'active').length;
  const soon = zones.length - live;
  return (
    <>
      <View style={styles.hero}>
        <HeroBackground />
        <Text style={styles.heroKicker}>{t('COVERAGE')}</Text>
        <Text style={styles.heroTitle}>{t('Do we clean in your area?')}</Text>
        <Text style={styles.heroSub}>{t('Type your address, use your location, or tap the map to check in seconds.')}</Text>
        {zones.length > 0 && (
          <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
            <View style={styles.heroPill}>
              <MapPin size={14} color={ink} strokeWidth={2.4} />
              <Text style={styles.heroPillText}>{t('{n} areas served', { n: live })}</Text>
            </View>
            {soon > 0 && (
              <View style={[styles.heroPill, styles.heroPillGhost]}>
                <Text style={[styles.heroPillText, { color: gold }]}>{t('{n} coming soon', { n: soon })}</Text>
              </View>
            )}
          </View>
        )}
      </View>
      <CoverageChecker layout="page" onBook={() => router.push('/book')} bookLabel={t('Book now →')} onTouching={onTouching} />
    </>
  );
}

// ─── Policy (the website's policy section, plus the cancellation fee rule) ──
// Whole ringgit without ".00" (RM 50); cents only when there are some.
const rm = (n: number) => {
  const v = Math.round(Number(n || 0) * 100) / 100;
  return `RM ${v.toLocaleString('en-MY', { minimumFractionDigits: Number.isInteger(v) ? 0 : 2, maximumFractionDigits: 2 })}`;
};

/** An icon that fits the policy's title. */
function policyIcon(title: string) {
  const s = title.toLowerCase();
  if (/cancel|resched|取消|改期/.test(s)) return CalendarX;
  if (/refund|money|pay|退款|付款/.test(s)) return RotateCcw;
  if (/privacy|data|secur|隐私|资料/.test(s)) return ShieldCheck;
  if (/time|late|arriv|时间|迟/.test(s)) return Clock;
  return FileText;
}

function Policy() {
  const { t, lang } = useT();
  const q = useSiteSections();
  const fee = useDisplaySettings().data?.cancelFee;
  const [open, setOpen] = useState<number | null>(0);
  if (q.isLoading) return <Loading />;
  const sec = (q.data ?? []).find(s => s.type === 'policy' && s.visible !== false);
  const items = ((sec?.data?.items ?? []) as PolicyItem[]).filter(x => x?.title || x?.body);
  const hasFee = !!fee?.enabled && fee.amount > 0;
  if (!items.length && !hasFee) return <Empty text={t('No policies published yet.')} />;
  return (
    <>
      <View style={styles.hero}>
        <HeroBackground />
        <Text style={styles.heroKicker}>{t('OUR POLICIES')}</Text>
        <Text style={styles.heroTitle}>{t('Simple, fair and clear')}</Text>
        <Text style={styles.heroSub}>{t('What to expect when you book with {name}.', { name: tenant.name })}</Text>
      </View>

      {hasFee && fee && (
        <View style={styles.feeCard}>
          <View style={styles.feeTop}>
            <View style={styles.feeIcon}><Clock size={18} color={accentDeep} strokeWidth={2.3} /></View>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={styles.feeKicker}>{t('Cancellation fee')}</Text>
              <Text style={styles.feeText}>{t('If you cancel less than {h} hours before your booking', { h: fee.hours })}</Text>
            </View>
            <Text style={styles.feeAmt}>{rm(fee.amount)}</Text>
          </View>
          <View style={styles.feeRule}>
            <View style={styles.feeStep}>
              <View style={[styles.feeDot, { backgroundColor: bf.good }]} />
              <Text style={styles.feeStepText}>{t('{h}+ hours before: free', { h: fee.hours })}</Text>
            </View>
            <View style={styles.feeStep}>
              <View style={[styles.feeDot, { backgroundColor: '#d97706' }]} />
              <Text style={styles.feeStepText}>{t('Under {h} hours: {fee}', { h: fee.hours, fee: rm(fee.amount) })}</Text>
            </View>
          </View>
          {fee.waiveMember && (
            <View style={styles.feeMember}>
              <Crown size={13} color={ink} strokeWidth={2.4} />
              <Text style={styles.feeMemberText}>{t('Members always cancel free')}</Text>
            </View>
          )}
        </View>
      )}

      {items.map((it, i) => {
        const title = (lang === 'zh' && it.title_zh) || it.title;
        const body = (lang === 'zh' && it.body_zh) || it.body;
        const isOpen = open === i;
        const Icon = policyIcon(`${it.title ?? ''} ${it.title_zh ?? ''}`);
        return (
          <View key={i} style={[styles.polCard, isOpen && styles.polCardOpen]}>
            <Pressable onPress={() => setOpen(isOpen ? null : i)} style={styles.polHead}
              accessibilityRole="button" accessibilityState={{ expanded: isOpen }}>
              <View style={[styles.polIcon, isOpen && { backgroundColor: ink }]}>
                <Icon size={17} color={isOpen ? gold : accentDeep} strokeWidth={2.2} />
              </View>
              <Text style={styles.polTitle}>{title}</Text>
              <View style={[styles.chev, isOpen && { backgroundColor: 'rgba(195,164,111,0.18)' }]}>
                <ChevronDown size={16} color={isOpen ? accentDeep : bf.muted} strokeWidth={2.4} style={{ transform: [{ rotate: isOpen ? '180deg' : '0deg' }] }} />
              </View>
            </Pressable>
            {isOpen && !!body && <Text style={styles.polBody}>{body}</Text>}
          </View>
        );
      })}

      <Text style={styles.foot}>{t('Questions about a policy? Message us in chat any time.')}</Text>
    </>
  );
}

// ─── Reviews (approved reviews, as on the website) ──────────────────────────
const STAR = '#e0a526';
function Stars({ n, size = 15, empty = '#e6dfcf' }: { n: number; size?: number; empty?: string }) {
  return (
    <View style={{ flexDirection: 'row', gap: 2 }}>
      {[1, 2, 3, 4, 5].map(i => {
        const on = i <= Math.round(n);
        return <Star key={i} size={size} color={on ? STAR : empty} fill={on ? STAR : 'transparent'} strokeWidth={1.8} />;
      })}
    </View>
  );
}

const initials = (name: string) =>
  name.trim().split(/\s+/).slice(0, 2).map(w => w[0]?.toUpperCase() ?? '').join('') || '?';

function Reviews() {
  const { t } = useT();
  const q = useReviews();
  if (q.isLoading) return <Loading />;
  const rs = q.data ?? [];
  if (!rs.length) return <Empty text={t('No reviews yet.')} />;
  const avg = avgRating(rs) ?? 0;
  const count = (n: number) => rs.filter(r => Math.round(Number(r.rating)) === n).length;
  const verified = rs.filter(r => r.verified).length;
  return (
    <>
      <View style={styles.hero}>
        <HeroBackground />
        <Text style={styles.heroKicker}>{t('CUSTOMER REVIEWS')}</Text>
        <View style={styles.scoreRow}>
          <View style={{ gap: 6 }}>
            <Text style={styles.scoreNum}>{avg.toFixed(1)}</Text>
            <Stars n={avg} size={16} empty="rgba(245,242,234,0.25)" />
            <Text style={styles.scoreSub}>{t('{n} reviews', { n: rs.length })}</Text>
          </View>
          <View style={styles.bars}>
            {[5, 4, 3, 2, 1].map(n => {
              const c = count(n);
              return (
                <View key={n} style={styles.barRow}>
                  <Text style={styles.barLabel}>{n}</Text>
                  <Star size={10} color={gold} fill={gold} strokeWidth={1.8} />
                  <View style={styles.barTrack}><View style={[styles.barFill, { width: `${(c / rs.length) * 100}%` }]} /></View>
                  <Text style={styles.barCount}>{c}</Text>
                </View>
              );
            })}
          </View>
        </View>
        {verified > 0 && (
          <View style={styles.heroPill}>
            <BadgeCheck size={14} color={ink} strokeWidth={2.4} />
            <Text style={styles.heroPillText}>{t('{n} from verified bookings', { n: verified })}</Text>
          </View>
        )}
      </View>

      {rs.map((r, i) => {
        const who = r.customer_name || t('Customer');
        return (
          <View key={i} style={styles.review}>
            <View style={styles.revHead}>
              <View style={styles.avatar}><Text style={styles.avatarText}>{initials(who)}</Text></View>
              <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                <View style={styles.meta}>
                  <Text style={styles.revName} numberOfLines={1}>{who}</Text>
                  {r.verified && <BadgeCheck size={15} color={bf.good} strokeWidth={2.3} accessibilityLabel={t('Verified')} />}
                </View>
                <Text style={styles.rowSub} numberOfLines={1}>
                  {[r.service_name, fmtShortDate(r.created_at)].filter(Boolean).join(' · ')}
                </Text>
              </View>
            </View>
            <Stars n={r.rating} size={16} />
            {!!r.review_text && <Text style={styles.revText}>{r.review_text}</Text>}
            {!!r.reply_text && (
              <View style={styles.reply}>
                <View style={styles.replyHead}>
                  <MessageCircle size={13} color={accentDeep} strokeWidth={2.4} />
                  <Text style={styles.replyWho}>{t('Reply from {name}', { name: tenant.name })}</Text>
                </View>
                <Text style={styles.replyText}>{r.reply_text}</Text>
              </View>
            )}
          </View>
        );
      })}
    </>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12, paddingBottom: 8, backgroundColor: bf.ground },
  back: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
  headTitle: { fontSize: 18, fontWeight: '700', color: bf.ink },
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
  legend: { flexDirection: 'row', gap: 16 },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  sw: { width: 14, height: 14, borderRadius: 4 },
  dot: { width: 11, height: 11, borderRadius: 6, borderWidth: 1.5, borderColor: '#fff' },
  soonTag: { fontSize: 10, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 0.4, color: '#d97706', backgroundColor: '#fffbeb', borderRadius: 999, paddingHorizontal: 6, paddingVertical: 1, overflow: 'hidden' },
  secTitle: { fontSize: 16, fontWeight: '800', color: bf.ink, marginTop: 4 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 5, backgroundColor: '#fff', borderWidth: 1, borderColor: bf.line, borderRadius: 999, paddingHorizontal: 11, paddingVertical: 7 },
  chipSoon: { borderStyle: 'dashed', backgroundColor: 'transparent' },
  chipText: { fontSize: 14, fontWeight: '600', color: bf.ink2 },
  note: { fontSize: 13, color: bf.muted },
  hero: { backgroundColor: ink, borderRadius: 22, padding: 18, gap: 6, overflow: 'hidden' },
  heroKicker: { color: gold, fontSize: 11.5, fontWeight: '800', letterSpacing: 1.4 },
  heroTitle: { color: cream, fontSize: 22, fontWeight: '800', letterSpacing: -0.3 },
  heroSub: { color: 'rgba(245,242,234,0.72)', fontSize: 13.5, lineHeight: 19 },
  heroPill: { flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start', backgroundColor: gold, paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999, marginTop: 6 },
  heroPillGhost: { backgroundColor: 'transparent', borderWidth: 1, borderColor: 'rgba(233,207,156,0.5)' },
  heroPillText: { color: ink, fontSize: 12.5, fontWeight: '800' },

  feeCard: { backgroundColor: '#fff', borderRadius: 20, borderWidth: 1, borderColor: bf.line, padding: 16, gap: 12 },
  feeTop: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  feeIcon: { width: 40, height: 40, borderRadius: 13, backgroundColor: 'rgba(195,164,111,0.16)', alignItems: 'center', justifyContent: 'center' },
  feeKicker: { fontSize: 15.5, fontWeight: '800', color: bf.ink },
  feeText: { fontSize: 13, color: bf.muted, lineHeight: 18, marginTop: 1 },
  feeAmt: { fontSize: 20, fontWeight: '800', color: bf.ink, fontVariant: ['tabular-nums'] },
  feeRule: { flexDirection: 'row', gap: 8 },
  feeStep: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 7, backgroundColor: bf.raised, borderRadius: 12, paddingHorizontal: 10, paddingVertical: 9 },
  feeDot: { width: 8, height: 8, borderRadius: 4 },
  feeStepText: { flex: 1, fontSize: 12.5, fontWeight: '600', color: bf.ink2 },
  feeMember: { flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start', backgroundColor: gold, paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999 },
  feeMemberText: { color: ink, fontSize: 12.5, fontWeight: '800' },

  polCard: { backgroundColor: '#fff', borderRadius: 18, borderWidth: 1, borderColor: bf.line, overflow: 'hidden' },
  polCardOpen: { borderColor: 'rgba(195,164,111,0.55)' },
  polHead: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14 },
  polIcon: { width: 36, height: 36, borderRadius: 12, backgroundColor: 'rgba(195,164,111,0.16)', alignItems: 'center', justifyContent: 'center' },
  polTitle: { flex: 1, fontSize: 15.5, fontWeight: '700', color: bf.ink },
  chev: { width: 28, height: 28, borderRadius: 14, backgroundColor: bf.raised, alignItems: 'center', justifyContent: 'center' },
  polBody: { fontSize: 14.5, color: bf.ink3, lineHeight: 22, paddingLeft: 62, paddingRight: 16, paddingBottom: 16, marginTop: -4 },
  foot: { fontSize: 12.5, color: bf.muted2, textAlign: 'center', paddingHorizontal: 10, marginTop: 2 },

  scoreRow: { flexDirection: 'row', alignItems: 'center', gap: 18, marginTop: 4 },
  scoreNum: { fontSize: 46, fontWeight: '800', color: cream, letterSpacing: -1.5, lineHeight: 50, fontVariant: ['tabular-nums'] },
  scoreSub: { color: 'rgba(245,242,234,0.72)', fontSize: 13 },
  bars: { flex: 1, gap: 5 },
  barRow: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  barLabel: { width: 9, color: 'rgba(245,242,234,0.8)', fontSize: 11.5, fontWeight: '700', textAlign: 'right' },
  barTrack: { flex: 1, height: 6, borderRadius: 3, backgroundColor: 'rgba(245,242,234,0.14)', overflow: 'hidden' },
  barFill: { height: 6, borderRadius: 3, backgroundColor: gold },
  barCount: { width: 18, color: 'rgba(245,242,234,0.6)', fontSize: 11.5, textAlign: 'right', fontVariant: ['tabular-nums'] },

  review: { backgroundColor: '#fff', borderRadius: 20, borderWidth: 1, borderColor: bf.line, padding: 16, gap: 10 },
  revHead: { flexDirection: 'row', alignItems: 'center', gap: 11 },
  avatar: { width: 40, height: 40, borderRadius: 20, backgroundColor: ink, alignItems: 'center', justifyContent: 'center' },
  avatarText: { color: gold, fontSize: 15, fontWeight: '800' },
  revText: { fontSize: 15.5, color: bf.ink, lineHeight: 22 },
  revName: { fontSize: 15, fontWeight: '700', color: bf.ink, flexShrink: 1 },
  reply: { backgroundColor: bf.raised, borderRadius: 14, borderLeftWidth: 3, borderLeftColor: accent, paddingHorizontal: 12, paddingVertical: 10, gap: 4 },
  replyHead: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  replyWho: { fontSize: 12.5, fontWeight: '700', color: accentDeep },
  replyText: { fontSize: 14, color: bf.ink3, lineHeight: 20 },
});
