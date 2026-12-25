// The Appointments page, as the web admin's (pages/AppointmentsPage.tsx):
// Day / 3 Day / Week / Month, Today, swipe left and right for the next or
// previous period on a phone (arrows on a wide screen), service-coloured cards
// placed by time with the web's payment pill, crown and note icon, the red
// "now" line, greyed hours outside opening hours and on public holidays, the
// holiday and off-duty chips in the day header, and — with Team & Driver on —
// the crew on each Day-view card and the Assign Team & Driver dialog. A tap
// opens the appointment; a long press picks a card up to move it to another
// day / time (or, Team & Driver in Day view, to swap it with a same-time card).
import { addDays, eachDayOfInterval, endOfMonth, format, getDay, isToday, startOfMonth, startOfWeek } from 'date-fns';
import { memo, startTransition, useCallback, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentRef, type ReactNode } from 'react';
import {
  ActivityIndicator, Animated, AppState, Easing, PanResponder, Pressable, ScrollView, StyleSheet, Text, Vibration, View,
  type LayoutChangeEvent,
  type ViewProps,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react-native';
import { HoldTheme, remapStyle, useThemeMode } from './theme/dark';
import { readCache, writeCache } from '@/lib/cache';
import { useAdmin } from './AdminData';
import { useMenu } from './Shell';
import { blue, gray, Key } from './ui';
import { tell } from './dialogs';
import { supabase } from './supabase';
import {
  CELL_H, END_H, HEADER_H, START_H, STATUS_BG, cardStyleFromColor, fmtHour, isMemberOnDate, layoutDay, priceMemberAddonSet, resolveSlotPrice,
} from './calendar';
import { AppointmentDetail } from './AppointmentDetail';
import { BookingActivityButton } from './BookingActivity';
import { fetchAdminChat } from './pages/chats/BookingChat';
import { EditBooking } from './EditBooking';
import { NewBooking } from './NewBooking';
import { BookingCard, CardStub, type CardGesture } from './calendar/BookingCard';
import { rotationReady, setNativeHidden } from './rotationGate';
import { usePageActive } from './pageActive';
import { HolidayChip, OffDayChip } from './calendar/DayChips';
import { TeamAssignmentModal } from './calendar/Team';
import { useBookingActions } from './web/bookingActions';
import { useUpdateBooking } from './web/billing';
import { useRealtimeBilling } from './web/billingExtra';
import { useRealtimeCustomers } from './web/customersExtra';
import { useAssignments, useRealtimeAssignments, useRealtimeBookings } from './web/assignments';
import { useCalendarMaps, serviceChangedSinceBill } from './web/calendarMaps';
import {
  bookingsQuery, publicHolidaysQuery, staffOffDaysQuery, useAddons, useBookings, usePeakPricingRules, usePublicHolidays, useServices, useSettings,
  useStaffOffDays, useWorkingHours,
} from './web/data';
import { notifyBooking } from './web/notify';
import { applyPeak, peakServiceMember, type PeakRule } from './web/peakPricing';
import { serviceSlotMinutes } from './web/serviceDuration';
import { useStaff } from './web/settingsData';
import type { Booking } from './web/types';

type View4 = 'day' | '3day' | 'week' | 'month';

// Where the calendar was when the admin last left the page (view, period and
// scroll position), as on the web.
let lastCalendar: { view: View4; date: Date; scrollTop: number } | null = null;

// Helpers that keep a function the same object while what it reads is the
// same, so the calendar on screen isn't redrawn by every unrelated update.
const isEmpty = (x: unknown) => x != null && typeof x === 'object' && (Array.isArray(x) ? x.length === 0 : Object.keys(x).length === 0);
const sameDeps = (a: unknown[], b: unknown[]) => a.length === b.length && a.every((x, i) => x === b[i] || (isEmpty(x) && isEmpty(b[i])));
/** `fn`, kept as the earlier one while `deps` are the same (an empty list or
 *  object counts as the same as another empty one). */
function useSameFn<F>(fn: F, deps: unknown[]): F {
  const r = useRef<{ deps: unknown[]; fn: F } | null>(null);
  if (!r.current || !sameDeps(r.current.deps, deps)) r.current = { deps, fn };
  return r.current.fn;
}
/** One function object for good that always runs the latest `fn` (for
 *  actions run from events and effects, never while drawing). */
function useLatestFn<A extends unknown[], R>(fn: (...a: A) => R): (...a: A) => R {
  const latest = useRef(fn); latest.current = fn;
  return useRef((...a: A) => latest.current(...a)).current;
}

// One view's period for a date, as a kept (built-ahead) period: its days and
// the bookings, holidays, days off and assignments for them. Loads nothing
// while `on` is false.
function useViewPeriod(tenantId: string, v: View4, date: Date, services: { id: string }[], teamDriver: boolean, on: boolean) {
  const r = periodRange(v, shiftPeriod(v, date, -1), 1);
  const tid = on ? tenantId : '';
  const { data: all } = useBookings(tid, r);
  const { data: hol = EMPTY_LIST } = usePublicHolidays(tid, r.startDate, r.endDate);
  const { data: off = EMPTY_LIST } = useStaffOffDays(tid, r.startDate, r.endDate);
  const { data: asg } = useAssignments(tid, r.startDate, r.endDate, teamDriver && on);
  const bookings = useMemo(() => all && calendarBookings(all, services), [all, services]);
  const holidayMap = useMemo(() => holidayMapOf(hol as any), [hol]);
  const offByDate = useMemo(() => offByDateOf(off as any), [off]);
  const t = date.getTime();
  const days = useMemo(() => periodDays(v, new Date(t)), [v, t]);
  return useMemo<PeriodData | null>(() => (!on || !bookings || v === 'month') ? null : ({
    key: `${v}:${format(days[0], 'yyyy-MM-dd')}`, days: sameDays(`${v}:${format(days[0], 'yyyy-MM-dd')}`, days), bookings, holidayMap, offByDate, assignmentMap: asg,
    active: false, offset: 0,
  }), [on, bookings, v, days, holidayMap, offByDate, asg]);
}
const EMPTY_LIST: any[] = [];
// One list of days per period, kept as the same object, so a period built
// ahead isn't redrawn just because its days were worked out again.
const daysByKey = new Map<string, Date[]>();
function sameDays(key: string, d: Date[]): Date[] {
  const old = daysByKey.get(key);
  if (old && old.length === d.length && old.every((x, i) => x.getTime() === d[i].getTime())) return old;
  if (daysByKey.size > 300) daysByKey.clear();
  daysByKey.set(key, d);
  return d;
}

// One queue for building cards off screen: one piece (a day or two of cards)
// at a time with a gap after each, so the phone draws each piece before the
// next and no single frame stalls. Side periods (pri 0) go before ones built
// ahead (pri 1).
const buildQ: { fn: () => void; pri: number; seq: number }[] = [];
let buildBusy = false;
let buildSeq = 0;
// Side periods building right now (they go first: the queue waits for them).
let sidesBuilding = 0;
// The queue also waits while a finger is on the calendar and a moment after a
// swipe or scroll ends, so building never competes with moving the screen.
let buildHoldUntil = 0;
const holdBuild = (ms: number) => { buildHoldUntil = Math.max(buildHoldUntil, Date.now() + ms); };
const releaseBuild = (ms: number) => { buildHoldUntil = Date.now() + ms; };
// The days are sliding (a finger dragging them or the swipe settling). Cards
// that build a few each frame wait for that to stop, so every frame of a
// swipe only moves the screen (the unfinished ones show as boxes meanwhile).
let pagerMovingUntil = 0;
const pagerMoving = () => Date.now() < pagerMovingUntil;
// requestAnimationFrame, but not while the days are sliding.
function stillFrame(fn: () => void) {
  let id = 0;
  const tick = () => { if (pagerMoving()) id = requestAnimationFrame(tick); else fn(); };
  id = requestAnimationFrame(tick);
  return () => cancelAnimationFrame(id);
}
function pumpBuild() {
  if (buildBusy || !buildQ.length) return;
  buildBusy = true;
  setTimeout(() => {
    buildBusy = false;
    if (sidesBuilding > 0 || Date.now() < buildHoldUntil) { pumpBuild(); return; }
    // One period at a time, in the order they came (so the likeliest next
    // one is finished first, not all of them half-done).
    let i = 0;
    for (let j = 1; j < buildQ.length; j++) {
      const a = buildQ[j], b = buildQ[i];
      if (a.pri < b.pri || (a.pri === b.pri && a.seq < b.seq)) i = j;
    }
    const it = buildQ.splice(i, 1)[0];
    it?.fn();
    pumpBuild();
  }, 45);
}
function queueBuild(fn: () => void, pri: number, seq: number) {
  const it = { fn, pri, seq };
  buildQ.push(it);
  pumpBuild();
  return () => { const i = buildQ.indexOf(it); if (i >= 0) buildQ.splice(i, 1); };
}

// The days a Day / 3 Day / Week view shows for a date (none for Month).
function periodDays(view: View4, date: Date): Date[] {
  if (view === 'day') return [date];
  if (view === '3day') return [date, addDays(date, 1), addDays(date, 2)];
  if (view === 'month') return [];
  const ws = startOfWeek(date, { weekStartsOn: 1 });
  return Array.from({ length: 7 }, (_, i) => addDays(ws, i));
}
// The date `dir` periods away (what a swipe moves to).
function shiftPeriod(view: View4, date: Date, dir: 1 | -1): Date {
  if (view === 'month') return new Date(date.getFullYear(), date.getMonth() + dir, 1);
  return addDays(date, dir * (view === 'day' ? 1 : view === '3day' ? 3 : 7));
}
// Cancelled bookings drop off the admin calendar; each card's length is the
// service's duration for that start time (as on the web).
// Cached per (bookings list, services list), so returning to a period gives
// the very same card objects and its built cards are reused as they are.
const calBookingsCache = new WeakMap<Booking[], { services: unknown; out: Booking[] }>();
function calendarBookings(all: Booking[], services: { id: string }[]): Booking[] {
  const hit = calBookingsCache.get(all);
  if (hit && hit.services === services) return hit.out;
  const out = calendarBookingsRaw(all, services);
  calBookingsCache.set(all, { services, out });
  return out;
}
function calendarBookingsRaw(all: Booking[], services: { id: string }[]): Booking[] {
  const byId = new Map(services.map((sv) => [sv.id, sv]));
  return all.filter((b) => b.status !== 'cancelled').map((b) => {
    const mins = serviceSlotMinutes(byId.get(b.service_id) as any, b.start_time);
    return mins ? ({ ...b, service_duration_minutes: mins } as Booking) : b;
  });
}
// (Cached per list, so a period built ahead and the same period shown get the
// very same maps, and its built parts are reused as they are.)
const holMaps = new WeakMap<object, Record<string, string>>();
function holidayMapOf(holidays: { holiday_date: string; name: string }[]) {
  let m = holMaps.get(holidays);
  if (!m) { m = Object.fromEntries(holidays.map((h) => [h.holiday_date, h.name])) as Record<string, string>; holMaps.set(holidays, m); }
  return m;
}
const offMaps = new WeakMap<object, Map<string, string[]>>();
function offByDateOf(offDays: { off_date: string; team_member_id: string }[]) {
  let c = offMaps.get(offDays);
  if (!c) { c = offByDateRaw(offDays); offMaps.set(offDays, c); }
  return c;
}
function offByDateRaw(offDays: { off_date: string; team_member_id: string }[]) {
  const m = new Map<string, string[]>(); // date → member_id[]
  for (const o of offDays) {
    const list = m.get(o.off_date) ?? [];
    list.push(o.team_member_id); m.set(o.off_date, list);
  }
  return m;
}

// The first and last date of the period `dir` steps away (as the calendar
// works them out for its own period).
function periodRange(view: View4, date: Date, dir: 1 | -1) {
  const f = (d: Date) => format(d, 'yyyy-MM-dd');
  if (view === 'month') {
    const d = new Date(date.getFullYear(), date.getMonth() + dir, 1);
    return { startDate: f(startOfMonth(d)), endDate: f(endOfMonth(d)) };
  }
  const d = addDays(date, dir * (view === 'day' ? 1 : view === '3day' ? 3 : 7));
  if (view === 'day') return { startDate: f(d), endDate: f(d) };
  if (view === '3day') return { startDate: f(d), endDate: f(addDays(d, 2)) };
  const ws = startOfWeek(d, { weekStartsOn: 1 });
  return { startDate: f(ws), endDate: f(addDays(ws, 6)) };
}

// The calendar body's last measured height and grid width (per view), read
// once from the phone and saved when they change.
type CalSize = { bodyH: number; bodyW?: number; gridW: Partial<Record<View4, number>> };
const CAL_SIZE_KEY = 'giokx.business.admin.calendarSize';
let calSizeNow: CalSize | null = null;
function calSize(): CalSize {
  if (!calSizeNow) {
    const c = readCache<CalSize>(CAL_SIZE_KEY);
    calSizeNow = { bodyH: typeof c?.bodyH === 'number' ? c.bodyH : 0, bodyW: typeof c?.bodyW === 'number' ? c.bodyW : 0, gridW: c?.gridW && typeof c.gridW === 'object' ? c.gridW : {} };
  }
  return calSizeNow;
}
function saveCalSize(patch: Partial<CalSize>) {
  calSizeNow = { ...calSize(), ...patch };
  writeCache(CAL_SIZE_KEY, calSizeNow);
}

/**
 * A kept (out-of-sight) period. Besides being parked off to the side and
 * see-through, it is left out of Android's drawing altogether: see-through
 * alone still has every full redraw (the phone turning) re-record its
 * thousands of views, which froze the screen for most of a second.
 */
// A kept period's dark / light switch goes through the build queue: one period
// at a time, never while a finger is on the calendar or the days are sliding.
const themeQueue = (pri: number) => (fn: () => void) => queueBuild(fn, pri, ++buildSeq);
const THEME_Q = [themeQueue(0), themeQueue(1)];
function KeptPane({ hidden, lag, children, ...rest }: ViewProps & { hidden: boolean; lag: number }) {
  const ref = useRef<React.ComponentRef<typeof View>>(null);
  useLayoutEffect(() => { setNativeHidden(ref.current, hidden); }, [hidden]);
  // Off screen, it takes a dark / light switch a moment later, in the background.
  return <View ref={ref} collapsable={false} {...rest}><HoldTheme lag={lag} queue={lag ? THEME_Q[hidden ? 1 : 0] : undefined}>{children}</HoldTheme></View>;
}

export function Appointments() {
  const { tenantId } = useAdmin();
  const menu = useMenu();
  const insets = useSafeAreaInsets();
  const qc = useQueryClient();
  const [view, setView] = useState<View4>(() => lastCalendar?.view ?? 'week');
  const [currentDate, setCurrentDate] = useState(() => lastCalendar?.date ?? new Date());
  // Scroll position to restore on the first grid mount (then cleared, so a
  // later view change scrolls to "now" as before).
  const restoreScrollRef = useRef<number | null>(lastCalendar?.scrollTop ?? null);
  const lastScrollTopRef = useRef(0);
  const viewRef = useRef(view); viewRef.current = view;
  const dateRef = useRef(currentDate); dateRef.current = currentDate;
  useEffect(() => () => {
    lastCalendar = { view: viewRef.current, date: dateRef.current, scrollTop: lastScrollTopRef.current };
  }, []);
  const [selected, setSelected] = useState<Booking | null>(null);
  const [editing, setEditing] = useState<Booking | null>(null);
  const [assignBooking, setAssignBooking] = useState<Booking | null>(null);
  // New Booking: from the + button (today), or an empty calendar slot (its date and time), as on the web.
  const [newBooking, setNewBooking] = useState<{ date?: string; time?: string } | null>(null);
  const onNewBooking = useLatestFn(() => setNewBooking({}));
  const onSlot = useCallback((date: string, time: string) => setNewBooking({ date, time }), []);

  // The red now-line moves once a minute.
  const [, setTick] = useState(0);
  // The minute this render drew (the calendar is kept built while hidden,
  // with its timers paused; on showing again it catches up at once).
  const drawnMinute = useRef(0);
  drawnMinute.current = Math.floor(Date.now() / 60_000);
  useEffect(() => {
    if (Math.floor(Date.now() / 60_000) !== drawnMinute.current) setTick((t) => t + 1);
    let iv: ReturnType<typeof setInterval> | undefined;
    const to = setTimeout(() => { setTick((t) => t + 1); iv = setInterval(() => setTick((t) => t + 1), 60_000); }, 60_000 - (Date.now() % 60_000));
    return () => { clearTimeout(to); if (iv) clearInterval(iv); };
  }, []);

  const days = useMemo(() => periodDays(view, currentDate), [view, currentDate]);
  const startDate = format(view === 'month' ? startOfMonth(currentDate) : (days[0] ?? currentDate), 'yyyy-MM-dd');
  const endDate = format(view === 'month' ? endOfMonth(currentDate) : (days[days.length - 1] ?? currentDate), 'yyyy-MM-dd');

  const { data: bookingsAll = [], isLoading, dataUpdatedAt: bookingsAt } = useBookings(tenantId, { startDate, endDate });
  const { data: services = [], isFetched: servicesReady } = useServices(tenantId);
  // Cancelled bookings drop off the admin calendar; each card's length is the
  // service's duration for that start time (as on the web).
  const bookings = useMemo(() => calendarBookings(bookingsAll, services), [bookingsAll, services]);
  const { data: holidays = EMPTY_LIST as any[] } = usePublicHolidays(tenantId, startDate, endDate);
  const holidayMap = useMemo(() => holidayMapOf(holidays), [holidays]);
  const serviceColorMap = useMemo(() => Object.fromEntries(services.map((s) => [s.id, s.calendar_color])) as Record<string, string>, [services]);
  const { data: settings, isFetched: settingsReady } = useSettings(tenantId);
  const { data: peakRules = [] } = usePeakPricingRules(tenantId);
  const updateBooking = useUpdateBooking();
  // Staff off-days for the visible window — drives the per-day "who's off /
  // who's on" chip in the day header.
  const { data: offDays = EMPTY_LIST as any[] } = useStaffOffDays(tenantId, startDate, endDate);
  const offByDate = useMemo(() => offByDateOf(offDays), [offDays]);
  // The add-ons, for the card badge: it recomputes the booking's CURRENT
  // total from selected_addon_ids (the bookings view's total_amount doesn't
  // reflect add-on edits).
  const { data: allAddonsForBadge = [], isFetched: addonsReady } = useAddons(tenantId);
  const addonMetaMap = useMemo(() =>
    Object.fromEntries(allAddonsForBadge.map((a: any) => [a.id, {
      price: Number(a.price ?? 0),
      is_member_special: a.is_member_special === true,
      member_price: Number(a.member_price ?? 0),
    }])) as Record<string, { price: number; is_member_special: boolean; member_price: number }>,
    [allAddonsForBadge],
  );
  const memberAddonMode = ((settings as any)?.member_special_addon_mode ?? 'all') as 'single' | 'all';
  useRealtimeBookings(tenantId);
  useRealtimeCustomers(tenantId);
  // Catch billing_documents INSERTs from payments-webhook (paid HitPay
  // booking) and other devices — the card flips Unpaid → Paid without a reload.
  useRealtimeBilling(tenantId);

  // The web's billing lookups and status / payment actions.
  const maps = useCalendarMaps(tenantId);
  const { membershipMap, redeemMap, bookingBillingMap, _redeemMapReady, _billingMapReady, paidSnapshotsReady, snapshotsAt, rescheduledMap } = maps;
  const bookingPaidSnapshots = maps.bookingPaidSnapshots as any;
  const bookingBilledTotalMap: Record<string, number> = bookingPaidSnapshots.billedTotal ?? {};
  const bookingPkgAppliedMap: Record<string, number> = bookingPaidSnapshots.pkgApplied ?? {};
  const actions = useBookingActions({
    tenantId, bookings, services, tenantSettings: settings, membershipMap,
    redeemMap, bookingBilledTotalMap, setSelectedBooking: setSelected,
  });

  // Open instantly, refresh the billing maps in the background (as the web).
  const openBookingDetails = useCallback((b: Booking) => {
    setSelected(b);
    // Warm the chat cache so the dialog's chat section renders without a flip.
    qc.prefetchQuery({ queryKey: ['admin-chat', b.id], queryFn: () => fetchAdminChat(tenantId, b.id, qc), staleTime: 15_000 });
    void Promise.all([
      qc.refetchQueries({ queryKey: ['booking-paid-snapshots'] }),
      qc.refetchQueries({ queryKey: ['booking-billing-map'] }),
      qc.refetchQueries({ queryKey: ['booking-billed-total'] }),
      qc.refetchQueries({ queryKey: ['booking-redeem-map'] }),
      qc.refetchQueries({ queryKey: ['booking-pkg-applied'] }),
    ]);
  }, [qc, tenantId]);

  // ── Team & Driver feature (gated by the Settings → Team toggle) ──
  const teamDriver = (settings as any)?.team_driver_enabled ?? false;
  const tdDay = teamDriver && view === 'day';   // card changes apply on Day view only
  const { data: staffList = [] } = useStaff(teamDriver ? tenantId : '');
  const { data: assignmentMap } = useAssignments(tenantId, startDate, endDate, teamDriver);
  useRealtimeAssignments(teamDriver ? tenantId : '');

  // ── The periods either side, loaded and built ahead (hidden), so a swipe
  // reveals a ready one instead of loading and building ~100 cards then. ──
  const prevDate = shiftPeriod(view, currentDate, -1);
  const nextDate = shiftPeriod(view, currentDate, 1);
  const prevR = periodRange(view, currentDate, -1);
  const nextR = periodRange(view, currentDate, 1);
  const { data: prevAll } = useBookings(tenantId, prevR);
  const { data: nextAll } = useBookings(tenantId, nextR);
  const { data: prevHol = EMPTY_LIST as any[] } = usePublicHolidays(tenantId, prevR.startDate, prevR.endDate);
  const { data: nextHol = EMPTY_LIST as any[] } = usePublicHolidays(tenantId, nextR.startDate, nextR.endDate);
  const { data: prevOff = EMPTY_LIST as any[] } = useStaffOffDays(tenantId, prevR.startDate, prevR.endDate);
  const { data: nextOff = EMPTY_LIST as any[] } = useStaffOffDays(tenantId, nextR.startDate, nextR.endDate);
  const { data: prevAsg } = useAssignments(tenantId, prevR.startDate, prevR.endDate, teamDriver);
  const { data: nextAsg } = useAssignments(tenantId, nextR.startDate, nextR.endDate, teamDriver);
  const prevBookings = useMemo(() => prevAll && calendarBookings(prevAll, services), [prevAll, services]);
  const nextBookings = useMemo(() => nextAll && calendarBookings(nextAll, services), [nextAll, services]);
  const prevHolMap = useMemo(() => holidayMapOf(prevHol), [prevHol]);
  const nextHolMap = useMemo(() => holidayMapOf(nextHol), [nextHol]);
  const prevOffBy = useMemo(() => offByDateOf(prevOff), [prevOff]);
  const nextOffBy = useMemo(() => offByDateOf(nextOff), [nextOff]);
  const prevDays = useMemo(() => periodDays(view, prevDate), [view, prevDate.getTime()]); // eslint-disable-line react-hooks/exhaustive-deps
  const nextDays = useMemo(() => periodDays(view, nextDate), [view, nextDate.getTime()]); // eslint-disable-line react-hooks/exhaustive-deps
  const paneKey = (d: Date[]) => `${view}:${d.length ? format(d[0], 'yyyy-MM-dd') : ''}`;
  // Every other view of this date loads in the background too, so tapping
  // Day / 3 Day / Week / Month never waits on the network.
  useEffect(() => {
    if (!tenantId) return;
    const id = setTimeout(() => {
      for (const v of ['day', '3day', 'week', 'month'] as View4[]) {
        if (v === view) continue;
        const here = v === 'month' ? new Date(currentDate.getFullYear(), currentDate.getMonth(), 1) : currentDate;
        // (the period one before, stepped forward one = this date's period)
        qc.prefetchQuery({ ...bookingsQuery(tenantId, periodRange(v, shiftPeriod(v, here, -1), 1)), staleTime: 60_000 });
      }
    }, 900);
    return () => clearTimeout(id);
  }, [tenantId, view, startDate, qc]); // eslint-disable-line react-hooks/exhaustive-deps
  // Six weeks either side load in one go (bookings, holidays, days off), and
  // every day / 3 Day / week inside is filled in from it, so swiping or
  // switching anywhere near never waits on the network (a period's own load
  // would take longer than a quick swipe). Loaded again when the date nears
  // the edge, or after a few minutes.
  const calWin = useRef<{ from: string; to: string; at: number } | null>(null);
  const calAlive = useRef(true);
  useEffect(() => { calAlive.current = true; return () => { calAlive.current = false; }; }, []);
  useEffect(() => {
    if (!tenantId) return;
    const id = setTimeout(async () => {
      const f = (d: Date) => format(d, 'yyyy-MM-dd');
      const w = calWin.current;
      if (w && Date.now() - w.at < 240_000 && w.from <= f(addDays(currentDate, -21)) && w.to >= f(addDays(currentDate, 27))) return;
      const ws = startOfWeek(currentDate, { weekStartsOn: 1 });
      const from = f(addDays(ws, -42)), to = f(addDays(ws, 48));
      calWin.current = { from, to, at: Date.now() };
      try {
        // Bookings a week per request (all at once): one request gives at most
        // 1000 rows, so a long range could come back cut short.
        const weeks = Array.from({ length: 13 }, (_, i) => addDays(ws, (i - 6) * 7));
        const [bkWeeks, hol, off] = await Promise.all([
          Promise.all(weeks.map((wk) => qc.fetchQuery({ ...bookingsQuery(tenantId, { startDate: f(wk), endDate: f(addDays(wk, 6)) }), staleTime: 30_000 }))),
          qc.fetchQuery({ ...publicHolidaysQuery(tenantId, from, to), staleTime: 30_000 }),
          qc.fetchQuery({ ...staffOffDaysQuery(tenantId, from, to), staleTime: 30_000 }),
        ]);
        if (!calAlive.current) return;
        // A week (or the holidays / days off) that might be cut short isn't
        // used: those periods load on their own as before.
        const unsure = new Set<string>();
        weeks.forEach((wk, i) => { if (bkWeeks[i].length >= 1000) for (let d = 0; d < 7; d++) unsure.add(f(addDays(wk, d))); });
        if (hol.length >= 1000 || off.length >= 1000) return;
        const bk = bkWeeks.flat();
        const byDay = <T,>(rows: T[], get: (r: T) => string | null | undefined) => {
          const m = new Map<string, T[]>();
          for (const r of rows) { const k = get(r) ?? ''; const l = m.get(k); if (l) l.push(r); else m.set(k, [r]); }
          return m;
        };
        const bkBy = byDay(bk, (b) => b.booking_date), holBy = byDay(hol, (h) => h.holiday_date), offBy = byDay(off, (o) => o.off_date);
        const at = Date.now();
        const seed = (key: readonly unknown[], rows: unknown[]) => {
          if (qc.getQueryState(key)?.data === undefined) qc.setQueryData(key, rows, { updatedAt: at });
        };
        // The bookings come newest date first (as each period's own load).
        const pick = <T,>(m: Map<string, T[]>, s0: string, e0: string, newestFirst: boolean) => {
          const out: T[] = [];
          const ds: string[] = [];
          for (let d = new Date(s0 + 'T00:00:00'); f(d) <= e0; d = addDays(d, 1)) ds.push(f(d));
          if (newestFirst) ds.reverse();
          for (const k of ds) { const l = m.get(k); if (l) out.push(...l); }
          return out;
        };
        const fill = (s0: string, e0: string) => {
          for (let d = new Date(s0 + 'T00:00:00'); f(d) <= e0; d = addDays(d, 1)) if (unsure.has(f(d))) return;
          seed(bookingsQuery(tenantId, { startDate: s0, endDate: e0 }).queryKey, pick(bkBy, s0, e0, true));
          seed(publicHolidaysQuery(tenantId, s0, e0).queryKey, pick(holBy, s0, e0, false));
          seed(staffOffDaysQuery(tenantId, s0, e0).queryKey, pick(offBy, s0, e0, false));
        };
        // Nearest days first, a week at a time between frames, and never
        // while a finger is on the calendar.
        const days: Date[] = [];
        for (let i = 0; i <= 42 + 48; i++) days.push(addDays(ws, -42 + i));
        days.sort((a, b) => Math.abs(a.getTime() - currentDate.getTime()) - Math.abs(b.getTime() - currentDate.getTime()));
        const step = () => {
          if (!calAlive.current) return;
          if (Date.now() < buildHoldUntil) { setTimeout(step, 150); return; }
          for (const d of days.splice(0, 7)) {
            const s0 = f(d);
            fill(s0, s0);
            if (f(addDays(d, 2)) <= to) fill(s0, f(addDays(d, 2)));
            if (d.getDay() === 1 && f(addDays(d, 6)) <= to) fill(s0, f(addDays(d, 6)));
          }
          if (days.length) setTimeout(step, 16);
        };
        step();
      } catch { calWin.current = null; }
    }, 60);
    return () => clearTimeout(id);
  }, [tenantId, startDate, qc]); // eslint-disable-line react-hooks/exhaustive-deps
  // The periods two away load once this one has shown, so the one a swipe
  // brings next to the screen already has its bookings.
  useEffect(() => {
    if (!tenantId || view === 'month') return;
    const id = setTimeout(() => {
      for (const n of [2, -2]) {
        const far = shiftPeriod(view, currentDate, n > 0 ? 1 : -1);
        qc.prefetchQuery({ ...bookingsQuery(tenantId, periodRange(view, far, n > 0 ? 1 : -1)), staleTime: 60_000 });
      }
    }, 150);
    return () => clearTimeout(id);
  }, [tenantId, view, startDate, qc]); // eslint-disable-line react-hooks/exhaustive-deps

  // A booking's money changed (status, payment, total, add-ons) → re-read the
  // bill maps behind it (web: the moneyOf fingerprint).
  const moneyOf = useMemo(() => new Map(bookingsAll.map((b) =>
    [b.id, `${b.status}:${b.payment_status}:${b.total_amount}:${b.service_price}:${(b.addons ?? []).length}`])), [bookingsAll]);
  const seenMoney = useRef<Map<string, string> | null>(null);
  useEffect(() => {
    if (!tenantId || !bookingsAt || !snapshotsAt) return;
    const seen = seenMoney.current;
    let changed = false;
    if (seen) for (const [id, m] of moneyOf) { const was = seen.get(id); if (was !== undefined && was !== m) { changed = true; break; } }
    const next = seen ?? new Map<string, string>();
    for (const [id, m] of moneyOf) next.set(id, m);
    seenMoney.current = next;
    // First look: only when the bookings on hand are newer than the bills.
    if (seen ? !changed : bookingsAt <= snapshotsAt) return;
    for (const k of ['booking-paid-snapshots', 'booking-billing-map', 'booking-redeem-map'])
      void qc.invalidateQueries({ queryKey: [k], refetchType: 'active' });
  }, [qc, tenantId, bookingsAt, snapshotsAt, moneyOf]);
  useEffect(() => {
    if (!tenantId) return;
    const t = setInterval(() => {
      // Only the bookings (and only while the app is in front): once they land
      // they are newer than the bill list, and the effect above re-reads the
      // bills right behind them.
      if (AppState.currentState !== 'active') return;
      void qc.invalidateQueries({ queryKey: ['bookings', tenantId], refetchType: 'active' });
    }, 30_000);
    return () => clearInterval(t);
  }, [qc, tenantId]);

  const { data: workingHours = [] } = useWorkingHours(tenantId);
  const whMap = useMemo(() => {
    const m = new Map<number, { active: boolean; startH: number; endH: number }>();
    for (const w of workingHours) m.set(w.day_of_week, { active: !!w.is_active, startH: parseInt((w.start_time ?? '00:00').split(':')[0]), endH: parseInt((w.end_time ?? '00:00').split(':')[0]) });
    return m;
  }, [workingHours]);

  const st = (settings ?? {}) as Record<string, any>;
  const slotMins: 30 | 60 = st.calendar_slot_minutes === 30 ? 30 : 60;
  let calStartH: number = st.calendar_start_hour ?? START_H;
  let calEndH: number = st.calendar_end_hour ?? END_H;
  if (!(calEndH > calStartH) || calStartH < 0 || calEndH > 24) { calStartH = START_H; calEndH = END_H; }
  const numHours = calEndH - calStartH;

  // Hour height fits the whole day into the space below the day header (no
  // scrolling up and down), as the web's --cell-h does.
  const baseCellH = slotMins === 30 ? 42 : CELL_H;
  // Starts at the size measured last time (kept across launches), so the
  // calendar is drawn at its real hour height at once instead of drawn short,
  // measured, and every card drawn again a frame later (a visible jump).
  const [bodyH, setBodyHState] = useState(() => calSize().bodyH);
  const bodyHNow = useRef(bodyH); bodyHNow.current = bodyH;
  const setBodyH = (h: number) => {
    if (Math.abs(h - calSize().bodyH) >= 0.5) saveCalSize({ bodyH: h });
    // A few pixels' correction (the phone turned and its top inset settled a
    // moment after the new size) waits behind anything more urgent, instead
    // of redrawing every card a second time straight away.
    const was = bodyHNow.current;
    if (was > 0 && Math.abs(h - was) < 10) startTransition(() => setBodyHState(h));
    else setBodyHState(h);
  };
  const cellH = bodyH > 0 ? Math.max(1, (bodyH - HEADER_H) / numHours) : baseCellH;
  const slotH = cellH * (slotMins / 60);
  // % of the day-column width that booking cards span (Day view halves the gap).
  const trackPct = view === 'day' ? 96 : 92;

  // ── Month: the body slide on every navigation (web: cal-slide-next / -prev) ──
  const slide = useRef(new Animated.Value(0)).current;
  const slidePending = useRef(false);
  useEffect(() => {
    if (!slidePending.current) return;
    slidePending.current = false;
    Animated.timing(slide, { toValue: 0, duration: 260, easing: Easing.bezier(0.2, 0.7, 0.2, 1), useNativeDriver: true }).start();
  }, [startDate, slide]);

  // ── Day / 3 Day / Week: the periods sit side by side in a native paging
  // scroller, so the finger, the glide and the snap all run on the phone's
  // own scrolling (nothing waits for the app's JS). Each period keeps its
  // place (left = page × width); a swipe only moves the page number on, so
  // finishing one moves nothing on screen. ──
  const BASE_PAGE = 1000;
  const [bodyW, setBodyWState] = useState(() => calSize().bodyW ?? 0);
  const setBodyW = (w: number) => {
    if (w < 10) return; // hidden (another view showing)
    if (Math.abs(w - (calSize().bodyW ?? 0)) >= 0.5) saveCalSize({ bodyW: w });
    setBodyWState(w);
  };
  const [page, setPage] = useState(BASE_PAGE);
  const scrollX = useRef(new Animated.Value(page * bodyW)).current;
  const headX = useMemo(() => Animated.multiply(scrollX, -1), [scrollX]);
  const pagerRef = useRef<ComponentRef<typeof ScrollView>>(null);
  const onPagerScroll = useMemo(() => Animated.event([{ nativeEvent: { contentOffset: { x: scrollX } } }], { useNativeDriver: true }), [scrollX]);
  useLayoutEffect(() => {
    scrollX.setValue(page * bodyW);
    pagerRef.current?.scrollTo({ x: page * bodyW, animated: false });
  }, [bodyW]); // eslint-disable-line react-hooks/exhaustive-deps
  // The scroller came to rest on another page: that period becomes current.
  const swipeDir = useRef<1 | -1>(1);
  const onPagerRest = (x: number) => {
    if (!bodyW) return;
    const np = Math.round(x / bodyW);
    const n = np - page;
    if (!n) return;
    let d = currentDate;
    for (let i = 0; i < Math.abs(n); i++) d = shiftPeriod(view, d, n > 0 ? 1 : -1);
    swipeDir.current = n > 0 ? 1 : -1;
    setPage(np);
    setSidesFor(`${view}:${format(periodDays(view, d)[0], 'yyyy-MM-dd')}`);
    setCurrentDate(d);
  };
  const navigate = (dir: 1 | -1) => {
    if (view === 'month') {
      // web: the first of the next / previous month.
      setCurrentDate((d) => new Date(d.getFullYear(), d.getMonth() + dir, 1));
      slide.setValue(dir > 0 ? 1 : -1);
      slidePending.current = true;
      return;
    }
    pagerRef.current?.scrollTo({ x: (page + dir) * bodyW, animated: false });
    scrollX.setValue((page + dir) * bodyW);
    onPagerRest((page + dir) * bodyW);
  };
  const navRef = useRef(navigate); navRef.current = navigate;
  // Today: nothing to do when already there; one period away it moves like a
  // swipe (onto the side period already built); further it jumps (onto
  // today's period, kept built in the background).
  const goToday = () => {
    const t = new Date();
    if (view === 'month') {
      if (t.getMonth() !== currentDate.getMonth() || t.getFullYear() !== currentDate.getFullYear()) setCurrentDate(t);
      return;
    }
    const tk = format(periodDays(view, t)[0], 'yyyy-MM-dd');
    if (tk === startDate) {
      if (format(currentDate, 'yyyy-MM-dd') !== format(t, 'yyyy-MM-dd')) startTransition(() => setCurrentDate(t));
      return;
    }
    for (const dir of [1, -1] as const) {
      if (bodyW && format(periodDays(view, shiftPeriod(view, currentDate, dir))[0], 'yyyy-MM-dd') === tk) {
        pagerRef.current?.scrollTo({ x: (page + dir) * bodyW, animated: false });
        scrollX.setValue((page + dir) * bodyW);
        setPage(page + dir);
        setCurrentDate(t);
        return;
      }
    }
    setCurrentDate(t);
  };
  const keptPanes = useRef(new Map<View4, PeriodData>());
  // ── The other views, built ahead ──
  // A moment after the calendar settles on a date, the other views of that
  // date are built in the background (hidden), one at a time, so the first
  // tap on Day / 3 Day / Week / Month shows its cards already there.
  const [ahead, setAhead] = useState({ at: '', n: 0 });
  // Week and 3 Day also get the periods either side built (one per step), so
  // switching to them has their swipe neighbours ready too.
  const aheadSteps = (['today', 'week', '3day', 'day', 'week<', 'week>', '3day<', '3day>', 'day<', 'day>', 'month'])
    .filter((k) => !k.startsWith(view));
  const stepOn = (k: string) => { const i = aheadSteps.indexOf(k); return i >= 0 && i < aheadN; };
  const aheadAt = `${view}:${startDate}:${isLoading ? 0 : 1}`;
  useEffect(() => {
    if (isLoading) return;
    let n = ahead.at === aheadAt ? ahead.n : 0;
    if (n >= aheadSteps.length) return;
    const id = setTimeout(() => startTransition(() => setAhead({ at: aheadAt, n: n + 1 })), n === 0 ? 300 : 250);
    return () => clearTimeout(id);
  }, [aheadAt, ahead, isLoading]);
  const aheadN = ahead.at === aheadAt ? ahead.n : 0;
  const aheadOn = (v: View4) => v !== view && stepOn(v);
  const aheadDay = useViewPeriod(tenantId, 'day', currentDate, services, teamDriver, aheadOn('day'));
  const ahead3 = useViewPeriod(tenantId, '3day', currentDate, services, teamDriver, aheadOn('3day'));
  const aheadWeek = useViewPeriod(tenantId, 'week', currentDate, services, teamDriver, aheadOn('week'));
  // Today's period of this view, kept built while away from it, so Today
  // shows it at once.
  const todayStr = format(new Date(), 'yyyy-MM-dd');
  const todayDate = useMemo(() => new Date(), [todayStr]); // eslint-disable-line react-hooks/exhaustive-deps
  const todayKey = view === 'month' ? '' : format(periodDays(view, todayDate)[0], 'yyyy-MM-dd');
  const aheadToday = useViewPeriod(tenantId, view === 'month' ? 'day' : view, todayDate, services, teamDriver,
    view !== 'month' && todayKey !== startDate && stepOn('today'));
  const todayKept = useRef(new Map<View4, PeriodData>());
  // The periods two swipes away (this view), so after a swipe the new side
  // period is already built.
  const fv: View4 = view === 'month' ? 'day' : view;
  // Started almost straight away (not staged with the rest): after a swipe,
  // the next one along must be ready before the next swipe. Just after the
  // switch or swipe has shown, not in the same frame (that would slow it).
  const farFor = `${view}:${startDate}`;
  const [farAt, setFarAt] = useState('');
  useEffect(() => {
    const id = setTimeout(() => startTransition(() => setFarAt(farFor)), 120);
    return () => clearTimeout(id);
  }, [farFor]);
  const farOn = view !== 'month' && farAt === farFor;
  const farPrev = useViewPeriod(tenantId, fv, shiftPeriod(fv, shiftPeriod(fv, currentDate, -1), -1), services, teamDriver, farOn);
  const farNext = useViewPeriod(tenantId, fv, shiftPeriod(fv, shiftPeriod(fv, currentDate, 1), 1), services, teamDriver, farOn);
  // Kept per view. Throwing a built period away costs about as much as
  // building it, so a view switch never does it: the other views' ones are let
  // go a while later, when nothing is moving (every period kept, even off
  // screen, makes each frame of a swipe a little slower to draw).
  const farKept = useRef(new Map<View4, PeriodData[]>());
  const [tidyFor, setTidyFor] = useState('');
  useEffect(() => {
    let id: ReturnType<typeof setTimeout>;
    const tryTidy = () => {
      if (Date.now() < buildHoldUntil || sidesBuilding > 0 || buildBusy) { id = setTimeout(tryTidy, 400); return; }
      startTransition(() => setTidyFor(view));
    };
    id = setTimeout(tryTidy, 2500);
    return () => clearTimeout(id);
  }, [view]);
  for (const pn of [farPrev, farNext]) {
    if (!pn) continue;
    const v = pn.key.split(':')[0] as View4, list = farKept.current.get(v) ?? [];
    if (!list.some((x) => x.key === pn.key)) farKept.current.set(v, [...list, pn].slice(-4));
  }
  if (aheadToday) todayKept.current.set(aheadToday.key.split(':')[0] as View4, aheadToday);
  if (tidyFor === view) {
    for (const v of [...farKept.current.keys()]) if (v !== fv) farKept.current.delete(v);
    for (const v of [...todayKept.current.keys()]) if (v !== view) todayKept.current.delete(v);
  }
  const aheadWeekPrev = useViewPeriod(tenantId, 'week', shiftPeriod('week', currentDate, -1), services, teamDriver, stepOn('week<'));
  const aheadWeekNext = useViewPeriod(tenantId, 'week', shiftPeriod('week', currentDate, 1), services, teamDriver, stepOn('week>'));
  const aheadDayPrev = useViewPeriod(tenantId, 'day', shiftPeriod('day', currentDate, -1), services, teamDriver, stepOn('day<'));
  const aheadDayNext = useViewPeriod(tenantId, 'day', shiftPeriod('day', currentDate, 1), services, teamDriver, stepOn('day>'));
  const ahead3Prev = useViewPeriod(tenantId, '3day', shiftPeriod('3day', currentDate, -1), services, teamDriver, stepOn('3day<'));
  const ahead3Next = useViewPeriod(tenantId, '3day', shiftPeriod('3day', currentDate, 1), services, teamDriver, stepOn('3day>'));
  const monthOn = aheadOn('month');
  const monthR = periodRange('month', shiftPeriod('month', new Date(currentDate.getFullYear(), currentDate.getMonth(), 1), -1), 1);
  const { data: monthAll } = useBookings(monthOn ? tenantId : '', monthR);
  const { data: monthHol = EMPTY_LIST } = usePublicHolidays(monthOn ? tenantId : '', monthR.startDate, monthR.endDate);
  const monthBookings = useMemo(() => monthAll && calendarBookings(monthAll, services), [monthAll, services]);
  const monthHolMap = useMemo(() => holidayMapOf(monthHol as any), [monthHol]);
  // Month stays built too once seen: its last month, shown again as it was.
  const monthSnap = useRef<{ currentDate: Date; bookings: Booking[]; holidayMap: Record<string, string> } | null>(null);
  const onMonthDay = useRef((d: Date) => {}); onMonthDay.current = (d: Date) => { setCurrentDate(d); setView('day'); };
  const onMonthBooking = useRef((b: Booking) => {}); onMonthBooking.current = (b: Booking) => openBookingDetails(b);
  const monthDayCb = useCallback((d: Date) => onMonthDay.current(d), []);
  const monthBookingCb = useCallback((b: Booking) => onMonthBooking.current(b), []);
  // After a view switch or a jump (Today) the periods either side come a
  // moment after the one on screen, so the new one shows first. (A swipe
  // sets this at once: its new side periods are needed straight away.)
  const sidesKey = `${view}:${startDate}`;
  const [sidesFor, setSidesFor] = useState(sidesKey);
  const sidesOk = sidesFor === sidesKey;
  // Each view's periods either side, kept built (parked) after leaving it or
  // built ahead, so switching to it shows them at once.
  const paneSeq = useRef(new Map<string, number>()); const paneSeqN = useRef(0);
  const lastPaneList = useRef<PeriodData[]>([]);
  const sidesKept = useRef(new Map<View4, { prev?: PeriodData; next?: PeriodData }>());
  useEffect(() => {
    if (sidesOk) return;
    const id = setTimeout(() => startTransition(() => setSidesFor(sidesKey)), 120);
    return () => clearTimeout(id);
  }, [sidesKey, sidesOk]);


  // ── Drag (web: touch drag) ──────────────────────────────────────────────────
  // Long-press a card (~320ms) to pick it up:
  //   • team-driver Day view → drag onto another same-time card to SWAP their
  //     order (arrange).
  //   • every other view → drag to a new day/time to RESCHEDULE.
  // A quick tap still opens details; a move BEFORE the long-press scrolls/swipes.
  const scrollRef = useRef<ComponentRef<typeof ScrollView>>(null);
  const gridRef = useRef<ComponentRef<typeof View>>(null);
  const [gridW, setGridWState] = useState(() => calSize().gridW[view] ?? 0);
  // A view change starts from that view's remembered width too.
  const [gridWFor, setGridWFor] = useState(view);
  if (gridWFor !== view) {
    setGridWFor(view);
    const w = calSize().gridW[view];
    if (w != null) setGridWState(w);
  }
  const setGridW = useLatestFn((w: number) => {
    if (Math.abs(w - (calSize().gridW[view] ?? 0)) >= 0.5) saveCalSize({ gridW: { ...calSize().gridW, [view]: w } });
    setGridWState(w);
  });
  const [dragging, setDragging] = useState(false);
  const [dragPos, setDragPos] = useState<{ bookingId: string; dayIndex: number; snapHour: number; snapMinute: number } | null>(null);
  const [swapTargetId, setSwapTargetId] = useState<string | null>(null);
  const [swapSourceId, setSwapSourceId] = useState<string | null>(null);
  const swapTargetIdRef = useRef<string | null>(null);
  const touchDragRef = useRef<{
    booking: Booking; mode: 'swap' | 'reschedule'
    startX: number; startY: number; offsetY: number; gridX: number; gridY: number
    armed: boolean; moved: boolean; dayIndex: number; snapHour: number; snapMinute: number
  } | null>(null);
  const longPressRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Every card's place in the grid (content coordinates), for the swap drop target.
  // Each period's card positions (by period key), for finding the card under
  // a finger while dragging on the one shown.
  const cardRectsRef = useRef(new Map<string, Map<string, { x: number; y: number; w: number; h: number }>>());
  const shownKeyRef = useRef('');
  // Live values for the gesture callbacks.
  const live = useRef({ days, bookings, tdDay, cellH, gridW, calStartH, numHours, snap: 30 as 30 | 60 });
  live.current = { days, bookings, tdDay, cellH, gridW, calStartH, numHours, snap: ((settings as any)?.drag_snap_minutes ?? 30) as 30 | 60 };

  // Reschedule email (best-effort) — passes the old date/time so the email can
  // show was → now.
  const notifyReschedule = (bookingId: string, oldDate: string, oldTime: string) => {
    const fmt = (d: string) => d ? new Date(`${d}T00:00:00`).toLocaleDateString('en-GB', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' }) : '';
    void notifyBooking(tenantId, 'booking_rescheduled', bookingId, { extraVars: { old_date: fmt(oldDate), old_time: String(oldTime || '').slice(0, 5) } });
  };
  const notifyRef = useRef(notifyReschedule); notifyRef.current = notifyReschedule;
  const updateRef = useRef(updateBooking); updateRef.current = updateBooking;
  const openRef = useRef(openBookingDetails); openRef.current = openBookingDetails;

  const gesture = useRef<CardGesture>({
    armed: () => !!touchDragRef.current?.armed,
    start: (booking, cardTop, pageX, pageY) => {
      const L = live.current;
      const d = {
        booking, mode: (L.tdDay ? 'swap' : 'reschedule') as 'swap' | 'reschedule',
        startX: pageX, startY: pageY, offsetY: 0, gridX: 0, gridY: 0, armed: false, moved: false,
        dayIndex: L.days.findIndex((x) => format(x, 'yyyy-MM-dd') === booking.booking_date),
        snapHour: booking.start_hour ?? parseInt(booking.start_time.split(':')[0] ?? '0'),
        snapMinute: parseInt(booking.start_time.split(':')[1] ?? '0'),
      };
      touchDragRef.current = d;
      // Where the grid is on screen right now (it is inside the scroller).
      gridRef.current?.measureInWindow((gx, gy) => {
        d.gridX = gx; d.gridY = gy;
        d.offsetY = (pageY - gy) - cardTop;
      });
      if (longPressRef.current) clearTimeout(longPressRef.current);
      longPressRef.current = setTimeout(() => {
        const t = touchDragRef.current;
        if (!t || t.moved) return;
        t.armed = true;
        try { Vibration.vibrate(18); } catch { /* unsupported */ }
        setDragging(true);
        if (t.mode === 'swap') setSwapSourceId(t.booking.id);
        else setDragPos({ bookingId: t.booking.id, dayIndex: t.dayIndex, snapHour: t.snapHour, snapMinute: t.snapMinute });
      }, 320);
    },
    move: (pageX, pageY) => {
      const d = touchDragRef.current;
      if (!d) return;
      if (!d.armed) {
        // Moved before the long-press fired → it's a scroll/swipe, not a drag.
        const dx = pageX - d.startX, dy = pageY - d.startY;
        if (dx * dx + dy * dy > 100) {
          if (longPressRef.current) { clearTimeout(longPressRef.current); longPressRef.current = null; }
          d.moved = true;
        }
        return;
      }
      const L = live.current;
      const colW = (L.gridW - 64) / Math.max(1, L.days.length);
      if (d.mode === 'swap') {
        // Highlight a valid drop target: a DIFFERENT card with the same start_time.
        const x = pageX - d.gridX, y = pageY - d.gridY;
        let tid: string | null = null;
        for (const [id, r] of cardRectsRef.current.get(shownKeyRef.current) ?? []) {
          if (x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h) { tid = id; if (id !== d.booking.id) break; }
        }
        let next: string | null = null;
        if (tid && tid !== d.booking.id) {
          const tgt = L.bookings.find((b) => b.id === tid);
          if (tgt && tgt.start_time === d.booking.start_time) next = tid;
        }
        if (next !== swapTargetIdRef.current) { swapTargetIdRef.current = next; setSwapTargetId(next); }
        return;
      }
      // reschedule → follow the finger onto a new day/time
      const snap = L.snap;
      const rStart = L.calStartH, rCount = L.numHours;
      const relY = pageY - d.gridY - d.offsetY;
      const maxFromTop = snap === 60 ? rCount - 1 : rCount - 0.5;
      const rawH = Math.max(0, Math.min(maxFromTop, relY / L.cellH));
      const h = Math.floor(rawH);
      const m = Math.round((rawH - h) * 60 / snap) * snap;
      d.snapHour = rStart + (m >= 60 ? h + 1 : h);
      d.snapMinute = m >= 60 ? 0 : m;
      d.dayIndex = Math.max(0, Math.min(L.days.length - 1, Math.floor((pageX - d.gridX - 64) / colW)));
      setDragPos((was) => (was && was.bookingId === d.booking.id && was.dayIndex === d.dayIndex && was.snapHour === d.snapHour && was.snapMinute === d.snapMinute)
        ? was : { bookingId: d.booking.id, dayIndex: d.dayIndex, snapHour: d.snapHour, snapMinute: d.snapMinute });
    },
    end: (released) => {
      const d = touchDragRef.current;
      if (longPressRef.current) { clearTimeout(longPressRef.current); longPressRef.current = null; }
      touchDragRef.current = null;
      if (!d) return;
      if (!d.armed) {
        // A tap (no long press, no movement) → open details.
        if (released && !d.moved) openRef.current(d.booking);
        return;
      }
      setDragging(false);
      const L = live.current;

      if (d.mode === 'swap') {
        const tid = swapTargetIdRef.current;
        swapTargetIdRef.current = null;
        setSwapTargetId(null);
        setSwapSourceId(null);
        if (!released || !tid) return;
        const target = L.bookings.find((b) => b.id === tid);
        if (!target || target.start_time !== d.booking.start_time) return;
        // Reorder the whole same-time group so the swap lands at the drop spot
        // even when display_order defaults are all 0 (matches desktop).
        const group = L.bookings.filter((b) => b.start_time === d.booking.start_time)
          .sort((a, b) => ((a.display_order ?? 0) - (b.display_order ?? 0))
            || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
        const ai = group.findIndex((b) => b.id === d.booking.id);
        const bi = group.findIndex((b) => b.id === target.id);
        if (ai < 0 || bi < 0 || ai === bi) return;
        [group[ai], group[bi]] = [group[bi], group[ai]];
        Promise.all(group.map((b, idx) =>
          supabase.from('appointments').update({ display_order: idx }).eq('id', b.id)))
          .then(() => qc.invalidateQueries({ queryKey: ['bookings'] }))
          .catch((err: any) => { void tell(err?.message ?? 'Failed to swap'); });
        return;
      }

      // reschedule commit
      setDragPos(null);
      if (!released) return;
      const { booking, dayIndex, snapHour, snapMinute } = d;
      const pad = (n: number) => String(n).padStart(2, '0');
      const newDate = format(L.days[dayIndex], 'yyyy-MM-dd');
      const newStart = `${pad(snapHour)}:${pad(snapMinute)}:00`;
      if (newDate === booking.booking_date && newStart === booking.start_time) return;
      const durationMins =
        ((booking as any).service_duration_minutes ??
        (booking as any).duration_minutes ??
        ((booking.duration_hrs ?? 0) * 60)) || 60;
      const tot = snapHour * 60 + snapMinute + durationMins;
      const newEnd = `${pad(Math.floor(tot / 60) % 24)}:${pad(tot % 60)}:00`;
      const oldDate = booking.booking_date ?? '', oldTime = String(booking.start_time ?? '').slice(0, 5);
      updateRef.current.mutateAsync({
        id: booking.id,
        updates: { booking_date: newDate, start_time: newStart, end_time: newEnd, start_hour: snapHour },
      }).then(() => notifyRef.current(booking.id, oldDate, oldTime))
        .catch((err: any) => { void tell(err?.message ?? 'Failed to reschedule'); });
    },
  });

  // Swipe left / right on the calendar moves a period (web: phones only).
  // Never while a card is picked up.
  const swipe = useMemo(() => {
    const monthNow = () => viewRef.current === 'month';
    return PanResponder.create({
      onMoveShouldSetPanResponder: (_e, g) => monthNow() && !touchDragRef.current?.armed && Math.abs(g.dx) > 24 && Math.abs(g.dx) > Math.abs(g.dy) * 1.4,
      onPanResponderRelease: (_e, g) => {
        if (Math.abs(g.dx) > 55 && Math.abs(g.dx) > Math.abs(g.dy) * 1.4) navRef.current(g.dx < 0 ? 1 : -1);
      },
    });
  }, []);

  // Scroll to the current time on load (an hour above it) — or back to where
  // the admin left the calendar when returning from another page.
  const scrolledForView = useRef<string | null>(null);
  const contentReady = useRef(false);
  const scrollToStart = useLatestFn(() => {
    if (!scrollRef.current || !contentReady.current || bodyH <= 0 || scrolledForView.current === view) return;
    scrolledForView.current = view;
    if (restoreScrollRef.current != null) {
      const y = restoreScrollRef.current;
      restoreScrollRef.current = null;
      scrollRef.current.scrollTo({ y, animated: false });
      lastScrollTopRef.current = y;
      return;
    }
    // web: HEADER_H + (hour − start − 1) × cell — the web's scroller holds the
    // sticky day header, so its scrollTop is HEADER_H further down the grid.
    const n = new Date();
    const y = Math.max(0, HEADER_H + (n.getHours() - calStartH - 1) * cellH);
    scrollRef.current.scrollTo({ y, animated: false });
    lastScrollTopRef.current = y;
  });
  useEffect(() => { scrollToStart(); });
  // The grid opens already at that place (where the admin left it, else an
  // hour above now), instead of drawing at the top and jumping there after.
  const [firstOffset] = useState(() => ({
    x: 0,
    y: restoreScrollRef.current ?? (bodyH > 0 ? Math.max(0, HEADER_H + (new Date().getHours() - calStartH - 1) * cellH) : 0),
  }));
  useEffect(() => { if (view === 'month') { contentReady.current = false; scrolledForView.current = null; } }, [view]);
  // Moving to a period not loaded yet swaps the grid for the spinner; on a
  // phone the grid comes back where it was rather than at midnight.
  useEffect(() => {
    if (!isLoading || view === 'month' || scrolledForView.current == null) return;
    contentReady.current = false;
    scrolledForView.current = null;
    restoreScrollRef.current = lastScrollTopRef.current;
  }, [isLoading, view]);

  const dateLabel = view === 'month' ? format(currentDate, 'MMMM yyyy')
    : view === 'day' ? format(currentDate, 'MMM d, yyyy')
    : `${format(days[0], 'MMM d')} – ${format(days[days.length - 1], 'MMM d, yyyy')}`;

  const now = new Date();
  const nowH = now.getHours() + now.getMinutes() / 60;
  // Week on a phone is the only layout where a column is too narrow for the
  // header's normal spacing.
  const colW = gridW > 64 && days.length ? (gridW - 64) / days.length : 0;
  // Week's narrow day headers: by the column width (a phone upright), so
  // turning the phone changes them in the same redraw as the new size.
  const narrowCols = isNarrow(view, colW);
  shownKeyRef.current = paneKey(days);

  // ── The card's payment pill (web: badgeMapsReady / effectivePayStatus) ──
  const badgeMapsReady = paidSnapshotsReady && _redeemMapReady && _billingMapReady;
  const payStatusFor = useSameFn((b: Booking, isActiveMember: boolean) => {
    // Badge logic for redemption bookings:
    // - Has billing doc with 'redemption' status → full redeem → "Redeem"
    // - Has billing doc with 'paid'/'cash' status → balance paid → "Paid"/"Cash"
    // - Has redeemed points but no billing → partial, waiting for balance → "Unpaid"
    const billingStatus = bookingBillingMap[b.id];
    const redeemedAmt = redeemMap[b.id] ?? 0;
    const hasAddonBalance = b.payment_status === 'package' && ((b as any).selected_addon_ids ?? []).length > 0;
    // Bills paid by full redemption are written with total_amount = 0, so add
    // the redeemed points value AND the package-applied amount back in so the
    // balance check sees every settlement channel (as the modal does).
    const billedTotal = bookingBilledTotalMap[b.id] ?? 0;
    const pkgAppliedForCard = bookingPkgAppliedMap[b.id] ?? 0;
    const effectiveBilledTotal = billedTotal + redeemedAmt + pkgAppliedForCard;
    const isPaidStatus = b.payment_status === 'paid' || b.payment_status === 'cash';
    const addonIdsForCard: string[] = (b as any).selected_addon_ids ?? [];
    const addonSel = addonIdsForCard.map((id) => ({ id, ...(addonMetaMap[id] ?? { price: 0, is_member_special: false, member_price: 0 }) }));
    // Add-ons follow their own member flag when set (member's add-on stays member-priced); else the service's.
    const addonMemberForCard = ((b as any).addons_member ?? isActiveMember) as boolean;
    const addonEffForCard = priceMemberAddonSet(addonSel, addonMemberForCard, memberAddonMode);
    const addonSum = addonSel.reduce((s, a) => s + (addonEffForCard.get(a.id) ?? a.price), 0);
    const svcForCard = services.find((s) => s.id === b.service_id);
    const emCard = peakServiceMember(b.booking_date ?? '', b.service_id, isActiveMember, peakRules as PeakRule[]);
    const servicePriceForCard = applyPeak(resolveSlotPrice(svcForCard as any, b.start_time ?? '', emCard), b.booking_date ?? '', b.service_id, isActiveMember, peakRules as PeakRule[]);
    const sdCard = Math.max(0, Number((b as any).special_discount_amount ?? 0) || 0);
    const currentTotal = Math.max(0, Math.round((servicePriceForCard + addonSum - sdCard) * 100) / 100);
    const hasAddonBalanceAfterPaid = badgeMapsReady && isPaidStatus && addonSum > 0 && (currentTotal - effectiveBilledTotal) > 0.01;
    // Rescheduled to a dearer slot/service after paying: the difference is owed.
    const hasRescheduleBalance = badgeMapsReady && isPaidStatus && !!rescheduledMap[b.id] && (currentTotal - effectiveBilledTotal) > 0.01;
    // The office changed the SERVICE after it was paid (e.g. 2 h → 3 h): the difference is owed.
    const hasServiceChangeBalance = badgeMapsReady && isPaidStatus && serviceChangedSinceBill((bookingPaidSnapshots as any).billedServices?.[b.id], (svcForCard as any)?.name, services as any) && (currentTotal - effectiveBilledTotal) > 0.01;
    // Same idea for a fully-redeemed booking: an addon added after the
    // redemption is an unpaid balance.
    const isFullyRedeemed = b.payment_status === 'redemption' && billingStatus === 'redemption';
    const hasAddonBalanceAfterRedeem = isFullyRedeemed && addonSum > 0 && (currentTotal - effectiveBilledTotal) > 0.01;
    return !badgeMapsReady ? b.payment_status
      : b.payment_status === 'redemption'
      ? (hasAddonBalanceAfterRedeem ? 'unpaid'                      // addon added after full redeem
        : billingStatus === 'redemption' ? 'redemption'             // full redeem with billing
        : billingStatus === 'paid' || billingStatus === 'cash' ? billingStatus  // balance paid
        : redeemedAmt > 0 ? 'unpaid'                                // partial redeem or re-redeemed after refund
        : 'unpaid')                                                 // maps loading
      : b.payment_status === 'refund' && redeemedAmt > 0 ? 'unpaid' // re-redeemed after refund (booking not yet updated)
      : hasAddonBalance ? 'unpaid'
      : hasAddonBalanceAfterPaid ? 'unpaid'
      : hasRescheduleBalance ? 'unpaid'
      : hasServiceChangeBalance ? 'unpaid'
      : b.payment_status;
  }, [badgeMapsReady, bookingBillingMap, redeemMap, bookingBilledTotalMap, bookingPkgAppliedMap, addonMetaMap,
    memberAddonMode, services, peakRules]);
  const custMemOf = useSameFn((b: Booking) => (membershipMap as Record<string, any>)[(b.customer_phone ?? '').replace(/\D/g, '').slice(-8)], [membershipMap]);

  const panes: PeriodData[] = [];
  if (view !== 'month' && !isLoading) {
    // The ones either side are always there (their dates and grid at once,
    // their bookings as soon as they've loaded), so a swipe never shows a gap.
    const sk = sidesKept.current.get(view);
    const add = (d: Date[], bk: Booking[] | undefined, hm: Record<string, string>, ob: Map<string, string[]>, am: any, offset: -1 | 0 | 1) => {
      const key = paneKey(d);
      // A side period already built for this view (kept or built ahead) is
      // used as it is: shown at once, even right after a view switch.
      const c = offset === -1 ? sk?.prev : offset === 1 ? sk?.next : undefined;
      // …or one already up (the period just left becoming a side one, say).
      const cached = c && c.key === key ? c : offset !== 0 ? lastPaneList.current.find((x) => x.key === key) : undefined;
      if (offset !== 0 && !bodyW) return;
      if (offset !== 0 && !sidesOk && !cached) return;
      if (cached && (!sidesOk || !bk)) { panes.push({ ...cached, active: false, offset }); return; }
      panes.push({ key, days: sameDays(key, d), bookings: bk ?? [], holidayMap: hm, offByDate: ob, assignmentMap: am, active: offset === 0, offset });
    };
    add(prevDays, prevBookings, prevHolMap, prevOffBy, prevAsg, -1);
    add(days, bookings, holidayMap, offByDate, assignmentMap, 0);
    add(nextDays, nextBookings, nextHolMap, nextOffBy, nextAsg, 1);
  }
  // Each Day / 3 Day / Week period last shown stays built (hidden), so going
  // back to that view shows it at once instead of building ~100 cards again.
  const active0 = panes.find((pn) => pn.active);
  if (active0) keptPanes.current.set(view, active0);
  for (const pn of [aheadDay, ahead3, aheadWeek]) if (pn) keptPanes.current.set(pn.key.split(':')[0] as View4, pn);
  const kept: PeriodData[] = [];
  for (const [v, pn] of keptPanes.current) {
    if (v === view || panes.some((x) => x.key === pn.key)) continue;
    kept.push(pn);
  }
  for (const pn of [...[...farKept.current.values()].flat(), ...todayKept.current.values()]) {
    if (!panes.some((x) => x.key === pn.key) && !kept.some((x) => x.key === pn.key)) kept.push(pn);
  }
  if (view !== 'month' && sidesOk) {
    const pv = panes.find((pn) => pn.offset === -1), nx = panes.find((pn) => pn.offset === 1);
    if (pv || nx) sidesKept.current.set(view, { prev: pv, next: nx });
  }
  if (view !== 'week' && (aheadWeekPrev || aheadWeekNext)) sidesKept.current.set('week', { prev: aheadWeekPrev ?? undefined, next: aheadWeekNext ?? undefined });
  if (view !== 'day' && (aheadDayPrev || aheadDayNext)) sidesKept.current.set('day', { prev: aheadDayPrev ?? undefined, next: aheadDayNext ?? undefined });
  if (view !== '3day' && (ahead3Prev || ahead3Next)) sidesKept.current.set('3day', { prev: ahead3Prev ?? undefined, next: ahead3Next ?? undefined });
  for (const [v, sd] of sidesKept.current) {
    if (v === view) continue;
    for (const pn of [sd.prev, sd.next]) {
      if (!pn || panes.some((x) => x.key === pn.key) || kept.some((x) => x.key === pn.key)) continue;
      kept.push(pn);
    }
  }
  // Shown and kept periods in one list whose order never changes (each in the
  // order it first came), so switching moves views instead of taking them out
  // and putting them back (which redraws them from scratch).
  for (const pn of [...panes, ...kept]) if (!paneSeq.current.has(pn.key)) paneSeq.current.set(pn.key, paneSeqN.current++);
  const paneList = [...panes, ...kept].sort((a, b) => paneSeq.current.get(a.key)! - paneSeq.current.get(b.key)!);
  lastPaneList.current = paneList;
  for (const k of [...cardRectsRef.current.keys()]) if (!paneList.some((x) => x.key === k)) cardRectsRef.current.delete(k);
  if (paneSeq.current.size > 200) for (const k of [...paneSeq.current.keys()]) if (!paneList.some((x) => x.key === k)) paneSeq.current.delete(k);
  // Build order off screen: this view's (two swipes away, today) first, then
  // the other views, then their side periods.
  const mainKeys = new Set([...keptPanes.current.values()].map((x) => x.key));
  // …the one two swipes away in the way you last swiped before anything else.
  const farAheadKey = (swipeDir.current > 0 ? farNext : farPrev)?.key;
  const bpriOf = (pn: PeriodData) => pn.key === farAheadKey ? -1 : pn.key.startsWith(`${view}:`) ? 0 : mainKeys.has(pn.key) ? 1 : 2;
  const paneEnv = {
    calEndH, calStartH, cardRectsRef, cellH, colW, contentReady, custMemOf, firstOffset, gesture, gridRef,
    insets, lastScrollTopRef, narrowCols, nowH, numHours, onNewBooking, onSlot, payStatusFor, scrollRef,
    scrollToStart, serviceColorMap, setAssignBooking, setGridW, slotH, slotMins, staffList, tdDay, teamDriver,
    trackPct, whMap, dragPos, dragging, swapSourceId, swapTargetId,
  };
  // The kept (hidden) periods follow a new screen size (the phone turned) a
  // moment later, in the background: only the one on screen and its two
  // neighbours are fitted at once, so the turned calendar shows straight
  // away instead of after every kept period (thousands of cards) is redrawn.
  const lazySize = useDeferredValue(useMemo(() => ({ cellH, slotH, gridW, bodyW }), [cellH, slotH, gridW, bodyW]));
  const keptW = lazySize.bodyW;
  // Just turned (the background sizes not caught up yet): the periods either
  // side are put away with the rest for that moment, so the turn re-fits and
  // draws only the one on screen; they come back as soon as they fit.
  const sizeStale = lazySize.bodyW !== bodyW || lazySize.cellH !== cellH || lazySize.slotH !== slotH || lazySize.gridW !== gridW;
  // The calendar at its new size is committed: the phone's turn can finish.
  // (Only while it is the page on screen: put away, its re-fit says nothing
  // about what is shown.)
  // Says so only for a new width (a turn, or coming back to a calendar put
  // away before a turn), not merely for coming back on screen.
  const onScreen = usePageActive();
  const saidW = useRef(bodyW);
  useLayoutEffect(() => {
    if (!onScreen || saidW.current === bodyW) return;
    saidW.current = bodyW;
    rotationReady('cal');
  }, [bodyW, onScreen]);
  // …and keep their own height meanwhile (not stretched to the calendar's,
  // which resized thousands of hidden views at once on the phone's side).
  const keptH = numHours * (slotMins === 30 ? 2 : 1) * lazySize.slotH;
  // A kept period is drawn in its own view's layout (Day's wide cards and
  // team strip, Week's narrow header…), so showing it changes nothing.
  const envOf = (pn: PeriodData) => {
    const v = pn.key.split(':')[0] as View4;
    const sized = lazySize.cellH === cellH && lazySize.slotH === slotH && lazySize.gridW === gridW
      ? paneEnv : { ...paneEnv, cellH: lazySize.cellH, slotH: lazySize.slotH };
    // A width remembered for another view only counts if it was for this
    // screen (not from before the phone turned).
    const saved = calSize().gridW[v];
    const gw = v === view ? lazySize.gridW : saved != null && Math.abs(saved - lazySize.gridW) < 40 ? saved : lazySize.gridW;
    const colW = gw > 64 ? (gw - 64) / pn.days.length : 0;
    if (v === view) return colW === paneEnv.colW ? sized : { ...sized, colW };
    return {
      ...sized, tdDay: teamDriver && v === 'day', trackPct: v === 'day' ? 96 : 92,
      narrowCols: isNarrow(v, colW), colW,
    };
  };

  return (
    <View style={{ flex: 1, backgroundColor: '#fff' }}>
      {/* The space under the status bar (phone layout), applied on Android's
          side in the same step as the phone turning (see Shell). */}
      <SafeAreaView edges={menu.isMobile ? ['top'] : []} />
      {/* Toolbar */}
      <View style={s.toolbar}>
        {menu.isMobile && (
          <Pressable onPress={menu.openMenu} accessibilityLabel="Open menu" style={{ justifyContent: 'center' }}>
            {menu.renderLogo(42)}
          </Pressable>
        )}
        <View style={s.toolbarMain}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            {view === 'month' && <NewBookingPlus onPress={onNewBooking} />}
            <Text style={s.dateLabel} numberOfLines={1}>{dateLabel}</Text>
            {/* Booking activity — new / cancelled / rescheduled / paid / jobs (as the web). */}
            <BookingActivityButton tenantId={tenantId}
              timeFormat={(settings as any)?.time_format === '24h' ? '24h' : '12h'}
              onOpenBooking={openBookingDetails} />
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
            <ViewKeys view={view} onChange={setView} />
            {!menu.isMobile && <Key onPress={() => navigate(-1)} style={{ width: 32, height: 32 }} label="Previous">‹</Key>}
            <Key tone="ink" onPress={goToday}>Today</Key>
            {!menu.isMobile && <Key onPress={() => navigate(1)} style={{ width: 32, height: 32 }} label="Next">›</Key>}
          </View>
        </View>
      </View>

      <Animated.View style={{ flex: 1, overflow: 'hidden', opacity: slide.interpolate({ inputRange: [-1, 0, 1], outputRange: [0.35, 1, 0.35] }), transform: [{ translateX: slide.interpolate({ inputRange: [-1, 1], outputRange: [-34, 34] }) }] }}
        onLayout={(e: LayoutChangeEvent) => {
          // Month's toolbar is taller; the time grid keeps its own height (its
          // hour rows fit Day / 3 Day / Week), so it's unchanged when back.
          if (viewRef.current !== 'month') setBodyH(e.nativeEvent.layout.height);
        }} {...swipe.panHandlers}
        onTouchStart={() => holdBuild(1500)} onTouchEnd={() => holdBuild(400)}>
        {isLoading && (
          <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}><ActivityIndicator size="large" color={blue} /></View>
        )}
        {(() => {
          if (view === 'month' && !isLoading) monthSnap.current = { currentDate, bookings, holidayMap };
          else if (monthOn && monthBookings && (monthSnap.current?.bookings !== monthBookings || monthSnap.current?.holidayMap !== monthHolMap)) {
            monthSnap.current = { currentDate, bookings: monthBookings, holidayMap: monthHolMap };
          }
          const m = monthSnap.current;
          if (!m) return null;
          const on = view === 'month' && !isLoading;
          return (
            // Put away by moving it off screen (not hiding it): it keeps its
            // layout, so showing it again is only a move. Off screen nothing
            // is drawn and it takes no touches.
            <View collapsable={false} pointerEvents={on ? 'auto' : 'none'} style={on ? { flex: 1 } : s.parked}>
              {/* Put away, it takes a dark / light switch later, in the background. */}
              <HoldTheme lag={on ? 0 : 400} queue={on ? undefined : THEME_Q[1]}>
              <MonthView currentDate={m.currentDate} bookings={m.bookings} holidayMap={m.holidayMap} serviceColorMap={serviceColorMap}
                onDayPress={monthDayCb} onBookingPress={monthBookingCb} />
              </HoldTheme>
            </View>
          );
        })()}
        {(view !== 'month' || kept.length > 0) && (
          <View collapsable={false} pointerEvents={view !== 'month' && !isLoading ? 'auto' : 'none'} style={view !== 'month' && !isLoading ? { flex: 1 } : s.parked}>
          <HoldTheme lag={view !== 'month' && !isLoading ? 0 : 400} queue={view !== 'month' && !isLoading ? undefined : THEME_Q[1]}>
          <>
            {/* Day header (sticky on the web): the + stays, the days slide. */}
            <View style={{ flexDirection: 'row', height: HEADER_H, borderBottomWidth: 1, borderBottomColor: gray[100], zIndex: 20 }}>
              <View style={{ width: 64, alignItems: 'center', justifyContent: 'center' }}>
                <NewBookingPlus onPress={onNewBooking} />
              </View>
              <View style={{ flex: 1, overflow: 'hidden' }}>
                <Animated.View style={{ flex: 1, transform: [{ translateX: headX }] }}>
                  {paneList.map((pn) => {
                    // One list for shown and kept periods, so a kept one coming
                    // back keeps its place (and its built cards).
                    const hidden = !panes.includes(pn) || (sizeStale && pn.offset !== 0);
                    return (
                    // Kept ones are parked far off to the left (not hidden): they
                    // keep their layout, so showing one is only a move. (By
                    // position, and see-through: Android then skips drawing
                    // them on every frame of a swipe, keeping what they drew.)
                    <KeptPane key={pn.key} hidden={hidden} lag={!hidden && pn.offset === 0 ? 0 : 300} renderToHardwareTextureAndroid={!hidden}
                      style={{ position: 'absolute', top: 0, bottom: 0, flexDirection: 'row', width: (hidden ? keptW : bodyW) || '100%', left: hidden ? -100000 : (page + pn.offset) * bodyW, opacity: hidden ? 0 : 1 }}>
                      <PeriodHead p={pn} active={!hidden && pn.active} e={hidden ? envOf(pn) : paneEnv} />
                    </KeptPane>
                    );
                  })}
                </Animated.View>
              </View>
            </View>
            <ScrollView ref={scrollRef} showsVerticalScrollIndicator={false} scrollEnabled={false}
              contentOffset={firstOffset}
              scrollEventThrottle={64}
              onScroll={(ev) => { lastScrollTopRef.current = ev.nativeEvent.contentOffset.y; }}
              onScrollBeginDrag={() => holdBuild(1500)} onMomentumScrollEnd={() => releaseBuild(300)}
              onContentSizeChange={() => { contentReady.current = true; scrollToStart(); }}>
              <View ref={gridRef} style={{ flexDirection: 'row' }} onLayout={(ev) => { if (ev.nativeEvent.layout.width >= 10) setGridW(ev.nativeEvent.layout.width); }}>
                {/* Time gutter: stays put while the days slide */}
                <TimeGutter startH={calStartH} numHours={numHours} slotMins={slotMins} slotH={slotH} />
                <Animated.ScrollView ref={pagerRef} horizontal pagingEnabled showsHorizontalScrollIndicator={false}
                  scrollEnabled={!dragging && !dragPos} overScrollMode="never" decelerationRate="fast"
                  style={{ flex: 1, height: numHours * (slotMins === 30 ? 2 : 1) * slotH }}
                  contentOffset={{ x: page * bodyW, y: 0 }}
                  contentContainerStyle={{ width: (BASE_PAGE * 2 + 1) * (bodyW || 1) }}
                  onLayout={(e: LayoutChangeEvent) => {
                    const w = e.nativeEvent.layout.width;
                    if (w < 10) return;
                    // A new width (the phone turned): the periods move to it in
                    // the next redraw, and the scroller goes with them then (the
                    // effect on bodyW), not before (that showed empty space).
                    if (Math.abs(w - bodyW) >= 0.5) { setBodyW(w); return; }
                    // Shown again after being hidden (loading, Month): a hidden
                    // scroller has no width and lost its place, so put it back.
                    pagerRef.current?.scrollTo({ x: page * w, animated: false });
                    scrollX.setValue(page * w);
                  }}
                  // The strip's new length (a new width): go to the current
                  // period again, also over the next frames: this is told
                  // before Android has the longer strip, and a scroll before
                  // that is held to the old end, past every period (blank).
                  onContentSizeChange={() => {
                    if (!bodyW) return;
                    const x = page * bodyW;
                    const go = () => { pagerRef.current?.scrollTo({ x, animated: false }); scrollX.setValue(x); };
                    go();
                    requestAnimationFrame(() => { go(); requestAnimationFrame(go); });
                  }}
                  scrollEventThrottle={16} onScroll={onPagerScroll}
                  onScrollBeginDrag={() => { holdBuild(1500); pagerMovingUntil = Date.now() + 2000; }}
                  onScrollEndDrag={() => { pagerMovingUntil = Date.now() + 700; }}
                  onMomentumScrollEnd={(e: any) => { releaseBuild(120); pagerMovingUntil = 0; onPagerRest(e.nativeEvent.contentOffset.x); }}>
                  {paneList.map((pn) => {
                    // One list for shown and kept periods, so a kept one coming
                    // back keeps its place (and its built cards).
                    const hidden = !panes.includes(pn) || (sizeStale && pn.offset !== 0);
                    return (
                    // Kept ones are parked far off to the left (not hidden): they
                    // keep their layout, so showing one is only a move. (By
                    // position, and see-through: Android then skips drawing
                    // them on every frame of a swipe, keeping what they drew.)
                    <KeptPane key={pn.key} hidden={hidden} lag={!hidden && pn.offset === 0 ? 0 : 300} renderToHardwareTextureAndroid={!hidden}
                      style={[{ position: 'absolute', top: 0, flexDirection: 'row', width: (hidden ? keptW : bodyW) || '100%', left: hidden ? -100000 : (page + pn.offset) * bodyW, opacity: hidden ? 0 : 1 }, hidden ? { height: keptH } : { bottom: 0 }]}>
                      <PeriodGrid p={pn} active={!hidden && pn.active} full={hidden} bpri={bpriOf(pn)} e={hidden ? envOf(pn) : paneEnv} />
                    </KeptPane>
                    );
                  })}
                </Animated.ScrollView>
              </View>
              {/* Now line — only when "now" is within the visible window */}
              {nowH >= calStartH && nowH <= calEndH && (
                <View pointerEvents="none" style={[s.nowLine, { top: (nowH - calStartH) * cellH - 4 }]}>
                  <View style={s.nowDot} /><View style={{ flex: 1, height: 1, backgroundColor: '#ef4444' }} />
                </View>
              )}
            </ScrollView>
          </>
          </HoldTheme>
          </View>
        )}
      </Animated.View>

      {selected && !editing && paidSnapshotsReady && servicesReady && addonsReady && settingsReady && _redeemMapReady && (() => {
        // Always the freshest booking from the query (handles post-edit
        // updates). Mounted only once every tenant-wide query its summary
        // reads has loaded, so it paints right the first time (as the web).
        const fresh = bookings.find((x) => x.id === selected.id) ?? selected;
        const snap = bookingPaidSnapshots;
        const custMem = custMemOf(fresh);
        return (
          <AppointmentDetail
            key={fresh.id}
            booking={fresh}
            initialCustPrefs={custMem}
            initialPointsRedeemed={redeemMap[fresh.id] ?? 0}
            initialIsMember={fresh.member_at_booking ?? isMemberOnDate(custMem, fresh.booking_date ?? '')}
            initialAddonsMember={(fresh as any).addons_member ?? undefined}
            initialBilledTotal={snap.billedTotal[fresh.id] ?? 0}
            initialBilledTax={snap.billedTax?.[fresh.id] ?? 0}
            initialBilledSubtotal={snap.billedSubtotal?.[fresh.id]}
            initialBilledTaxRate={snap.billedTaxRate?.[fresh.id]}
            initialBilledTaxMode={snap.billedTaxMode?.[fresh.id]}
            initialPkgApplied={snap.pkgApplied[fresh.id] ?? 0}
            initialBilledBreakdown={snap.breakdown[fresh.id]}
            initialBills={snap.bills[fresh.id]}
            rescheduled={rescheduledMap[fresh.id]}
            billedServices={(snap as any).billedServices?.[fresh.id]}
            onClose={() => setSelected(null)}
            onStatusChange={(id, st) => { void actions.handleStatusChange(id, st); }}
            onPaymentChange={(id, p) => { void actions.handlePaymentChangeSafe(id, p); }}
            onEdit={() => setEditing(fresh)}
            onDelete={(id) => { void actions.handleDelete(id); }}
          />
        );
      })()}
      {newBooking && (
        <NewBooking tenantId={tenantId} initialDate={newBooking.date} initialTime={newBooking.time} onClose={() => setNewBooking(null)} />
      )}
      {editing && (
        <EditBooking
          booking={editing}
          tenantId={tenantId}
          initialBilledTaxRate={(maps.bookingPaidSnapshots as any).billedTaxRate?.[editing.id]}
          initialBilledTaxMode={(maps.bookingPaidSnapshots as any).billedTaxMode?.[editing.id]}
          onClose={() => setEditing(null)}
        />
      )}
      {assignBooking && (() => {
        // The same membership/preference lookup the card uses, so the dialog
        // header mirrors the crown + Pref/Alt/Free chips.
        const custMem = custMemOf(assignBooking);
        const isActiveMember = assignBooking.member_at_booking ?? isMemberOnDate(custMem, assignBooking.booking_date ?? '');
        return (
          <TeamAssignmentModal
            tenantId={tenantId}
            booking={assignBooking}
            staff={staffList}
            group={assignmentMap?.get(assignBooking.id)}
            custMem={custMem}
            isActiveMember={isActiveMember}
            onClose={() => setAssignBooking(null)}
          />
        );
      })()}
    </View>
  );
}

// One period's day headers / day columns (with their booking cards). The
// calendar lays the period on screen (`active`) and the ones either side in a
// strip that slides under the finger; the hour column and the + stay put.
// Only the active one takes drags and feeds the drag hit-test.
type PeriodData = {
  key: string; days: Date[]; bookings: Booking[]; holidayMap: Record<string, string>
  offByDate: Map<string, string[]>; assignmentMap: any; active: boolean; offset: -1 | 0 | 1
};
// A period being put away (shown → kept, same data) isn't redrawn: it stays
// exactly as it was last shown, in its own view's layout, so showing it again
// changes nothing on its cards.
const samePeriod = (a: PeriodData, b: PeriodData) => a === b || (a.key === b.key && a.bookings === b.bookings
  && a.holidayMap === b.holidayMap && a.offByDate === b.offByDate && a.assignmentMap === b.assignmentMap);
/** Week's day headers squeezed (phone upright: columns under 70 wide). */
const isNarrow = (v: string, colW: number) => v === 'week' && colW > 0 && colW < 70;
const LAYOUT_KEYS = ['colW', 'tdDay', 'trackPct', 'narrowCols', 'slotH', 'slotMins', 'calStartH', 'numHours', 'cellH', 'serviceColorMap', 'teamDriver'];
const shallowEq = (x: any, y: any) => {
  if (x === y) return true;
  for (const k in x) if (x[k] !== y[k]) return false;
  for (const k in y) if (!(k in x)) return false;
  return true;
};
// Periods whose cards are all up (nothing left to build).
const doneKeys = new Set<string>();
const dragIdle = (e: any) => e.dragPos == null && !e.dragging && e.swapSourceId == null && e.swapTargetId == null;
const pSame = (a: PeriodData, b: PeriodData) => a === b || (a.key === b.key && a.days === b.days && a.bookings === b.bookings
  && a.holidayMap === b.holidayMap && a.offByDate === b.offByDate && a.assignmentMap === b.assignmentMap);
type PaneProps = { p: PeriodData; active: boolean; full?: boolean; bpri?: number; e: any };
// The one on screen is redrawn only when something it shows really changed
// (not on every update elsewhere on the page). Coming on screen or going off
// it changes nothing drawn (while no card is being dragged), so a period
// already built isn't redrawn by a view switch or a swipe.
const sameShown = (a: PaneProps, b: PaneProps, built: boolean) => {
  if (!b.active) return samePeriod(a.p, b.p) && LAYOUT_KEYS.every((k) => a.e[k] === b.e[k]);
  const moved = a.active !== b.active || a.full !== b.full || a.bpri !== b.bpri;
  if (moved && !(built && dragIdle(a.e) && dragIdle(b.e))) return false;
  return pSame(a.p, b.p) && shallowEq(a.e, b.e);
};
const headSame = (a: PaneProps, b: PaneProps) => sameShown(a, b, true);
const gridSame = (a: PaneProps, b: PaneProps) => sameShown(a, b, doneKeys.has(b.p.key));
const PeriodHead = memo(function PeriodHead({ p, active, e }: { p: PeriodData; active: boolean; e: any }) {
  const { days, bookings, holidayMap, offByDate, assignmentMap } = p;
  const {
    calEndH, calStartH, cardRectsRef, cellH, colW, contentReady, custMemOf, firstOffset, gesture, gridRef,
    insets, lastScrollTopRef, narrowCols, nowH, numHours, onNewBooking, onSlot, payStatusFor, scrollRef,
    scrollToStart, serviceColorMap, setAssignBooking, setGridW, slotH, slotMins, tdDay, teamDriver,
    trackPct, whMap,
  } = e;
  const staffList = e.staffList as any[];
  const dragPos = active ? e.dragPos : null;
  const dragging = active ? e.dragging : false;
  const swapSourceId = active ? e.swapSourceId : null;
  const swapTargetId = active ? e.swapTargetId : null;
  return (
    <>
      {days.map((day, di) => {
          const ds = format(day, 'yyyy-MM-dd'); const today = isToday(day); const hol = holidayMap[ds];
          // Off-duty chip — only when Team & Driver is on AND someone is off this day.
          const offChip = (() => {
            if (!teamDriver) return null;
            const offIds = offByDate.get(ds) ?? [];
            if (offIds.length === 0) return null;
            // Someone who has left (inactive, or past their last working
            // day) isn't "off" — their old off-days no longer count.
            const offStaff = offIds
              .map((id) => staffList.find((x) => x.id === id))
              .filter((x): x is NonNullable<typeof x> => !!x
                && (x as any).is_active !== false
                && !((x as any).last_working_date && (x as any).last_working_date < ds));
            if (offStaff.length === 0) return null;
            // "On duty" here means nobody has booked the day off — it
            // says nothing about shifts or who is actually assigned.
            const onDutyStaff = staffList.filter(
              (x) => (x as any).is_active !== false && !offIds.includes(x.id)
                && !((x as any).last_working_date && (x as any).last_working_date < ds),
            );
            return <OffDayChip staff={offStaff} onDuty={onDutyStaff} compact={narrowCols} />;
          })();
          return (
            <View key={di} style={[s.dayHead, { paddingVertical: narrowCols ? 4 : 6 }, today && { backgroundColor: '#eff6ff' }]}>
              <Text style={[s.dayName, !narrowCols && { marginBottom: 2 }]}>{format(day, 'EEE').toUpperCase()}</Text>
              <Text style={[s.dayNum, narrowCols && { fontSize: 18, lineHeight: 18 }, today && { color: blue }]}>{format(day, 'd')}</Text>
              {!!hol && <HolidayChip name={hol} compact={narrowCols} />}
              {offChip}
            </View>
          );
        })}
    </>
  );
}, headSame);

const PeriodGrid = memo(function PeriodGrid({ p, active, full, bpri = 2, e }: { p: PeriodData; active: boolean; full?: boolean; bpri?: number; e: any }) {
  const { days, bookings, holidayMap, offByDate, assignmentMap } = p;
  const {
    calEndH, calStartH, cardRectsRef, cellH, colW, contentReady, custMemOf, firstOffset, gesture, gridRef,
    insets, lastScrollTopRef, narrowCols, nowH, numHours, onNewBooking, onSlot, payStatusFor, scrollRef,
    scrollToStart, serviceColorMap, setAssignBooking, setGridW, slotH, slotMins, tdDay, teamDriver,
    trackPct, whMap,
  } = e;
  const staffList = e.staffList as any[];
  const dragPos = active ? e.dragPos : null;
  const dragging = active ? e.dragging : false;
  const swapSourceId = active ? e.swapSourceId : null;
  const swapTargetId = active ? e.swapTargetId : null;
  // A period puts its cards up in two quick steps (half each frame) rather
  // than all at once in one long freeze — the one on screen starting with
  // its first half already up.
  // Ones built ahead off screen put theirs up a few cards at a time through
  // one shared queue, spaced out, so no frame has to make a whole week of
  // cards at once.
  // Counted in cards (not days): each piece is small enough for one frame
  // (each card is ~4 ms of view-making and drawing on a budget phone).
  const laidDays = useMemo(() => days.map((day) => {
    const ds = format(day, 'yyyy-MM-dd');
    return layoutDay(bookings.filter((b) => b.booking_date === ds));
  }), [days, bookings]);
  const totalCards = laidDays.reduce((n, l) => n + l.length, 0);
  const totalRef = useRef(totalCards); totalRef.current = totalCards;
  const [shown, setShown] = useState(() => (active ? Infinity : 0));
  const allShown = shown >= totalCards;
  if (allShown) { if (doneKeys.size > 400) doneKeys.clear(); doneKeys.add(p.key); } else doneKeys.delete(p.key);
  const seq = useRef(0); if (!seq.current) seq.current = ++buildSeq;
  useEffect(() => {
    if (allShown) return;
    if (active) {
      // On screen before it was finished: its boxes are already up (CardStub),
      // the details go in a dozen cards a frame.
      sidesBuilding++;
      const stop = stillFrame(() => setShown((n) => (n + 12 >= totalRef.current ? Infinity : n + 12)));
      return () => { sidesBuilding--; stop(); };
    }
    if (!full) {
      // On screen or either side (a swipe away): half a period per frame,
      // two quick steps, and the background queue waits meanwhile.
      sidesBuilding++;
      const stop = stillFrame(() => setShown((n) => (n === 0 ? Math.ceil(totalRef.current / 2) : Infinity)));
      return () => { sidesBuilding--; stop(); };
    }
    if (bpri < 0) {
      // The next one along in the way you're swiping: a few cards every frame
      // (not through the spaced-out queue, which waits for fingers), so it's
      // ready even when swiping quickly.
      sidesBuilding++;
      const stop = stillFrame(() => setShown((n) => (n + 8 >= totalRef.current ? Infinity : n + 8)));
      return () => { sidesBuilding--; stop(); };
    }
    const step = bpri <= 0 ? 14 : 8;
    return queueBuild(() => setShown((n) => (n + step >= totalRef.current ? Infinity : n + step)), bpri, seq.current);
  }, [allShown, shown, active, full, bpri]);
  let budget = shown;
  const rects = new Map<string, { x: number; y: number; w: number; h: number }>();
  cardRectsRef.current.set(p.key, rects);
  return (
    <>
      {days.map((day, di) => {
            const ds = format(day, 'yyyy-MM-dd'); const hol = holidayMap[ds];
            const all = laidDays[di];
            const laid = budget >= all.length ? all : all.slice(0, Math.max(0, budget));
            budget -= laid.length;
            return (
              <View key={di} style={{ flex: 1, minWidth: 0, borderLeftWidth: 1, borderLeftColor: gray[100] }}>
                {/* The hour / half-hour slots: one press target for the
                    whole column (a slot each was hundreds of Pressables). */}
                <DaySlots ds={ds} holiday={!!hol} wh={whMap.get(day.getDay())} startH={calStartH} numHours={numHours}
                  slotMins={slotMins} slotH={slotH} disabled={!!dragPos || dragging} onSlot={onSlot} />

                {/* Drag ghost — dashed outline at the snap target position */}
                {dragPos?.dayIndex === di && (() => {
                  const ghost = bookings.find((bk) => bk.id === dragPos.bookingId);
                  if (!ghost) return null;
                  const gTop = (dragPos.snapHour - calStartH) * cellH + (dragPos.snapMinute / 60) * cellH;
                  const bb = ghost as any;
                  const gMins = (bb.service_duration_minutes ?? bb.duration_minutes ?? ((ghost.duration_hrs ?? 0) * 60)) || 60;
                  const gH = Math.max(32, ((gMins + (bb.service_buffer_minutes ?? 0)) / 60) * cellH);
                  // web: col / total come from the MOUSE drag (dragRef); a touch
                  // drag has none, so on a touch screen the ghost is col 0 of 1.
                  const gTotal = 1;
                  const gW = trackPct / gTotal;
                  const gLeft = 0 * gW;
                  const { border } = cardStyleFromColor(serviceColorMap[ghost.service_id], ghost.status);
                  const pad = (n: number) => String(n).padStart(2, '0');
                  const sh = dragPos.snapHour, sm = dragPos.snapMinute;
                  const h12 = sh === 0 || sh === 24 ? 12 : sh > 12 ? sh - 12 : sh;
                  const ampm = sh >= 12 ? 'PM' : 'AM';
                  return (
                    <View pointerEvents="none" style={{
                      position: 'absolute', top: gTop + 1, height: gH - 2, zIndex: 25,
                      // web: left calc(gLeft% + 1px), width calc(gW% - 2px)
                      left: `${gLeft}%`, right: `${100 - gLeft - gW}%`, marginLeft: 1, marginRight: 1,
                      borderWidth: 2, borderStyle: 'dashed', borderColor: border, borderRadius: 10, backgroundColor: `${border}20`, padding: 4,
                    }}>
                      <Text style={{ fontSize: 10, fontWeight: '700', color: border }} numberOfLines={1}>{`${h12}:${pad(sm)} ${ampm}`}</Text>
                    </View>
                  );
                })()}

                {/* Booking blocks */}
                {laid.map(({ b, col, total }) => {
                  const bb = b as any;
                  const svcMins = (bb.service_duration_minutes ?? bb.duration_minutes ?? ((b.duration_hrs ?? 0) * 60)) || 60;
                  const bufferMins = bb.service_buffer_minutes ?? 0;
                  const startHr = b.start_hour ?? parseInt(b.start_time?.split(':')[0] ?? '0');
                  const startMin = parseInt(b.start_time?.split(':')[1] ?? '0');
                  const top = ((startHr - calStartH) + startMin / 60) * cellH;
                  const totalH = Math.max(32, ((svcMins + bufferMins) / 60) * cellH);
                  const svcH = Math.max(32, (svcMins / 60) * cellH);
                  const w = trackPct / total;
                  const left = col * w;
                  if (colW) rects.set(b.id, { x: 64 + di * colW + (left / 100) * colW, y: top, w: (w / 100) * colW, h: totalH });
                  const { bg, border } = cardStyleFromColor(serviceColorMap[b.service_id], b.status);
                  const custMem = custMemOf(b);
                  // Crown + member pricing both follow the booking date.
                  const isActiveMember = b.member_at_booking ?? isMemberOnDate(custMem, b.booking_date ?? '');
                  return (
                    <BookingCard key={b.id} b={b} top={top} totalH={totalH} svcH={svcH} bufferMins={bufferMins}
                      left={left} w={w} bg={bg} border={border} tdDay={tdDay}
                      grp={tdDay ? assignmentMap?.get(b.id) : undefined}
                      isActiveMember={isActiveMember} payStatus={payStatusFor(b, isActiveMember)}
                      isDragged={dragPos?.bookingId === b.id} isSwapSource={swapSourceId === b.id} isSwapTarget={swapTargetId === b.id}
                      gesture={gesture} onAssign={setAssignBooking} />
                  );
                })}
                {/* Not built yet: their boxes stand in, so it's never empty. */}
                {laid.length < all.length && all.slice(laid.length).map(({ b, col, total }) => {
                  const bb = b as any;
                  const svcMins = (bb.service_duration_minutes ?? bb.duration_minutes ?? ((b.duration_hrs ?? 0) * 60)) || 60;
                  const bufferMins = bb.service_buffer_minutes ?? 0;
                  const startHr = b.start_hour ?? parseInt(b.start_time?.split(':')[0] ?? '0');
                  const startMin = parseInt(b.start_time?.split(':')[1] ?? '0');
                  const top = ((startHr - calStartH) + startMin / 60) * cellH;
                  const totalH = Math.max(32, ((svcMins + bufferMins) / 60) * cellH);
                  const svcH = Math.max(32, (svcMins / 60) * cellH);
                  const w = trackPct / total;
                  const { bg, border } = cardStyleFromColor(serviceColorMap[b.service_id], b.status);
                  return <CardStub key={`s${b.id}`} top={top} totalH={totalH} svcH={svcH} left={col * w} w={w} bg={bg} border={border} />;
                })}
              </View>
            );
          })}
    </>
  );
}, gridSame);

// Day / 3 Day / Week / Month. The tapped key lights up at once; the calendar
// switches on the next frame (so the tap shows before the redraw).
function ViewKeys({ view, onChange }: { view: View4; onChange: (v: View4) => void }) {
  const [lit, setLit] = useState(view);
  useEffect(() => { setLit(view); }, [view]);
  return (
    <>
      {(['day', '3day', 'week', 'month'] as const).map((v) => (
        <Key key={v} tone={lit === v ? 'on' : 'plain'} onPress={() => {
          if (v === lit) return;
          setLit(v);
          // The key lights first (its own quick update), then the view follows
          // straight after — it's already built, so no need to wait a frame.
          setTimeout(() => onChange(v), 0);
        }}>
          {v === '3day' ? '3 Day' : v.charAt(0).toUpperCase() + v.slice(1)}
        </Key>
      ))}
    </>
  );
}

function NewBookingPlus({ onPress }: { onPress: () => void }) {
  return (
    <Key tone="on" radius={12} onPress={onPress} label="New booking" style={{ width: 36, height: 36 }}>
      <Plus size={20} color="#fff" strokeWidth={2.75} />
    </Key>
  );
}

// Default Pressable press-retention offsets (how far a finger may stray from a
// slot and still count as a tap on it).
const RETAIN_TOP = 20, RETAIN_BOTTOM = 30;

/** A day column's empty hour / half-hour slots, looking and behaving like one
 *  Pressable per slot (tap = New Booking at that time, the pressed slot tinted),
 *  but drawn as plain views under a single press target. Muted when the hour is
 *  outside working hours for this weekday, or the whole day is a public holiday. */
const DaySlots = memo(function DaySlots({ ds, holiday, wh, startH, numHours, slotMins, slotH, disabled, onSlot }: {
  ds: string; holiday: boolean; wh: { active: boolean; startH: number; endH: number } | undefined
  startH: number; numHours: number; slotMins: 30 | 60; slotH: number; disabled: boolean
  onSlot: (date: string, time: string) => void
}) {
  const [pressed, setPressed] = useState(-1);
  const pressedRef = useRef({ i: -1, y: 0, pageY: 0 });
  const per = slotMins === 30 ? 2 : 1;
  const count = numHours * per;
  // Drawn as a few boxes, not one per slot (a week with the weeks either
  // side was 600+ boxes before any booking): the closed hours as shaded
  // bands, and every slot line as one repeating background over them —
  // the hour line, plus the paler half-hour line, at the top of each slot.
  const mode = useThemeMode();
  const lineHour = StyleSheet.flatten(remapStyle(s.slot, mode))?.borderTopColor ?? gray[100];
  const lineHalf = StyleSheet.flatten(remapStyle(s.slotHalf, mode))?.borderTopColor ?? gray[50];
  const tile = slotH * per;
  const pct = (px: number) => `${(px / tile) * 100}%`;
  const lines = per === 2
    ? `linear-gradient(to bottom, ${lineHour} 0%, ${lineHour} ${pct(1)}, transparent ${pct(1)}, transparent ${pct(slotH)}, ${lineHalf} ${pct(slotH)}, ${lineHalf} ${pct(slotH + 1)}, transparent ${pct(slotH + 1)}, transparent 100%)`
    : `linear-gradient(to bottom, ${lineHour} 0%, ${lineHour} ${pct(1)}, transparent ${pct(1)}, transparent 100%)`;
  const bands: { from: number; to: number }[] = [];
  for (let i = 0; i < count; i++) {
    const h = startH + Math.floor(i / per);
    const muted = holiday || (wh ? (!wh.active || h < wh.startH || h >= wh.endH) : false);
    if (!muted) continue;
    const last = bands[bands.length - 1];
    if (last && last.to === i) last.to = i + 1; else bands.push({ from: i, to: i + 1 });
  }
  return (
    <Pressable pointerEvents="box-only" disabled={disabled} style={{ height: count * slotH }}
      onPressIn={(e) => {
        const y = e.nativeEvent.locationY;
        const i = Math.min(count - 1, Math.max(0, Math.floor(y / slotH)));
        pressedRef.current = { i, y, pageY: e.nativeEvent.pageY };
        setPressed(i);
      }}
      onPressOut={() => setPressed(-1)}
      onPress={(e) => {
        const { i, y: y0, pageY } = pressedRef.current;
        pressedRef.current = { i: -1, y: 0, pageY: 0 };
        if (i < 0) return;
        // Released too far from the slot it started on → no tap (as a slot's own Pressable).
        const y = y0 + (e.nativeEvent.pageY - pageY);
        if (y < i * slotH - RETAIN_TOP || y > (i + 1) * slotH + RETAIN_BOTTOM) return;
        const h = startH + Math.floor(i / per);
        const m = per === 2 && i % 2 === 1 ? 30 : 0;
        onSlot(ds, `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`);
      }}>
      {bands.map((bd) => (
        <View key={bd.from} style={[s.slotMuted, { position: 'absolute', left: 0, right: 0, top: bd.from * slotH, height: (bd.to - bd.from) * slotH }]} />
      ))}
      {pressed >= 0 && (
        <View style={[s.slotPressed, { position: 'absolute', left: 0, right: 0, top: pressed * slotH, height: slotH }]} />
      )}
      <View style={{ position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, backgroundImage: lines, backgroundSize: `100% ${tile}px`, backgroundRepeat: 'repeat-y' } as any} />
    </Pressable>
  );
});

/** The hour labels down the left (memoised: the calendar re-draws often). */
const TimeGutter = memo(function TimeGutter({ startH, numHours, slotMins, slotH }: {
  startH: number; numHours: number; slotMins: 30 | 60; slotH: number
}) {
  const rows: ReactNode[] = [];
  for (let i = 0; i < numHours; i++) {
    const h = startH + i;
    for (const m of slotMins === 30 ? [0, 30] : [0]) {
      const [num, per] = fmtHour(h);
      rows.push(
        <View key={`${h}:${m}`} style={[s.gutterCell, { height: slotH }]}>
          {m === 0
            ? <Text style={{ color: gray[400] }}><Text style={{ fontSize: 11, fontWeight: '500' }}>{num} </Text><Text style={{ fontSize: 9 }}>{per}</Text></Text>
            : <Text style={{ fontSize: 9, color: gray[300] }}>:30</Text>}
        </View>,
      );
    }
  }
  return <View style={{ width: 64 }}>{rows}</View>;
});

const MonthView = memo(function MonthView({ currentDate, bookings, holidayMap, serviceColorMap, onDayPress, onBookingPress }: {
  currentDate: Date; bookings: Booking[]; holidayMap: Record<string, string>; serviceColorMap: Record<string, string>;
  onDayPress: (d: Date) => void; onBookingPress: (b: Booking) => void;
}) {
  const monthStart = startOfMonth(currentDate);
  const calStart = addDays(monthStart, -((getDay(monthStart) + 6) % 7));
  const calDays = eachDayOfInterval({ start: calStart, end: addDays(calStart, 41) });
  // The bookings by day, once (not a filter over all of them in every cell).
  const byDate = useMemo(() => {
    const m = new Map<string, Booking[]>();
    for (const b of bookings) { const l = m.get(b.booking_date); if (l) l.push(b); else m.set(b.booking_date, [b]); }
    return m;
  }, [bookings]);
  return (
    <ScrollView contentContainerStyle={{ padding: 8, flexGrow: 1 }}>
      <View style={s.monthGrid}>
        <View style={{ flexDirection: 'row' }}>
          {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d, i) => (
            <Text key={d} style={[s.monthHead, i > 0 && { marginLeft: 1 }]}>{d}</Text>
          ))}
        </View>
        {Array.from({ length: 6 }, (_, r) => (
          <View key={r} style={{ flexDirection: 'row', flex: 1, minHeight: 90, marginTop: 1 }}>
            {calDays.slice(r * 7, r * 7 + 7).map((day, i) => {
              const ds = format(day, 'yyyy-MM-dd'); const inMonth = day.getMonth() === currentDate.getMonth();
              const list = byDate.get(ds) ?? []; const hol = holidayMap[ds]; const today = isToday(day);
              return (
                <Pressable key={i} onPress={() => onDayPress(day)}
                  style={({ pressed }) => [s.monthCell, pressed && { backgroundColor: gray[50] }, i > 0 && { marginLeft: 1 }, !inMonth && { opacity: 0.4 }, today && { borderWidth: 2, borderColor: blue }]}>
                  <View style={[s.monthNum, today && { backgroundColor: blue }]}>
                    <Text style={{ fontSize: 12, fontWeight: '600', color: today ? '#fff' : gray[700] }}>{format(day, 'd')}</Text>
                  </View>
                  {!!hol && <Text style={{ fontSize: 9, color: '#ef4444', marginBottom: 2 }} numberOfLines={1}>● {hol}</Text>}
                  {list.slice(0, 3).map((b) => (
                    <Pressable key={b.id} onPress={() => onBookingPress(b)}
                      style={[s.monthPill, { backgroundColor: serviceColorMap[b.service_id] ?? STATUS_BG[b.status] ?? '#64748b' }]}>
                      <Text style={{ fontSize: 10, color: '#fff' }} numberOfLines={1}>{b.customer_name?.split(' ')[0]}</Text>
                    </Pressable>
                  ))}
                  {list.length > 3 && <Text style={{ fontSize: 10, color: gray[400] }}>+{list.length - 3} more</Text>}
                </Pressable>
              );
            })}
          </View>
        ))}
      </View>
    </ScrollView>
  );
});

