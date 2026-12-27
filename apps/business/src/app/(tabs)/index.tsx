// The staff dashboard, laid out like the staff web page: header, three counts,
// the week strip, the day's job cards, and a Jobs / Chats bar at the bottom.
import { Briefcase, ChevronLeft, ChevronRight, MessageCircle, UserRound } from 'lucide-react-native';
import { router, useIsFocused } from 'expo-router';
import { takeLeftEdge, useFullFrameRate } from '@/admin/rotationGate';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ComponentRef } from 'react';
import { ActivityIndicator, Alert, AppState, BackHandler, LayoutAnimation, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { DarkChat, remapStyle, useThemeMode } from '@/admin/theme/dark';
import { onShowChats, onShowJobs } from '@/lib/push';
import { ChatsList } from '@/components/ChatsList';
import { isAuto, isMine, lastReal, setMineRule } from '@/components/chat/format';
import { JobCard } from '@/components/JobCard';
import { MyPhoto } from '@/components/ProfilePhoto';
import { ProfileTab } from '@/components/ProfileTab';
import { refreshDocuments } from '@/lib/documents';
import { isNoConnection, staffJobs, staffUpdateStatus, type JobsReply, type StaffJob } from '@/lib/api';
import { chatSendFile, readsSnapshot, readsSubscribe, shrinkPhoto, uuid, type RawPhoto } from '@/lib/chat';
import { putOutgoing, refreshChat, useChatStore, useKeepChats } from '@/lib/chatStore';
import { useFleet } from '@/lib/fleet';
import { useLiveTopics } from '@/lib/live';
import { bookingBanner, playIncoming } from '@/lib/sounds';
import { teamUnread, useKeepTeam, useTeamStore } from '@/lib/teamChat';
import { fmtDate, useT } from '@/lib/i18n';
import { jobsCacheName, jobsWeek, legMinutes, parseTime, stepIndex, stepsFor, ymd } from '@/lib/jobs';
import * as outbox from '@/lib/outbox';
import { readCache, writeCache } from '@/lib/cache';
import { ackDriverArrived, ackPickupAlerts, dropDriverPops, showPickupPopup, onDriverArrived, onJobsRefreshed, onPickupSeen, type DriverPop } from '@/lib/backgroundJobs';
import { pickupRinging, syncJobAlarms } from '@/lib/jobAlarms';
import { PickupReady } from '@/components/PickupReady';
import { DriverArrived } from '@/components/DriverArrived';
import { DayBanners, DayHero } from '@/components/DayStatus';
import { ArrivePhoto } from '@/components/ArrivePhoto';
import { HOLD_MS, sendDriverSeen, sendGate, sendHold, type Hold } from '@/lib/stepHold';
import { useSession } from '@/lib/session';
import { c } from '@/lib/theme';

const DAY = 86_400_000;
/** After a status tap every status button waits this long (web: STATUS_GATE_MS),
 *  so a double tap can't skip a step. */
const GATE_MS = 5_000;
const isDone = (j: StaffJob) => stepIndex(j) >= stepsFor(j).length;
const byTime = (a: StaffJob, b: StaffJob) => legMinutes(a) - legMinutes(b);
const animate = () => LayoutAnimation.configureNext(LayoutAnimation.create(220, 'easeInEaseOut', 'opacity'));

/** Booking date + time as a local Date. */
const at = (date: string, time?: string | null) => {
  const m = /^(\d{1,2}):(\d{2})/.exec(time ?? '');
  const [y, mo, d] = date.split('-').map(Number);
  return m ? new Date(y, mo - 1, d, +m[1], +m[2]).getTime() : null;
};

/** The web page's late-job rule (team cards only): past the start time with
 *  Start Job not tapped, or past the end time with Complete not tapped. */
function isLate(j: StaffJob, now: number, alerts: { start?: boolean; finish?: boolean } | undefined) {
  if (j.kind !== 'team' || j.job_status === 'done') return false;
  const start = at(j.booking.booking_date, j.booking.start_time);
  if (start == null) return false;
  const hrs = Number(j.booking.duration_hrs);
  const end = hrs > 0 ? start + Math.round(hrs * 60) * 60_000 : null;
  const started = j.job_status === 'in_progress';
  if (end != null && now >= end) return started ? alerts?.finish !== false : alerts?.start !== false;
  return !started && now >= start && alerts?.start !== false;
}

export default function Schedule() {
  const { session, authed, signOut } = useSession();
  const { t, lang } = useT();
  const themeMode = useThemeMode();
  const [tab, setTab] = useState<'jobs' | 'chats' | 'profile'>('jobs');
  useFullFrameRate(tab === 'chats');
  // A tapped message notification opens its chat over the chat list (lib/push).
  useEffect(() => { onShowChats(() => setTab('chats')); return () => onShowChats(null); }, []);
  const [day, setDay] = useState(() => new Date());
  // A tapped late-job alarm opens on the jobs (lib/push).
  useEffect(() => { onShowJobs(() => { setDay(new Date()); setTab('jobs'); }); return () => onShowJobs(null); }, []);
  // Profile's documents ready before it opens (kept per staff member, saved on the phone).
  const docsToken = session?.token, docsStaff = session?.staff?.id;
  useEffect(() => { if (docsToken && docsStaff) refreshDocuments(docsToken, docsStaff).catch(() => {}); }, [docsToken, docsStaff]);
  // The week as it was last seen on this phone, shown at once; the server's
  // answer replaces it a moment later (and is saved for next time).
  const [data, setData] = useState<JobsReply | null>(() => readCache<JobsReply>(jobsCacheName(new Date())));
  const [loading, setLoading] = useState(() => data == null);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [waiting, setWaiting] = useState<Set<string>>(new Set());
  const [now, setNow] = useState(() => Date.now());
  const gateUntil = useRef(0);
  // When this phone last tapped a step on each card: for a few seconds that
  // step wins over any copy from the server that's behind it.
  const localAt = useRef<Record<string, number>>({});
  const [gateLeft, setGateLeft] = useState(0);
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const key = ymd(day);
  const todayKey = ymd(new Date(now));
  const isFuture = key > todayKey;
  // The week (Mon–Sun) around the chosen day.
  const week = useMemo(() => {
    const d = new Date(day.getFullYear(), day.getMonth(), day.getDate());
    const mon = new Date(d.getTime() - ((d.getDay() + 6) % 7) * DAY);
    return Array.from({ length: 7 }, (_, i) => new Date(mon.getFullYear(), mon.getMonth(), mon.getDate() + i));
  }, [day]);
  const { from, to } = jobsWeek(day);
  const weekFrom = ymd(week[0]);

  // Send any taps that were made offline, oldest first.
  const flush = useCallback(async () => {
    for (const p of await outbox.pending()) {
      try {
        await authed((tk) => staffUpdateStatus(tk, p.assignmentId, p.status, p.at));
        await outbox.remove(p);
      } catch (e) {
        if (!isNoConnection(e)) await outbox.remove(p); // the server said no: drop it
        else break;
      }
    }
    const left = await outbox.pending();
    setWaiting(new Set(left.map((p) => p.assignmentId)));
  }, [authed]);

  /** A list from the server, with the cards I tapped in the last few seconds
   *  kept at my step when the copy is behind it (it set off before my tap
   *  landed). Every way a whole list comes in goes through this. */
  const keepMyTaps = useCallback((prev: JobsReply | null, r: JobsReply): JobsReply => ({ ...r, jobs: r.jobs.map((j) => {
    if ((localAt.current[j.assignment_id] ?? 0) <= Date.now() - 8_000) return j;
    const mine = prev?.jobs.find((x) => x.assignment_id === j.assignment_id);
    if (!mine || STEPS.indexOf(mine.job_status) <= STEPS.indexOf(j.job_status)) return j;
    return { ...j, job_status: mine.job_status, arrived_at: mine.arrived_at, started_at: mine.started_at, completed_at: mine.completed_at };
  }) }), []);

  const load = useCallback(async () => {
    await flush();
    try {
      const r = await authed((tk) => staffJobs(tk, from, to));
      const left = await outbox.pending();
      r.jobs = r.jobs.map((j) => {
        const p = left.filter((x) => x.assignmentId === j.assignment_id).pop();
        return p ? { ...j, job_status: p.status } : j;
      });
      // A reload that set off before my tap landed (e.g. coming back from the
      // camera) mustn't move a card I just tapped back a step.
      setData((prev) => keepMyTaps(prev, r));
      writeCache(`jobs-${from}-${to}`, r);
      setError('');
    } catch (e) {
      setError(isNoConnection(e) ? 'offline' : (e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [authed, flush, from, to, keepMyTaps]);

  useEffect(() => {
    const id = setTimeout(load, 0);
    return () => clearTimeout(id);
  }, [load]);

  // A teammate's tap that arrived while the app was in the background
  // (lib/backgroundJobs): show it now, unless taps of ours are still waiting.
  // My own taps of the last few seconds win here too: OK on "Ready for
  // pick-up" sends this phone a reload, and one that set off just before an
  // On the way tap landed flipped the card back a step, then forward again
  // (2026-12-27).
  useEffect(() => {
    onJobsRefreshed((name, r) => { if (name === `jobs-${from}-${to}` && !waiting.size) setData((prev) => keepMyTaps(prev, r)); });
    return () => onJobsRefreshed(null);
  }, [from, to, waiting.size, keepMyTaps]);

  // A teammate's step tap: that job's buttons count the same cooldown down
  // here too (by booking, until when).
  const [teamGates, setTeamGates] = useState<Record<string, number>>({});
  const [nowMs, setNowMs] = useState(0);
  const startTeamGate = (bookingId: string) => {
    const t0 = Date.now();
    setTeamGates((g) => ({ ...g, [bookingId]: Math.max(g[bookingId] ?? 0, t0 + GATE_MS) }));
    setNowMs(t0);
  };
  /** Seconds left on a teammate's cooldown (at = now; the screen's clock by default). */
  const teamGateLeft = (bookingId: string, at = nowMs) => Math.max(0, Math.ceil(((teamGates[bookingId] ?? 0) - at) / 1000));
  const anyTeamGate = Object.values(teamGates).some((u) => u > nowMs);
  useEffect(() => {
    if (!anyTeamGate) return;
    const id = setInterval(() => {
      setNowMs(Date.now());
      setTeamGates((g) => {
        const now = Date.now();
        const left = Object.fromEntries(Object.entries(g).filter(([, u]) => u > now));
        return Object.keys(left).length === Object.keys(g).length ? g : left;
      });
    }, 200);
    return () => clearInterval(id);
  }, [anyTeamGate]);

  // Count the tap gate down on the buttons.
  useEffect(() => {
    if (!gateLeft) return;
    const id = setInterval(() => setGateLeft(Math.max(0, Math.ceil((gateUntil.current - Date.now()) / 1000))), 200);
    return () => clearInterval(id);
  }, [gateLeft]);

  const goTo = (d: Date) => {
    if (ymd(d) < weekFrom || ymd(d) > to) {
      const saved = readCache<JobsReply>(jobsCacheName(d));
      setLoading(!saved);
      setData(saved);
    }
    setDay(d);
    setTab('jobs');
    scroll.current?.scrollTo({ y: 0, animated: false });
  };
  const out = () =>
    Alert.alert(t('app.logoutAsk'), t('app.logoutBody'), [
      { text: t('app.cancel'), style: 'cancel' },
      { text: t('dashboard.logout'), style: 'destructive', onPress: async () => { await signOut(); router.replace('/sign-in'); } },
    ]);
  const role = session?.staff.role === 'cleaner' ? t('app.roleCleaner') : session?.staff.role === 'driver' ? t('app.roleDriver') : (session?.staff.role ?? '');
  const hasJobs = (d: string) => (data?.jobs ?? []).some((j) => j.booking.booking_date === d);

  // Changes arrive live (below); this is the backstop for a dropped
  // connection: every 15 s, and on coming back to the app.
  // Only while this screen is in front (2026-12-16): with a chat open on top,
  // each reload redrew the whole home underneath and the chat's keyboard
  // stuttered whenever one landed mid-slide. Coming back catches up at once.
  const focused = useIsFocused();
  // A swipe from the left edge on this home screen does nothing instead of
  // closing the app (2026-12-23; the Back button still can). Only while this
  // screen is in front: with a chat open on top, the swipe closes the chat.
  useEffect(() => {
    if (!focused) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => takeLeftEdge());
    return () => sub.remove();
  }, [focused]);
  const wasAway = useRef(false);
  useEffect(() => {
    if (!focused) { wasAway.current = true; return; }
    if (wasAway.current) { wasAway.current = false; setNow(Date.now()); void load(); }
    const id = setInterval(() => { setNow(Date.now()); load(); }, 15_000);
    const sub = AppState.addEventListener('change', (st) => { if (st === 'active') { setNow(Date.now()); load(); } });
    return () => { clearInterval(id); sub.remove(); };
  }, [load, waiting.size, focused]);
  // Re-check late jobs every 15 s, like the web page.
  useEffect(() => {
    if (!focused) return;
    const id = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(id);
  }, [focused]);

  const all = useMemo(() => data?.jobs ?? [], [data]);
  // Late-job alarms on the phone (lib/jobAlarms): worked out again whenever
  // the jobs change, so a started or completed job stops ringing at once.
  const alarmStart = t('remind.start'), alarmFinish = t('remind.finish'), alarmPickup = t('remind.pickup'), alarmDriver = t('remind.driver');
  useEffect(() => {
    if (!data) return;
    syncJobAlarms(data.jobs, data.job_alerts, from, to, { start: alarmStart, finish: alarmFinish, pickup: alarmPickup, driver: alarmDriver });
    // Opened from the alert (the app was closed): coming in counts as seen.
    if (pickupRinging() && AppState.currentState === 'active' && Date.now() - cameIn < 15_000) showPickupPopup();
  }, [data, from, to, alarmStart, alarmFinish, alarmPickup, alarmDriver]);

  // "Ready for pick-up" pop-up: the pick-ups whose alert the driver just saw.
  const [pickupIds, setPickupIds] = useState<string[]>([]);
  useEffect(() => { onPickupSeen((ids) => setPickupIds(ids)); return () => onPickupSeen(null); }, []);
  const pickupJobs = useMemo(() => all.filter((j) => pickupIds.includes(j.assignment_id)), [all, pickupIds]);
  // "Your driver has arrived" pop-up (team members): from the alert, now or
  // when the app is next opened.
  const [driverPops, setDriverPops] = useState<DriverPop[]>([]);
  // Bookings whose pop-up a teammate already OK'd (live, before the jobs reload).
  const [seenAppts, setSeenAppts] = useState<string[]>([]);
  useEffect(() => { onDriverArrived(setDriverPops); return () => onDriverArrived(null); }, []);
  const driverItems = useMemo(() => driverPops.flatMap((p) => {
    const job = all.find((j) => j.assignment_id === p.id);
    // Already seen by someone on the team (OK on their phone).
    if (!job || seenAppts.includes(job.booking.id) || (parseTime(job.alert_ack_at)?.getTime() ?? 0) >= p.at) return [];
    return [{ job, at: p.at }];
  }), [all, driverPops, seenAppts]);
  // Seen by a teammate: this phone's alert and saved pop-up go too.
  useEffect(() => {
    const gone = driverPops.filter((p) => all.some((j) => j.assignment_id === p.id)
      && !driverItems.some((x) => x.job.assignment_id === p.id)).map((p) => p.id);
    if (gone.length) void dropDriverPops(gone);
  }, [driverPops, driverItems, all]);
  const cardY = useRef<Record<string, number>>({});
  const [focusId, setFocusId] = useState<string | null>(null);
  const viewPickup = (j: StaffJob) => {
    setPickupIds([]);
    const [y, m, d] = j.booking.booking_date.split('-').map(Number);
    goTo(new Date(y, m - 1, d));
    setFocusId(j.assignment_id);
  };
  // Seen without going to the card (Call / Chat on the pop-up): the alert stops.
  const seenDriver = () => {
    const seen = driverItems.map((x) => x.job);
    setDriverPops([]);
    void ackDriverArrived(seen.map((x) => x.assignment_id), seen.map((x) => x.booking.id));
    if (me) for (const x of seen) sendDriverSeen(me.tenant_id, x.booking.id, me.id);
  };
  const viewDriver = (j: StaffJob) => {
    seenDriver();
    viewPickup(j);
  };
  useEffect(() => {
    if (!focusId) return;
    const id = setTimeout(() => {
      const y = cardY.current[focusId];
      if (y != null) scroll.current?.scrollTo({ y: Math.max(0, y - 12), animated: true });
      setFocusId(null);
    }, 350);
    return () => clearTimeout(id);
  }, [focusId, key]);
  const jobs = useMemo(() => all.filter((j) => j.booking.booking_date === key).sort(byTime), [all, key]);
  const h24 = data?.time_format === '24h';
  const doneCount = jobs.filter(isDone).length;
  const busyCount = jobs.filter((j) => j.job_status === 'in_progress').length;
  // An unfinished job on an earlier day holds every later day (web: blockingJob).
  const blocking = useMemo(() => {
    if (isFuture) return null;
    return all.filter((j) => j.booking.booking_date < key && !isDone(j))
      .sort((a, b) => a.booking.booking_date.localeCompare(b.booking.booking_date) || byTime(a, b))[0] ?? null;
  }, [all, key, isFuture]);
  // Jobs are done in order: only the first unfinished one can be moved on.
  const actionable = isFuture || blocking ? null : (jobs.find((j) => !isDone(j))?.assignment_id ?? null);
  const yesterday = ymd(new Date(now - DAY));
  const late = useMemo(() => new Set(all
    .filter((j) => (j.booking.booking_date === todayKey || j.booking.booking_date === yesterday) && isLate(j, now, data?.job_alerts))
    .map((j) => j.assignment_id)), [all, todayKey, yesterday, now, data?.job_alerts]);
  // ── Booking chats (web canChat / chatJobs) ──
  const chatOn = !!data?.chat?.enabled && !!data?.chat?.roleAllowed;
  const chatJobs = useMemo(() => {
    if (!chatOn) return [];
    const seen = new Set<string>();
    return all.filter((j) => {
      if (!j.chat_open || seen.has(j.booking.id)) return false;
      seen.add(j.booking.id);
      return true;
    });
  }, [all, chatOn]);
  const me = session?.staff;
  useEffect(() => { if (me) setMineRule((m) => m.sender_type === 'staff' && String(m.sender_id ?? '') === me.id); }, [me]);
  useKeepChats(session?.token, me?.tenant_id, chatJobs.map((j) => j.booking.id), 20_000);

  // ── Live (web: tenant-<id>-assignments) ──
  // A teammate's or driver's status tap patches the cards the moment it
  // happens; anything else about the jobs (assignment edits, photos) reloads
  // them. A chat message on one of my bookings refreshes that chat and chimes
  // (once per message, with the chat's own live copy).
  const liveTopics = me?.tenant_id ? [`tenant-${me.tenant_id}-assignments`] : [];
  // Teammates' holds, by booking. Each lapses after HOLD_MS; Arrived landing
  // (the live `changed`) or their Cancel clears it sooner.
  const [holds, setHolds] = useState<Record<string, Hold>>({});
  const dropHold = (bookingId: string, memberId?: string) => setHolds((h) => {
    if (!h[bookingId] || (memberId && h[bookingId].memberId !== memberId)) return h;
    const next = { ...h }; delete next[bookingId]; return next;
  });
  useEffect(() => {
    const ends = Object.values(holds).map((x) => x.until);
    if (!ends.length) return;
    const id = setTimeout(() => setHolds((h) => {
      const now = Date.now();
      return Object.fromEntries(Object.entries(h).filter(([, x]) => x.until > now));
    }), Math.max(0, Math.min(...ends) - Date.now()) + 50);
    return () => clearTimeout(id);
  }, [holds]);
  useLiveTopics(liveTopics, (_topic, event, p) => {
    if (event === 'joined') { load(); return; }
    if (event === 'chat_message') {
      if (!p?.appointmentId) return;
      if (session?.token) void refreshChat(session.token, String(p.appointmentId));
      if (p.sender_id !== me?.id && p.id && !isAuto(p)) playIncoming(`b:${p.appointmentId}`, String(p.id), false, bookingBanner(String(p.appointmentId), String(p.preview?.name ?? ''), String(p.preview?.text ?? '')));
      return;
    }
    if (event === 'step_hold') {
      if (!p?.appointmentId || !p?.memberId || p.memberId === me?.id) return;
      if (p.on) setHolds((h) => ({ ...h, [p.appointmentId]: { by: String(p.name || ''), memberId: String(p.memberId), until: Date.now() + HOLD_MS } }));
      else dropHold(String(p.appointmentId), String(p.memberId));
      return;
    }
    if (event === 'driver_seen') {
      // A teammate tapped OK on "Your driver has arrived": mine closes too.
      if (!p?.appointmentId || p.memberId === me?.id) return;
      setSeenAppts((v) => (v.includes(String(p.appointmentId)) ? v : [...v, String(p.appointmentId)]));
      return;
    }
    if (event === 'step_gate') {
      if (!p?.appointmentId || !p?.memberId || p.memberId === me?.id) return;
      // Move my card on this job to the teammate's new step first, so the
      // countdown runs on the next button (not the old one, then a flip).
      if (p.status && STEPS.includes(String(p.status))) {
        const st = String(p.status);
        const at = new Date();
        const stamp = `${ymd(at)} ${at.toTimeString().slice(0, 8)}`;
        setData((d) => d ? { ...d, jobs: d.jobs.map((j) => {
          if (j.booking.id !== p.appointmentId || j.kind !== 'team') return j;
          if (STEPS.indexOf(st) <= STEPS.indexOf(j.job_status)) return j;
          localAt.current[j.assignment_id] = at.getTime();
          return {
            ...j, job_status: st,
            ...(st === 'arrived' && !j.arrived_at ? { arrived_at: stamp } : {}),
            ...(st === 'in_progress' && !j.started_at ? { started_at: stamp } : {}),
            ...(st === 'done' && !j.completed_at ? { completed_at: stamp } : {}),
          };
        }) } : d);
        dropHold(String(p.appointmentId));
      }
      startTeamGate(String(p.appointmentId));
      return;
    }
    if (event !== 'changed') return;
    if (p?.appointmentId && p?.kind === 'team') {
      dropHold(String(p.appointmentId));
      // Backup for a missed step_gate: a teammate's change starts the cooldown
      // here unless it's already counting.
      if (p.member_id && p.member_id !== me?.id && !teamGateLeft(String(p.appointmentId), Date.now())
        && (localAt.current[Object.values(data?.jobs ?? []).find((j) => j.booking.id === p.appointmentId && j.kind === 'team')?.assignment_id ?? ''] ?? 0) < Date.now() - 8_000) {
        startTeamGate(String(p.appointmentId));
      }
    }
    if (p?.source !== 'staff-status' || !p?.appointmentId || !p?.job_status) { load(); return; }
    setData((d) => d ? { ...d, jobs: d.jobs.map((j) => {
      if (j.booking.id !== p.appointmentId) return j;
      let jj = j;
      if (p.chat_open != null) jj = { ...jj, chat_open: !!p.chat_open };
      const own = p.kind === 'team' ? jj.kind === 'team' : jj.assignment_id === p.assignmentId;
      // My own tap a moment ago wins over an out-of-order copy.
      const mineJustNow = (localAt.current[jj.assignment_id] ?? 0) > Date.now() - 8_000;
      if (own && !mineJustNow) {
        jj = { ...jj, job_status: p.job_status, arrived_at: p.arrived_at ?? jj.arrived_at, started_at: p.started_at ?? jj.started_at, completed_at: p.completed_at ?? jj.completed_at };
      }
      if (p.kind === 'team') {
        if (jj.kind === 'driver' && jj.team_members.length) jj = { ...jj, team_members: jj.team_members.map((m) => ({ ...m, status: p.job_status })) };
        if (jj.kind === 'driver' && jj.team_time) {
          const tt = jj.team_time;
          const nowIso = new Date().toISOString();
          jj = { ...jj, team_time: {
            ...tt,
            started_at: tt.started_at ?? p.started_at ?? (p.job_status === 'in_progress' || p.job_status === 'done' ? nowIso : null),
            completed_at: p.job_status === 'done' ? (p.completed_at ?? tt.completed_at ?? nowIso) : null,
          } };
        }
      } else if (jj.kind === 'team') {
        const key = p.driver_leg === 'send' ? 'send_drivers' : p.driver_leg === 'pickup' ? 'pickup_drivers' : null;
        if (key && jj[key]?.length) jj = { ...jj, [key]: jj[key]!.map((d) => (p.member_id && d.id === p.member_id ? { ...d, status: p.job_status } : d)) };
      }
      return jj;
    }) } : d);
  });

  // Live vans: only while a driver on one of today's jobs is On The Way.
  const driversEnRoute = all.some((j) => j.booking.booking_date === todayKey
    && [...(j.send_drivers ?? []), ...(j.pickup_drivers ?? [])].some((d) => d.status === 'in_progress'));
  const fleet = useFleet(session?.token, driversEnRoute && focused);
  const chats = useChatStore();
  const reads = useSyncExternalStore(readsSubscribe, readsSnapshot);
  const unreadChat = (bookingId: string) => {
    const last = lastReal(chats.messagesOf(bookingId));
    return !!last && !isMine(last) && last.created_at > (reads[bookingId] ?? '');
  };
  // Team chats (web useTeamChat): the list, live on my own topic.
  useKeepTeam(session?.token, null, me?.id);
  const teamStore = useTeamStore();
  const teamAnyUnread = !!me && !!teamStore.threads?.threads.some((th) => teamUnread(th.thread_key, me.id));
  const anyUnread = teamAnyUnread || chatJobs.some((j) => unreadChat(j.booking.id));
  const openTeam = (c: { id: string; name: string; channel: string; sub?: string }) => {
    router.push({ pathname: '/chat/team', params: { key: c.id.slice(2), title: c.name, sub: c.sub ?? '', channel: c.channel, h24: h24 ? '1' : '0' } });
  };
  const openChat = (j: StaffJob) => {
    const d = new Date(`${j.booking.booking_date}T00:00:00`);
    const st = j.booking.start_time?.slice(0, 5) ?? '';
    const [hh, mm] = st.split(':').map(Number);
    const time = st ? (h24 ? st : `${((hh + 11) % 12) + 1}:${String(mm).padStart(2, '0')} ${hh >= 12 ? 'PM' : 'AM'}`) : '';
    router.push({ pathname: '/chat/[id]', params: {
      id: j.booking.id,
      title: j.booking.customer_name || j.booking.service_name || '',
      sub: [j.booking.service_name, `${fmtDate(lang, d, 'dayMonth')}${time ? ` · ${time}` : ''}`].filter(Boolean).join(' · '),
      team: j.team_members.map((m) => m.name).join('|'),
      sendDrivers: (j.send_drivers ?? []).map((x) => x.name).join('|'),
      pickupDrivers: (j.pickup_drivers ?? []).map((x) => x.name).join('|'),
      h24: h24 ? '1' : '0',
      avatar: j.booking.customer_avatar_url ?? '',
      member: j.booking.is_member ? '1' : '',
    } });
  };

  const holiday = data?.holidays.find((h) => h.holiday_date === key);
  const off = data?.offDays.find((o) => o.off_date === key);
  const short = (d: Date) => fmtDate(lang, d, 'dayMonthYear');

  // Settings → Team → Arrival photo: Arrived on a team card opens the photo
  // pop-up instead; Arrived goes through with the photo (arriveWithPhoto).
  const [arriving, setArriving] = useState<StaffJob | null>(null);
  // Tell the teammates "I'm taking the arrival photo" (on) or "cancelled" (off).
  const hold = (job: StaffJob, on: boolean) => {
    if (me) sendHold(me.tenant_id, job.booking.id, me.id, me.name, on);
  };
  const openArrive = (job: StaffJob) => { setArriving(job); hold(job, true); };
  const cancelArrive = () => { if (arriving) hold(arriving, false); setArriving(null); };
  const tapStep = (job: StaffJob, status: string) => {
    if (job.kind === 'team' && teamGateLeft(job.booking.id, new Date().getTime()) > 0) return;
    if (status === 'arrived' && job.kind === 'team' && data?.arrive_photo) { openArrive(job); return; }
    void advance(job, status);
  };
  const takeOver = (job: StaffJob) => {
    const who = holds[job.booking.id]?.by ?? '';
    Alert.alert(t('hold.title', { name: who }), t('hold.body'), [
      { text: t('arrivePop.cancel'), style: 'cancel' },
      { text: t('hold.take'), onPress: () => { dropHold(job.booking.id); openArrive(job); } },
    ]);
  };
  // Like a step tap: the card moves to Arrived on screen at once (and old
  // refreshes can't move it back), then Arrived is saved and the photo is
  // shrunk and sent in the background.
  const arriveWithPhoto = (job: StaffJob, raw: RawPhoto) => {
    const at = new Date().toISOString();
    setArriving(null);
    showStep(job, 'arrived');
    void (async () => {
      let changed: boolean | undefined;
      try {
        changed = (await authed((tk) => staffUpdateStatus(tk, job.assignment_id, 'arrived', at))).changed;
      } catch (e) {
        // Arrived needs its photo, so nothing is queued: back to how it was.
        delete localAt.current[job.assignment_id];
        setData((d) => (d ? { ...d, jobs: d.jobs.map((j) => (j.assignment_id === job.assignment_id ? job : j)) } : d));
        setError(isNoConnection(e) ? t('arrivePop.noNet') : (e as Error).message || t('misc.failedUpdate'));
        hold(job, false);
        return;
      }
      void load();
      // A teammate's Arrived got there first: they sent the photo, not us.
      if (changed === false) { setError(t('arrivePop.already')); return; }
      const bookingId = job.booking.id;
      const m = { id: uuid(), sender_type: 'staff' as const, sender_id: me!.id, sender_role: me!.role, sender_name: me!.name || 'Staff', body: '', created_at: new Date().toISOString() };
      putOutgoing(bookingId, { ...m, pending: true, failed: null });
      try {
        // Smaller than a chat photo (about 150–250 KB), so it goes quickly.
        const photo = await shrinkPhoto(raw, 1280, 0.6);
        const r = await authed((tk) => chatSendFile(tk, bookingId, photo, m.id, m.created_at));
        putOutgoing(bookingId, { ...m, ...(r?.message ?? {}), pending: false, failed: null });
      } catch (x) {
        putOutgoing(bookingId, { ...m, pending: false, failed: isNoConnection(x) ? 'No connection' : (x as Error).message });
        setError(t('arrivePop.photoFailed'));
      }
    })();
  };

  /** The card shows the new step at once; the tap gate starts. */
  const showStep = (job: StaffJob, status: string) => {
    const tapped = new Date().getTime();
    // A driver's last tap ends that card, so it doesn't hold up the next one.
    if (!(job.kind === 'driver' && status === 'done')) {
      gateUntil.current = tapped + GATE_MS;
      setGateLeft(GATE_MS / 1000);
    }
    if (job.kind === 'team' && me) sendGate(me.tenant_id, job.booking.id, me.id, status);
    const updated = (j: StaffJob): StaffJob => {
      if (j.assignment_id !== job.assignment_id) return j;
      const local = new Date();
      const stamp = `${ymd(local)} ${local.toTimeString().slice(0, 8)}`;
      return {
        ...j, job_status: status,
        ...(status === 'arrived' ? { arrived_at: stamp } : {}),
        ...(status === 'in_progress' ? { started_at: stamp } : {}),
        ...(status === 'done' ? { completed_at: stamp } : {}),
      };
    };
    animate();
    localAt.current[job.assignment_id] = tapped;
    setData((d) => (d ? { ...d, jobs: d.jobs.map(updated) } : d));
  };

  const advance = async (job: StaffJob, status: string) => {
    if (new Date().getTime() < gateUntil.current) return;
    const stampAt = new Date().toISOString();
    const prev = data;
    showStep(job, status);
    try {
      await authed((tk) => staffUpdateStatus(tk, job.assignment_id, status, stampAt));
      load();
    } catch (e) {
      if (isNoConnection(e)) {
        await outbox.queue({ assignmentId: job.assignment_id, status, at: stampAt });
        setWaiting((w) => new Set(w).add(job.assignment_id));
      } else {
        setData(prev);
        setError((e as Error).message || t('misc.failedUpdate'));
      }
    }
  };

  const dateText = fmtDate(lang, day, 'weekdayDayMonth');
  const blockDate = blocking ? new Date(`${blocking.booking.booking_date}T00:00:00`) : null;

  return (
    <SafeAreaView edges={['top']} style={remapStyle(s.root, themeMode)}>
      {tab === 'jobs' && (
        <View style={s.bar}>
          <MyPhoto token={session!.token} />
          <View style={s.flex}>
            <Text style={s.who} numberOfLines={1}>{session?.staff.name}</Text>
            <Text style={s.role} numberOfLines={1}>{role} · {session?.company}</Text>
          </View>
        </View>
      )}

      {tab === 'profile' ? (
        <ProfileTab token={session!.token} staffId={session?.staff?.id ?? ""} name={session?.staff.name ?? ''} role={role} company={session?.company ?? ''} onLogout={out} />
      ) : tab === 'chats' ? (
        <DarkChat><ChatsList token={session!.token} me={{ id: me!.id, name: me!.name }} h24={h24} jobs={chatJobs} onOpenBooking={openChat} onOpenTeam={openTeam} /></DarkChat>
      ) : (
      <ScrollView
        ref={scroll}
        contentContainerStyle={s.scroll}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await load(); setRefreshing(false); }} />}>
        {waiting.size > 0 && (
          <View style={[s.banner, s.amberBanner]}><Text style={s.amberText}>{t('app.waiting', { n: waiting.size })}</Text></View>
        )}
        {!!error && <View style={[s.banner, s.redBanner]}><Text style={s.redText}>{error === 'offline' ? t('app.offlineList') : error}</Text></View>}

        <View style={s.stats}>
          <Stat k={t('dashboard.jobs')} v={jobs.length} color={c.ink} first />
          <Stat k={t('dashboard.inProgress')} v={busyCount} color="#d97706" />
          <Stat k={t('dashboard.completed')} v={doneCount} color="#059669" />
        </View>

        <View style={s.weekCard}>
          <View style={s.weekHead}>
            <Pressable hitSlop={10} onPress={() => goTo(new Date(day.getTime() - 7 * DAY))}><ChevronLeft size={18} color={c.faint} /></Pressable>
            <Text style={s.month}>{fmtDate(lang, week[3], 'monthYear')}</Text>
            <Pressable hitSlop={10} onPress={() => goTo(new Date(day.getTime() + 7 * DAY))}><ChevronRight size={18} color={c.faint} /></Pressable>
          </View>
          <View style={s.days}>
            {week.map((d) => {
              const ds = ymd(d);
              const sel = ds === key;
              const hol = data?.holidays.some((h) => h.holiday_date === ds);
              const offd = data?.offDays.some((o) => o.off_date === ds);
              const dot = offd ? '#f59e0b' : hol ? '#ef4444' : hasJobs(ds) ? BLUE : null;
              return (
                <Pressable key={ds} onPress={() => goTo(d)} style={({ pressed }) => [s.day, sel && s.daySel, pressed && !sel && s.dayDown]}>
                  <Text style={[s.dayNum, !sel && offd && s.dayOff, !sel && !offd && hol && { color: '#ef4444' }, !sel && !offd && !hol && ds === todayKey && { color: BLUE }, sel && { color: '#fff' }]}>{d.getDate()}</Text>
                  <Text style={[s.dayName, sel && { color: 'rgba(255,255,255,0.8)' }]}>{fmtDate(lang, d, 'weekdayShort')}</Text>
                  <View style={[s.dayDot, dot ? { backgroundColor: sel ? '#fff' : dot } : null]} />
                </Pressable>
              );
            })}
          </View>
        </View>

        {blocking && blockDate && jobs.length > 0 && (
          <View style={[s.banner, s.amberBanner]}>
            <Text style={[s.amberText, s.bold]}>{t('dashboard.blockedTitle')}</Text>
            <Text style={s.amberText}>{t('dashboard.blockedBody', { date: short(blockDate) })}</Text>
            <Pressable onPress={() => goTo(blockDate)} style={({ pressed }) => [s.goBtn, pressed && { opacity: 0.85 }]}>
              <Text style={s.goText}>{t('dashboard.blockedGo')}</Text>
            </Pressable>
          </View>
        )}
        {isFuture && jobs.length > 0 && (
          <View style={[s.banner, s.greyBanner]}><Text style={s.greyText}>{t('dashboard.futureLocked', { date: short(day) })}</Text></View>
        )}
        {(holiday || off) && jobs.length > 0 && <DayBanners holiday={holiday} off={off} />}

        <Text style={s.dateLine}>{dateText}</Text>
        {loading && !data ? (
          <ActivityIndicator style={{ marginTop: 30 }} color={c.sub} />
        ) : jobs.length === 0 ? (
          holiday || off
            ? <DayHero holiday={holiday} off={off} dateText={fmtDate(lang, day, 'weekdayDayMonth')} />
            : <View style={s.empty}><Text style={s.emptyText}>{t('dashboard.noJobs', { date: short(day) })}</Text></View>
        ) : (
          jobs.map((j, i) => (
            <View key={j.assignment_id} onLayout={(e) => { cardY.current[j.assignment_id] = e.nativeEvent.layout.y; }}>
            <JobCard
              job={j}
              idx={i + 1}
              h24={h24}
              now={now}
              active={actionable === j.assignment_id}
              late={late.has(j.assignment_id)}
              gateLeft={j.kind === 'team' ? Math.max(gateLeft, teamGateLeft(j.booking.id)) : gateLeft}
              waiting={waiting.has(j.assignment_id)}
              onAdvance={(st) => tapStep(j, st)}
              heldBy={j.kind === 'team' ? holds[j.booking.id]?.by : undefined}
              onTakeOver={() => takeOver(j)}
              onOpenChat={chatOn && j.chat_open ? () => openChat(j) : undefined}
              chatUnread={unreadChat(j.booking.id)}
              fleet={fleet}
              mapHost={session?.host}
              collect={data?.collect_payment && me ? { authed, cacheKey: `${me.tenant_id}:${me.id}`, onCollected: () => void load() } : undefined}
            />
            </View>
          ))
        )}
      </ScrollView>
      )}

      <ArrivePhoto job={arriving} onClose={cancelArrive} onTaken={arriveWithPhoto} />
      <PickupReady jobs={pickupJobs} h24={h24} meId={me?.id} onOk={(j) => { void ackPickupAlerts(); viewPickup(j); }}
        onSeen={() => { void ackPickupAlerts(); setPickupIds([]); }} />
      {!pickupJobs.length && <DriverArrived items={driverItems} h24={h24} meId={me?.id} onOk={viewDriver} onSeen={seenDriver} />}

      <SafeAreaView edges={['bottom']} style={remapStyle(s.tabBar, themeMode)}>
        {([['jobs', t('nav.jobs'), Briefcase], ['chats', t('nav.chats'), MessageCircle], ['profile', t('nav.profile'), UserRound]] as const).map(([id, label, Icon]) => {
          const on = tab === id;
          return (
            <Pressable key={id} onPress={() => setTab(id)} style={({ pressed }) => [s.tabBtn, pressed && { opacity: 0.7 }]}>
              {on && <View style={s.tabLine} />}
              <View>
                <Icon size={20} color={on ? BLUE : '#374151'} />
                {id === 'chats' && anyUnread && <View style={s.tabDot} />}
              </View>
              <Text style={[s.tabText, on && s.tabOn]}>{label}</Text>
            </Pressable>
          );
        })}
      </SafeAreaView>
    </SafeAreaView>
  );
}

const BLUE = '#1f80ff';
/** When the driver last came into the app (launch or back from the
 *  background): jobs loaded soon after that show the pick-up pop-up. */
let cameIn = Date.now();
AppState.addEventListener('change', (st) => { if (st === 'active') cameIn = Date.now(); });

const STEPS = ['pending', 'on_the_way', 'arrived', 'in_progress', 'done'];

function Stat({ k, v, color, first }: { k: string; v: number; color: string; first?: boolean }) {
  return (
    <View style={[s.stat, !first && s.statLine]}>
      <Text style={[s.statV, { color }]}>{v}</Text>
      <Text style={s.statK}>{k}</Text>
    </View>
  );
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#f9fafb' },
  scroll: { padding: 16, paddingBottom: 24 },
  flex: { flex: 1 },
  bold: { fontWeight: '800', marginBottom: 2 },
  bar: { flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: '#fff', paddingHorizontal: 16, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: '#f3f4f6' },
  who: { fontSize: 16, fontWeight: '700', color: '#111827' },
  role: { fontSize: 13, fontWeight: '600', color: '#6b7280' },
  banner: { borderRadius: 10, borderWidth: 1, paddingHorizontal: 12, paddingVertical: 9, marginBottom: 12 },
  amberBanner: { backgroundColor: '#fffbeb', borderColor: '#fde68a' },
  amberText: { color: '#92400e', fontSize: 14, fontWeight: '600' },
  greyBanner: { backgroundColor: '#f9fafb', borderColor: '#e5e7eb' },
  greyText: { color: '#6b7280', fontSize: 14, fontWeight: '600' },
  redBanner: { backgroundColor: '#fef2f2', borderColor: '#fecaca' },
  redText: { color: '#b91c1c', fontSize: 14, fontWeight: '600' },
  goBtn: { alignSelf: 'flex-start', marginTop: 8, backgroundColor: '#d97706', borderRadius: 10, paddingHorizontal: 14, paddingVertical: 7 },
  goText: { color: '#fff', fontSize: 14, fontWeight: '700' },
  // One slim card, three columns split by hairlines.
  stats: { flexDirection: 'row', backgroundColor: '#fff', borderWidth: 1, borderColor: '#f3f4f6', borderRadius: 16, paddingVertical: 12, marginBottom: 12 },
  stat: { flex: 1, alignItems: 'center' },
  statLine: { borderLeftWidth: StyleSheet.hairlineWidth, borderLeftColor: '#e5e7eb' },
  statV: { fontSize: 22, fontWeight: '700', lineHeight: 26 },
  statK: { fontSize: 12, fontWeight: '600', color: '#6b7280', marginTop: 2 },
  weekCard: { backgroundColor: '#fff', borderWidth: 1, borderColor: '#f3f4f6', borderRadius: 16, paddingHorizontal: 10, paddingVertical: 10, marginBottom: 16 },
  weekHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 6, marginBottom: 6 },
  month: { fontSize: 15, fontWeight: '700', color: '#374151' },
  days: { flexDirection: 'row', gap: 4 },
  day: { flex: 1, alignItems: 'center', paddingVertical: 7, borderRadius: 12 },
  daySel: { backgroundColor: BLUE },
  dayDown: { backgroundColor: '#f3f4f6' },
  dayNum: { fontSize: 17, fontWeight: '700', color: '#374151' },
  dayOff: { color: '#d97706', textDecorationLine: 'line-through' },
  dayName: { fontSize: 11, fontWeight: '600', color: '#9ca3af', marginTop: 2 },
  dayDot: { width: 4, height: 4, borderRadius: 2, marginTop: 4 },
  dateLine: { fontSize: 14, fontWeight: '600', color: '#9ca3af', marginBottom: 10, marginLeft: 2 },
  empty: { backgroundColor: '#fff', borderRadius: 16, borderWidth: 1, borderColor: '#f3f4f6', padding: 28, alignItems: 'center' },
  emptyText: { color: '#9ca3af', fontSize: 15, fontWeight: '600' },
  tabBar: { flexDirection: 'row', backgroundColor: '#fff', borderTopWidth: 1, borderTopColor: '#e5e7eb', paddingTop: 10, paddingHorizontal: 12 },
  tabBtn: { flex: 1, alignItems: 'center', gap: 4, paddingVertical: 6 },
  tabLine: { position: 'absolute', top: -10, left: 12, right: 12, height: 3, borderBottomLeftRadius: 3, borderBottomRightRadius: 3, backgroundColor: BLUE },
  tabDot: { position: 'absolute', top: -3, right: -4, width: 10, height: 10, borderRadius: 5, backgroundColor: '#ef4444', borderWidth: 2, borderColor: '#fff' },
  tabText: { fontSize: 13, fontWeight: '700', color: '#374151' },
  tabOn: { color: BLUE, fontWeight: '800' },
});
