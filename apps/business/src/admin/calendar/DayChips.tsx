// The calendar day header's chips, as the web's (pages/AppointmentsPage.tsx):
// the public-holiday chip and the off-duty chip ("2 off"). A phone has no
// hover, so — exactly like the web on a touch screen — a tap opens the card,
// placed in screen coordinates under the chip and kept inside the screen so
// the first and last columns stay readable. A tap anywhere else closes it.
import { useRef, useState, type ComponentRef, type ReactNode } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { gray } from '../ui';

// `emerald` is heading-only (the "on duty" half of the off-day card); it never
// appears as a chip in the header.
export type ChipTone = 'amber' | 'red' | 'emerald';
const CHIP_TONE: Record<ChipTone, { pill: string; ring: string; dot: string; text: string; head: string }> = {
  amber: { pill: '#fffbeb', ring: '#fde68a', dot: '#fbbf24', text: '#b45309', head: '#d97706' },
  red: { pill: '#fef2f2', ring: '#fecaca', dot: '#ef4444', text: '#b91c1c', head: '#dc2626' },
  emerald: { pill: '#ecfdf5', ring: '#a7f3d0', dot: '#34d399', text: '#047857', head: '#059669' },
};

function DayHeaderChip({ tone, full, short, compact = false, children }: {
  tone: ChipTone
  /** Label with room to spell it out. */
  full: ReactNode
  /** Label for a phone's Week view, where a column is ~47px wide. */
  short: ReactNode
  compact?: boolean
  /** Card contents, shown on tap. */
  children: ReactNode
}) {
  const t = CHIP_TONE[tone];
  const chipRef = useRef<ComponentRef<typeof View>>(null);
  const { width: winW } = useWindowDimensions();
  const [tapAt, setTapAt] = useState<{ x: number; y: number } | null>(null);
  const openTap = () => {
    if (tapAt) { setTapAt(null); return; }
    chipRef.current?.measureInWindow((x, y, w, h) => setTapAt({ x: x + w / 2, y: y + h }));
  };
  return (
    <View style={{ marginTop: 2 }}>
      <Pressable ref={chipRef} onPress={openTap} hitSlop={6} accessibilityRole="button"
        style={[c.pill, { backgroundColor: t.pill, borderColor: t.ring }, compact ? c.pillCompact : c.pillFull]}>
        <View style={[c.dot, { backgroundColor: t.dot }]} />
        {/* nowrap matters: a label breaking in two is what pushed these chips
            out of the fixed-height header on a narrow column. */}
        <Text style={[c.label, { color: t.text }, !compact && { flexShrink: 1 }]} numberOfLines={1}>
          {compact ? short : full}
        </Text>
      </Pressable>
      {tapAt && (
        <Modal transparent visible animationType="fade" statusBarTranslucent navigationBarTranslucent onRequestClose={() => setTapAt(null)}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setTapAt(null)} />
          {/* Clamped to the screen so the first and last columns stay readable. */}
          <View style={[c.card, {
            top: tapAt.y + 6,
            left: Math.min(Math.max(tapAt.x - 90, 8), Math.max(8, winW - 188)),
          }]}>
            {children}
          </View>
        </Modal>
      )}
    </View>
  );
}

function ChipHeading({ tone, children }: { tone: ChipTone; children: ReactNode }) {
  const t = CHIP_TONE[tone];
  return (
    <View style={c.headRow}>
      <View style={[c.dot, { backgroundColor: t.dot }]} />
      <Text style={[c.head, { color: t.head }]}>{children}</Text>
    </View>
  );
}

// Day-header public-holiday chip. A phone's Week view has no room for the
// holiday's name, so there it shows "PH" and the name moves into the card.
export function HolidayChip({ name, compact = false }: { name: string; compact?: boolean }) {
  return (
    <DayHeaderChip tone="red" compact={compact} full={name} short="PH">
      <ChipHeading tone="red">Public Holiday</ChipHeading>
      <Text style={{ fontSize: 12, fontWeight: '600', color: gray[800], lineHeight: 17 }}>{name}</Text>
    </DayHeaderChip>
  );
}

