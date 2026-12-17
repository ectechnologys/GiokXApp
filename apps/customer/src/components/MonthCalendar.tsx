// The web booking flow's month calendar (bf-cal): S M T W T F S grid, past /
// out-of-window days grey, full days struck through, today ringed in the
// accent, the pick filled ink, a red dot on public holidays. With `multi`
// (multi-date checkout) every picked date is filled, and a green dot marks the
// dates whose visit is already complete (web is-multi-done / is-multi-working).
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, Lock } from 'lucide-react-native';
import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import { monthSlotsQuery, type ServerSlot } from '@/lib/booking';
import { fmtMonth, useT } from '@/lib/i18n';
import { GOLD_TEXT } from '@/components/GoldFill';
import { bf } from '@/lib/theme';

const key = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export function MonthCalendar({ value, onPick, minDate, maxDate, today, holidays, allowHoliday, token, slotMatches, disabled, multi, restrictedDays = 0 }: {
  /** A restricted account's booking limit (0 = not restricted): tapping a
   *  day past it says why instead of doing nothing. */
  restrictedDays?: number;
  value: string | null;
  /** Multi-select: the picked dates, the ones with a finished visit, and the
   *  date being configured now. */
  multi?: { dates: string[]; done: string[]; working: string | null };
  onPick: (d: string) => void;
  /** First bookable day (today or the company's "booking from"). */
  minDate: string;
  maxDate: string;
  today: string;
  holidays: Map<string, string>;
  allowHoliday: boolean;
  token?: string;
  /** Which of a day's slots count (all of them before a service is picked). */
  slotMatches: (s: ServerSlot) => boolean;
  disabled?: boolean;
}) {
  const { lang, t } = useT();
  const [restrictedTap, setRestrictedTap] = useState(false);
  const start = value ?? multi?.dates[0] ?? (minDate > today ? minDate : today);
  const [cursor, setCursor] = useState(() => { const d = new Date(`${start}T00:00:00`); return { y: d.getFullYear(), m: d.getMonth() }; });

  const days = useMemo(() => {
    const first = new Date(cursor.y, cursor.m, 1);
    const n = new Date(cursor.y, cursor.m + 1, 0).getDate();
    const out: (Date | null)[] = Array(first.getDay()).fill(null);
    for (let i = 1; i <= n; i++) out.push(new Date(cursor.y, cursor.m, i));
    return out;
  }, [cursor]);

  // Availability for the shown month in one request (web 6507eca). Until it
  // is in, the days stay covered: drawing them open first and then striking
  // out the full ones made the calendar flip in front of the customer.
  const from = minDate > today ? minDate : today;
  const { dates: openKeys, ...mq } = monthSlotsQuery(cursor.y, cursor.m, from, maxDate, token);
  const q = useQuery(mq);
  const checking = openKeys.length > 0 && !q.data && !q.isError; // on an error the days stay pickable (the time step re-checks)
  // The next month loads in the background, so moving on is instant too.
  const qc = useQueryClient();
  useEffect(() => {
    const n = new Date(cursor.y, cursor.m + 1, 1);
    const { dates, ...next } = monthSlotsQuery(n.getFullYear(), n.getMonth(), from, maxDate, token);
    if (dates.length) void qc.prefetchQuery(next);
  }, [qc, cursor, from, maxDate, token]);
  const unavailable = useMemo(() => {
    const s = new Set<string>();
    const nowHour = new Date().getHours();
    for (const k of openKeys) {
      const m = (q.data?.days?.[k] ?? []).filter(slotMatches);
      if (!m.length) continue;
      const eff = m.map(x => (k === today && x.start_hour <= nowHour ? 'full' : x.status));
      if (eff.every(x => x !== 'available')) s.add(k);
    }
    return s;
  }, [q.data, openKeys, slotMatches, today]);

  const move = (dm: number) => setCursor(c => { const d = new Date(c.y, c.m + dm, 1); return { y: d.getFullYear(), m: d.getMonth() }; });
  const dow = lang === 'zh' ? ['日', '一', '二', '三', '四', '五', '六'] : ['S', 'M', 'T', 'W', 'T', 'F', 'S'];

  return (
    <View style={styles.panel}>
      <View style={styles.head}>
        <Pressable onPress={() => move(-1)} style={styles.nav} hitSlop={6}><ChevronLeft size={16} color={bf.ink3} /></Pressable>
        <Text style={styles.month}>{fmtMonth(cursor.y, cursor.m)}</Text>
        <Pressable onPress={() => move(1)} style={styles.nav} hitSlop={6}><ChevronRight size={16} color={bf.ink3} /></Pressable>
      </View>
      <View style={[styles.grid, { marginBottom: 6 }]}>
        {dow.map((d, i) => <Text key={i} style={styles.dow}>{d}</Text>)}
      </View>
      <View style={styles.grid}>
        {days.map((d, i) => {
          if (!d) return <View key={i} style={styles.cell} />;
          const k = key(d);
          const past = k < today;
          const beyond = !past && (k < minDate || k > maxDate);
          const hol = holidays.get(k);
          const holBlocked = !past && !beyond && !!hol && !allowHoliday;
          const unavail = !past && !beyond && !holBlocked && unavailable.has(k);
          const blocked = past || beyond || holBlocked || unavail || !!disabled || checking;
          const restrictedBeyond = restrictedDays > 0 && !past && k > maxDate && !disabled && !checking;
          const on = multi ? multi.dates.includes(k) : value === k;
          const multiDone = !!multi && multi.done.includes(k);
          const multiWorking = !!multi && multi.working === k;
          return (
            <View key={i} style={styles.cell}>
              <Pressable disabled={blocked && !restrictedBeyond}
                onPress={() => { if (restrictedBeyond) { setRestrictedTap(true); return; } setRestrictedTap(false); onPick(k); }}
                style={[styles.day, on && styles.dayOn, k === today && !on && styles.today, multiWorking && !on && styles.working]}>
                <Text style={[
                  styles.dayText,
                  (past || beyond || unavail) && { color: bf.muted2 },
                  holBlocked && { color: 'rgba(164,56,31,0.42)' },
                  unavail && { textDecorationLine: 'line-through' },
                  on && { color: GOLD_TEXT, fontWeight: '700' },
                ]}>{d.getDate()}</Text>
                {hol ? <View style={[styles.holDot, on && { backgroundColor: GOLD_TEXT }]} /> : null}
                {multiDone ? <View style={styles.doneDot} /> : null}
              </Pressable>
            </View>
          );
        })}
        {checking ? (
          <View style={styles.checking} pointerEvents="none">
            <ActivityIndicator color={bf.muted} />
          </View>
        ) : null}
      </View>
      {restrictedTap && restrictedDays > 0 ? (
        <View style={styles.rHint} accessibilityLiveRegion="polite">
          <Lock size={14} color="#8a5a1c" strokeWidth={2.2} />
          <Text style={styles.rHintText}>{t('Restricted accounts can book up to {n} days ahead.', { n: restrictedDays })}</Text>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  rHint: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 10, backgroundColor: '#fdf3e1', borderRadius: 10, paddingHorizontal: 10, paddingVertical: 8 },
  rHintText: { fontSize: 13, color: '#8a5a1c', flexShrink: 1 },
  panel: { backgroundColor: '#fff', borderWidth: 1, borderColor: bf.line, borderRadius: 20, paddingHorizontal: 14, paddingVertical: 14, marginTop: 4 },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 },
  nav: { width: 32, height: 32, borderWidth: 1, borderColor: bf.line, borderRadius: 16, alignItems: 'center', justifyContent: 'center', backgroundColor: '#fff' },
  month: { fontSize: 16, fontWeight: '700', color: bf.ink },
  grid: { flexDirection: 'row', flexWrap: 'wrap' },
  checking: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(255,255,255,0.85)', alignItems: 'center', justifyContent: 'center' },
  dow: { width: `${100 / 7}%`, textAlign: 'center', fontSize: 11, fontWeight: '700', letterSpacing: 1.5, color: bf.muted2, paddingVertical: 4 },
  cell: { width: `${100 / 7}%`, aspectRatio: 1, padding: 3 },
  day: { flex: 1, borderRadius: 999, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: 'transparent' },
  dayOn: { backgroundColor: bf.ink },
  today: { borderColor: '#c3a46f', borderWidth: 1.5 },
  dayText: { fontSize: 14.5, fontWeight: '500', color: bf.ink, fontVariant: ['tabular-nums'] },
  working: { borderColor: bf.muted2 },
  doneDot: { position: 'absolute', bottom: 3, width: 4, height: 4, borderRadius: 2, backgroundColor: bf.good },
  holDot: { position: 'absolute', bottom: 4, width: 3, height: 3, borderRadius: 1.5, backgroundColor: bf.danger },
});
