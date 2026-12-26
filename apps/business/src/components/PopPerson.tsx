// One person on the "Ready for pick-up" / "Your driver has arrived" pop-ups:
// their name (the staff nick name), the car plate for a driver, and Call /
// Chat. Either button counts as seeing the alert (onLeave stops it and closes
// the pop-up) before it opens the phone's dialler or the private team chat.
import { Car, MessageCircle, Phone, User } from 'lucide-react-native';
import { router } from 'expo-router';
import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';

import type { Person } from '@/lib/api';
import { useT } from '@/lib/i18n';
import { dmKey } from '@/lib/teamChat';
import { c } from '@/lib/theme';

export function PopPerson({ person, meId, driver, color, onLeave }: {
  person: Person;
  meId?: string;
  driver?: boolean;
  color: string;
  onLeave: () => void;
}) {
  const { t } = useT();
  const phone = person.phone?.replace(/[^\d+]/g, '') ?? '';
  const canChat = !!meId && !!person.id && person.id.toLowerCase() !== meId.toLowerCase();
  const Icon = driver ? Car : User;
  return (
    <View style={s.wrap}>
      <View style={s.top}>
        <Icon size={15} color={c.ink} />
        <Text style={s.name} numberOfLines={1}>{person.name}</Text>
        {driver && !!person.plate && <Text style={s.plate}>{person.plate}</Text>}
      </View>
      {(!!phone || canChat) && (
        <View style={s.btns}>
          {!!phone && (
            <Pressable
              onPress={() => { onLeave(); void Linking.openURL(`tel:${phone}`); }}
              style={({ pressed }) => [s.btn, { borderColor: color }, pressed && { opacity: 0.7 }]}
              accessibilityLabel={`${t('pop.call')} ${person.name}`}
            >
              <Phone size={15} color={color} /><Text style={[s.btnText, { color }]}>{t('pop.call')}</Text>
            </Pressable>
          )}
          {canChat && (
            <Pressable
              onPress={() => { onLeave(); router.push({ pathname: '/chat/team', params: { key: dmKey(meId!, person.id!), title: person.name } }); }}
              style={({ pressed }) => [s.btn, { borderColor: color }, pressed && { opacity: 0.7 }]}
              accessibilityLabel={`${t('pop.chat')} ${person.name}`}
            >
              <MessageCircle size={15} color={color} /><Text style={[s.btnText, { color }]}>{t('pop.chat')}</Text>
            </Pressable>
          )}
        </View>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  wrap: { gap: 8 },
  top: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  name: { flexShrink: 1, fontSize: 15, fontWeight: '600', color: c.ink },
  plate: { fontSize: 12, fontWeight: '700', color: c.ink, letterSpacing: 0.5, borderWidth: 1, borderColor: c.border, borderRadius: 6, paddingHorizontal: 6, paddingVertical: 1, overflow: 'hidden' },
  btns: { flexDirection: 'row', gap: 8 },
  btn: { flex: 1, flexDirection: 'row', gap: 6, height: 38, borderWidth: 1, borderRadius: 99, alignItems: 'center', justifyContent: 'center' },
  btnText: { fontSize: 14, fontWeight: '600' },
});
