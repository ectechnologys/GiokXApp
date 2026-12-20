// Settings → Working Hours, as the web's WorkingHoursSettings: per weekday on /
// off and start / end, saved together, then Smart day setup (Pro plan gate).
import { Check } from 'lucide-react-native';
import { useState } from 'react';
import { Text, View } from 'react-native';
import { Select } from '../../form';
import { gray } from '../../ui';
import { useWorkingHours } from '../../web/data';
import { useUpdateWorkingHours } from '../../web/settingsData';
import { Button, Loading, PlanGate, SectionColumn, SettingCard, Toggle } from './common';
import { SmartDaySetup } from './SmartDaySetup';

const startOpts = Array.from({ length: 13 }, (_, j) => `0${j + 7}:00`.slice(-5)).map(t =>
  ({ value: t, label: parseInt(t) > 12 ? `${parseInt(t) - 12}:00 PM` : `${parseInt(t)}:00 AM` }));
const endOpts = Array.from({ length: 15 }, (_, j) => `${String(j + 9).padStart(2, '0')}:00`).map(t =>
  ({ value: t, label: parseInt(t) > 12 ? `${parseInt(t) - 12}:00 PM` : parseInt(t) === 12 ? '12:00 PM' : `${parseInt(t)}:00 AM` }));

/** A stored time not in the list (e.g. "08:30:00") still shows as itself. */
const withCurrent = (opts: { value: string; label: string }[], v: string) =>
  opts.some(o => o.value === v) ? opts : [{ value: v, label: v.slice(0, 5) }, ...opts];

export function WorkingHoursSettings({ tenantId }: { tenantId: string }) {
  const { data: hours = [], isLoading } = useWorkingHours(tenantId);
  const update = useUpdateWorkingHours();
  const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

  // Build a local state per day
  const [local, setLocal] = useState<Record<number, { is_active: boolean; start_time: string; end_time: string }>>({});

  const getDay = (dayNum: number) => {
    if (local[dayNum] !== undefined) return local[dayNum];
    const found = hours.find(h => h.day_of_week === dayNum);
    return found ?? { is_active: true, start_time: '09:00', end_time: '21:00' };
  };

  const setDay = (dayNum: number, updates: Partial<{ is_active: boolean; start_time: string; end_time: string }>) => {
    setLocal(l => ({ ...l, [dayNum]: { ...getDay(dayNum), ...updates } }));
  };

  const handleSave = async () => {
    const toSave = DAYS.map((_, i) => ({
      day_of_week: i,
      ...getDay(i),
    }));
    await update.mutateAsync({ tenantId, hours: toSave as any });
  };

  if (isLoading) return <Loading />;

  return (
    <SectionColumn>
      <SettingCard title="Working Hours" subtitle="What days and hours do you work? This determines your booking availability.">
        <View style={{ gap: 12, marginBottom: 20 }}>
          {DAYS.map((day, i) => {
            const d = getDay(i);
            return (
              <View key={day} style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 16, rowGap: 6 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 16 }}>
                  <Toggle on={d.is_active} onChange={v => setDay(i, { is_active: v })} size="sm" />
                  <Text style={{ width: 96, fontSize: 14, fontWeight: '500', color: gray[700] }}>{day}</Text>
                </View>
                <View pointerEvents={d.is_active ? 'auto' : 'none'}
                  style={{ flexGrow: 1, flexBasis: 210, flexDirection: 'row', alignItems: 'center', gap: 8, opacity: d.is_active ? 1 : 0.4 }}>
                  <Select title={`${day.toUpperCase()} START`} value={d.start_time} options={withCurrent(startOpts, d.start_time)}
                    onChange={v => setDay(i, { start_time: v })} />
                  <Text style={{ color: gray[400] }}>—</Text>
                  <Select title={`${day.toUpperCase()} END`} value={d.end_time} options={withCurrent(endOpts, d.end_time)}
                    onChange={v => setDay(i, { end_time: v })} />
                </View>
              </View>
            );
          })}
        </View>
        <Button variant="primary" icon={Check} onPress={handleSave} loading={update.isPending}>Save Working Hours</Button>
      </SettingCard>
      <PlanGate tenantId={tenantId} feature="crew_limits"><SmartDaySetup tenantId={tenantId} /></PlanGate>
    </SectionColumn>
  );
}
