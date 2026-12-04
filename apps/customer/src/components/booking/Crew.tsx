// "Assigned crew" popup from the booking card (web CrewModal): each team
// member / driver with full name, ID and van plate, plus a one-tap copy so the
// customer can check who's at the door. get-bookings only sends the crew once
// the company's reveal rule allows it, so the button shows only then.
import * as Clipboard from 'expo-clipboard';
import { Check, Copy } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Sheet, SheetHead } from '@/components/bookflow/atoms';
import { GOLD_TEXT, GOLD_TEXT_LIGHT, goldGlassLight } from '@/components/GoldFill';
import type { BookingAssignee } from '@/lib/api';
import { t } from '@/lib/i18n';
import { bf } from '@/lib/theme';

const initials = (s: string) => s.split(/\s+/).filter(w => /^[A-Za-z]/.test(w)).slice(0, 2).map(w => w[0].toUpperCase()).join('') || '•';

export function CrewModal({ assignees, visible, onClose, sub }: { assignees: BookingAssignee[]; visible: boolean; onClose: () => void; sub?: string }) {
  const insets = useSafeAreaInsets();
  const [copied, setCopied] = useState<number | null>(null);
  // Team members first, drivers after.
  const ordered = [...assignees].sort((a, b) => (a.role.startsWith('Team') ? 0 : 1) - (b.role.startsWith('Team') ? 0 : 1));
  const copy = async (i: number, a: BookingAssignee) => {
    const text = [a.name || a.nickname, a.id && `ID: ${a.id}`, a.vehicle && `Vehicle: ${a.vehicle}`].filter(Boolean).join(' · ');
    await Clipboard.setStringAsync(text);
    setCopied(i);
    setTimeout(() => setCopied(c => (c === i ? null : c)), 1500);
  };
  return (
    <Sheet open={visible} onClose={onClose}>
      <SheetHead kicker={t('Assigned crew')} title={t('Your team')} sub={sub} onClose={onClose} />
      <ScrollView style={{ flexGrow: 0, flexShrink: 1 }} contentContainerStyle={[st.body, { paddingBottom: Math.max(18, insets.bottom + 10) }]}>
        {ordered.map((a, i) => {
          const name = a.name || a.nickname || '—';
          return (
            <View key={i} style={st.row}>
              <View style={st.avatar}><Text style={st.avatarText}>{initials(name)}</Text></View>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={st.name} numberOfLines={1}>{name}</Text>
                {!!a.id && <Text style={st.mono} numberOfLines={1}>ID {a.id}</Text>}
                {!!a.vehicle && <Text style={st.mono} numberOfLines={1}>{t('Vehicle')}: {a.vehicle}</Text>}
              </View>
              <View style={st.role}><Text style={st.roleText}>{t(a.role).toUpperCase()}</Text></View>
              <Pressable onPress={() => copy(i, a)} hitSlop={8} style={st.copy} accessibilityLabel={t('Copy name & ID')}>
                {copied === i ? <Check size={15} color="#16a34a" strokeWidth={2.5} /> : <Copy size={15} color={bf.muted} strokeWidth={2} />}
              </Pressable>
            </View>
          );
        })}
      </ScrollView>
    </Sheet>
  );
}

const st = StyleSheet.create({
  body: { paddingHorizontal: 14, paddingTop: 4, gap: 6 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: '#fff', borderWidth: 1, borderColor: bf.line, borderRadius: 14, paddingHorizontal: 12, paddingVertical: 10 },
  avatar: { width: 40, height: 40, borderRadius: 20, backgroundColor: '#29292f', alignItems: 'center', justifyContent: 'center' },
  avatarText: { color: GOLD_TEXT, fontWeight: '800', fontSize: 14 },
  name: { fontSize: 15, fontWeight: '700', color: bf.ink },
  mono: { fontSize: 12.5, color: bf.muted, fontFamily: 'monospace', marginTop: 1 },
  role: { borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2, ...goldGlassLight },
  roleText: { fontSize: 10.5, fontWeight: '700', letterSpacing: 0.6, color: GOLD_TEXT_LIGHT },
  copy: { width: 32, height: 32, borderRadius: 10, borderWidth: 1, borderColor: bf.line, alignItems: 'center', justifyContent: 'center' },
});
