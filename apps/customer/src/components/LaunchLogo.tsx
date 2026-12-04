// The opening for a signed-in launch: the launch screen is plain charcoal (see
// app.config.ts, no logo there to avoid Android's doubled-logo flash), so the
// app fades the company logo in at the centre itself, holds it a moment, then
// lifts the charcoal to show Home (already drawn underneath from the saved
// data). The sign-in page has its own version that glides the logo into
// place. Once per launch; skipped when the phone asks for less motion.
import { Image } from 'expo-image';
import { useEffect, useState } from 'react';
import { AccessibilityInfo, Animated, Easing, StyleSheet } from 'react-native';

const night = '#1d1d22'; // launch screen colour (app.config.ts)
const cream = '#f5f2ea';
const W = 192, H = Math.round(192 * 50 / 164); // same size as the sign-in opening

let shown = false;

/** Mounted once the saved session has loaded; `active` = opened signed in.
 *  Opened signed out, the sign-in page shows its own opening instead, and
 *  signing in later in the run doesn't play this one. */
export function LaunchLogo({ active }: { active: boolean }) {
  const [on, setOn] = useState(() => !shown && active);
  useEffect(() => { shown = true; }, []);
  const [appear] = useState(() => new Animated.Value(0));
  const [veil] = useState(() => new Animated.Value(1));
  useEffect(() => {
    if (!on) return;
    shown = true;
    let off = false;
    AccessibilityInfo.isReduceMotionEnabled().then(reduce => {
      if (off) return;
      if (reduce) { setOn(false); return; }
      Animated.sequence([
        Animated.timing(appear, { toValue: 1, duration: 380, easing: Easing.out(Easing.cubic), useNativeDriver: true }),
        Animated.delay(380),
        Animated.timing(veil, { toValue: 0, duration: 360, easing: Easing.in(Easing.quad), useNativeDriver: true }),
      ]).start(() => { if (!off) setOn(false); });
    });
    return () => { off = true; };
  }, [on, appear, veil]);
  if (!on) return null;
  return (
    <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.veil, { opacity: veil }]}>
      <Animated.View style={{ opacity: appear, transform: [{ scale: appear.interpolate({ inputRange: [0, 1], outputRange: [0.92, 1] }) }] }}>
        <Image source={require('@/assets/tenant/wordmark.png')} style={{ width: W, height: H }} contentFit="contain" tintColor={cream} />
      </Animated.View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  veil: { backgroundColor: night, alignItems: 'center', justifyContent: 'center' },
});
