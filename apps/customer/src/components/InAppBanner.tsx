// The app's own pop-up for a notification that comes in while the app is
// open (lib/push plays its sound). Android's own pop-up stays off then, so
// the sound can't be skipped by the phone's notification cooldown. Slides in
// at the top, goes after a few seconds; tap opens what it's about, a swipe up
// puts it away.
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Animated, Easing, PanResponder, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { BrandLogo } from '@/components/BrandLogo';
import { appRoute, onBanner, type Banner } from '@/lib/push';

const SHOW_MS = 4500;
/** One banner at a time, so one timer. */
let timer: ReturnType<typeof setTimeout> | null = null;

export function InAppBanner() {
  const insets = useSafeAreaInsets();
  const [banner, setBanner] = useState<Banner | null>(null);
  const [y] = useState(() => new Animated.Value(-200));

  const hide = () => {
    if (timer) clearTimeout(timer);
    Animated.timing(y, { toValue: -200, duration: 220, easing: Easing.in(Easing.quad), useNativeDriver: true })
      .start(() => setBanner(null));
  };

  useEffect(() => {
    onBanner(b => {
      setBanner(b);
      y.setValue(-200);
      Animated.timing(y, { toValue: 0, duration: 260, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start();
      if (timer) clearTimeout(timer);
      timer = setTimeout(hide, SHOW_MS);
    });
    return () => { onBanner(null); if (timer) clearTimeout(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const [swipe] = useState(() => PanResponder.create({
    onMoveShouldSetPanResponder: (_, g) => g.dy < -6,
    onPanResponderMove: (_, g) => { if (g.dy < 0) y.setValue(g.dy); },
    onPanResponderRelease: (_, g) => {
      if (g.dy < -24) hide();
      else Animated.spring(y, { toValue: 0, useNativeDriver: true }).start();
    },
  }));

  if (!banner) return null;
  const open = () => {
    hide();
    if (banner.url.startsWith('/')) router.navigate(appRoute(banner.url) as never);
  };

  return (
    <Animated.View style={[styles.wrap, { top: insets.top + 8, transform: [{ translateY: y }] }]} {...swipe.panHandlers}>
      <Pressable onPress={open} style={styles.card} accessibilityRole="button">
        <View style={styles.icon}><BrandLogo size={36} /></View>
        <View style={{ flex: 1 }}>
          <Text style={styles.title} numberOfLines={1}>{banner.title}</Text>
          {!!banner.body && <Text style={styles.body} numberOfLines={2}>{banner.body}</Text>}
        </View>
      </Pressable>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  wrap: { position: 'absolute', left: 10, right: 10, zIndex: 1000, elevation: 12 },
  card: {
    flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: '#ffffff', borderRadius: 18,
    paddingVertical: 12, paddingHorizontal: 14,
    shadowColor: '#000', shadowOpacity: 0.18, shadowRadius: 14, shadowOffset: { width: 0, height: 4 },
  },
  icon: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center', backgroundColor: '#f3f4f6', overflow: 'hidden' },
  title: { fontSize: 15, fontWeight: '700', color: '#111827' },
  body: { fontSize: 14, color: '#4b5563', marginTop: 2 },
});