const s = StyleSheet.create({
  // A view put away off screen (laid out as if shown, drawn nowhere).
  // Moved off screen by position, not a transform: Android skips drawing a
  // view that's off screen only when it has no transform.
  parked: { position: 'absolute', top: 0, bottom: 0, left: 100000, right: -100000, opacity: 0 },
  toolbar: { flexDirection: 'row', gap: 10, paddingHorizontal: 12, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: gray[100] },
  toolbarMain: { flex: 1, minWidth: 0, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', columnGap: 12, rowGap: 8 },
  dateLabel: { fontSize: 14, fontWeight: '600', color: gray[700], marginHorizontal: 4 },
  dayHead: { flex: 1, minWidth: 0, alignItems: 'center', justifyContent: 'center', borderLeftWidth: 1, borderLeftColor: gray[100] },
  dayName: { fontSize: 12, lineHeight: 12, color: gray[500], letterSpacing: 0.5 },
  dayNum: { fontSize: 20, lineHeight: 20, fontWeight: '600', color: gray[800] },
  slot: { borderTopWidth: 1, borderTopColor: gray[100] },
  slotHalf: { borderTopWidth: 1, borderTopColor: gray[50] },
  slotMuted: { backgroundColor: gray[50] },
  slotPressed: { backgroundColor: 'rgba(239,246,255,0.7)' },
  gutterCell: { borderTopWidth: 1, borderTopColor: gray[100], alignItems: 'center', justifyContent: 'center' },
  nowLine: { position: 'absolute', left: 60, right: 0, zIndex: 30, flexDirection: 'row', alignItems: 'center' },
  nowDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: '#ef4444' },
  monthGrid: { flex: 1, backgroundColor: gray[200], borderRadius: 12, overflow: 'hidden' },
  monthHead: { flex: 1, backgroundColor: gray[50], paddingVertical: 6, textAlign: 'center', fontSize: 12, fontWeight: '600', color: gray[500] },
  monthCell: { flex: 1, backgroundColor: '#fff', padding: 5, overflow: 'hidden' },
  monthNum: { width: 24, height: 24, borderRadius: 12, alignItems: 'center', justifyContent: 'center', marginBottom: 4 },
  monthPill: { borderRadius: 4, paddingHorizontal: 4, paddingVertical: 2, marginBottom: 2 },
});
