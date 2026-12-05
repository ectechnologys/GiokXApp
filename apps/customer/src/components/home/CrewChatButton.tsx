// Home's "Message crew" button. With an unread message from the crew it says
// "New message" and ripples (components/UnreadRipple).
import { router } from 'expo-router';
import { MessageCircle } from 'lucide-react-native';
import { Pressable, StyleSheet, Text } from 'react-native';

import { GOLD_TEXT, goldGlass } from '@/components/GoldFill';
import { UnreadRipple } from '@/components/UnreadRipple';
import { useChatUnread } from '@/lib/chatConvs';
import { useT } from '@/lib/i18n';

export function CrewChatButton({ bookingId, token }: { bookingId: string; token: string }) {
  const { t } = useT();
  const { unread, at } = useChatUnread(token, `b:${bookingId}`);
  return (
    <UnreadRipple unread={unread} at={at} radius={14} style={{ flex: 1 }}>
      <Pressable onPress={() => router.push(`/booking/${bookingId}/chat`)}
        style={({ pressed }) => [styles.btn, pressed && { opacity: 0.85 }]}
        accessibilityRole="button" accessibilityLabel={unread ? t('New message from your crew') : t('Message crew')}>
        <MessageCircle size={17} color={GOLD_TEXT} strokeWidth={2.4} />
        <Text style={styles.text}>{unread ? t('New message') : t('Message crew')}</Text>
      </Pressable>
    </UnreadRipple>
  );
}

const styles = StyleSheet.create({
  btn: { height: 46, borderRadius: 14, ...goldGlass, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  text: { color: GOLD_TEXT, fontWeight: '800', fontSize: 15, letterSpacing: 0.2 },
});
