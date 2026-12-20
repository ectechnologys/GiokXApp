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
import { useCallback, useEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import {
  ActivityIndicator, Animated, AppState, Easing, PanResponder, Pressable, ScrollView, StyleSheet, Text, Vibration, View,
  type LayoutChangeEvent,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react-native';
import { useAdmin } from './AdminData';
import { useMenu } from './Shell';
import { blue, gray, Key } from './ui';
import { tell } from './dialogs';
import { supabase } from './supabase';
import {
  CELL_H, END_H, HEADER_H, START_H, STATUS_BG, cardStyleFromColor, fmtHour, isMemberOnDate, layoutDay, priceMemberAddonSet, resolveSlotPrice,
} from './calendar';
import { AppointmentDetail } from './AppointmentDetail';
import { fetchAdminChat } from './pages/chats/BookingChat';
import { EditBooking } from './EditBooking';
import { NewBooking } from './NewBooking';
import { BookingCard, type CardGesture } from './calendar/BookingCard';
import { HolidayChip, OffDayChip } from './calendar/DayChips';
import { TeamAssignmentModal } from './calendar/Team';
import { useBookingActions } from './web/bookingActions';
import { useUpdateBooking } from './web/billing';
import { useRealtimeBilling } from './web/billingExtra';
import { useRealtimeCustomers } from './web/customersExtra';
import { useAssignments, useRealtimeAssignments, useRealtimeBookings } from './web/assignments';
import { useCalendarMaps } from './web/calendarMaps';
import {
  useAddons, useBookings, usePeakPricingRules, usePublicHolidays, useServices, useSettings, useStaffOffDays, useWorkingHours,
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
  const onNewBooking = () => setNewBooking({});

  // The red now-line moves once a minute.
  const [, setTick] = useState(0);
  useEffect(() => {
    let iv: ReturnType<typeof setInterval> | undefined;
    const to = setTimeout(() => { setTick((t) => t + 1); iv = setInterval(() => setTick((t) => t + 1), 60_000); }, 60_000 - (Date.now() % 60_000));
    return () => { clearTimeout(to); if (iv) clearInterval(iv); };
  }, []);

  const days = useMemo(() => {
    if (view === 'day') return [currentDate];
    if (view === '3day') return [currentDate, addDays(currentDate, 1), addDays(currentDate, 2)];
    if (view === 'month') return [];
    const ws = startOfWeek(currentDate, { weekStartsOn: 1 });
    return Array.from({ length: 7 }, (_, i) => addDays(ws, i));
  }, [view, currentDate]);
  const startDate = format(view === 'month' ? startOfMonth(currentDate) : (days[0] ?? currentDate), 'yyyy-MM-dd');
  const endDate = format(view === 'month' ? endOfMonth(currentDate) : (days[days.length - 1] ?? currentDate), 'yyyy-MM-dd');

  const { data: bookingsAll = [], isLoading, dataUpdatedAt: bookingsAt } = useBookings(tenantId, { startDate, endDate });
  const { data: services = [], isFetched: servicesReady } = useServices(tenantId);
  // Cancelled bookings drop off the admin calendar; each card's length is the
  // service's duration for that start time (as on the web).
  const bookings = useMemo(() => {
    const byId = new Map(services.map((s) => [s.id, s]));
    return bookingsAll.filter((b) => b.status !== 'cancelled').map((b) => {
      const mins = serviceSlotMinutes(byId.get(b.service_id), b.start_time);
      return mins ? ({ ...b, service_duration_minutes: mins } as Booking) : b;
    });
  }, [bookingsAll, services]);
  const { data: holidays = [] } = usePublicHolidays(tenantId, startDate, endDate);
  const holidayMap = useMemo(() => Object.fromEntries(holidays.map((h) => [h.holiday_date, h.name])), [holidays]);
  const serviceColorMap = useMemo(() => Object.fromEntries(services.map((s) => [s.id, s.calendar_color])) as Record<string, string>, [services]);
  const { data: settings, isFetched: settingsReady } = useSettings(tenantId);
  const { data: peakRules = [] } = usePeakPricingRules(tenantId);
  const updateBooking = useUpdateBooking();
  // Staff off-days for the visible window — drives the per-day "who's off /
  // who's on" chip in the day header.
  const { data: offDays = [] } = useStaffOffDays(tenantId, startDate, endDate);
  const offByDate = useMemo(() => {
    const m = new Map<string, string[]>(); // date → member_id[]
    for (const o of offDays) {
      const list = m.get(o.off_date) ?? [];
      list.push(o.team_member_id); m.set(o.off_date, list);
    }
    return m;
  }, [offDays]);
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
  const { membershipMap, redeemMap, bookingBillingMap, _redeemMapReady, _billingMapReady, paidSnapshotsReady, snapshotsAt } = maps;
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
  const outside = (d: Date, h: number) => { const w = whMap.get(d.getDay()); if (!w) return false; if (!w.active) return true; return h < w.startH || h >= w.endH; };

  const st = (settings ?? {}) as Record<string, any>;
  const slotMins: 30 | 60 = st.calendar_slot_minutes === 30 ? 30 : 60;
  let calStartH: number = st.calendar_start_hour ?? START_H;
  let calEndH: number = st.calendar_end_hour ?? END_H;
  if (!(calEndH > calStartH) || calStartH < 0 || calEndH > 24) { calStartH = START_H; calEndH = END_H; }
  const numHours = calEndH - calStartH;
  const hoursList = Array.from({ length: numHours }, (_, i) => i + calStartH);

  // Hour height fills the space below the day header, never smaller than the
  // web's base size (then the grid scrolls), as the web's --cell-h does.
  const baseCellH = slotMins === 30 ? 42 : CELL_H;
  const [bodyH, setBodyH] = useState(0);
  const cellH = Math.max(baseCellH, bodyH > 0 ? (bodyH - HEADER_H) / numHours : baseCellH);
  const slotH = cellH * (slotMins / 60);
  // % of the day-column width that booking cards span (Day view halves the gap).
  const trackPct = view === 'day' ? 96 : 92;

  // ── Calendar body slide on every navigation (web: cal-slide-next / -prev) ──
  const slide = useRef(new Animated.Value(0)).current;
  const navigate = (dir: 1 | -1) => {
    // web: the first of the next / previous month.
    if (view === 'month') setCurrentDate((d) => new Date(d.getFullYear(), d.getMonth() + dir, 1));
    else {
      const delta = view === 'day' ? 1 : view === '3day' ? 3 : 7;
      setCurrentDate((d) => addDays(d, dir * delta));
    }
    slide.setValue(dir > 0 ? 1 : -1);
    Animated.timing(slide, { toValue: 0, duration: 260, easing: Easing.bezier(0.2, 0.7, 0.2, 1), useNativeDriver: true }).start();
  };
  const navRef = useRef(navigate); navRef.current = navigate;

  // ── Drag (web: touch drag) ──────────────────────────────────────────────────
  // Long-press a card (~320ms) to pick it up:
  //   • team-driver Day view → drag onto another same-time card to SWAP their
  //     order (arrange).
  //   • every other view → drag to a new day/time to RESCHEDULE.
  // A quick tap still opens details; a move BEFORE the long-press scrolls/swipes.
  const scrollRef = useRef<ComponentRef<typeof ScrollView>>(null);
  const gridRef = useRef<ComponentRef<typeof View>>(null);
  const [gridW, setGridW] = useState(0);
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
  const cardRectsRef = useRef(new Map<string, { x: number; y: number; w: number; h: number }>());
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
        for (const [id, r] of cardRectsRef.current) {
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
  const swipe = useMemo(() => PanResponder.create({
    onMoveShouldSetPanResponder: (_e, g) => !touchDragRef.current?.armed && Math.abs(g.dx) > 24 && Math.abs(g.dx) > Math.abs(g.dy) * 1.4,
    onPanResponderRelease: (_e, g) => { if (Math.abs(g.dx) > 55 && Math.abs(g.dx) > Math.abs(g.dy) * 1.4) navRef.current(g.dx < 0 ? 1 : -1); },
  }), []);

  // Scroll to the current time on load (an hour above it) — or back to where
  // the admin left the calendar when returning from another page.
  const scrolledForView = useRef<string | null>(null);
  const contentReady = useRef(false);
  const scrollToStart = () => {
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
  };
  useEffect(() => { scrollToStart(); });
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
  const narrowCols = menu.isMobile && view === 'week';
  const colW = gridW > 64 && days.length ? (gridW - 64) / days.length : 0;
  cardRectsRef.current.clear();

  // ── The card's payment pill (web: badgeMapsReady / effectivePayStatus) ──
  const badgeMapsReady = paidSnapshotsReady && _redeemMapReady && _billingMapReady;
  const payStatusFor = (b: Booking, isActiveMember: boolean) => {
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
      : b.payment_status;
  };
  const custMemOf = (b: Booking) => (membershipMap as Record<string, any>)[(b.customer_phone ?? '').replace(/\D/g, '').slice(-8)];

  return (
    <View style={{ flex: 1, backgroundColor: '#fff', paddingTop: menu.isMobile ? insets.top : 0 }}>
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
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
            {(['day', '3day', 'week', 'month'] as const).map((v) => (
              <Key key={v} tone={view === v ? 'on' : 'plain'} onPress={() => setView(v)}>
                {v === '3day' ? '3 Day' : v.charAt(0).toUpperCase() + v.slice(1)}
              </Key>
            ))}
            {!menu.isMobile && <Key onPress={() => navigate(-1)} style={{ width: 32, height: 32 }} label="Previous">‹</Key>}
            <Key tone="ink" onPress={() => setCurrentDate(new Date())}>Today</Key>
            {!menu.isMobile && <Key onPress={() => navigate(1)} style={{ width: 32, height: 32 }} label="Next">›</Key>}
          </View>
        </View>
      </View>

      <Animated.View style={{ flex: 1, overflow: 'hidden', opacity: slide.interpolate({ inputRange: [-1, 0, 1], outputRange: [0.35, 1, 0.35] }), transform: [{ translateX: slide.interpolate({ inputRange: [-1, 1], outputRange: [-34, 34] }) }] }}
        onLayout={(e: LayoutChangeEvent) => setBodyH(e.nativeEvent.layout.height)} {...swipe.panHandlers}>
        {isLoading ? (
          <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}><ActivityIndicator size="large" color={blue} /></View>
        ) : view === 'month' ? (
          <MonthView currentDate={currentDate} bookings={bookings} holidayMap={holidayMap} serviceColorMap={serviceColorMap}
            onDayPress={(d) => { setCurrentDate(d); setView('day'); }} onBookingPress={openBookingDetails} />
        ) : (
          <>
            {/* Day header (sticky on the web) */}
            <View style={{ flexDirection: 'row', height: HEADER_H, borderBottomWidth: 1, borderBottomColor: gray[100], zIndex: 20 }}>
              <View style={{ width: 64, alignItems: 'center', justifyContent: 'center' }}>
                <NewBookingPlus onPress={onNewBooking} />
              </View>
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
            </View>
            <ScrollView ref={scrollRef} showsVerticalScrollIndicator={false} scrollEnabled={!dragging}
              contentContainerStyle={{ paddingBottom: insets.bottom }}
              scrollEventThrottle={64}
              onScroll={(e) => { lastScrollTopRef.current = e.nativeEvent.contentOffset.y; }}
              onContentSizeChange={() => { contentReady.current = true; scrollToStart(); }}>
              <View ref={gridRef} style={{ flexDirection: 'row' }} onLayout={(e) => setGridW(e.nativeEvent.layout.width)}>
                {/* Time gutter */}
                <View style={{ width: 64 }}>
                  {hoursList.flatMap((h) => (slotMins === 30 ? [0, 30] : [0]).map((m) => {
                    const [num, per] = fmtHour(h);
                    return (
                      <View key={`${h}:${m}`} style={[s.gutterCell, { height: slotH }]}>
                        {m === 0
                          ? <Text style={{ color: gray[400] }}><Text style={{ fontSize: 11, fontWeight: '500' }}>{num} </Text><Text style={{ fontSize: 9 }}>{per}</Text></Text>
                          : <Text style={{ fontSize: 9, color: gray[300] }}>:30</Text>}
                      </View>
                    );
                  }))}
                </View>
                {/* Day columns */}
                {days.map((day, di) => {
                  const ds = format(day, 'yyyy-MM-dd'); const hol = holidayMap[ds];
                  const laid = layoutDay(bookings.filter((b) => b.booking_date === ds));
                  return (
                    <View key={di} style={{ flex: 1, minWidth: 0, borderLeftWidth: 1, borderLeftColor: gray[100] }}>
                      {hoursList.flatMap((h) => {
                        // Muted when the hour is outside working hours for this
                        // weekday, or the whole day is a public holiday.
                        const muted = !!hol || outside(day, h);
                        return (slotMins === 30 ? [0, 30] : [0]).map((m) => (
                          <Pressable key={`${h}:${m}`} disabled={!!dragPos || dragging}
                            onPress={() => setNewBooking({ date: ds, time: `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}` })}
                            style={({ pressed }) => ({ height: slotH, borderTopWidth: 1, borderTopColor: m === 30 ? gray[50] : gray[100], backgroundColor: pressed ? 'rgba(239,246,255,0.7)' : muted ? gray[50] : undefined })} />
                        ));
                      })}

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
                        if (colW) cardRectsRef.current.set(b.id, { x: 64 + di * colW + (left / 100) * colW, y: top, w: (w / 100) * colW, h: totalH });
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
                            gesture={gesture} onAssign={() => setAssignBooking(b)} />
                        );
                      })}
                    </View>
                  );
                })}
              </View>
              {/* Now line — only when "now" is within the visible window */}
              {nowH >= calStartH && nowH <= calEndH && (
                <View pointerEvents="none" style={[s.nowLine, { top: (nowH - calStartH) * cellH - 4 }]}>
                  <View style={s.nowDot} /><View style={{ flex: 1, height: 1, backgroundColor: '#ef4444' }} />
                </View>
              )}
            </ScrollView>
          </>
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

function NewBookingPlus({ onPress }: { onPress: () => void }) {
  return (
    <Key tone="on" radius={12} onPress={onPress} label="New booking" style={{ width: 36, height: 36 }}>
      <Plus size={20} color="#fff" strokeWidth={2.75} />
    </Key>
  );
}

function MonthView({ currentDate, bookings, holidayMap, serviceColorMap, onDayPress, onBookingPress }: {
  currentDate: Date; bookings: Booking[]; holidayMap: Record<string, string>; serviceColorMap: Record<string, string>;
  onDayPress: (d: Date) => void; onBookingPress: (b: Booking) => void;
}) {
  const monthStart = startOfMonth(currentDate);
  const calStart = addDays(monthStart, -((getDay(monthStart) + 6) % 7));
  const calDays = eachDayOfInterval({ start: calStart, end: addDays(calStart, 41) });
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
              const list = bookings.filter((b) => b.booking_date === ds); const hol = holidayMap[ds]; const today = isToday(day);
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
}

const s = StyleSheet.create({
  toolbar: { flexDirection: 'row', gap: 10, paddingHorizontal: 12, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: gray[100] },
  toolbarMain: { flex: 1, minWidth: 0, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', columnGap: 12, rowGap: 8 },
  dateLabel: { fontSize: 14, fontWeight: '600', color: gray[700], marginHorizontal: 4 },
  dayHead: { flex: 1, minWidth: 0, alignItems: 'center', justifyContent: 'center', borderLeftWidth: 1, borderLeftColor: gray[100] },
  dayName: { fontSize: 12, lineHeight: 12, color: gray[500], letterSpacing: 0.5 },
  dayNum: { fontSize: 20, lineHeight: 20, fontWeight: '600', color: gray[800] },
  gutterCell: { borderTopWidth: 1, borderTopColor: gray[100], alignItems: 'center', justifyContent: 'center' },
  nowLine: { position: 'absolute', left: 60, right: 0, zIndex: 30, flexDirection: 'row', alignItems: 'center' },
  nowDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: '#ef4444' },
  monthGrid: { flex: 1, backgroundColor: gray[200], borderRadius: 12, overflow: 'hidden' },
  monthHead: { flex: 1, backgroundColor: gray[50], paddingVertical: 6, textAlign: 'center', fontSize: 12, fontWeight: '600', color: gray[500] },
  monthCell: { flex: 1, backgroundColor: '#fff', padding: 5, overflow: 'hidden' },
  monthNum: { width: 24, height: 24, borderRadius: 12, alignItems: 'center', justifyContent: 'center', marginBottom: 4 },
  monthPill: { borderRadius: 4, paddingHorizontal: 4, paddingVertical: 2, marginBottom: 2 },
});
