// "Ready for pick-up": shown when a pick-up driver comes into the app (or
// touches it) while the "team finished" alert was ringing — which bookings'
// teams are done, so they know where to go. OK closes it and opens the day,
// scrolled to the (first) pick-up card.
import { Car, CircleCheck, MapPin } from 'lucide-react-native';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import type { StaffJob } from '@/lib/api';
import { useT } from '@/lib/i18n';
import { addressOf, clock, parseTime } from '@/lib/jobs';
import { c } from '@/lib/theme';

const BLUE = '#1f80ff';

export function PickupReady({ jobs, h24, onOk }: {
  jobs: StaffJob[];
  h24: boolean;
  onOk: (j: StaffJob) => void;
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
              const done = parseTime(j.team_time?.completed_at);
              return (
                <View key={j.assignment_id} style={s.card}>
                  <Text style={s.name}>{j.booking.customer_name}</Text>
                  <View style={s.row}>
                    <MapPin size={14} color={c.sub} style={{ marginTop: 2 }} />
                    <Text style={s.addr}>{[a.line1, a.line2].filter(Boolean).join(', ')}</Text>
                  </View>
                  {j.team_members.length > 0 && (
                    <View style={s.chips}>
                      {j.team_members.map((m) => <Text key={m.id ?? m.name} style={s.chip}>{m.name}</Text>)}
                    </View>
                  )}
                  {done && (
                    <View style={[s.row, { marginTop: 8 }]}>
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
  name: { fontSize: 15, fontWeight: '600', color: c.ink },
  row: { flexDirection: 'row', gap: 6, marginTop: 4 },
  addr: { flex: 1, fontSize: 13, color: '#374151', lineHeight: 19 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 10 },
  chip: { fontSize: 12, color: c.ink, borderWidth: 1, borderColor: c.border, borderRadius: 99, paddingHorizontal: 10, paddingVertical: 2 },
  done: { fontSize: 13, color: '#047857' },
  btn: { backgroundColor: BLUE, alignItems: 'center', paddingVertical: 12, borderRadius: 12, marginTop: 16 },
  btnText: { fontSize: 15, fontWeight: '600', color: '#fff' },
});
