// The opening for a signed-in launch: the launch screen is plain charcoal (see
// app.config.ts, no logo there to avoid Android's doubled-logo flash), so the
// app zooms the company logo in at the centre itself (shrinking into place from large), holds it a moment, then
// lifts the charcoal to show Home (already drawn underneath from the saved
// data). The sign-in page has its own version that glides the logo into
// place. Once per launch; skipped when the phone asks for less motion.
import { Image } from 'expo-image';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { AccessibilityInfo, Animated, Easing, StyleSheet } from 'react-native';

const night = '#1d1d22'; // launch screen colour (app.config.ts)
const cream = '#f5f2ea';
const W = 192, H = Math.round(192 * 50 / 164); // same size as the sign-in opening

// "Zoom in": the logo shrinks into place from large as it fades in (2026-12-17).
export const ZOOM_FROM = 1.8;
export const ZOOM_EASE = Easing.bezier(0.22, 1, 0.36, 1);

let shown = false;

// Over when the logo has lifted (or never played): popups wait for it, as a
// separate window would cover the logo (2026-12-17).
let over = false;
const overSubs = new Set<() => void>();
const setOver = () => { if (over) return; over = true; overSubs.forEach(f => f()); };
export const useLaunchOver = () => useSyncExternalStore(f => { overSubs.add(f); return () => { overSubs.delete(f); }; }, () => over);

/** Mounted once the saved session has loaded; `active` = opened signed in.
 *  Opened signed out, the sign-in page shows its own opening instead, and
 *  signing in later in the run doesn't play this one. */
export function LaunchLogo({ active }: { active: boolean }) {
  const [on, setOn] = useState(() => !shown && active);
  useEffect(() => { shown = true; if (!on) setOver(); }, [on]);
  const [appear] = useState(() => new Animated.Value(0));
  const [veil] = useState(() => new Animated.Value(1));
  // Start only once the logo is drawn: begun earlier, the zoom ran out while
  // the picture was still loading and the logo just appeared at full size.
  const [drawn, setDrawn] = useState(false);
  useEffect(() => {
    if (!on || drawn) return;
    const t = setTimeout(() => setDrawn(true), 1200);
    return () => clearTimeout(t);
  }, [on, drawn]);
  useEffect(() => {
    if (!on || !drawn) return;
    shown = true;
    let off = false;
    AccessibilityInfo.isReduceMotionEnabled().then(reduce => {
      if (off) return;
      if (reduce) { setOn(false); setOver(); return; }
      Animated.sequence([
        Animated.timing(appear, { toValue: 1, duration: 600, easing: ZOOM_EASE, useNativeDriver: true }),
        Animated.delay(380),
        Animated.timing(veil, { toValue: 0, duration: 360, easing: Easing.in(Easing.quad), useNativeDriver: true }),
      ]).start(() => { setOver(); if (!off) setOn(false); });
    });
    return () => { off = true; };
  }, [on, drawn, appear, veil]);
  if (!on) return null;
  return (
    <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.veil, { opacity: veil }]}>
      <Animated.View style={{ opacity: appear, transform: [{ scale: appear.interpolate({ inputRange: [0, 1], outputRange: [ZOOM_FROM, 1] }) }] }}>
        <Image source={require('@/assets/tenant/wordmark.png')} style={{ width: W, height: H }} contentFit="contain" tintColor={cream}
          onDisplay={() => requestAnimationFrame(() => setDrawn(true))} />
      </Animated.View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  veil: { backgroundColor: night, alignItems: 'center', justifyContent: 'center' },
});
