// "Your driver has arrived": shown to team members on the jobs screen when the
// pick-up driver taps Arrived after the team finished (the alert, lib/
// backgroundJobs), and again with each later alert (every 5 minutes, 3 in all). Same look as
// the driver's "Ready for pick-up" (PickupReady), in green. It shows who came
// (the driver's nick name and car plate) with Call / Chat (2026-12-26). OK
// closes it and opens the day, scrolled to the job's card; Call or Chat also
// counts as seen (onSeen).
import { Car, CircleCheck } from 'lucide-react-native';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import type { StaffJob } from '@/lib/api';
import { useT } from '@/lib/i18n';
import { clock } from '@/lib/jobs';
import { c } from '@/lib/theme';
import { PopPerson } from './PopPerson';

const GREEN = '#059669';

export function DriverArrived({ items, h24, meId, onOk, onSeen }: {
  items: { job: StaffJob; at: number }[];
  h24: boolean;
  meId?: string;
  onOk: (j: StaffJob) => void;
  onSeen: () => void;
}) {
  const { t } = useT();
  if (!items.length) return null;
  return (
    <Modal transparent animationType="fade" statusBarTranslucent onRequestClose={() => onOk(items[0].job)}>
      <View style={s.dim}>
        <View style={s.box}>
          <View style={s.head}>
            <View style={s.icon}><Car size={22} color={GREEN} /></View>
            <View style={{ flex: 1 }}>
              <Text style={s.title}>{t('driverPop.title')}</Text>
              <Text style={s.sub}>{t('driverPop.sub')}</Text>
            </View>
          </View>
          <ScrollView style={{ maxHeight: 360 }} contentContainerStyle={{ gap: 10, paddingTop: 14 }}>
            {items.map(({ job: j, at }) => {
              const all = j.pickup_drivers ?? [];
              // The one(s) who tapped Arrived; all of them if none has yet (still loading).
              const came = all.filter((m) => m.status === 'done');
              const drivers = came.length ? came : all;
              return (
                <View key={j.assignment_id} style={s.card}>
                  {drivers.map((m, i) => (
                    <View key={m.id ?? m.name} style={i > 0 && s.next}>
                      <PopPerson person={m} meId={meId} driver color={GREEN} onLeave={onSeen} />
                    </View>
                  ))}
                  <View style={[s.row, { marginTop: 10 }]}>
                    <CircleCheck size={14} color={GREEN} />
                    <Text style={s.done}>{t('driverPop.arrived', { time: clock(new Date(at), h24) })}</Text>
                  </View>
                </View>
              );
            })}
          </ScrollView>
          <Pressable onPress={() => onOk(items[0].job)} style={({ pressed }) => [s.btn, pressed && { opacity: 0.85 }]}>
            <Text style={s.btnText}>{t('driverPop.ok')}</Text>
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
  icon: { width: 40, height: 40, borderRadius: 20, backgroundColor: '#e7f6ee', alignItems: 'center', justifyContent: 'center' },
  title: { fontSize: 17, fontWeight: '600', color: c.ink },
  sub: { fontSize: 13, color: c.sub, marginTop: 1 },
  card: { borderWidth: 1, borderColor: c.line, borderRadius: 12, padding: 12 },
  row: { flexDirection: 'row', gap: 6, marginTop: 4 },
  next: { marginTop: 12, paddingTop: 12, borderTopWidth: 1, borderTopColor: c.line },
  done: { fontSize: 13, color: '#047857' },
  btn: { backgroundColor: GREEN, alignItems: 'center', paddingVertical: 12, borderRadius: 12, marginTop: 16 },
  btnText: { fontSize: 15, fontWeight: '600', color: '#fff' },
});
