// Membership countdown under the logo bar (web CustomerProfilePage
// MembershipExpiryBar): shows once the membership is inside the tenant's
// "Show Extend membership button" window (membership.reminder_days, default
// 30), counting the days down, then "has ended" for a week before clearing.
// Nothing for a lifetime membership with no expiry date.
import { Clock } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { AppState, StyleSheet, Text, View } from 'react-native';

import { useT } from '@/lib/i18n';
import { useCoins, useProfile } from '@/lib/queries';

const DAY = 86_400_000;
const ENDED_DAYS = 7;
const midnight = (ms: number) => { const x = new Date(ms); x.setHours(0, 0, 0, 0); return x.getTime(); };

export function MembershipExpiryBar() {
  const { t, lang } = useT();
  const p = useProfile().data?.customer;
  const within = useCoins().data?.membership?.reminder_days ?? 30;
  const [today, setToday] = useState(() => midnight(Date.now()));
  // The app can sit open in the background past midnight: recount on return.
  useEffect(() => {
    const sub = AppState.addEventListener('change', s => { if (s === 'active') setToday(midnight(Date.now())); });
    return () => sub.remove();
  }, []);
  if (!p?.is_member || !p.member_expires) return null;
  const exp = new Date(p.member_expires);
  if (isNaN(exp.getTime())) return null;
  // Whole days midnight to midnight, so "1 day" means tomorrow.
  const days = Math.round((midnight(exp.getTime()) - today) / DAY);
  if (days > within || days < -ENDED_DAYS) return null;

  const on = lang === 'zh'
    ? `${exp.getFullYear()}年${exp.getMonth() + 1}月${exp.getDate()}日`
    : exp.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
  const ended = days < 0;
  const message = ended ? t('Your membership ended on {date}', { date: on })
    : days === 0 ? t('Your membership ends today, {date}', { date: on })
    : days === 1 ? t('Your membership ends tomorrow, {date}', { date: on })
    : t('Your membership ends in {n} days — {date}', { n: days, date: on });
  // Sand while it is running, warm rose once it has lapsed.
  const color = ended ? '#6b2018' : '#4a3a20';
  return (
    <View style={[st.bar, { backgroundColor: ended ? '#e2bdb6' : '#dfd0b6' }]} accessibilityRole="text" accessibilityLiveRegion="polite">
      <Clock size={14} color={color} strokeWidth={2.2} />
      <Text style={[st.text, { color }]}>{message}</Text>
    </View>
  );
}

const st = StyleSheet.create({
  bar: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 16, paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: 'rgba(0,0,0,0.1)' },
  text: { flex: 1, fontSize: 14.5, fontWeight: '500' },
});
