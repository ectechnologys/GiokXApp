// Home's "Message crew" button. With an unread message from the crew: a red
// dot, the label "New message", gold rings that spread out from the button
// until the chat is read, and a quick bounce each time a new one comes in.
// Phones set to reduce motion get the dot and the label only.
import { router } from 'expo-router';
import { MessageCircle } from 'lucide-react-native';
import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, Easing, Pressable, StyleSheet, Text, View } from 'react-native';

import { GOLD_TEXT, goldGlass } from '@/components/GoldFill';
import { useChatUnread } from '@/lib/chatConvs';
import { useT } from '@/lib/i18n';

const GOLD = goldGlass.borderColor;
const RING_MS = 2000;

function useReduceMotion() {
  const [reduce, setReduce] = useState(false);
  useEffect(() => {
    void AccessibilityInfo.isReduceMotionEnabled().then(setReduce);
    const sub = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduce);
    return () => sub.remove();
  }, []);
  return reduce;
}

export function CrewChatButton({ bookingId, token }: { bookingId: string; token: string }) {
  const { t } = useT();
  const { unread, at } = useChatUnread(token, `b:${bookingId}`);
  const reduce = useReduceMotion();
  const moving = unread && !reduce;

  const [rings] = useState(() => [new Animated.Value(0), new Animated.Value(0)]);
  const [bounce] = useState(() => new Animated.Value(1));

  // Rings: two, a little apart, over and over while unread.
  useEffect(() => {
    if (!moving) { rings.forEach(r => r.setValue(0)); return; }
    const loops = rings.map((r, i) => Animated.loop(Animated.sequence([
      Animated.delay(i * 600),
      Animated.timing(r, { toValue: 1, duration: RING_MS, easing: Easing.out(Easing.quad), useNativeDriver: true }),
      Animated.timing(r, { toValue: 0, duration: 0, useNativeDriver: true }),
      Animated.delay(Math.max(0, 600 - i * 600)),
    ])));
    loops.forEach(l => l.start());
    return () => loops.forEach(l => l.stop());
  }, [moving, rings]);

  // A new message (its time changed while unread): one bounce.
  const lastAt = useRef(at);
  useEffect(() => {
    const fresh = at !== lastAt.current;
    lastAt.current = at;
    if (!fresh || !moving) return;
    Animated.sequence([
      Animated.timing(bounce, { toValue: 1.07, duration: 190, easing: Easing.out(Easing.quad), useNativeDriver: true }),
      Animated.spring(bounce, { toValue: 1, friction: 4, tension: 160, useNativeDriver: true }),
    ]).start();
  }, [at, moving, bounce]);

  return (
    <Animated.View style={[styles.wrap, { transform: [{ scale: bounce }] }]}>
      {moving && rings.map((r, i) => (
        <Animated.View key={i} pointerEvents="none" style={[styles.ring, {
          opacity: r.interpolate({ inputRange: [0, 1], outputRange: [0.8, 0] }),
          transform: [
            { scaleX: r.interpolate({ inputRange: [0, 1], outputRange: [1, 1.18] }) },
            { scaleY: r.interpolate({ inputRange: [0, 1], outputRange: [1, 1.5] }) },
          ],
        }]} />
      ))}
      <Pressable onPress={() => router.push(`/booking/${bookingId}/chat`)}
        style={({ pressed }) => [styles.btn, pressed && { opacity: 0.85 }]}
        accessibilityRole="button" accessibilityLabel={unread ? t('New message from your crew') : t('Message crew')}>
        <MessageCircle size={17} color={GOLD_TEXT} strokeWidth={2.4} />
        <Text style={styles.text}>{unread ? t('New message') : t('Message crew')}</Text>
      </Pressable>
      {unread && <View style={styles.dot} pointerEvents="none" />}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1 },
  btn: { height: 46, borderRadius: 14, ...goldGlass, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  text: { color: GOLD_TEXT, fontWeight: '800', fontSize: 15, letterSpacing: 0.2 },
  ring: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, borderRadius: 14, borderWidth: 2, borderColor: GOLD },
  dot: { position: 'absolute', top: -5, right: -5, width: 14, height: 14, borderRadius: 7, backgroundColor: '#ef4444', borderWidth: 2, borderColor: '#26262c' },
});
