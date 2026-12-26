// "Ready for pick-up": shown when a pick-up driver comes into the app (or
// touches it) while the "team finished" alert was ringing — which bookings'
// teams are done, so they know where to go: the team (nick names, Call / Chat),
// and the address (2026-12-26). OK closes it and opens the day, scrolled to
// the (first) pick-up card; Call or Chat also counts as seen (onSeen).
import { Car, CircleCheck, MapPin } from 'lucide-react-native';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import type { StaffJob } from '@/lib/api';
import { useT } from '@/lib/i18n';
import { addressOf, clock, parseTime } from '@/lib/jobs';
import { c } from '@/lib/theme';
import { PopPerson } from './PopPerson';

const BLUE = '#1f80ff';

export function PickupReady({ jobs, h24, meId, onOk, onSeen }: {
  jobs: StaffJob[];
  h24: boolean;
  meId?: string;
  onOk: (j: StaffJob) => void;
  onSeen: () => void;
}) {
  const { t } = useT();
  if (!jobs.length) return null;
  return (
    <Modal transparent animationType="fade" statusBarTranslucent onRequestClose={() => onOk(jobs[0])}>
      <View style={s.dim}>
        <View style={s.box}>
          <View style={s.head}>
            <View style={s.icon}><Car size={22} color={BLUE} /></View>
            <View style={{ flex: 1 }}>
              <Text style={s.title}>{t('pickupPop.title')}</Text>
              <Text style={s.sub}>{t('pickupPop.sub')}</Text>
            </View>
          </View>
          <ScrollView style={{ maxHeight: 360 }} contentContainerStyle={{ gap: 10, paddingTop: 14 }}>
            {jobs.map((j) => {
              const a = addressOf(j);
              const line = [a.line1, a.line2].filter(Boolean).join(', ');
              const done = parseTime(j.team_time?.completed_at);
              return (
                <View key={j.assignment_id} style={s.card}>
                  {j.team_members.map((m, i) => (
                    <View key={m.id ?? m.name} style={i > 0 && s.next}>
                      <PopPerson person={m} meId={meId} color={BLUE} onLeave={onSeen} />
                    </View>
                  ))}
                  {!!line && (
                    <View style={[s.row, j.team_members.length > 0 && s.next]}>
                      <MapPin size={14} color={c.sub} style={{ marginTop: 2 }} />
                      <Text style={s.addr}>{line}</Text>
                    </View>
                  )}
                  {done && (
                    <View style={[s.row, { marginTop: 10 }]}>
                      <CircleCheck size={14} color="#059669" />
                      <Text style={s.done}>{t('pickupPop.completed', { time: clock(done, h24) })}</Text>
                    </View>
                  )}
                </View>
              );
            })}
          </ScrollView>
          <Pressable onPress={() => onOk(jobs[0])} style={({ pressed }) => [s.btn, pressed && { opacity: 0.85 }]}>
            <Text style={s.btnText}>{t('pickupPop.ok')}</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

const s = StyleSheet.create({
  dim: { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', alignItems: 'center', justifyContent: 'center', padding: 20 },
  box: { backgroundColor: c.card, borderRadius: 18, padding: 20, width: '100%', maxWidth: 420 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  icon: { width: 40, height: 40, borderRadius: 20, backgroundColor: '#e8f2ff', alignItems: 'center', justifyContent: 'center' },
  title: { fontSize: 17, fontWeight: '600', color: c.ink },
  sub: { fontSize: 13, color: c.sub, marginTop: 1 },
  card: { borderWidth: 1, borderColor: c.line, borderRadius: 12, padding: 12 },
  row: { flexDirection: 'row', gap: 6, marginTop: 4 },
  next: { marginTop: 12, paddingTop: 12, borderTopWidth: 1, borderTopColor: c.line },
  addr: { flex: 1, fontSize: 13, color: '#374151', lineHeight: 19 },
  done: { fontSize: 13, color: '#047857' },
  btn: { backgroundColor: BLUE, alignItems: 'center', paddingVertical: 12, borderRadius: 12, marginTop: 16 },
  btnText: { fontSize: 15, fontWeight: '600', color: '#fff' },
});
