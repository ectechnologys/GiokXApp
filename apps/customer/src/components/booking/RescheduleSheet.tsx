// Customer Reschedule (2026-12-23) — the web RescheduleSheet in the booking
// flow's look, in this order:
//   date (up to 30 days) → service (those free that day) → time →
//   team member (only when the picker applies, e.g. members) → confirm.
// Server: customer-reschedule-booking.
import { CalendarClock, Check, ChevronLeft, ChevronRight } from 'lucide-react-native';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { DarkFoot, GoldButton, PickCard, Sheet, SheetHead } from '@/components/bookflow/atoms';
import { GOLD_TEXT } from '@/components/GoldFill';
import type { CustomerBooking } from '@/lib/api';
import { ApiError } from '@/lib/api';
import {
  forgetRescheduleDays, rescheduleConfirm, rescheduleDay, rescheduleDayFromCalendar, rescheduleDays, reschedulePreview,
  type ReschedulePrice, type RescheduleCalendar, type RescheduleDay, type RescheduleMove, type RescheduleService,
} from '@/lib/extras';
import { fmtBookingDate, fmtBookingTime, fmtMonth, getLang, nameOf, t } from '@/lib/i18n';
import { queryClient } from '@/lib/queries';
import { bf } from '@/lib/theme';

type Step = 'date' | 'service' | 'time' | 'maid' | 'confirm' | 'done';
const ANY = '__any__';
const rm = (n: number) => `RM ${n.toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const GOLD = '#c3a46f';

export function RescheduleSheet({ b, token, timeFormat, onClose, onPay }: {
  b: CustomerBooking; token: string; timeFormat: '12h' | '24h'; onClose: () => void;
  /** The card's Pay: a paid booking moved somewhere dearer goes straight on to
   *  paying the difference (amount) after Confirm. */
  onPay?: (shown: CustomerBooking, move: RescheduleMove) => void;
}) {
  // The booking as it was when the sheet opened: the card (and so `b`) moves
  // on confirm, but "From" must keep the old one.
  const [orig] = useState(() => ({ date: b.booking_date, time: b.start_time, service: b.service_name }));
  const [step, setStep] = useState<Step>('date');
  const [cal, setCal] = useState<RescheduleCalendar | null>(null);
  const days = cal?.days ?? null;
  const [date, setDate] = useState<string | null>(null);
  const [services, setServices] = useState<RescheduleService[] | null>(null);
  const [service, setService] = useState<RescheduleService | null>(null);
  const [time, setTime] = useState<string | null>(null);
  const [maid, setMaid] = useState<string | null>(null);
  const [price, setPrice] = useState<ReschedulePrice | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [month, setMonth] = useState(0);
  const holidaysOpen = cal?.holidays_open !== false;
  const [teamOk, setTeamOk] = useState(true);

  useEffect(() => {
    let live = true;
    rescheduleDays(token, b.id)
      .then(r => { if (live) setCal(r); })
      .catch(e => { if (live) setErr((e as Error).message || 'Could not load dates.'); });
    return () => { live = false; };
  }, [token, b.id]);

  const months = useMemo(() => {
    const out: Array<{ key: string; label: string; cells: Array<RescheduleDay | null> }> = [];
    for (const d of days ?? []) {
      const key = d.date.slice(0, 7);
      let m = out.find(x => x.key === key);
      if (!m) {
        const first = new Date(`${d.date}T00:00:00`);
        m = { key, label: fmtMonth(first.getFullYear(), first.getMonth()), cells: Array.from({ length: first.getDay() }, () => null) };
        out.push(m);
      }
      m.cells.push(d);
    }
    return out;
  }, [days]);

  // Each step shows from what is already loaded: the calendar carries every
  // day's services and times. The day in full (who is free at each time) loads
  // behind the service step, and the price as soon as a time is tapped.
  const detail = useRef<{ date: string; p: Promise<RescheduleService[]> } | null>(null);
  const priced = useRef<{ key: string; p: Promise<{ price: ReschedulePrice }> } | null>(null);
  const loadDay = (d: string, quick: RescheduleService[] | null) => {
    setServices(quick);
    const p = rescheduleDay(token, b.id, d).then(r => r.services);
    detail.current = { date: d, p };
    p.then(
      full => { if (detail.current?.p === p) setServices(full); },
      e => { if (detail.current?.p === p && !quick) setErr((e as Error).message || 'Could not load services.'); },
    );
  };
  const pickDate = (d: string) => {
    setDate(d); setService(null); setTime(null); setMaid(null); setErr(null); setStep('service');
    loadDay(d, cal ? rescheduleDayFromCalendar(cal, d) : null);
  };
  const pickService = (s: RescheduleService) => {
    setService(s); setTime(null); setMaid(null); setErr(null); setStep('time');
  };
  // The time (or cleaner) went in the meantime: back to the times, fresh.
  const timesAgain = () => {
    if (!date) return;
    forgetRescheduleDays(b.id); priced.current = null;
    setTime(null); setMaid(null); setStep('time');
    loadDay(date, null);
  };
  const times = !services || !service ? null : services.find(x => x.id === service.id)?.list ?? [];
  const slot = times?.find(x => x.time === time) ?? null;
  const hasMaids = !!slot && slot.cleaners.length > 0;
  const maidId = maid && maid !== ANY ? maid : null;

  const askPrice = (at: string) => {
    const key = `${date}|${service!.id}|${at}`;
    if (priced.current?.key === key) return priced.current.p;
    const p = reschedulePreview(token, b.id, date!, service!.id, at);
    priced.current = { key, p };
    p.catch(() => { if (priced.current?.p === p) priced.current = null; });
    return p;
  };
  const pickTime = (at: string) => { setTime(at); setMaid(null); void askPrice(at); };
  const preview = async () => {
    if (!date || !service || !time) return;
    setBusy(true); setErr(null);
    try {
      const r = await askPrice(time);
      setPrice(r.price); setStep('confirm');
    } catch (e) { setErr((e as Error).message || 'Could not check the price.'); }
    setBusy(false);
  };
  // After a time: the team member step when names are offered, else confirm.
  // The names come with the day in full, normally here by now.
  const afterTime = async () => {
    if (!date || !service || !time || busy) return;
    setBusy(true); setErr(null);
    let full: RescheduleService[];
    try {
      if (!detail.current || detail.current.date !== date) throw new Error('Could not load times.');
      full = await detail.current.p;
    } catch (e) {
      setErr((e as Error).message || 'Could not load times.'); setBusy(false);
      loadDay(date, services);
      return;
    }
    setBusy(false);
    const now = full.find(x => x.id === service.id)?.list.find(x => x.time === time);
    if (!now?.available) { setServices(full); setTime(null); setErr('That time was just taken — please pick another.'); return; }
    if (now.cleaners.length > 0) { setMaid(m => m ?? ANY); setStep('maid'); } else await preview();
  };

  const payNext = (p: ReschedulePrice | null) => !!onPay && !!p && p.due > 0 && p.paid > 0;
  const confirm = async () => {
    if (!date || !service || !time || busy) return;
    // Paid, and the new one costs more: nothing moves yet — on to paying the
    // difference; the booking moves once that payment goes through.
    if (payNext(price)) {
      onClose();
      onPay!({ ...b, booking_date: date, start_time: `${time}:00`, service_name: service.name, outstanding_amount: price!.due }, { date, serviceId: service.id, time, maidId });
      return;
    }
    setBusy(true); setErr(null);
    try {
      const r = await rescheduleConfirm(token, b.id, date, service.id, time, maidId);
      setPrice(r.price); setTeamOk(r.team_assigned);
      // The card moves at once; the reload confirms it.
      queryClient.setQueriesData<CustomerBooking[]>({ queryKey: ['bookings'] }, old => Array.isArray(old)
        ? old.map(x => x.id === b.id ? { ...x, booking_date: r.date, start_time: `${r.time}:00`, service_name: service.name, can_reschedule: false, rescheduled: true, assignees: [] } : x)
        : old);
      void queryClient.invalidateQueries({ queryKey: ['bookings'] });
      if (r.price.refund > 0) void queryClient.invalidateQueries({ queryKey: ['coins'] });
      forgetRescheduleDays(b.id); setStep('done');
    } catch (e) {
      setErr((e as Error).message || 'Could not reschedule — please try again.');
      const code = e instanceof ApiError ? e.code : '';
      if ((code === 'slot_unavailable' || code === 'maid_unavailable') && service) timesAgain();
    }
    setBusy(false);
  };

  const back = () => {
    setErr(null);
    if (step === 'service') setStep('date');
    else if (step === 'time') setStep('service');
    else if (step === 'maid') setStep('time');
    else if (step === 'confirm') setStep(hasMaids ? 'maid' : 'time');
  };
  const close = () => { if (!busy) onClose(); };
  const now = `${fmtBookingDate(orig.date)}, ${fmtBookingTime(orig.time, timeFormat)}`;
  const title = {
    date: t('Pick a new date'), service: t('Pick a service'), time: t('Pick a new time'),
    maid: t('Choose your team member'), confirm: t('Confirm reschedule'), done: t('Booking rescheduled'),
  }[step];
  const svcLabel = (s: { name: string; name_zh?: string | null }) => nameOf(s.name, s.name_zh);
  const wk = getLang() === 'zh' ? ['日', '一', '二', '三', '四', '五', '六'] : ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
  const m = months[Math.min(month, Math.max(0, months.length - 1))];
  const hols = (m?.cells ?? []).filter((c): c is RescheduleDay => !!c?.holiday);
  const changedService = !!service && !service.current;
  const crumbs = date && step !== 'date' && step !== 'confirm' && step !== 'done'
    ? [fmtBookingDate(date), service && step !== 'service' ? svcLabel(service) : null, time && step === 'maid' ? fmtBookingTime(time, timeFormat) : null].filter(Boolean).join(' · ')
    : null;

  return (
    <Sheet open onClose={close}>
      <SheetHead kicker={t('Reschedule')} title={title} onClose={close} sub={step === 'done' && date && service && time
        ? `${svcLabel(service)} · ${t('now')} ${fmtBookingDate(date)}, ${fmtBookingTime(time, timeFormat)}`
        : `${nameOf(orig.service)} · ${t('now')} ${now}`} />
      <ScrollView style={st.scroll} contentContainerStyle={st.body} keyboardShouldPersistTaps="handled">
        {!!err && <View style={st.err}><Text style={st.errText}>{t(err)}</Text></View>}
        {!!crumbs && (
          <View style={st.crumbRow}>
            <Pressable onPress={back} disabled={busy} hitSlop={8} style={st.navBtn}><ChevronLeft size={18} color={bf.ink} /></Pressable>
            <Text style={st.crumb} numberOfLines={1}>{crumbs}</Text>
          </View>
        )}

        {step === 'date' && (!days
          ? (!err && <ActivityIndicator color="#a8873f" style={{ paddingVertical: 30 }} />)
          : m && (
            <View>
              <View style={st.monthRow}>
                <Pressable onPress={() => setMonth(x => x - 1)} disabled={month <= 0} hitSlop={8} style={[st.navBtn, month <= 0 && { opacity: 0.25 }]}>
                  <ChevronLeft size={18} color={bf.ink} />
                </Pressable>
                <Text style={st.monthText}>{m.label}</Text>
                <Pressable onPress={() => setMonth(x => x + 1)} disabled={month >= months.length - 1} hitSlop={8} style={[st.navBtn, month >= months.length - 1 && { opacity: 0.25 }]}>
                  <ChevronRight size={18} color={bf.ink} />
                </Pressable>
              </View>
              <View style={st.grid}>
                {wk.map((d, i) => <Text key={`w${i}`} style={st.wk}>{d}</Text>)}
                {m.cells.map((c, i) => c === null ? <View key={`e${i}`} style={st.cell} /> : (
                  <View key={c.date} style={st.cell}>
                    <Pressable onPress={() => pickDate(c.date)} disabled={!c.open}
                      style={({ pressed }) => [st.day, c.open ? st.dayOpen : null, c.current && st.dayCurrent, pressed && c.open && { opacity: 0.6 }]}>
                      <Text style={[st.dayText, !c.open && st.dayShut]}>{Number(c.date.slice(8, 10))}</Text>
                      {c.holiday ? <View style={st.holDot} /> : null}
                    </Pressable>
                  </View>
                ))}
              </View>
              {hols.length > 0 ? (
                <View style={st.hols}>
                  {hols.map(h => (
                    <View key={h.date} style={st.holRow}>
                      <View style={st.holMark} />
                      <Text style={st.holText}>{Number(h.date.slice(8, 10))} · {h.holiday}</Text>
                    </View>
                  ))}
                  {!holidaysOpen ? <Text style={st.holShut}>{t('Bookings closed on public holidays')}</Text> : null}
                </View>
              ) : null}
              <Text style={st.note}>{t('You can move your booking up to 30 days ahead. The outlined day is your current booking.')}</Text>
            </View>
          ))}

        {step === 'service' && (!services
          ? (!err && <ActivityIndicator color="#a8873f" style={{ paddingVertical: 24 }} />)
          : services.length === 0
            ? <Text style={st.empty}>{t('No times on this day — please pick another date.')}</Text>
            : services.map(s => (
              <PickCard key={s.id} on={service?.id === s.id} onPress={() => pickService(s)} title={svcLabel(s)}
                sub={[s.current ? t('Current') : null, s.from_price ? t('from {amount}', { amount: `RM ${s.from_price.toLocaleString('en-MY')}` }) : null].filter(Boolean).join(' · ') || undefined} />
            )))}

        {step === 'time' && (!times
          ? (!err && <ActivityIndicator color="#a8873f" style={{ paddingVertical: 24 }} />)
          : times.length === 0
            ? <Text style={st.empty}>{t('No times on this day — please pick another date.')}</Text>
            : (
              <View style={st.times}>
                {times.map(x => {
                  const on = time === x.time;
                  const can = x.available && !x.current;
                  return (
                    <Pressable key={x.time} disabled={!can} onPress={() => pickTime(x.time)}
                      style={[st.timeBtn, can && st.timeOpen, on && st.timeOn]}>
                      <Text style={[st.timeText, !can && st.dayShut, on && { color: GOLD_TEXT }]}>{fmtBookingTime(x.time, timeFormat)}</Text>
                      {x.current && <Text style={st.timeSub}>{t('Current')}</Text>}
                      {!x.available && !x.current && <Text style={st.timeSub}>{t('Full')}</Text>}
                    </Pressable>
                  );
                })}
              </View>
            ))}

        {step === 'maid' && slot && (
          <View style={{ gap: 6 }}>
            <Text style={st.hint}>{t('These team members are free at the new time.')}</Text>
            {[{ id: ANY, label: t('Any available') }, ...slot.cleaners].map(c => (
              <PickCard key={c.id} on={maid === c.id} onPress={() => setMaid(c.id)} title={c.label} />
            ))}
          </View>
        )}

        {(step === 'confirm' || step === 'done') && date && service && time && price && (
          <View style={{ gap: 8 }}>
            {step === 'done' && (
              <View style={st.ok}><Check size={16} color="#047857" strokeWidth={2.6} /><Text style={st.okText}>{t('Your booking has been moved.')}</Text></View>
            )}
            <View style={st.card}>
              <Row k={t('From')} v={`${changedService ? `${nameOf(orig.service)}, ` : ''}${now}`} strike />
              <Row k={t('To')} v={`${fmtBookingDate(date)}, ${fmtBookingTime(time, timeFormat)}`} bold />
              <Row k={t('Service')} v={svcLabel(service)} last={!hasMaids && price.old_total === price.new_total} />
              {hasMaids && <Row k={t('Team member')} v={maidId ? slot?.cleaners.find(c => c.id === maidId)?.label ?? '' : t('Any available')} last={price.old_total === price.new_total} />}
              {price.old_total !== price.new_total && <Row k={t('Price')} v={`${rm(price.old_total)} → ${rm(price.new_total)}`} bold last />}
            </View>
            {price.due > 0 && price.paid > 0 && (
              <View style={st.warn}><Text style={st.warnText}>{payNext(price) && step === 'confirm'
                ? t('The new time costs {amount} more. Your booking moves once it’s paid.', { amount: rm(price.due) })
                : t('The new time costs {amount} more. It shows as the amount due on your booking — pay it with the Pay button.', { amount: rm(price.due) })}</Text></View>
            )}
            {price.paid <= 0 && price.old_total !== price.new_total && (
              // Nothing paid yet: no top-up or refund, the amount due just
              // follows the new price (2026-12-24).
              <View style={price.new_total > price.old_total ? st.warn : st.good}>
                <Text style={price.new_total > price.old_total ? st.warnText : st.goodText}>{t(
                  price.new_total > price.old_total
                    ? (step === 'done' ? 'The new time costs {diff} more. Your amount due is now {amount}.' : 'The new time costs {diff} more. Your amount due becomes {amount}.')
                    : (step === 'done' ? 'The new time costs {diff} less. Your amount due is now {amount}.' : 'The new time costs {diff} less. Your amount due becomes {amount}.'),
                  { diff: rm(Math.abs(price.new_total - price.old_total)), amount: rm(price.new_total) })}</Text>
              </View>
            )}
            {price.refund > 0 && (
              <View style={st.good}><Text style={st.goodText}>{step === 'done'
                ? t('{amount} has been returned to your account as credit.', { amount: rm(price.refund) })
                : t('The new time costs less. {amount} goes back to your account as credit.', { amount: rm(price.refund) })}</Text></View>
            )}
            {step === 'confirm' && <Text style={st.note}>{t('A booking can be rescheduled once. Your team is assigned again for the new time.')}</Text>}
            {step === 'done' && !teamOk && <Text style={st.note}>{t('We’ll assign your team for the new time shortly.')}</Text>}
          </View>
        )}
      </ScrollView>
      <DarkFoot>
        {step === 'confirm' && (
          <Pressable onPress={back} disabled={busy} hitSlop={8} style={st.backBtn}>
            <ChevronLeft size={18} color="#f5f2ea" />
          </Pressable>
        )}
        <View style={{ flex: 1 }} />
        {(step === 'time' || step === 'maid') && (
          <GoldButton onPress={step === 'time' ? afterTime : preview} disabled={!time || (step === 'maid' && !maid)} busy={busy} label={t('Continue')} />
        )}
        {step === 'confirm' && (
          <GoldButton onPress={confirm} busy={busy} icon={<CalendarClock size={15} color={GOLD_TEXT} strokeWidth={2.5} />}
            label={busy ? t('Rescheduling…') : payNext(price) ? t('Confirm & pay {amount}', { amount: rm(price!.due) }) : t('Confirm reschedule')} />
        )}
        {(step === 'date' || step === 'service' || step === 'done') && (
          <GoldButton onPress={onClose} label={step === 'done' ? t('Done') : t('Keep current booking')} />
        )}
      </DarkFoot>
    </Sheet>
  );
}

function Row({ k, v, bold, strike, last }: { k: string; v: string; bold?: boolean; strike?: boolean; last?: boolean }) {
  return (
    <View style={[st.row, last && { borderBottomWidth: 0 }]}>
      <Text style={st.rowK}>{k}</Text>
      <Text style={[st.rowV, bold && { fontWeight: '700', color: bf.ink }, strike && { textDecorationLine: 'line-through', color: bf.muted }]}>{v}</Text>
    </View>
  );
}

const st = StyleSheet.create({
  scroll: { flexGrow: 0, flexShrink: 1 },
  body: { paddingHorizontal: 14, paddingTop: 4, paddingBottom: 14, gap: 6 },
  err: { borderRadius: 12, backgroundColor: '#fef2f2', paddingHorizontal: 12, paddingVertical: 8 },
  errText: { fontSize: 14, color: '#dc2626' },
  note: { fontSize: 12.5, color: bf.muted, marginTop: 8, lineHeight: 18 },
  empty: { paddingVertical: 24, textAlign: 'center', fontSize: 15, color: bf.muted },
  crumbRow: { flexDirection: 'row', alignItems: 'center', gap: 4, marginBottom: 4 },
  crumb: { flex: 1, fontSize: 14, fontWeight: '700', color: bf.ink3 },
  monthRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 },
  navBtn: { width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center' },
  monthText: { fontSize: 15.5, fontWeight: '700', color: bf.ink },
  grid: { flexDirection: 'row', flexWrap: 'wrap' },
  wk: { width: `${100 / 7}%`, textAlign: 'center', fontSize: 11.5, fontWeight: '700', color: bf.muted, paddingBottom: 4 },
  cell: { width: `${100 / 7}%`, aspectRatio: 1, padding: 2.5 },
  day: { flex: 1, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  dayOpen: { backgroundColor: '#fff' },
  dayCurrent: { borderWidth: 1.5, borderColor: GOLD },
  dayText: { fontSize: 15, fontWeight: '700', color: bf.ink },
  dayShut: { color: '#c9c4b6', fontWeight: '500' },
  holDot: { position: 'absolute', bottom: 5, width: 4, height: 4, borderRadius: 2, backgroundColor: bf.danger },
  hols: { marginTop: 8, gap: 3 },
  holRow: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  holMark: { width: 4, height: 4, borderRadius: 2, backgroundColor: bf.danger },
  holText: { fontSize: 13, color: bf.ink3, flexShrink: 1 },
  holShut: { fontSize: 12.5, color: bf.danger },
  times: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  timeBtn: { width: '31.5%', borderRadius: 12, paddingVertical: 11, alignItems: 'center' },
  timeOpen: { backgroundColor: '#fff' },
  timeOn: { backgroundColor: '#29292f' },
  timeText: { fontSize: 15, fontWeight: '700', color: bf.ink },
  timeSub: { fontSize: 10.5, color: bf.muted, marginTop: 1 },
  hint: { fontSize: 12.5, color: bf.muted },
  card: { backgroundColor: '#fff', borderRadius: 14, paddingHorizontal: 12 },
  row: { flexDirection: 'row', justifyContent: 'space-between', gap: 10, paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: '#e7e2d6' },
  rowK: { fontSize: 13.5, color: bf.muted },
  rowV: { fontSize: 13.5, color: bf.ink3, flexShrink: 1, textAlign: 'right' },
  ok: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: '#ecfdf5', borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10 },
  okText: { fontSize: 14.5, fontWeight: '700', color: '#047857' },
  warn: { backgroundColor: '#fffbeb', borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10 },
  warnText: { fontSize: 13, color: '#92400e', lineHeight: 18 },
  good: { backgroundColor: '#ecfdf5', borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10 },
  goodText: { fontSize: 13, color: '#065f46', lineHeight: 18 },
  backBtn: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(255,255,255,0.08)' },
});
