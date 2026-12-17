// Home (design B, "your next visit first"): the job happening now or the next
// one up, with its live progress and the crew's chat; then Price list,
// Coverage, Policy and Reviews; "Book again" with the last service; credits
// and membership.
import { useQuery } from '@tanstack/react-query';
import { router } from 'expo-router';
import {
  Camera, ChevronRight, Coins, Crown, FileText, MapPin, MapPinned, RotateCcw, ShieldCheck, Star, Tag, Truck, Users,
} from 'lucide-react-native';
import * as SecureStore from 'expo-secure-store';
import { useEffect, useMemo, useState, type ComponentType } from 'react';
import { ActivityIndicator, Alert, Animated, Easing, Pressable, RefreshControl, StyleSheet, Text, TextInput, View } from 'react-native';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { GOLD_TEXT, goldGlass } from '@/components/GoldFill';
import { HeroBackground } from '@/components/HeroBackground';
import { AvatarFill } from '@/components/ProfilePhoto';
import { CrewModal } from '@/components/booking/Crew';
import { MembershipSheet } from '@/components/credits/MembershipSheet';
import { ReloadSheet, type ReloadResult } from '@/components/credits/ReloadSheet';
import { Notice } from '@/components/ui';
import type { CustomerBooking } from '@/lib/api';
import { getServices, type ServiceRow } from '@/lib/booking';
import { isImageUrl, myReviews, pickPhoto, submitReview, uploadBookingPhoto, vanEta, type VanEta } from '@/lib/extras';
import { fmtTime, todayIso } from '@/lib/format';
import { fmtBookingDate, fmtShortDate, useT } from '@/lib/i18n';
import { queryClient, useBookings, useCoins, useProfile, useAvatar } from '@/lib/queries';
import { useSession } from '@/lib/session';
import { useDisplaySettings } from '@/lib/settings';
import { avgRating, useReviews } from '@/lib/siteInfo';
import { useAppAds, type AppAd } from '@/lib/appAds';
import { AdCards } from '@/components/home/AdCards';
import { CrewChatButton } from '@/components/home/CrewChatButton';
import { AdDetail } from '@/components/home/AdDetail';
import { accent, accentDeep, bf } from '@/lib/theme';
import { openLight } from '@/lib/payReturn';

const ink = '#29292f';
const cream = '#f5f2ea';
const live = '#4cc28c';

type Icon = ComponentType<{ size?: number; color?: string; strokeWidth?: number }>;

const minutes = (t: string | null | undefined) => {
  const [h, m] = String(t ?? '').split(':').map(Number);
  return Number.isFinite(h) ? h * 60 + (m || 0) : null;
};
const clock = (iso: string | null | undefined, f: '12h' | '24h') => {
  if (!iso) return '';
  const d = new Date(iso);
  return fmtTime(`${d.getHours()}:${d.getMinutes()}`, f);
};

/** The job to lead with: one under way, else the crew is there, else one
 *  finished today, else the next one. A past day's job the crew never marked finished isn't "under way":
 *  it only counts if it's today's or started in the last 12 hours (a job
 *  running past midnight). With nothing current or ahead: null, the
 *  "No visit booked" card. */
