// Customer Reschedule (2026-12-23) — the web RescheduleSheet in the booking
// flow's look: pick a new date → a new time (a customer who chose their
// cleaner picks again from who is free then) → confirm.
// Server: customer-reschedule-booking.
import { Check, ChevronLeft, ChevronRight, CalendarClock } from 'lucide-react-native';
import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { DarkFoot, GoldButton, PickCard, Sheet, SheetHead } from '@/components/bookflow/atoms';
import { GOLD_TEXT } from '@/components/GoldFill';
import type { CustomerBooking } from '@/lib/api';
import { ApiError } from '@/lib/api';
import { rescheduleConfirm, rescheduleDays, reschedulePreview, rescheduleTimes, type ReschedulePrice, type RescheduleDay, type RescheduleTime } from '@/lib/extras';
import { fmtBookingDate, fmtBookingTime, fmtMonth, getLang, nameOf, t } from '@/lib/i18n';
import { queryClient } from '@/lib/queries';
import { bf } from '@/lib/theme';

type Step = 'date' | 'time' | 'confirm' | 'done';
const rm = (n: number) => `RM ${n.toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const GOLD = '#c3a46f';

export function RescheduleSheet({ b, token, timeFormat, onClose }: {
  b: CustomerBooking; token: string; timeFormat: '12h' | '24h'; onClose: () => void;
}) {
  const [step, setStep] = useState<Step>('date');
  const [days, setDays] = useState<RescheduleDay[] | null>(null);
  const [choseCleaner, setChoseCleaner] = useState(false);
  const [date, setDate] = useState<string | null>(null);
  const [times, setTimes] = useState<RescheduleTime[] | null>(null);
  const [time, setTime] = useState<string | null>(null);
  const [maid, setMaid] = useState<string | null>(null);
  const [price, setPrice] = useState<ReschedulePrice | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [month, setMonth] = useState(0);
  const [teamOk, setTeamOk] = useState(true);
  // The booking as it was when the sheet opened: the card (and so `b`)
  // moves to the new time on confirm, but "From" must keep the old one.
  const [orig] = useState(() => ({ date: b.booking_date, time: b.start_time }));

  useEffect(() => {
    let live = true;
    rescheduleDays(token, b.id)
      .then(r => { if (live) { setDays(r.days); setChoseCleaner(r.chose_cleaner); } })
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

  const pickDate = async (d: string) => {
    setDate(d); setTime(null); setMaid(null); setTimes(null); setErr(null); setStep('time');
    try {
      const r = await rescheduleTimes(token, b.id, d);
      setTimes(r.times); setChoseCleaner(r.chose_cleaner);
    } catch (e) { setErr((e as Error).message || 'Could not load times.'); }
  };
  const slot = times?.find(x => x.time === time) ?? null;
  const needMaid = choseCleaner && !!slot && slot.cleaners.length > 0;

  const toConfirm = async () => {
    if (!date || !time || (needMaid && !maid)) return;
    setBusy(true); setErr(null);
    try {
      const r = await reschedulePreview(token, b.id, date, time);
      setPrice(r.price); setStep('confirm');
    } catch (e) { setErr((e as Error).message || 'Could not check the price.'); }
    setBusy(false);
  };
  const confirm = async () => {
    if (!date || !time || busy) return;
    setBusy(true); setErr(null);
    try {
      const r = await rescheduleConfirm(token, b.id, date, time, needMaid ? maid : null);
      setPrice(r.price); setTeamOk(r.team_assigned);
      // The card moves at once; the reload confirms it.
      queryClient.setQueriesData<CustomerBooking[]>({ queryKey: ['bookings'] }, old => Array.isArray(old)
        ? old.map(x => x.id === b.id ? { ...x, booking_date: r.date, start_time: `${r.time}:00`, can_reschedule: false, rescheduled: true, assignees: [] } : x)
        : old);
      void queryClient.invalidateQueries({ queryKey: ['bookings'] });
      if (r.price.refund > 0) void queryClient.invalidateQueries({ queryKey: ['coins'] });
      setStep('done');
    } catch (e) {
      setErr((e as Error).message || 'Could not reschedule — please try again.');
      const code = e instanceof ApiError ? e.code : '';
      if ((code === 'slot_unavailable' || code === 'maid_unavailable') && date) { setStep('time'); void pickDate(date); }
    }
    setBusy(false);
  };

  const close = () => { if (!busy) onClose(); };
  const now = `${fmtBookingDate(orig.date)}, ${fmtBookingTime(orig.time, timeFormat)}`;
  const title = step === 'date' ? t('Pick a new date') : step === 'time' ? t('Pick a new time') : step === 'confirm' ? t('Confirm the new time') : t('Booking rescheduled');
  const wk = getLang() === 'zh' ? ['日', '一', '二', '三', '四', '五', '六'] : ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
  const m = months[Math.min(month, Math.max(0, months.length - 1))];

  return (
    <Sheet open onClose={close}>
      <SheetHead kicker={t('Reschedule')} title={title} onClose={close} sub={`${nameOf(b.service_name)} · ${t('now')} ${now}`} />
      <ScrollView style={st.scroll} contentContainerStyle={st.body} keyboardShouldPersistTaps="handled">
        {!!err && <View style={st.err}><Text style={st.errText}>{t(err)}</Text></View>}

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
                    </Pressable>
                  </View>
                ))}
              </View>
              <Text style={st.note}>{t('Dates with a free time for your service can be picked. The outlined day is your current booking.')}</Text>
            </View>
          ))}

        {step === 'time' && date && (
          <View>
            <View style={st.monthRow}>
              <Pressable onPress={() => { setErr(null); setStep('date'); }} hitSlop={8} style={st.navBtn}><ChevronLeft size={18} color={bf.ink} /></Pressable>
              <Text style={st.monthText}>{fmtBookingDate(date)}</Text>
              <View style={st.navBtn} />
            </View>
            {!times
              ? (!err && <ActivityIndicator color="#a8873f" style={{ paddingVertical: 24 }} />)
              : times.length === 0
                ? <Text style={st.empty}>{t('No times on this day — please pick another date.')}</Text>
                : (
                  <View style={st.times}>
                    {times.map(x => {
                      const on = time === x.time;
                      const can = x.available && !x.current;
                      return (
                        <Pressable key={x.time} disabled={!can} onPress={() => { setTime(x.time); setMaid(null); }}
                          style={[st.timeBtn, can && st.timeOpen, on && st.timeOn]}>
                          <Text style={[st.timeText, !can && st.dayShut, on && { color: GOLD_TEXT }]}>{fmtBookingTime(x.time, timeFormat)}</Text>
                          {x.current && <Text style={st.timeSub}>{t('Current')}</Text>}
                          {!x.available && !x.current && <Text style={st.timeSub}>{t('Full')}</Text>}
                        </Pressable>
                      );
                    })}
                  </View>
                )}
            {needMaid && slot && (
              <View style={{ marginTop: 12, gap: 6 }}>
                <Text style={st.label}>{t('Choose your team member')}</Text>
                <Text style={st.hint}>{t('These team members are free at the new time.')}</Text>
                {slot.cleaners.map(c => <PickCard key={c.id} on={maid === c.id} onPress={() => setMaid(c.id)} title={c.label} />)}
              </View>
            )}
          </View>
        )}

        {(step === 'confirm' || step === 'done') && date && time && price && (
          <View style={{ gap: 8 }}>
            {step === 'done' && (
              <View style={st.ok}><Check size={16} color="#047857" strokeWidth={2.6} /><Text style={st.okText}>{t('Your booking has been moved.')}</Text></View>
            )}
            <View style={st.card}>
              <Row k={t('From')} v={now} strike />
              <Row k={t('To')} v={`${fmtBookingDate(date)}, ${fmtBookingTime(time, timeFormat)}`} bold />
              {needMaid && maid && <Row k={t('Team member')} v={slot?.cleaners.find(c => c.id === maid)?.label ?? ''} />}
              {price.old_total !== price.new_total && <Row k={t('Price')} v={`${rm(price.old_total)} → ${rm(price.new_total)}`} bold last />}
            </View>
            {price.due > 0 && (
              <View style={st.warn}><Text style={st.warnText}>{t('The new time costs {amount} more. It shows as the amount due on your booking — pay it with the Pay button.', { amount: rm(price.due) })}</Text></View>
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
          <Pressable onPress={() => { setErr(null); setStep('time'); }} disabled={busy} hitSlop={8} style={st.backBtn}>
            <ChevronLeft size={18} color="#f5f2ea" />
          </Pressable>
        )}
        <View style={{ flex: 1 }} />
        {step === 'time' && (
          <GoldButton onPress={toConfirm} disabled={!time || (needMaid && !maid)} busy={busy} label={t('Continue')} />
        )}
        {step === 'confirm' && (
          <GoldButton onPress={confirm} busy={busy} icon={<CalendarClock size={15} color={GOLD_TEXT} strokeWidth={2.5} />}
            label={busy ? t('Rescheduling…') : t('Confirm reschedule')} />
        )}
        {(step === 'date' || step === 'done') && (
          <GoldButton onPress={onClose} label={step === 'done' ? t('Done') : t('Keep current time')} />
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
  times: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  timeBtn: { width: '31.5%', borderRadius: 12, paddingVertical: 11, alignItems: 'center' },
  timeOpen: { backgroundColor: '#fff' },
  timeOn: { backgroundColor: '#29292f' },
  timeText: { fontSize: 15, fontWeight: '700', color: bf.ink },
  timeSub: { fontSize: 10.5, color: bf.muted, marginTop: 1 },
  label: { fontSize: 14, fontWeight: '700', color: bf.ink },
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
