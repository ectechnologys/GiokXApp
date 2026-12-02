// The sign-in screen's "Do we clean in your area?" button: a dark pill with a
// fine gold outline, a pin with a small orbiting dot, and a soft shine gliding
// through the gold headline. Runs on the UI thread (Reanimated); still when
// the phone asks for less motion.
import { ChevronRight, MapPin } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, {
  Easing, useAnimatedStyle, useReducedMotion, useSharedValue, withDelay, withRepeat, withSequence, withTiming,
  type SharedValue,
} from 'react-native-reanimated';

const gold = '#c3a46f';
const H = 64; // the button's height
const TITLE_SIZE = 16;
const SHINE_W = 70;
const SHINE = [{ w: 70, opacity: 0.35 }, { w: 42, opacity: 0.55 }, { w: 18, opacity: 0.9 }];

export function CoverageButton({ title, sub, onPress, label }: { title: string; sub: string; onPress: () => void; label: string }) {
  const reduce = useReducedMotion();
  const [titleW, setTitleW] = useState(0);
  const orbit = useSharedValue(0);
  const shine = useSharedValue(0);

  useEffect(() => {
    if (reduce) return;
    orbit.value = withRepeat(withTiming(1, { duration: 2600, easing: Easing.linear }), -1);
    shine.value = withRepeat(withSequence(
      withTiming(1, { duration: 1900, easing: Easing.inOut(Easing.quad) }),
      withDelay(1300, withTiming(0, { duration: 0 })),
    ), -1);
  }, [reduce, orbit, shine]);

  const orbitStyle = useAnimatedStyle(() => ({ transform: [{ rotate: `${orbit.value * 360}deg` }] }));

  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label}
      style={({ pressed }) => [styles.pill, pressed && { opacity: 0.88 }]}>
      <View style={styles.icon}>
        <Animated.View pointerEvents="none" style={[styles.orbit, orbitStyle]}>
          <View style={styles.dot} />
        </Animated.View>
        <MapPin size={20} color={gold} strokeWidth={2.2} />
      </View>

      <View style={{ flex: 1, minWidth: 0 }}>
        <View style={{ alignSelf: 'flex-start' }}>
          <Text style={styles.title} numberOfLines={1}
            onLayout={e => setTitleW(Math.ceil(e.nativeEvent.layout.width))}>{title}</Text>
          {titleW > 0 && !reduce && SHINE.map(l => <ShineLayer key={l.w} text={title} width={titleW} shine={shine} {...l} />)}
        </View>
        <Text style={styles.sub} numberOfLines={1}>{sub}</Text>
      </View>
      <ChevronRight size={20} color={gold} strokeWidth={2.4} />
    </Pressable>
  );
}

/** One layer of the headline's shine: a window sliding over the title that
 *  shows a cream copy of the letters (slid the other way so they line up).
 *  Three layers, wide and faint to narrow and bright, make a soft band. */
function ShineLayer({ text, width, shine, w, opacity }: { text: string; width: number; shine: SharedValue<number>; w: number; opacity: number }) {
  const win = useAnimatedStyle(() => {
    const x = -SHINE_W + shine.value * (width + SHINE_W) + (SHINE_W - w) / 2;
    return { transform: [{ translateX: x }] };
  });
  const copy = useAnimatedStyle(() => {
    const x = -SHINE_W + shine.value * (width + SHINE_W) + (SHINE_W - w) / 2;
    return { transform: [{ translateX: -x }] };
  });
  return (
    <Animated.View pointerEvents="none" style={[styles.shineWin, { width: w, opacity }, win]}>
      <Animated.Text numberOfLines={1} style={[styles.title, styles.shineText, { width }, copy]}>{text}</Animated.Text>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  pill: { flexDirection: 'row', alignItems: 'center', gap: 12, height: H, paddingLeft: 10, paddingRight: 18, borderRadius: H / 2, backgroundColor: '#26252b', borderWidth: 1.5, borderColor: 'rgba(195,164,111,0.45)' },
  icon: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(195,164,111,0.14)', borderWidth: 1, borderColor: 'rgba(195,164,111,0.5)' },
  orbit: { position: 'absolute', top: -5, left: -5, right: -5, bottom: -5 },
  dot: { position: 'absolute', top: -1, left: '50%', marginLeft: -3.5, width: 7, height: 7, borderRadius: 4, backgroundColor: '#f3dca8' },
  title: { color: gold, fontSize: TITLE_SIZE, fontWeight: '700' },
  shineWin: { position: 'absolute', top: 0, bottom: 0, left: 0, overflow: 'hidden' },
  shineText: { position: 'absolute', left: 0, top: 0, color: '#fff3d6' },
  sub: { color: 'rgba(245,242,234,0.65)', fontSize: 12.5, marginTop: 2 },
});