export type ChipPerson = { id: string; full_name: string; role: string };
const PALETTE: [string, string][] = [
  ['#ffe4e6', '#be123c'], ['#fef3c7', '#b45309'], ['#e0f2fe', '#0369a1'],
  ['#ede9fe', '#6d28d9'], ['#d1fae5', '#047857'], ['#fce7f3', '#be185d'],
];
export function OffDayChip({ staff, onDuty = [], compact = false }: { staff: ChipPerson[]; onDuty?: ChipPerson[]; compact?: boolean }) {
  const { height: winH } = useWindowDimensions();
  const initials = (n: string) => n.split(/\s+/).map((p) => p[0]).slice(0, 2).join('').toUpperCase();
  const tone = (id: string) => PALETTE[parseInt(id.replace(/\D/g, '').slice(-2) || '0', 10) % PALETTE.length];
  const row = (s: ChipPerson, muted?: boolean) => {
    const [bg, fg] = muted ? [gray[100], gray[500]] : tone(s.id);
    return (
      <View key={s.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <View style={[c.avatar, { backgroundColor: bg }]}>
          <Text style={{ fontSize: 10, fontWeight: '700', color: fg }}>{initials(s.full_name)}</Text>
        </View>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={{ fontSize: 12, fontWeight: '500', color: gray[800] }} numberOfLines={1}>{s.full_name}</Text>
          <Text style={{ fontSize: 9, color: gray[500], letterSpacing: 0.5 }}>{s.role === 'driver' ? 'DRIVER' : 'TEAM'}</Text>
        </View>
      </View>
    );
  };
  return (
    <DayHeaderChip tone="amber" compact={compact} full={`${staff.length} off`} short={staff.length}>
      <ScrollView style={{ maxHeight: winH * 0.6 }} showsVerticalScrollIndicator={false}>
        {/* Who is working comes first: the admin reads the card top-down to
            staff the day, and the absences are the footnote. Working people
            get the coloured avatars; the off list is greyed. */}
        {onDuty.length > 0 && (
          <>
            <ChipHeading tone="emerald">On duty ({onDuty.length})</ChipHeading>
            <View style={{ gap: 4 }}>{onDuty.map((s) => row(s))}</View>
            <View style={{ marginVertical: 8, borderTopWidth: 1, borderTopColor: gray[100] }} />
          </>
        )}
        <ChipHeading tone="amber">Off today ({staff.length})</ChipHeading>
        <View style={{ gap: 4 }}>{staff.map((s) => row(s, true))}</View>
      </ScrollView>
    </DayHeaderChip>
  );
}

const c = StyleSheet.create({
  pill: { flexDirection: 'row', alignItems: 'center', gap: 4, borderRadius: 999, borderWidth: 1 },
  pillFull: { paddingHorizontal: 6, paddingVertical: 2, maxWidth: 88 },
  pillCompact: { paddingHorizontal: 4, paddingVertical: 2 },
  dot: { width: 6, height: 6, borderRadius: 3 },
  label: { fontSize: 9, fontWeight: '600', lineHeight: 11 },
  card: {
    position: 'absolute', width: 180, backgroundColor: '#fff', borderRadius: 12, padding: 8,
    borderWidth: 1, borderColor: gray[200],
    shadowColor: '#000', shadowOpacity: 0.12, shadowRadius: 12, shadowOffset: { width: 0, height: 6 }, elevation: 8,
  },
  headRow: { flexDirection: 'row', alignItems: 'center', gap: 4, marginBottom: 6 },
  head: { fontSize: 9, fontWeight: '700', letterSpacing: 0.9, textTransform: 'uppercase' },
  avatar: { width: 24, height: 24, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
});
