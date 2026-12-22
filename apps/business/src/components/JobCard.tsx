// One job, drawn like the staff web page's card: always open, number + leg +
// status at the top, the details with small icons, grey blocks for the team,
// and the next step as a centred coloured button.
import { Briefcase, CalendarDays, Camera, Car, CircleCheck, Clock, Crown, Map as MapIcon, MapPin, MessageCircle, Navigation, Phone, Play, StickyNote, Sparkles, User, Users } from 'lucide-react-native';
import { useIsFocused } from 'expo-router';
import { useEffect, useState } from 'react';
import { Animated, Easing, Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { CollectPayment } from '@/components/CollectPayment';
import { DriverMap, DriverPill } from '@/components/DriverMap';
import { Lightbox } from '@/components/chat/Lightbox';
import { Image } from 'expo-image';
import type { StaffJob } from '@/lib/api';
import type { Fleet } from '@/lib/fleet';
import { fmtDate, useT, type StaffLang, type StaffTKey } from '@/lib/i18n';
import { addressOf, clock, completeOpensAt, nextStep, parseTime, startOf, ymd } from '@/lib/jobs';

// Status badge colours and labels, as on the web page. Drivers read
// in_progress as "On The Way" and done as a green "Arrived".
const BADGE: Record<string, { bg: string; fg: string; ring: string }> = {
  pending: { bg: '#f9fafb', fg: '#4b5563', ring: '#e5e7eb' },
  on_the_way: { bg: '#eff6ff', fg: '#1d4ed8', ring: '#bfdbfe' },
  arrived: { bg: '#f3f4f6', fg: '#374151', ring: '#d1d5db' },
  in_progress: { bg: '#fffbeb', fg: '#92400e', ring: '#fde68a' },
  done: { bg: '#d1fae5', fg: '#047857', ring: '#6ee7b7' },
};
const LABEL: Record<string, StaffTKey> = { pending: 'status.pending', on_the_way: 'status.onTheWay', arrived: 'status.arrived', in_progress: 'status.inProgress', done: 'status.done' };
type TFn = (k: StaffTKey, v?: Record<string, string | number>) => string;

function statusLook(kind: 'team' | 'driver', status: string, t: TFn) {
  if (kind === 'driver' && status === 'in_progress') return { label: t('status.onTheWay'), ...BADGE.on_the_way };
  if (kind === 'driver' && status === 'done') return { label: t('status.arrived'), ...BADGE.done };
  return { label: LABEL[status] ? t(LABEL[status]) : status, ...(BADGE[status] ?? BADGE.pending) };
}
// The button's words per step (web: STATUS_FLOW_* nextLabelKey).
const ACTION: Record<string, StaffTKey> = {
  'team:arrived': 'action.arrived', 'team:in_progress': 'action.startJob', 'team:done': 'action.complete',
  'driver:in_progress': 'action.onTheWay', 'driver:done': 'action.driverArrived',
};

// The next-step button's colour, per step (web: STATUS_FLOW_*).
const BUTTON: Record<string, { bg: string; fg: string; ring: string }> = {
  'team:arrived': { bg: '#f3f4f6', fg: '#374151', ring: '#d1d5db' },
  'team:in_progress': { bg: '#fef3c7', fg: '#92400e', ring: '#fde68a' },
  'team:done': { bg: '#10b981', fg: '#ffffff', ring: '#10b981' },
  'driver:in_progress': { bg: '#dbeafe', fg: '#1d4ed8', ring: '#bfdbfe' },
  'driver:done': { bg: '#10b981', fg: '#ffffff', ring: '#10b981' },
};

const PAY: Record<string, { label: StaffTKey; bg: string; fg: string; ring: string }> = {
  paid: { label: 'payment.paid', bg: '#ecfdf5', fg: '#047857', ring: '#a7f3d0' },
  cash: { label: 'payment.cash', bg: '#ecfdf5', fg: '#047857', ring: '#a7f3d0' },
  redemption: { label: 'payment.redemption', bg: '#ecfdf5', fg: '#047857', ring: '#a7f3d0' },
  package: { label: 'payment.package', bg: '#ecfdf5', fg: '#047857', ring: '#a7f3d0' },
  unpaid: { label: 'payment.unpaid', bg: '#fef2f2', fg: '#b91c1c', ring: '#fecaca' },
  partial: { label: 'payment.partial', bg: '#fffbeb', fg: '#92400e', ring: '#fde68a' },
  refund: { label: 'payment.refunded', bg: '#f3f4f6', fg: '#4b5563', ring: '#e5e7eb' },
};

const stamp = (v: string | null | undefined, h24: boolean, lang: StaffLang) => {
  const d = parseTime(v);
  return d ? `${fmtDate(lang, d, 'dayMonth')} ${clock(d, h24)}` : '';
};

export function JobCard({ job, idx, onAdvance, waiting, h24, now, active, late, gateLeft, onOpenChat, chatUnread, fleet, mapHost, heldBy, onTakeOver, collect }: {
  job: StaffJob;
  /** 1-based position in the day. */
  idx: number;
  onAdvance: (status: string) => void;
  waiting: boolean;
  h24: boolean;
  now: number;
  /** The one card that can move on (first unfinished, today or earlier). */
  active: boolean;
  /** Past its time with the next tap not made: the button nudges (web: job-nudge). */
  late: boolean;
  /** Seconds left on the tap gate after the last status tap. */
  gateLeft: number;
  /** The booking's chat is open to this staff member. */
  onOpenChat?: () => void;
  chatUnread?: boolean;
  /** Live vans (team cards: a driver On The Way shows the distance and map). */
  fleet?: Fleet;
  /** The company's web address, where the map page lives. */
  mapHost?: string;
  /** A teammate is taking the arrival photo: Arrived is greyed out here. */
  heldBy?: string;
  /** Long-press on the greyed Arrived: take the photo instead. */
  onTakeOver?: () => void;
  /** On-site payment collection is on for the company (Settings → Team). */
  collect?: { authed: <T>(fn: (token: string) => Promise<T>) => Promise<T>; cacheKey: string; onCollected: () => void };
}) {
  const { t, lang } = useT();
  const b = job.booking;
  const driver = job.kind === 'driver';
  const done = job.job_status === 'done';
  const st = statusLook(job.kind, job.job_status, t);
  const start = startOf(job, h24);
  const booked = startOf({ ...job, kind: 'team' }, h24);
  const addr = addressOf(job);
  const where = encodeURIComponent([addr.line1, addr.line2].filter(Boolean).join(', '));
  const next = nextStep(job);
  const lockUntil = completeOpensAt(job);
  const locked = !!lockUntil && lockUntil.getTime() > now;
  // Just recorded on-site: show it settled at once, until the reload agrees.
  const [collectedPs, setCollectedPs] = useState<'cash' | 'paid' | null>(null);
  useEffect(() => { if (collectedPs && (b.balance_due ?? 0) <= 0.01) setCollectedPs(null); }, [b.balance_due, collectedPs]);
  const balance = collectedPs ? 0 : b.balance_due ?? 0;
  const rawPs = collectedPs ?? b.payment_status ?? '';
  const ps = !driver && balance > 0.01 && ['paid', 'cash', 'redemption', 'package'].includes(rawPs) ? 'unpaid' : rawPs;
  const pay = driver ? null : PAY[ps];
  const legLabel = driver ? t(job.driver_leg === 'send' ? 'card.legSend' : 'card.legPickup') : null;
  const isToday = b.booking_date === ymd(new Date());
  const date = new Date(`${b.booking_date}T00:00:00`);
  const teamStatus = job.team_members.find((m) => m.status)?.status ?? null;
  const tt = job.team_time;
  const ttStart = parseTime(tt?.started_at);
  const ttEnd = parseTime(tt?.completed_at);
  const ttEst = ttStart && tt?.service_minutes ? new Date(ttStart.getTime() + tt.service_minutes * 60_000) : null;
  const note = driver ? b.lobby_note : b.notes;
  const sendDrivers = job.send_drivers ?? [];
  const pickupDrivers = job.pickup_drivers ?? [];
  const dim = done ? s.dim : null;
  const [avatarOpen, setAvatarOpen] = useState(false);
  const [avatarBroken, setAvatarBroken] = useState(false);
  // A leg's map opens by itself when its driver taps On The Way; the pill
  // hides / shows it, and a hidden one stays hidden (keyed leg:driver, so the
  // pickup leg later opens fresh) — web mapOpen.
  const [hiddenMaps, setHiddenMaps] = useState<Set<string>>(() => new Set());
  const jobPoint = typeof b.address_lat === 'number' && typeof b.address_lng === 'number' ? { lat: b.address_lat, lng: b.address_lng } : null;
  const live = (leg: 'send' | 'pickup', id: string | undefined, status: string | null) => {
    if (!id || status !== 'in_progress' || !fleet) return null;
    const p = fleet.byDriver.get(id);
    if (!p) return null;
    const key = `${leg}:${id}`;
    const open = !hiddenMaps.has(key);
    const toggle = () => setHiddenMaps((prev) => { const n = new Set(prev); if (open) n.add(key); else n.delete(key); return n; });
    return (
      <>
        <DriverPill p={p} bookingId={b.id} now={fleet.at} open={open} onToggle={toggle} />
        {open && !!mapHost && <DriverMap host={mapHost} p={p} job={jobPoint} bookingId={b.id} now={fleet.at} />}
      </>
    );
  };
  const btn = next ? BUTTON[`${job.kind}:${next.status}`] : null;
  const phone = b.customer_phone?.replace(/\D/g, '');

  return (
    <View style={[s.card, done && s.cardDone]}>
      <View style={[s.head, dim]}>
        <View style={s.headLeft}>
          <View style={s.num}><Text style={s.numText}>{idx}</Text></View>
          {!!legLabel && <Text style={s.leg}>{legLabel}</Text>}
          {!driver && balance > 0.01 && <Text style={s.balance}>{t('card.balanceDue')}: RM{balance.toFixed(2)}</Text>}
          {pay && <Text style={[s.pill, { backgroundColor: pay.bg, color: pay.fg, borderColor: pay.ring }]}>{t(pay.label)}</Text>}
        </View>
        <Text style={[s.pill, s.status, { backgroundColor: st.bg, color: st.fg, borderColor: st.ring }]}>{st.label}</Text>
      </View>

      {!driver && b.pay_by_card && balance > 0.01 && (
        <Text style={s.byCard}>{t('collect.byCard')}</Text>
      )}
      {/* Cash / bank transfer on site — not before the job's own day (a future
          day is for looking, as its locked step buttons; the server agrees). */}
      {!!collect && !driver && balance > 0.01 && !b.pay_by_card && b.booking_date <= ymd(new Date()) && (
        <CollectPayment bookingId={b.id} balance={balance} authed={collect.authed} cacheKey={collect.cacheKey}
          onCollected={(ps) => { setCollectedPs(ps); collect.onCollected(); }} />
      )}

      <View style={dim}>
        {!driver && (
          // Name with the number under it; round Call and WhatsApp on the right.
          <View style={s.customer}>
            {/* The customer's photo (tap for bigger), as the web. */}
            {!!b.customer_avatar_url && !avatarBroken && (
              <Pressable onPress={() => setAvatarOpen(true)} accessibilityLabel={b.customer_name || 'Customer photo'}>
                <Image source={{ uri: b.customer_avatar_url }} onError={() => setAvatarBroken(true)} contentFit="cover" style={s.avatar} />
              </Pressable>
            )}
            <View style={s.flex}>
              <View style={s.inline}>
                {/* Active member (C-Coins): the yellow crown, as the web and admin. */}
                {!!b.is_member && <Crown size={15} color="#fbbf24" strokeWidth={2.2} />}
                <Text style={[s.big, s.flex]} numberOfLines={1}>{b.customer_name}</Text>
              </View>
              {!!b.customer_phone && <Text style={s.phone}>{b.customer_phone}</Text>}
            </View>
            {!!b.customer_phone && (
              <>
                <Pressable disabled={done} onPress={() => Linking.openURL(`tel:${b.customer_phone}`)} hitSlop={4} accessibilityLabel="Call"
                  style={({ pressed }) => [s.round, { backgroundColor: '#eff6ff' }, pressed && { opacity: 0.7 }]}>
                  <Phone size={16} color="#1f80ff" />
                </Pressable>
                <Pressable disabled={done} onPress={() => Linking.openURL(`https://wa.me/${phone}`)} hitSlop={4} accessibilityLabel="WhatsApp"
                  style={({ pressed }) => [s.round, { backgroundColor: '#ecfdf3' }, pressed && { opacity: 0.7 }]}>
                  <MessageCircle size={17} color="#16a34a" />
                </Pressable>
              </>
            )}
          </View>
        )}
        {!driver && !!b.service_name && <Line icon={Briefcase} text={b.service_name} />}

        <View style={s.dateRow}>
          <View style={s.inline}>
            <CalendarDays size={14} color="#9ca3af" />
            <Text style={s.text}>{fmtDate(lang, date, 'dayMonthYear')}</Text>
            {isToday && <Text style={s.today}>{t('dashboard.today')}</Text>}
          </View>
          <View style={s.inline}>
            <Clock size={14} color="#9ca3af" />
            <Text style={s.text}>
              {start.time}{start.ap ? ` ${start.ap}` : ''}
              {!driver && b.duration_hrs ? ` (${b.duration_hrs}hr)` : ''}
              {job.driver_leg === 'send' ? <Text style={s.muted}> ({t('card.bookingAt', { time: `${booked.time}${booked.ap ? ` ${booked.ap}` : ''}` })})</Text> : null}
            </Text>
          </View>
        </View>

        {!!addr.line1 && (
          <>
            <View style={[s.inline, s.top]}>
              <MapPin size={14} color="#9ca3af" style={s.iconTop} />
              <Text style={[s.text, s.flex]}>{[addr.line1, addr.line2].filter(Boolean).join(', ')}</Text>
            </View>
            {(!driver || job.job_status !== 'pending') && (
              <View style={s.navRow}>
                <Pressable disabled={done} onPress={() => Linking.openURL(`https://www.google.com/maps/dir/?api=1&destination=${where}`)} style={({ pressed }) => [s.navBtn, pressed && s.navDown]}>
                  <MapIcon size={16} color="#1f80ff" /><Text style={s.navText}>Google Maps</Text>
                </Pressable>
                <Pressable disabled={done} onPress={() => Linking.openURL(`https://waze.com/ul?q=${where}&navigate=yes`)} style={({ pressed }) => [s.navBtn, pressed && s.navDown]}>
                  <Navigation size={15} color="#1f80ff" /><Text style={s.navText}>Waze</Text>
                </Pressable>
              </View>
            )}
          </>
        )}

        {!driver && (b.addons?.length ?? 0) > 0 && (
          <Block icon={Sparkles} title={t('card.addons')}>
            <View style={s.chips}>{b.addons!.map((a, i) => <Text key={i} style={s.chip}>{(lang === 'ms' && a.name_ms?.trim()) || (lang === 'zh' && a.name_zh?.trim()) || a.name}</Text>)}</View>
          </Block>
        )}

        {!!note && (
          <Block icon={StickyNote} title={t(driver ? 'card.lobbyNote' : 'card.notes')}>
            <Text style={s.noteText}>{note}</Text>
          </Block>
        )}

        {(job.team_members.length > 0 || (!driver && (sendDrivers.length > 0 || pickupDrivers.length > 0))) && (
          <View style={s.pair}>
            {job.team_members.length > 0 && (
              <Block icon={Users} title={t('card.teamMembers')} flex>
                <View style={s.teamRow}>
                  <View style={s.chips}>{job.team_members.map((m) => <Text key={m.id ?? m.name} style={s.chip}>{m.name}</Text>)}</View>
                  {driver && !!teamStatus && (() => {
                    const ts = statusLook('team', teamStatus, t);
                    return <Text style={[s.pill, s.small, { backgroundColor: ts.bg, color: ts.fg, borderColor: ts.ring }]}>{ts.label}</Text>;
                  })()}
                </View>
              </Block>
            )}
            {driver && ttStart && (
              <Block icon={Clock} title={t('card.teamTime')} flex>
                <View style={s.inline}><Play size={13} color="#2563eb" /><Text style={s.tt}>{t('card.started')} <Text style={s.ttVal}>{clock(ttStart, h24)}</Text></Text></View>
                {ttEnd
                  ? <View style={s.inline}><CircleCheck size={13} color="#059669" /><Text style={s.tt}>{t('card.completed')} <Text style={s.ttVal}>{clock(ttEnd, h24)}</Text></Text></View>
                  : ttEst ? <View style={s.inline}><Clock size={13} color="#6b7280" /><Text style={s.tt}>{t('card.estDone')} <Text style={s.ttVal}>{clock(ttEst, h24)}</Text></Text></View> : null}
              </Block>
            )}
            {!driver && (sendDrivers.length > 0 || pickupDrivers.length > 0) && (
              <Block icon={Car} title={t('card.drivers')} flex>
                {[['send', t('card.send').toUpperCase(), sendDrivers] as const, ['pickup', t('card.pickup').toUpperCase(), pickupDrivers] as const].map(([legKey, leg, list]) => list.length > 0 && (
                  <View key={leg} style={s.legBlock}>
                    <Text style={s.legTitle}>{leg}</Text>
                    {list.map((d) => {
                      const ds = d.status ? statusLook('driver', d.status, t) : null;
                      return (
                        <View key={d.id ?? d.name}>
                          <View style={s.inline}>
                            <Text style={s.chipSm}>{d.name}</Text>
                            {ds && <Text style={[s.pill, s.small, { backgroundColor: ds.bg, color: ds.fg, borderColor: ds.ring }]}>{ds.label}</Text>}
                          </View>
                          {live(legKey, d.id, d.status)}
                        </View>
                      );
                    })}
                  </View>
                ))}
              </Block>
            )}
          </View>
        )}

        {(job.arrived_at || job.started_at || job.completed_at) && (
          <View style={s.stamps}>
            {!!job.arrived_at && <View style={s.inline}><MapPin size={12} color="#6b7280" /><Text style={s.stamp}>{t('card.arrived')}: {stamp(job.arrived_at, h24, lang)}</Text></View>}
            {!!job.started_at && <View style={s.inline}><Play size={12} color="#6b7280" /><Text style={s.stamp}>{t(driver ? 'status.onTheWay' : 'card.started')}: {stamp(job.started_at, h24, lang)}</Text></View>}
            {!!job.completed_at && <View style={s.inline}><CircleCheck size={12} color="#6b7280" /><Text style={s.stamp}>{t(driver ? 'status.arrived' : 'card.completed')}: {stamp(job.completed_at, h24, lang)}</Text></View>}
          </View>
        )}
        {waiting && <Text style={s.waiting}>{t('app.waitingCard')}</Text>}
      </View>

      {(onOpenChat || (next && active && btn)) && (() => {
        if (!next || !active || !btn) return onOpenChat ? <View style={[s.actRow, s.actEnd]}><ChatBtn onPress={onOpenChat} unread={!!chatUnread} /></View> : null;
        const off = locked || gateLeft > 0;
        const label = locked
          ? t('action.completeAt', { time: clock(lockUntil!, h24) })
          : `${t(ACTION[`${job.kind}:${next.status}`] ?? 'status.pending')}${gateLeft > 0 ? ` (${gateLeft})` : ''}`;
        // A teammate has the arrival photo open: grey, long-press to take over.
        if (heldBy && next.status === 'arrived') {
          return (
            <View>
              <View style={[s.inline, s.holdNote]}>
                <Camera size={13} color="#6b7280" />
                <Text style={s.holdText} numberOfLines={1}>{t('hold.note', { name: heldBy })}</Text>
              </View>
              <View style={s.actRow}>
                <Pressable onLongPress={onTakeOver} delayLongPress={500} style={[s.actionBtn, s.action, s.held]}>
                  <Text style={[s.actionText, { color: '#9ca3af' }]}>{label}</Text>
                  <Text style={s.holdHint}>{t('hold.hint')}</Text>
                </Pressable>
                {onOpenChat && <ChatBtn onPress={onOpenChat} unread={!!chatUnread} />}
              </View>
            </View>
          );
        }
        const button = (
          <Nudge on={late && !off}>
            <Pressable disabled={off} onPress={() => onAdvance(next.status)}
              style={({ pressed }) => [s.actionBtn, { backgroundColor: btn.bg, borderColor: btn.ring }, off && { opacity: 0.6 }, pressed && { transform: [{ scale: 0.97 }], opacity: 0.9 }]}>
              <Text style={[s.actionText, { color: btn.fg }, locked && s.actionSmall]}>{label}</Text>
            </Pressable>
          </Nudge>
        );
        // The step button across the card, the chat button beside it.
        return (
          <View style={s.actRow}>
            {button}
            {onOpenChat && <ChatBtn onPress={onOpenChat} unread={!!chatUnread} />}
          </View>
        );
      })()}
      <Lightbox urls={avatarOpen && b.customer_avatar_url ? [b.customer_avatar_url] : null} index={0} onClose={() => setAvatarOpen(false)} />
    </View>
  );
}

// Late job: the button gives a short shake once every 2.8 s and an amber halo
// pulses out behind it every 1.8 s (web: .job-nudge in index.css).
function Nudge({ on: late, children }: { on: boolean; children: React.ReactNode }) {
  const [shake] = useState(() => new Animated.Value(0));
  const [halo] = useState(() => new Animated.Value(0));
  // Only while the Jobs screen is showing: looping under an open chat, it kept
  // the phone redrawing and made the chat's own moves stutter.
  const shown = useIsFocused();
  const on = late && shown;
  useEffect(() => {
    if (!on) return;
    const t = (v: number, ms: number) => Animated.timing(shake, { toValue: v, duration: ms, useNativeDriver: true });
    const a = Animated.loop(Animated.sequence([Animated.delay(2240), t(-3, 112), t(3, 112), t(-2, 112), t(2, 112), t(0, 112)]));
    const b = Animated.loop(Animated.timing(halo, { toValue: 1, duration: 1800, easing: Easing.out(Easing.quad), useNativeDriver: true }));
    a.start(); b.start();
    return () => { a.stop(); b.stop(); shake.setValue(0); halo.setValue(0); };
  }, [on, shake, halo]);
  return (
    <Animated.View style={[s.action, { transform: [{ translateX: shake }] }]}>
      {on && (
        <Animated.View pointerEvents="none" style={[s.halo, {
          opacity: halo.interpolate({ inputRange: [0, 0.7, 1], outputRange: [0.55, 0, 0] }),
          transform: [{ scaleX: halo.interpolate({ inputRange: [0, 0.7, 1], outputRange: [1, 1.09, 1.09] }) },
            { scaleY: halo.interpolate({ inputRange: [0, 0.7, 1], outputRange: [1, 1.35, 1.35] }) }],
        }]} />
      )}
      {children}
    </Animated.View>
  );
}

function ChatBtn({ onPress, unread }: { onPress: () => void; unread: boolean }) {
  return (
    <Pressable onPress={onPress} hitSlop={6} accessibilityLabel="Chat with customer"
      style={({ pressed }) => [s.chatBtn, pressed && { backgroundColor: '#e5e7eb' }]}>
      <MessageCircle size={20} color="#374151" strokeWidth={2} />
      {unread && <View style={s.chatDot} />}
    </Pressable>
  );
}

function Line({ icon: Icon, text, big }: { icon: typeof User; text: string; big?: boolean }) {
  return (
    <View style={[s.inline, s.line]}>
      <Icon size={14} color="#9ca3af" />
      <Text style={big ? s.big : s.text}>{text}</Text>
    </View>
  );
}

function Block({ icon: Icon, title, children, flex }: { icon: typeof User; title: string; children: React.ReactNode; flex?: boolean }) {
  return (
    <View style={[s.block, flex && s.flex]}>
      <View style={[s.inline, { marginBottom: 6 }]}>
        <Icon size={14} color="#6b7280" />
        <Text style={s.blockTitle}>{title}</Text>
      </View>
      {children}
    </View>
  );
}

const s = StyleSheet.create({
  flex: { flex: 1 },
  card: { backgroundColor: '#fff', borderRadius: 16, borderWidth: 1, borderColor: '#f3f4f6', padding: 16, marginBottom: 12, gap: 12 },
  cardDone: { backgroundColor: '#f9fafb', borderColor: '#e5e7eb' },
  dim: { opacity: 0.6 },
  head: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 8 },
  headLeft: { flex: 1, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 },
  num: { width: 24, height: 24, borderRadius: 12, backgroundColor: '#111827', alignItems: 'center', justifyContent: 'center' },
  numText: { color: '#fff', fontSize: 13, fontWeight: '700' },
  leg: { fontSize: 13, fontWeight: '700', color: '#4b5563', backgroundColor: '#f3f4f6', borderWidth: 1, borderColor: '#e5e7eb', borderRadius: 12, paddingHorizontal: 8, paddingVertical: 1, overflow: 'hidden' },
  balance: { fontSize: 13, fontWeight: '700', color: '#b91c1c' },
  pill: { fontSize: 13, fontWeight: '700', borderWidth: 1, borderRadius: 12, paddingHorizontal: 9, paddingVertical: 1, overflow: 'hidden' },
  status: { flexShrink: 0 },
  small: { fontSize: 11, paddingHorizontal: 7 },
  byCard: { alignSelf: 'flex-start', fontSize: 14, fontWeight: '700', color: '#0369a1', backgroundColor: '#f0f9ff', borderWidth: 1, borderColor: '#bae6fd', borderRadius: 8, paddingHorizontal: 10, paddingVertical: 5, overflow: 'hidden' },
  avatar: { width: 44, height: 44, borderRadius: 22, backgroundColor: '#f3f4f6' },
  customer: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 12 },
  round: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  contact: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  inline: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  top: { alignItems: 'flex-start' },
  iconTop: { marginTop: 3 },
  line: { marginBottom: 12 },
  big: { fontSize: 16, fontWeight: '700', color: '#1f2937' },
  text: { fontSize: 15, fontWeight: '600', color: '#374151', lineHeight: 21 },
  muted: { color: '#9ca3af' },
  phone: { fontSize: 13, fontWeight: '500', color: '#9ca3af', marginTop: 1 },
  dateRow: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 14, rowGap: 4, marginBottom: 12 },
  today: { fontSize: 11, fontWeight: '700', color: '#fff', backgroundColor: '#111827', borderRadius: 10, paddingHorizontal: 6, paddingVertical: 1, overflow: 'hidden' },
  navRow: { flexDirection: 'row', gap: 8, marginTop: 8, marginBottom: 12 },
  navBtn: { flex: 1, flexDirection: 'row', gap: 6, height: 40, borderWidth: 1, borderColor: '#cfe1ff', borderRadius: 99, alignItems: 'center', justifyContent: 'center', backgroundColor: '#f5f9ff' },
  navDown: { backgroundColor: '#e0edff' },
  navText: { fontSize: 15, fontWeight: '600', color: '#1f80ff' },
  block: { backgroundColor: '#f9fafb', borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10, marginBottom: 12 },
  blockTitle: { fontSize: 13, fontWeight: '700', color: '#6b7280' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  chip: { fontSize: 14, fontWeight: '600', color: '#374151', backgroundColor: '#fff', borderWidth: 1, borderColor: '#e5e7eb', borderRadius: 12, paddingHorizontal: 10, paddingVertical: 2, overflow: 'hidden' },
  chipSm: { fontSize: 12, fontWeight: '600', color: '#374151', backgroundColor: '#fff', borderWidth: 1, borderColor: '#e5e7eb', borderRadius: 10, paddingHorizontal: 8, paddingVertical: 1, overflow: 'hidden' },
  noteText: { fontSize: 14, fontWeight: '600', color: '#374151', lineHeight: 20 },
  pair: { flexDirection: 'row', gap: 8, alignItems: 'stretch' },
  // Names first, the team's status on its own line below (half-width block;
  // side by side squeezed the names to one letter a line in BM).
  teamRow: { gap: 6, alignItems: 'flex-start' },
  legBlock: { marginBottom: 6, gap: 4 },
  legTitle: { fontSize: 11, fontWeight: '700', color: '#6b7280', letterSpacing: 0.6 },
  tt: { fontSize: 13, fontWeight: '600', color: '#4b5563', marginBottom: 2 },
  ttVal: { color: '#111827', fontWeight: '700' },
  stamps: { gap: 2 },
  stamp: { fontSize: 13, fontWeight: '600', color: '#6b7280' },
  waiting: { fontSize: 13, fontWeight: '600', color: '#b45309', marginTop: 6 },
  action: { flex: 1 },
  actRow: { flexDirection: 'row', alignItems: 'stretch', gap: 8 },
  actEnd: { justifyContent: 'flex-end' },
  chatBtn: { width: 48, minHeight: 48, borderRadius: 12, backgroundColor: '#f3f4f6', alignItems: 'center', justifyContent: 'center' },
  chatDot: { position: 'absolute', top: 9, right: 9, width: 10, height: 10, borderRadius: 5, backgroundColor: '#ef4444', borderWidth: 2, borderColor: '#f3f4f6' },
  actionBtn: { minHeight: 48, justifyContent: 'center', paddingVertical: 10, paddingHorizontal: 8, borderRadius: 12, borderWidth: 1, alignItems: 'center' },
  actionSmall: { fontSize: 13, textAlign: 'center' },
  halo: { position: 'absolute', top: 0, bottom: 0, left: 0, right: 0, borderRadius: 12, backgroundColor: 'rgba(245, 158, 11, 0.55)' },
  actionText: { fontSize: 16, fontWeight: '700' },
  held: { backgroundColor: '#f3f4f6', borderColor: '#e5e7eb' },
  holdNote: { gap: 6, marginBottom: 6 },
  holdText: { flex: 1, fontSize: 13, fontWeight: '600', color: '#6b7280' },
  holdHint: { fontSize: 11, fontWeight: '600', color: '#9ca3af', marginTop: 1 },
});
