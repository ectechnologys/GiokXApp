// "Your driver has arrived": shown to team members on the jobs screen when the
// pick-up driver taps Arrived after the team finished (the alert, lib/
// backgroundJobs), and again with the 2nd alert 5 minutes later. Same look as
// the driver's "Ready for pick-up" (PickupReady), in green. OK closes it and
// opens the day, scrolled to the job's card.
import { Car, CircleCheck, MapPin } from 'lucide-react-native';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import type { StaffJob } from '@/lib/api';
import { useT } from '@/lib/i18n';
import { addressOf, clock } from '@/lib/jobs';
import { c } from '@/lib/theme';

const GREEN = '#059669';

export function DriverArrived({ items, h24, onOk }: {
  items: { job: StaffJob; at: number }[];
  h24: boolean;
  onOk: (j: StaffJob) => void;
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
              const a = addressOf(j);
              const drivers = j.pickup_drivers ?? [];
              return (
                <View key={j.assignment_id} style={s.card}>
                  <Text style={s.name}>{j.booking.customer_name}</Text>
                  <View style={s.row}>
                    <MapPin size={14} color={c.sub} style={{ marginTop: 2 }} />
                    <Text style={s.addr}>{[a.line1, a.line2].filter(Boolean).join(', ')}</Text>
                  </View>
                  {drivers.length > 0 && (
                    <View style={s.chips}>
                      {drivers.map((m) => (
                        <View key={m.id ?? m.name} style={s.chip}>
                          <Car size={12} color={c.ink} />
                          <Text style={s.chipText}>{m.name}</Text>
                        </View>
                      ))}
                    </View>
                  )}
                  <View style={[s.row, { marginTop: 8 }]}>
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
  name: { fontSize: 15, fontWeight: '600', color: c.ink },
  row: { flexDirection: 'row', gap: 6, marginTop: 4 },
  addr: { flex: 1, fontSize: 13, color: '#374151', lineHeight: 19 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 10 },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 4, borderWidth: 1, borderColor: c.border, borderRadius: 99, paddingHorizontal: 10, paddingVertical: 2 },
  chipText: { fontSize: 12, color: c.ink },
  done: { fontSize: 13, color: '#047857' },
  btn: { backgroundColor: GREEN, alignItems: 'center', paddingVertical: 12, borderRadius: 12, marginTop: 16 },
  btnText: { fontSize: 15, fontWeight: '600', color: '#fff' },
});
