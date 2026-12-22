// The opening, as in the customer app (apps/customer LaunchLogo): the launch
// screen is plain charcoal (app.config.ts, no logo there to avoid Android's
// doubled-logo flash), so the app zooms the GiokX mark in at the centre itself
// (shrinking into place from large), holds it a moment, then lifts the
// charcoal to show the app, already drawn underneath. Once per launch;
// skipped when the phone asks for less motion.
import { useEffect, useState } from 'react';
import { AccessibilityInfo, Animated, Easing, Image, StyleSheet } from 'react-native';

const night = '#1d1d22'; // launch screen colour (app.config.ts)
const H = 84;
const W = Math.round(H * 248 / 288); // launch-mark.png is 248 x 288

const ZOOM_FROM = 1.8;
const ZOOM_EASE = Easing.bezier(0.22, 1, 0.36, 1);

let shown = false;

export function LaunchLogo() {
  const [on, setOn] = useState(() => !shown);
  const [appear] = useState(() => new Animated.Value(0));
  const [veil] = useState(() => new Animated.Value(1));
  // Start only once the mark is drawn: begun earlier, the zoom ran out while
  // the picture was still loading and the mark just appeared at full size.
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
    AccessibilityInfo.isReduceMotionEnabled().then((reduce) => {
      if (off) return;
      if (reduce) { setOn(false); return; }
      Animated.sequence([
        Animated.timing(appear, { toValue: 1, duration: 600, easing: ZOOM_EASE, useNativeDriver: true }),
        Animated.delay(380),
        Animated.timing(veil, { toValue: 0, duration: 360, easing: Easing.in(Easing.quad), useNativeDriver: true }),
      ]).start(() => { if (!off) setOn(false); });
    });
    return () => { off = true; };
  }, [on, drawn, appear, veil]);
  if (!on) return null;
  return (
    <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.veil, { opacity: veil }]}>
      <Animated.View style={{ opacity: appear, transform: [{ scale: appear.interpolate({ inputRange: [0, 1], outputRange: [ZOOM_FROM, 1] }) }] }}>
        <Image source={require('../../assets/images/launch-mark.png')} style={{ width: W, height: H }} resizeMode="contain"
          onLoad={() => requestAnimationFrame(() => setDrawn(true))} />
      </Animated.View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  veil: { backgroundColor: night, alignItems: 'center', justifyContent: 'center', zIndex: 1000, elevation: 1000 },
});
