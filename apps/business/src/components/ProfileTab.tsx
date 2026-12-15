// The Profile tab (2026-12-15): the only place to change the profile photo,
// plus the EN | BM switch and Logout (all moved off the Jobs header).
import { Languages, LogOut } from 'lucide-react-native';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { LangSwitch } from '@/components/LangSwitch';
import { ProfilePhotoButton } from '@/components/ProfilePhoto';
import { useT } from '@/lib/i18n';
import { c } from '@/lib/theme';

export function ProfileTab({ token, name, role, company, onLogout }: {
  token: string; name: string; role: string; company: string; onLogout: () => void;
}) {
  const { t } = useT();
  return (
    <ScrollView contentContainerStyle={s.scroll}>
      <View style={[s.card, s.head]}>
        <ProfilePhotoButton token={token} size={96} />
        <Text style={s.name} numberOfLines={1}>{name}</Text>
        <Text style={s.role} numberOfLines={1}>{role}{company ? ` · ${company}` : ''}</Text>
        <Text style={s.hint}>{t('profile.photoHint')}</Text>
      </View>

      <View style={[s.card, s.row]}>
        <Languages size={20} color={c.ink} />
        <Text style={s.rowText}>{t('profile.language')}</Text>
        <LangSwitch />
      </View>

      <Pressable onPress={onLogout} style={({ pressed }) => [s.card, s.row, pressed && { opacity: 0.7 }]}>
        <LogOut size={20} color={c.red} />
        <Text style={[s.rowText, { color: c.red }]}>{t('dashboard.logout')}</Text>
      </Pressable>
    </ScrollView>
  );
}

const s = StyleSheet.create({
  scroll: { padding: 16, paddingBottom: 24, gap: 12 },
  card: { backgroundColor: '#fff', borderWidth: 1, borderColor: '#f3f4f6', borderRadius: 16 },
  head: { alignItems: 'center', paddingVertical: 24, paddingHorizontal: 16, gap: 4 },
  name: { fontSize: 19, fontWeight: '800', color: '#111827', marginTop: 10 },
  role: { fontSize: 14, fontWeight: '600', color: '#6b7280' },
  hint: { fontSize: 13, color: '#9ca3af', marginTop: 6, textAlign: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 16 },
  rowText: { flex: 1, fontSize: 15, fontWeight: '700', color: c.ink },
});
