// Pieces of the web ChatWorkspace look (light theme, tenant accent).
import { CalendarDays, Globe } from 'lucide-react-native';
import { StyleSheet, Text, View } from 'react-native';

import { fmtTime } from '@/lib/format';
import { getLang } from '@/lib/i18n';
import { accent, accentDeep, rgba } from '@/lib/theme';

export const cw = {
  // Warm app palette (cream ground, ink and gold), matching the other pages.
  line: '#e6e2d6', text: '#14140f', sub: '#75726a', muted: '#a29e93', field: '#f4f1e8', chip: '#f2efe4', chipText: '#4a4842',
  bg: '#f3efe6', theirs: '#ffffff', tag: 'rgba(195,164,111,0.16)', tagText: '#8f6a2a', warn: '#f6ecd6', warnText: '#5a4520', danger: '#a4381f',
  accent: accentDeep, accentSoft: rgba(accent, 0.14), sel: rgba(accent, 0.1),
  /** The customer's own bubbles. */
  mine: '#4a3828', mineText: '#f5f2ea', gold: '#e9cf9c',
};

const AV = [
  ['#dbe9ff', '#1557b0'], ['#ffe3d6', '#9a3d16'], ['#dcf5e8', '#126b45'],
  ['#ece6ff', '#5b3fc4'], ['#fde7f1', '#a12a62'], ['#e3f4fb', '#0b6b8f'],
];

function slot(id: string) {
  let h = 0;
  for (const c of id) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return h % 6;
}

export function initials(name: string) {
  const words = name.replace(/[^\p{L}\p{N} ]/gu, ' ').trim().split(/\s+/).filter(Boolean);
  if (!words.length) return '?';
  if (/^\d/.test(words[0])) return '#';
  return (words[0][0] + (words[1]?.[0] ?? '')).toUpperCase();
}

export function ChatAvatar({ id, name, channel, size = 44 }: { id: string; name: string; channel: 'web' | 'booking'; size?: number }) {
  const [bg, fg] = AV[slot(id)];
  // Web WsAvatar: a white disc at the bottom right with the channel icon in
  // its colour (calendar in the accent for a booking, globe in amber for an
  // enquiry).
  const badge = channel === 'booking'
    ? <CalendarDays size={12} color={accent} strokeWidth={2.4} />
    : <Globe size={12} color="#d97706" strokeWidth={2.4} />;
  return (
    <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: bg, alignItems: 'center', justifyContent: 'center' }}>
      <Text style={{ color: fg, fontSize: size * 0.34, fontWeight: '600' }}>{initials(name)}</Text>
      <View style={styles.badge}>{badge}</View>
    </View>
  );
}

/** "9:41 AM" today, "Yesterday", weekday this week, else d/m/yy (web whenLabel). */
export function whenLabel(iso: string, timeFormat: '12h' | '24h' = '12h') {
  if (!iso) return '';
  const d = new Date(iso);
  const start = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const ago = Math.round((start(new Date()) - start(d)) / 86_400_000);
  if (ago <= 0) return fmtTime(`${d.getHours()}:${d.getMinutes()}`, timeFormat);
  if (ago === 1) return 'Yesterday';
  if (ago < 7) return getLang() === 'zh' ? '星期' + '日一二三四五六'[d.getDay()] : d.toLocaleDateString('en-US', { weekday: 'long' });
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'numeric', year: '2-digit' });
}

const styles = StyleSheet.create({
  badge: { position: 'absolute', right: -2, bottom: -2, width: 18, height: 18, borderRadius: 9, alignItems: 'center', justifyContent: 'center', backgroundColor: '#fff' },
});