function pickFeatured(all: CustomerBooking[], today: string, now: number) {
  const open = all.filter(b => b.status !== 'cancelled' && b.status !== 'completed' && !b.team_completed_at);
  const current = (b: CustomerBooking, at: string | null | undefined) =>
    !!at && (b.booking_date >= today || now - Date.parse(at) < 12 * 3_600_000);
  const going = open.find(b => current(b, b.team_started_at)) ?? open.find(b => current(b, b.team_arrived_at));
  if (going) return going;
  // Finished today: its card stays, ticked, for the rest of the day (2026-12-17).
  const day = (iso: string) => { const d = new Date(iso); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  const done = all
    .filter(b => b.status !== 'cancelled' && b.team_completed_at && day(b.team_completed_at) === today)
    .sort((a, b) => Date.parse(b.team_completed_at!) - Date.parse(a.team_completed_at!))[0];
  if (done) return done;
  return open
    .filter(b => b.booking_date >= today)
    .sort((a, b) => (a.booking_date + a.start_time).localeCompare(b.booking_date + b.start_time))[0] ?? null;
}

export default function Home() {
  const { t, name: sName } = useT();
  const insets = useSafeAreaInsets();
  const { session } = useSession();
  const bookings = useBookings();
  const profileQ = useProfile();
  const coinsQ = useCoins();
  const svcQ = useQuery({ queryKey: ['services'], queryFn: getServices, staleTime: 5 * 60_000 });
  const timeFormat = useDisplaySettings().data?.timeFormat ?? '12h';
  const today = todayIso();

  // The progress bar moves while the job is on.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const id = setInterval(() => setNow(Date.now()), 30_000); return () => clearInterval(id); }, []);

  const all = useMemo(() => bookings.data ?? [], [bookings.data]);
  const job = pickFeatured(all, today, now);
  const services = svcQ.data ?? [];
  const last = all
    .filter(b => b.status !== 'cancelled' && (b.team_completed_at || b.booking_date < today))
    .sort((a, b) => (b.booking_date + b.start_time).localeCompare(a.booking_date + a.start_time))[0];
  const lastService = last ? services.find(s => s.name === last.service_name) : undefined;

  const cust = profileQ.data?.customer;
  const photo = useAvatar().data ?? null;
  const firstName = (cust?.name ?? session?.customer.name ?? '').split(' ')[0];
  const hour = new Date(now).getHours();
  const greeting = hour < 12 ? t('Good morning') : hour < 18 ? t('Good afternoon') : t('Good evening');
  const coins = coinsQ.data;
  const [reload, setReload] = useState(false);
  const [membership, setMembership] = useState<'signup' | 'extend' | null>(null);
  const [msg, setMsg] = useState<ReloadResult | null>(null);
  const memberDays = cust?.member_expires
    ? Math.ceil((Date.parse(`${cust.member_expires.slice(0, 10)}T23:59:59`) - now) / 86_400_000) : null;
  const isMember = !!cust?.is_member && (memberDays == null || memberDays >= 0);

  const zones = useDisplaySettings().data?.coverage?.zones ?? [];
  const reviews = useReviews().data ?? [];
  const avg = avgRating(reviews);
  const tiles: { kind: string; label: string; icon: Icon; badge?: string }[] = [
    { kind: 'prices', label: t('Price list'), icon: Tag },
    { kind: 'coverage', label: t('Coverage'), icon: MapPinned, badge: zones.length ? String(zones.filter(z => z.stage === 'active').length) : undefined },
    { kind: 'policy', label: t('Policy'), icon: ShieldCheck },
    { kind: 'reviews', label: t('Reviews'), icon: Star, badge: avg ? `${avg.toFixed(1)}★` : undefined },
  ];

  const refresh = () => { void bookings.refetch(); void profileQ.refetch(); void coinsQ.refetch(); void svcQ.refetch(); };
  // Credits tile → the Reload sheet; Membership tile → Sign up / Extend sheet.
  // When the business has those turned off (or a lifetime member), open the page instead.
  const openReload = () => { setMsg(null); if (coins?.reload?.enabled) setReload(true); else router.navigate('/credits'); };
  const openMembership = () => {
    setMsg(null);
    if (!coins?.membership?.enabled || (isMember && memberDays == null)) { router.navigate('/account'); return; }
    setMembership(isMember ? 'extend' : 'signup');
  };
  const book = (s?: ServiceRow) => router.push(s ? { pathname: '/book', params: { service: s.id } } : '/book');
  // Settings → App ads: up to two photo cards under Credits and Membership.
  const ads = useAppAds().data ?? [];
  // Tapping a card opens its details page; the page's button runs the action.
  const [adOpen, setAdOpen] = useState<AppAd | null>(null);
  const openAd = (ad: AppAd) => {
    setAdOpen(null);
    // Reload / Membership are pop-ups of their own: open them once the
    // details page has slid away, or Android can drop the second one.
    if (ad.action === 'reload' || ad.action === 'membership') {
      setTimeout(() => (ad.action === 'reload' ? openReload() : openMembership()), 350);
      return;
    }
    if (ad.action === 'book') router.push(ad.service_id ? { pathname: '/book', params: { service: ad.service_id } } : '/book');
    else if (ad.action === 'link' && ad.url) void openLight(/^https?:\/\//i.test(ad.url) ? ad.url : `https://${ad.url}`);
  };

  return (
    <View style={{ flex: 1, backgroundColor: bf.ground }}>
      {/* Typing a review on the finished job's card: it scrolls up so the
          comment and Submit review sit just above the keyboard. */}
      <KeyboardAwareScrollView bottomOffset={REVIEW_SUBMIT_ROOM} keyboardShouldPersistTaps="handled" contentContainerStyle={[styles.page, { paddingTop: insets.top + 16 }]}
        refreshControl={<RefreshControl refreshing={false} onRefresh={refresh} colors={[accent]} />}>
        <View style={styles.head}>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={styles.hello}>{firstName ? `${greeting}, ${firstName}` : greeting}</Text>
            <Text style={styles.title}>{t('Your home, today')}</Text>
          </View>
          <Pressable onPress={() => router.navigate('/account')} accessibilityLabel={t('My account')}>
            <AvatarFill url={photo} style={styles.avatar}
              fallback={<Text style={styles.avatarText}>{(firstName.charAt(0) || '?').toUpperCase()}</Text>} />
          </Pressable>
        </View>

        {job && session ? <JobCard b={job} now={now} today={today} timeFormat={timeFormat} token={session.token}
            onBookAgain={() => book(services.find(x => x.name === job.service_name))} /> : <EmptyCard onBook={() => book()} />}

        <View style={{ gap: 12 }}>
          <Text style={styles.secTitle}>{t('Good to know')}</Text>
          <View style={styles.grid}>
            {tiles.map(x => (
              <Pressable key={x.kind} onPress={() => router.push({ pathname: '/info', params: { kind: x.kind } })}
                style={({ pressed }) => [styles.svc, pressed && { opacity: 0.7 }]}>
                <View style={styles.tile}>
                  <x.icon size={25} color={accentDeep} strokeWidth={1.9} />
                  {x.badge ? <View style={styles.tileBadge}><Text style={styles.tileBadgeText}>{x.badge}</Text></View> : null}
                </View>
                <Text style={styles.svcText} numberOfLines={2}>{x.label}</Text>
              </Pressable>
            ))}
          </View>
        </View>

        {last && (
          <Pressable onPress={() => book(lastService)} style={({ pressed }) => [styles.row, pressed && { opacity: 0.85 }]}>
            <View style={styles.rowIcon}><RotateCcw size={21} color={accentDeep} strokeWidth={2} /></View>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={styles.rowTitle}>{t('Book again')}</Text>
              <Text style={styles.rowSub} numberOfLines={1}>
                {`${sName(last.service_name)} · ${fmtTime(last.start_time, timeFormat)} · ${t('last on {date}', { date: fmtShortDate(last.booking_date) })}`}
              </Text>
            </View>
            <ChevronRight size={18} color={bf.muted} />
          </Pressable>
        )}

        {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}
        <View style={styles.pair}>
          {coins?.enabled && (
            <Pressable onPress={openReload} style={({ pressed }) => [styles.small, pressed && { opacity: 0.85 }]}>
              <View style={styles.smallHead}><Coins size={15} color={accentDeep} /><Text style={styles.smallKey} numberOfLines={1}>{coins.points_name || t('Credits')}</Text></View>
              <Text style={styles.smallVal}>{Number(coins.balance || 0).toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</Text>
              <Text style={styles.smallAct}>{`+ ${t('Reload')}`}</Text>
            </Pressable>
          )}
          <Pressable onPress={openMembership} style={({ pressed }) => [styles.small, styles.member, pressed && { opacity: 0.85 }]}>
            <View style={styles.smallHead}><Crown size={15} color="#6b5226" /><Text style={[styles.smallKey, { color: '#6b5226' }]}>{t('Membership')}</Text></View>
            {isMember ? (
              <>
                <Text style={styles.smallVal}>{cust?.member_expires ? t('Until {date}', { date: fmtShortDate(cust.member_expires) }) : t('Lifetime')}</Text>
                <Text style={[styles.smallAct, { color: '#6b5226' }]}>
                  {memberDays != null ? `${t('{n} days left', { n: memberDays })} · ${t('Extend')}` : t('Member')}
                </Text>
              </>
            ) : (
              <>
                <Text style={styles.smallVal}>{t('Not a member')}</Text>
                <Text style={[styles.smallAct, { color: '#6b5226' }]}>{t('See benefits')}</Text>
              </>
            )}
          </Pressable>
        </View>
        <AdCards ads={ads} onPress={setAdOpen} />
      </KeyboardAwareScrollView>
      <AdDetail ad={adOpen} onClose={() => setAdOpen(null)} onAction={openAd} />
      {reload && coins?.reload && (
        <ReloadSheet cfg={coins.reload} pointsName={coins.points_name} balance={coins.balance} onClose={() => setReload(false)} onResult={setMsg} />
      )}
      {membership && coins?.membership && (
        <MembershipSheet mode={membership} cfg={coins.membership}
          currentStart={cust?.member_start ?? null} currentExpires={cust?.member_expires ?? null}
          onClose={() => setMembership(null)} onResult={setMsg} />
      )}
    </View>
  );
}

const MAX_PHOTOS = 5; // as the Appointments card

// The furthest the van has been from the home on each booking this session:
// the server gives only what's left (road km and minutes), so the line's
// start is where we first saw it.
// Kept on the phone too, so closing and reopening the app mid-trip doesn't
// send the van back to the start of the line.
const vanStart = new Map<string, number>();
const startKey = (id: string) => `van_start_${id.replace(/[^A-Za-z0-9]/g, '')}`;
const loadStart = (id: string) => {
  if (vanStart.has(id)) return;
  vanStart.set(id, 0);
  SecureStore.getItemAsync(startKey(id)).then(v => {
    const n = Number(v);
    if (n > (vanStart.get(id) ?? 0)) vanStart.set(id, n);
  }).catch(() => {});
};
const saveStart = (id: string, km: number) => {
  if (km <= (vanStart.get(id) ?? 0)) return;
  vanStart.set(id, km);
  SecureStore.setItemAsync(startKey(id), String(km)).catch(() => {});
};
const sendVan = (vans: VanEta[] | undefined) => vans?.find(v => v.leg !== 'pickup' && v.km != null && v.min != null);

/** "Crew arrives at 10:02 AM": the van's road distance and drive time left
 *  (gps-tracker customer_eta, as the Appointments card's van line), with a
 *  line from where it was to the home. Shown until the crew arrives; until
 *  the van is on the way it stays empty (dashes, van at the start). */
function VanArrival({ b, token, timeFormat }: { b: CustomerBooking; token: string; timeFormat: '12h' | '24h' }) {
  const { t } = useT();
  // Follows the DRIVER bringing the crew, not the team: the line stays while
  // that van is on the way, even if the team has already tapped Arrived, and
  // goes when the driver taps Arrived (the server stops reporting the van).
  // Before the van sets off it shows blank, until the team arrives.
  const open = b.status !== 'cancelled' && !b.team_completed_at;
  // Only the van bringing the crew (send); the pick-up run afterwards isn't shown.
  const sender = (b.assignees ?? []).find(a => a.role.startsWith('Driver') && !a.role.includes('Pickup'));
  const on = open && b.booking_date === todayIso() && !!sender;
  // Same key and shape as the Appointments card, so the two share one fetch.
  const q = useQuery({
    queryKey: ['van-eta', b.id],
    queryFn: async () => ({ vans: await vanEta(token, b.id), now: Date.now() }),
    enabled: on,
    // Every 5 s once the van is on the way (as the Fleet Map), 30 s before.
    // The server re-works the road route every 20–60 s, so km and minutes
    // step at that pace. Stops while the app is in the background.
    refetchInterval: query => (sendVan(query.state.data?.vans) ? 5_000 : 30_000),
  });
  useEffect(() => { if (on) loadStart(b.id); }, [on, b.id]);
  const [slide] = useState(() => new Animated.Value(0));
  const found = on ? sendVan(q.data?.vans) : undefined;
  const van = found && found.km != null && found.min != null ? { ...found, km: found.km, min: found.min } : null;
  // Seen on the way earlier (this run or a saved start distance) and no longer
  // reported = the driver has arrived.
  const wasOnWay = found ? true : (vanStart.get(b.id) ?? 0) > 0;
  const show = open && (!!van || (!wasOnWay && !b.team_arrived_at));

  let done = 0, arrive = '—', sub = '— km · — min';
  if (van) {
    saveStart(b.id, van.km);
    const start = vanStart.get(b.id) ?? van.km;
    done = start > 0 ? Math.min(1, Math.max(0, 1 - van.km / start)) : 0;
    // From when we asked, not the GPS fix time: a parked van's fix can be old,
    // which would put the arrival in the past.
    // When we last asked + minutes left (the server re-works the route
    // every 10 s, so the minutes are never more than a few seconds old).
    arrive = clock(new Date(q.data!.now + van.min * 60_000).toISOString(), timeFormat);
    const dist = van.km < 1 ? `${Math.round(van.km * 1000)} m` : `${van.km.toFixed(1)} km`;
    const left = van.min < 60 ? `${van.min} min` : `${Math.floor(van.min / 60)} h ${van.min % 60} min`;
    sub = `${dist} · ${left}`;
  }

  // Glide the van to its new place rather than jumping.
  useEffect(() => {
    Animated.timing(slide, { toValue: done, duration: 900, easing: Easing.out(Easing.cubic), useNativeDriver: false }).start();
  }, [slide, done]);

  if (!show) return null;

  return (
    <View style={[styles.eta, !van && styles.etaIdle]} accessible accessibilityLabel={`${t('Crew arrives at')} ${arrive}. ${sub}`}>
      <View style={styles.etaRow}>
        <Text style={styles.etaHead} numberOfLines={1}>{t('Crew arrives at')} <Text style={{ color: van ? live : 'rgba(245,242,234,0.5)' }}>{arrive}</Text></Text>
        <Text style={styles.etaSub} numberOfLines={1}>{sub}</Text>
      </View>
      <View style={styles.track}>
        <View style={styles.trackLine} />
        <Animated.View style={[styles.trackDone, { width: slide.interpolate({ inputRange: [0, 1], outputRange: ['0%', '100%'] }) }]} />
        <Animated.View style={[styles.trackVan, { left: slide.interpolate({ inputRange: [0, 1], outputRange: ['0%', '100%'] }) }, !van && { opacity: 0.55 }]}>
          <Truck size={12} color={ink} strokeWidth={2.4} />
        </Animated.View>
        <View style={styles.trackPin}><MapPin size={16} color="#fff" fill="#ea4335" strokeWidth={1.6} /></View>
      </View>
    </View>
  );
}

/** The payment pill under the booking number, in colours that read on the
 *  dark card (the Appointments badges are made for a white one). */
function PayPill({ b }: { b: CustomerBooking }) {
  const { t } = useT();
  const st = b.payment_status || 'unpaid';
  const owing = st === 'redemption' && b.outstanding_amount > 0;
  const tone = st === 'paid' || st === 'cash' ? 'good' : st === 'unpaid' || st === 'partial' || owing ? 'due' : 'plain';
  const c = PILL[tone];
  const label = owing ? t('Unpaid') : t(st.charAt(0).toUpperCase() + st.slice(1));
  return (
    <View style={[styles.pill, { backgroundColor: c.bg, borderColor: c.ring }]}>
      <Text style={[styles.pillText, { color: c.text }]}>{label.toUpperCase()}</Text>
    </View>
  );
}
const PILL = {
  good: { bg: 'rgba(76,194,140,0.16)', ring: 'rgba(76,194,140,0.38)', text: '#8fdcb6' },
  due: { bg: 'rgba(195,164,111,0.16)', ring: 'rgba(195,164,111,0.42)', text: '#e9cf9c' },
  plain: { bg: 'rgba(245,242,234,0.08)', ring: 'rgba(245,242,234,0.2)', text: 'rgba(245,242,234,0.8)' },
};

function JobCard({ b, now, today, timeFormat, token, onBookAgain }: { b: CustomerBooking; now: number; today: string; timeFormat: '12h' | '24h'; token: string; onBookAgain: () => void }) {
  const { t, name: sName } = useT();
  const [crewOpen, setCrewOpen] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [photoErr, setPhotoErr] = useState<string | null>(null);
  const photos = (b.attachment_urls ?? []).filter(u => u && isImageUrl(u)).length;
  const full = photos >= MAX_PHOTOS;
  // Add photo, as on the Appointments card: camera or gallery, onto this booking.
  const addPhoto = () => {
    const go = (src: 'camera' | 'library') => async () => {
      setPhotoErr(null);
      try {
        const f = await pickPhoto(src);
        if (!f) return;
        setUploading(true);
        await uploadBookingPhoto(token, b.id, f);
        await queryClient.invalidateQueries({ queryKey: ['bookings'] });
      } catch (e) {
        setPhotoErr((e as Error).message);
      } finally {
        setUploading(false);
      }
    };
    Alert.alert(t('Add photo'), undefined, [
      { text: t('Take photo'), onPress: go('camera') },
      { text: t('Choose from gallery'), onPress: go('library') },
      { text: t('Cancel'), style: 'cancel' },
    ]);
  };
  const started = b.team_started_at ? Date.parse(b.team_started_at) : null;
  const crew = (b.assignees ?? []).filter(a => !/driver/i.test(a.role)).map(a => a.nickname || a.name).filter(Boolean);
  const state = b.team_completed_at ? 'done' : started ? 'now' : b.team_arrived_at ? 'arrived' : 'next';
  const label = state === 'done' ? t('JOB COMPLETE') : state === 'now' ? t('HAPPENING NOW') : state === 'arrived' ? t('CREW HAS ARRIVED') : b.booking_date === today ? t('LATER TODAY') : t('NEXT VISIT');
  const s = minutes(b.start_time);
  const e = minutes(b.end_time);
  const length = s != null && e != null && e > s ? (e - s) * 60_000 : null;
  const pct = started && length ? Math.max(0.03, Math.min(1, (now - started) / length)) : 0;
  const ends = started && length ? clock(new Date(started + length).toISOString(), timeFormat) : fmtTime(b.end_time, timeFormat);
  const when = `${b.booking_date === today ? t('Today') : fmtBookingDate(b.booking_date)} · ${fmtTime(b.start_time, timeFormat)}${b.end_time ? ` – ${fmtTime(b.end_time, timeFormat)}` : ''}`;

  return (
    <View style={styles.card}>
      <HeroBackground />
      <View style={styles.cardTop}>
        <View style={styles.liveRow}>
          <View style={[styles.liveDot, { backgroundColor: state === 'next' ? accent : live }]} />
          <Text style={[styles.liveText, { color: state === 'next' ? '#e9cf9c' : '#8fdcb6' }]}>{label}</Text>
        </View>
        <Text style={styles.cardRef}>{`BK-${b.id.replace(/-/g, '').slice(0, 8).toUpperCase()}`}</Text>
      </View>
      <View style={styles.titleRow}>
        <View style={{ gap: 2, flex: 1, minWidth: 0 }}>
          <Text style={styles.cardTitle}>{sName(b.service_name)}</Text>
          <Text style={styles.cardSub}>{when}</Text>
        </View>
        <View style={styles.side}>
          <PayPill b={b} />
          {crew.length > 0 && (
            <Pressable onPress={() => setCrewOpen(true)} hitSlop={8} style={({ pressed }) => [styles.crewBtn, pressed && { opacity: 0.75 }]}
              accessibilityRole="button" accessibilityLabel={t('View assigned crew')}>
              <Users size={15} color={cream} strokeWidth={2.2} />
              <Text style={styles.crewCount}>{crew.length}</Text>
            </Pressable>
          )}
        </View>
      </View>
      <VanArrival b={b} token={token} timeFormat={timeFormat} />
      <View style={styles.steps}>
        <Step done={!!b.team_arrived_at} label={t('Arrived')} at={clock(b.team_arrived_at, timeFormat)} />
        <Step done={!!started} label={t('Started')} at={clock(b.team_started_at, timeFormat)} />
        <Step done={!!b.team_completed_at} label={t('Completed')} at={b.team_completed_at ? clock(b.team_completed_at, timeFormat) : started && ends ? `~${ends}` : '—'} />
        {started && state !== 'done' ? <View style={styles.bar}><View style={[styles.fill, { width: `${pct * 100}%` }]} /></View> : null}
      </View>
      {state === 'done' ? (
        <>
          <RateJob b={b} token={token} />
          <View style={styles.btns}>
            <Pressable onPress={() => router.push({ pathname: '/booking/[id]/invoice', params: { id: b.id } })}
              style={({ pressed }) => [styles.btnGhost, pressed && { opacity: 0.8 }]} accessibilityRole="button">
              <FileText size={17} color={cream} strokeWidth={2.2} />
              <Text style={styles.btnGhostText}>{t('Invoice')}</Text>
            </Pressable>
            <Pressable onPress={onBookAgain} style={({ pressed }) => [styles.btnGold, pressed && { opacity: 0.85 }]} accessibilityRole="button">
              <RotateCcw size={17} color={GOLD_TEXT} strokeWidth={2.2} />
              <Text style={styles.btnGoldText}>{t('Book again')}</Text>
            </Pressable>
          </View>
        </>
      ) : (
      <View style={styles.btns}>
        {b.chat_open ? (
          <CrewChatButton bookingId={b.id} token={token} />
        ) : null}
        <Pressable onPress={addPhoto} disabled={uploading || full}
          style={({ pressed }) => [styles.btnGhost, (uploading || full) && { opacity: 0.6 }, pressed && { opacity: 0.8 }]}>
          {uploading ? <ActivityIndicator size="small" color={cream} /> : <Camera size={17} color={cream} strokeWidth={2.2} />}
          <Text style={styles.btnGhostText}>
            {uploading ? t('Uploading…') : full ? t('Max {n} photos', { n: MAX_PHOTOS }) : photos > 0 ? `${t('Add photo')} · ${photos}/${MAX_PHOTOS}` : t('Add photo')}
          </Text>
        </Pressable>
      </View>
      )}
      {photoErr && <Text style={styles.photoErr}>{photoErr}</Text>}
      <CrewModal assignees={b.assignees ?? []} visible={crewOpen} onClose={() => setCrewOpen(false)}
        sub={`${sName(b.service_name)} · ${fmtBookingDate(b.booking_date)}`} />
    </View>
  );
}

/** "How was your service?" on the finished job's card: stars, then an
 *  optional comment and Submit (the same review as on Appointments). Once
 *  rated, the stars it was given. Hidden when the company has reviews off. */
function RateJob({ b, token }: { b: CustomerBooking; token: string }) {
  const { t } = useT();
  const reviewsOn = useDisplaySettings().data?.reviews?.enabled !== false;
  const mine = useQuery({ queryKey: ['my-reviews'], queryFn: () => myReviews(token), enabled: reviewsOn });
  const [rating, setRating] = useState(0);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  if (!reviewsOn || !mine.data) return null;
  const given = mine.data.find(r => r.appointment_id === b.id);
  const stars = (n: number, size: number) => [1, 2, 3, 4, 5].map(i => (
    <Star key={i} size={size} strokeWidth={1.8} color={i <= n ? STAR : 'rgba(245,242,234,0.45)'} fill={i <= n ? STAR : 'none'} />
  ));
  if (given) {
    return (
      <View style={styles.rate}>
        <Text style={styles.rateHead}>{t('Your rating')}</Text>
        <View style={styles.rateStars}>{stars(given.rating, 18)}</View>
        <Text style={styles.rateThanks}>{t('Thank you!')}</Text>
      </View>
    );
  }
  const send = async () => {
    if (busy) return;
    setBusy(true); setErr(null);
    try {
      await submitReview(token, b.id, rating, text.trim());
      await queryClient.invalidateQueries({ queryKey: ['my-reviews'] });
    } catch (e) {
      setErr(e instanceof Error ? e.message : t('Could not submit review'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <View style={[styles.rate, styles.rateCol]}>
      <Text style={styles.rateHead}>{t('How was your service?')}</Text>
      <View style={[styles.rateStars, { gap: 14, alignSelf: 'center' }]}>
        {[1, 2, 3, 4, 5].map(i => (
          <Pressable key={i} onPress={() => setRating(i)} hitSlop={6} accessibilityRole="button" accessibilityLabel={`${i}★`}>
            <Star size={32} strokeWidth={1.8} color={i <= rating ? STAR : 'rgba(245,242,234,0.45)'} fill={i <= rating ? STAR : 'none'} />
          </Pressable>
        ))}
      </View>
      {rating > 0 && (
        <>
          <TextInput value={text} onChangeText={v => setText(v.slice(0, 1000))} multiline
            placeholder={t('Tell others about your experience (optional)')} placeholderTextColor="rgba(245,242,234,0.45)" style={styles.rateInput} />
          <Pressable onPress={send} disabled={busy} style={({ pressed }) => [styles.btnGold, { flex: 0 }, (busy || pressed) && { opacity: 0.8 }]}>
            {busy ? <ActivityIndicator size="small" color={GOLD_TEXT} /> : null}
            <Text style={styles.btnGoldText}>{t('Submit review')}</Text>
          </Pressable>
          {err ? <Text style={styles.photoErr}>{err}</Text> : null}
        </>
      )}
    </View>
  );
}
const STAR = '#f5b301';
/** Under the comment box: the Submit review button and a little air. */
const REVIEW_SUBMIT_ROOM = 76;

function Step({ done, label, at }: { done: boolean; label: string; at: string }) {
  return (
    <View style={styles.step}>
      <View style={[styles.stepDot, done ? { backgroundColor: live } : { borderWidth: 2, borderColor: accent }]}>
        {done && <Text style={styles.tick}>✓</Text>}
      </View>
      <Text style={[styles.stepLabel, !done && { color: 'rgba(245,242,234,0.75)' }]}>{label}</Text>
      <Text style={styles.stepAt}>{at || '—'}</Text>
    </View>
  );
}

function EmptyCard({ onBook }: { onBook: () => void }) {
  const { t } = useT();
  return (
    <View style={styles.card}>
      <HeroBackground />
      <Text style={[styles.liveText, { color: '#e9cf9c' }]}>{t('NO VISIT BOOKED')}</Text>
      <Text style={styles.cardTitle}>{t('Ready for a fresh home?')}</Text>
      <Text style={styles.cardSub}>{t('Pick a date and we will send a crew. You can follow them live here.')}</Text>
      <Pressable onPress={onBook} style={({ pressed }) => [styles.btnGold, { alignSelf: 'flex-start', paddingHorizontal: 20 }, pressed && { opacity: 0.85 }]}>
        <Text style={styles.btnGoldText}>{t('Book a clean')}</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { paddingHorizontal: 16, paddingBottom: 32, gap: 20 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  hello: { fontSize: 14.5, color: bf.muted },
  title: { fontSize: 26, fontWeight: '800', color: bf.ink, letterSpacing: -0.5 },
  avatar: { width: 38, height: 38, borderRadius: 19, backgroundColor: ink, alignItems: 'center', justifyContent: 'center' },
  avatarText: { color: '#e9cf9c', fontWeight: '800', fontSize: 15 },

  card: { backgroundColor: ink, borderRadius: 24, padding: 16, gap: 14, overflow: 'hidden', boxShadow: '0 20px 40px -24px rgba(20,18,14,0.6)' },
  cardTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  titleRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  side: { alignItems: 'flex-end', gap: 8 },
  pill: { paddingHorizontal: 9, paddingVertical: 3, borderRadius: 999, borderWidth: 1 },
  pillText: { fontSize: 10.5, fontWeight: '800', letterSpacing: 0.8 },
  crewBtn: { flexDirection: 'row', alignItems: 'center', gap: 5, height: 32, paddingHorizontal: 10, borderRadius: 16, backgroundColor: 'rgba(245,242,234,0.1)', borderWidth: 1, borderColor: 'rgba(245,242,234,0.2)' },
  crewCount: { color: cream, fontSize: 13, fontWeight: '700' },
  photoErr: { color: '#f2a58e', fontSize: 13, marginTop: -6 },
  eta: { backgroundColor: 'rgba(76,194,140,0.10)', borderWidth: 1, borderColor: 'rgba(76,194,140,0.3)', borderRadius: 14, paddingHorizontal: 12, paddingTop: 9, paddingBottom: 8 },
  etaRow: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: 8 },
  etaIdle: { backgroundColor: 'rgba(245,242,234,0.05)', borderColor: 'rgba(245,242,234,0.16)' },
  etaHead: { flexShrink: 1, color: cream, fontSize: 15, fontWeight: '800', fontVariant: ['tabular-nums'] },
  etaSub: { color: 'rgba(245,242,234,0.72)', fontSize: 12.5, fontVariant: ['tabular-nums'] },
  track: { height: 18, marginTop: 6, marginLeft: 11, marginRight: 18, justifyContent: 'center' },
  trackLine: { height: 3, borderRadius: 2, backgroundColor: 'rgba(245,242,234,0.18)' },
  trackDone: { position: 'absolute', left: 0, height: 3, borderRadius: 2, backgroundColor: live },
  trackVan: { position: 'absolute', width: 22, height: 16, marginLeft: -11, borderRadius: 8, backgroundColor: cream, alignItems: 'center', justifyContent: 'center', boxShadow: '0 1px 4px rgba(0,0,0,0.35)' },
  trackPin: { position: 'absolute', right: -18, top: 0 },
  liveRow: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  liveDot: { width: 8, height: 8, borderRadius: 4 },
  liveText: { fontSize: 12, fontWeight: '700', letterSpacing: 1.2 },
  cardRef: { fontSize: 12.5, color: 'rgba(245,242,234,0.6)', fontVariant: ['tabular-nums'] },
  cardTitle: { fontSize: 22, fontWeight: '800', color: cream, letterSpacing: -0.3 },
  cardSub: { fontSize: 14, color: 'rgba(245,242,234,0.72)' },
  steps: { backgroundColor: 'rgba(255,255,255,0.06)', borderRadius: 16, padding: 12, gap: 9 },
  step: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  stepDot: { width: 20, height: 20, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  tick: { color: '#fff', fontSize: 11, fontWeight: '900' },
  stepLabel: { flex: 1, fontSize: 14, color: cream },
  stepAt: { fontSize: 13.5, color: 'rgba(245,242,234,0.65)', fontVariant: ['tabular-nums'] },
  bar: { height: 6, borderRadius: 3, backgroundColor: 'rgba(255,255,255,0.1)', overflow: 'hidden' },
  fill: { height: '100%', borderRadius: 3, backgroundColor: accent },
  btns: { flexDirection: 'row', gap: 8 },
  rate: { backgroundColor: 'rgba(255,255,255,0.06)', borderRadius: 16, padding: 12, gap: 8, flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap' },
  rateCol: { flexDirection: 'column', alignItems: 'stretch', flexWrap: 'nowrap' },
  rateHead: { fontSize: 14.5, fontWeight: '800', color: cream },
  rateStars: { flexDirection: 'row', gap: 3 },
  rateThanks: { fontSize: 13.5, color: '#8fdcb6', fontWeight: '700' },
  rateInput: { borderWidth: 1, borderColor: 'rgba(245,242,234,0.2)', backgroundColor: 'rgba(255,255,255,0.05)', borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10, fontSize: 14, minHeight: 64, textAlignVertical: 'top', color: cream },
  btnGold: { flex: 1, height: 46, borderRadius: 14, ...goldGlass, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  btnGoldText: { color: GOLD_TEXT, fontWeight: '800', fontSize: 15, letterSpacing: 0.2 },
  btnGhost: { flex: 1, height: 46, borderRadius: 14, borderWidth: 1, borderColor: 'rgba(245,242,234,0.2)', backgroundColor: 'rgba(255,255,255,0.05)', flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  btnGhostText: { color: cream, fontWeight: '700', fontSize: 15, letterSpacing: 0.2 },

  secHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline' },
  secTitle: { fontSize: 18, fontWeight: '800', color: bf.ink },
  link: { fontSize: 14.5, fontWeight: '600', color: accentDeep },
  grid: { flexDirection: 'row', flexWrap: 'wrap', rowGap: 14 },
  svc: { width: '25%', alignItems: 'center', gap: 6, paddingHorizontal: 3 },
  tile: { width: 58, height: 58, borderRadius: 29, backgroundColor: '#fff', borderWidth: 1, borderColor: bf.line, alignItems: 'center', justifyContent: 'center' },
  tileBadge: { position: 'absolute', top: -4, right: -10, backgroundColor: '#29292f', borderRadius: 999, paddingHorizontal: 6, paddingVertical: 2, borderWidth: 2, borderColor: bf.ground },
  tileBadgeText: { color: '#e9cf9c', fontSize: 10.5, fontWeight: '800' },
  svcText: { fontSize: 12.5, fontWeight: '500', color: bf.ink2, textAlign: 'center', lineHeight: 16 },

  row: { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: '#fff', borderWidth: 1, borderColor: bf.line, borderRadius: 18, padding: 12 },
  rowIcon: { width: 44, height: 44, borderRadius: 14, backgroundColor: '#f1e6cf', alignItems: 'center', justifyContent: 'center' },
  rowTitle: { fontSize: 15.5, fontWeight: '700', color: bf.ink },
  rowSub: { fontSize: 13, color: bf.muted, marginTop: 1 },

  pair: { flexDirection: 'row', gap: 10 },
  small: { flex: 1, backgroundColor: '#fff', borderWidth: 1, borderColor: bf.line, borderRadius: 18, padding: 13, gap: 3 },
  member: { backgroundColor: '#f6ecd6', borderColor: '#e8d6ae' },
  smallHead: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  smallKey: { fontSize: 13, color: bf.muted, flexShrink: 1 },
  smallVal: { fontSize: 17, fontWeight: '800', color: bf.ink, fontVariant: ['tabular-nums'] },
  smallAct: { fontSize: 13, fontWeight: '600', color: accentDeep },
});
