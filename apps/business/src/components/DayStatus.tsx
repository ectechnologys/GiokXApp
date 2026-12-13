// A day off or public holiday on the jobs list, as the staff web page shows it:
// a big card when the day has no jobs, a small banner above the jobs when it
// does. A day off comes first (it's personal; a holiday is shared).
import { LinearGradient } from 'expo-linear-gradient';
import { Moon, PartyPopper, Sparkles } from 'lucide-react-native';
import { StyleSheet, Text, View } from 'react-native';
import { useT } from '@/lib/i18n';

type Props = {
  holiday?: { name: string };
  off?: { note: string | null };
};

const AMBER = { tile: ['#f59e0b', '#fbbf24', '#facc15'] as const, glow: '#fde68a', pill: '#fffbeb', ring: '#fde68a', dot: '#f59e0b', text: '#b45309', spark: '#fbbf24' };
const RED = { tile: ['#ef4444', '#f43f5e', '#f97316'] as const, glow: '#fecaca', pill: '#fef2f2', ring: '#fecaca', dot: '#ef4444', text: '#b91c1c', spark: '#f87171' };

/** The big card for a day off or holiday with no jobs. */
export function DayHero({ holiday, off, dateText }: Props & { dateText: string }) {
  const { t } = useT();
  const k = off ? AMBER : RED;
  const Icon = off ? Moon : PartyPopper;
  return (
    <View style={s.hero}>
      <View style={[s.glow, { backgroundColor: k.glow }]} />
      <LinearGradient colors={k.tile} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={[s.tile, { shadowColor: k.dot }]}>
        <Icon size={40} color="#fff" strokeWidth={2} />
      </LinearGradient>
      <View style={[s.pill, { backgroundColor: k.pill, borderColor: k.ring }]}>
        <View style={[s.pillDot, { backgroundColor: k.dot }]} />
        <Text style={[s.pillText, { color: k.text }]}>{off ? t('dashboard.dayOff') : t('dashboard.publicHoliday')}</Text>
      </View>
      <Text style={s.title}>{off ? off.note || t('dashboard.dayOffTagline') : holiday?.name}</Text>
      <Text style={s.date}>{dateText}</Text>
      <View style={s.tagRow}>
        <Sparkles size={14} color={k.spark} strokeWidth={2} />
        <Text style={s.tag}>{t('dashboard.holidayTagline')}</Text>
        <Sparkles size={14} color={k.spark} strokeWidth={2} />
      </View>
    </View>
  );
}

/** Small banners above the jobs when the day off or holiday still has jobs. */
export function DayBanners({ holiday, off }: Props) {
  const { t } = useT();
  return (
    <>
      {off && (
        <View style={[s.bar, { backgroundColor: '#fffbeb', borderColor: '#fef3c7' }]}>
          <View style={[s.barDot, { backgroundColor: '#f59e0b' }]} />
          <Text style={[s.barLabel, { color: 'rgba(180,83,9,0.7)' }]}>{t('dashboard.dayOff')}</Text>
          <Text style={[s.barText, { color: '#b45309' }]} numberOfLines={1}>{off.note ?? t('dashboard.dayOffTagline')}</Text>
        </View>
      )}
      {holiday && (
        <View style={[s.bar, { backgroundColor: '#fef2f2', borderColor: '#fee2e2' }]}>
          <View style={[s.barDot, { backgroundColor: '#ef4444' }]} />
          <Text style={[s.barLabel, { color: 'rgba(185,28,28,0.7)' }]}>{t('dashboard.publicHoliday')}</Text>
          <Text style={[s.barText, { color: '#b91c1c' }]} numberOfLines={1}>{holiday.name}</Text>
        </View>
      )}
    </>
  );
}

const s = StyleSheet.create({
  hero: { alignItems: 'center', paddingVertical: 40, paddingHorizontal: 24 },
  glow: { position: 'absolute', top: 28, width: 104, height: 104, borderRadius: 52, opacity: 0.45 },
  tile: { width: 80, height: 80, borderRadius: 24, alignItems: 'center', justifyContent: 'center', marginBottom: 20,
    shadowOpacity: 0.3, shadowRadius: 16, shadowOffset: { width: 0, height: 10 }, elevation: 8 },
  pill: { flexDirection: 'row', alignItems: 'center', gap: 6, borderWidth: 1, borderRadius: 99, paddingHorizontal: 12, paddingVertical: 4, marginBottom: 8 },
  pillDot: { width: 6, height: 6, borderRadius: 3 },
  pillText: { fontSize: 12, fontWeight: '700', letterSpacing: 1.8, textTransform: 'uppercase' },
  title: { fontSize: 20, fontWeight: '700', color: '#111827', letterSpacing: -0.3, marginBottom: 4, maxWidth: 260, textAlign: 'center' },
  date: { fontSize: 14, fontWeight: '600', color: '#9ca3af', marginBottom: 16 },
  tagRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  tag: { fontSize: 16, fontWeight: '600', color: '#6b7280', fontStyle: 'italic' },
  bar: { flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 1, borderRadius: 16, paddingHorizontal: 12, paddingVertical: 8, marginBottom: 8 },
  barDot: { width: 8, height: 8, borderRadius: 4 },
  barLabel: { fontSize: 12, fontWeight: '700', letterSpacing: 1, textTransform: 'uppercase' },
  barText: { flex: 1, fontSize: 14, fontWeight: '700' },
});
