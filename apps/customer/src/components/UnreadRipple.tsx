// The "unread message" look for a chat button (Home's Message crew, the Chat
// tab's Message us): a red dot, gold rings that spread out from the button
// until the chat is read, and a quick bounce each time a new message comes in.
// Phones set to reduce motion get the dot only.
import { useIsFocused } from 'expo-router';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { AccessibilityInfo, Animated, Easing, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import { goldGlass } from '@/components/GoldFill';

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

/** `at`: when the chat's last message came in — a new value while unread
 *  bounces the button. `radius`: the button's corner radius. */
export function UnreadRipple({ unread, at, radius, style, children }: {
  unread: boolean; at: string; radius: number; style?: StyleProp<ViewStyle>; children: ReactNode;
}) {
  const reduce = useReduceMotion();
  // Rings only while this screen is the one showing: looping under an open
  // chat, they kept the phone redrawing and made the chat's own moves stutter.
  const shown = useIsFocused();
  const moving = unread && !reduce;
  const ringing = moving && shown;
  const [rings] = useState(() => [new Animated.Value(0), new Animated.Value(0)]);
  const [bounce] = useState(() => new Animated.Value(1));

  // Rings: two, a little apart, over and over while unread.
  useEffect(() => {
    if (!ringing) { rings.forEach(r => r.setValue(0)); return; }
    const loops = rings.map((r, i) => Animated.loop(Animated.sequence([
      Animated.delay(i * 600),
      Animated.timing(r, { toValue: 1, duration: RING_MS, easing: Easing.out(Easing.quad), useNativeDriver: true }),
      Animated.timing(r, { toValue: 0, duration: 0, useNativeDriver: true }),
      Animated.delay(Math.max(0, 600 - i * 600)),
    ])));
    loops.forEach(l => l.start());
    return () => loops.forEach(l => l.stop());
  }, [ringing, rings]);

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
    <Animated.View style={[style, { transform: [{ scale: bounce }] }]}>
      {ringing && rings.map((r, i) => (
        <Animated.View key={i} pointerEvents="none" style={[styles.ring, {
          borderRadius: radius,
          opacity: r.interpolate({ inputRange: [0, 1], outputRange: [0.8, 0] }),
          transform: [
            { scaleX: r.interpolate({ inputRange: [0, 1], outputRange: [1, 1.18] }) },
            { scaleY: r.interpolate({ inputRange: [0, 1], outputRange: [1, 1.5] }) },
          ],
        }]} />
      ))}
      {children}
      {unread && <View style={styles.dot} pointerEvents="none" />}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  ring: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, borderWidth: 2, borderColor: GOLD },
  dot: { position: 'absolute', top: -5, right: -5, width: 14, height: 14, borderRadius: 7, backgroundColor: '#ef4444', borderWidth: 2, borderColor: '#26262c' },
});
