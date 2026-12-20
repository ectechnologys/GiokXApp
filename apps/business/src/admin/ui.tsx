// The web admin's look in native pieces: the glossy "cx-m" keys (plain, blue
// selected, ink Today) from admin-theme.css, and the screen-size rule the web
// uses to switch between the phone menu and the side menu.
import { LinearGradient } from 'expo-linear-gradient';
import { useEffect, useState, type ReactNode } from 'react';
import { Keyboard, Pressable, StyleSheet, Text, useWindowDimensions, type StyleProp, type ViewStyle } from 'react-native';

export type KeyTone = 'plain' | 'on' | 'ink';

const BODY: Record<KeyTone, [string, string, string]> = {
  plain: ['#fdfdfe', '#eff1f4', '#dcdee3'],
  on: ['#7ab6ff', '#2a85f6', '#1769d0'],
  ink: ['#545b68', '#1e242e', '#0d1118'],
};

/** A web "cx-m" button: the gradient body, a lit top edge and a soft cast shadow. */
export function Key({ tone = 'plain', onPress, children, style, radius = 8, label }: {
  tone?: KeyTone; onPress?: () => void; children?: ReactNode; style?: StyleProp<ViewStyle>; radius?: number; label?: string;
}) {
  const color = tone === 'plain' ? '#262c38' : '#fff';
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label}
      style={({ pressed }) => [k.wrap, { borderRadius: radius, transform: [{ scale: pressed ? 0.96 : 1 }] },
        tone === 'on' && k.shadowOn, tone === 'ink' && k.shadowInk, style]}>
      <LinearGradient colors={BODY[tone]} locations={[0, 0.52, 1]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }}
        style={[StyleSheet.absoluteFill, { borderRadius: radius }]} />
      <LinearGradient colors={['rgba(255,255,255,0.45)', 'rgba(255,255,255,0.1)', 'rgba(255,255,255,0.02)', 'rgba(255,255,255,0.08)']}
        locations={[0, 0.36, 0.37, 1]} start={{ x: 1, y: 0 }} end={{ x: 0, y: 1 }}
        style={[StyleSheet.absoluteFill, { borderRadius: radius, borderWidth: 1, borderColor: tone === 'plain' ? 'rgba(255,255,255,0.7)' : 'rgba(255,255,255,0.22)' }]} />
      {typeof children === 'string'
        ? <Text style={[k.text, { color }]} numberOfLines={1}>{children}</Text>
        : children}
    </Pressable>
  );
}

const k = StyleSheet.create({
  wrap: {
    alignItems: 'center', justifyContent: 'center', overflow: 'visible',
    shadowColor: '#60626a', shadowOpacity: 0.26, shadowRadius: 3, shadowOffset: { width: 0, height: 2 }, elevation: 2,
  },
  shadowOn: { shadowColor: '#164c9e', shadowOpacity: 0.5 },
  shadowInk: { shadowColor: '#0a0e16', shadowOpacity: 0.5 },
  text: { fontSize: 13, fontWeight: '500', paddingHorizontal: 8, paddingVertical: 6 },
});

/** The web's phone layout applies to narrow PORTRAIT screens only
 *  ('(max-width: 767px) and (orientation: portrait)'); a fold phone opened up,
 *  or any phone on its side, gets the side-menu layout. */
export function useIsMobile() {
  const { width, height } = useWindowDimensions();
  return width <= 767 && height >= width;
}

export const gray = {
  50: '#f9fafb', 100: '#f3f4f6', 200: '#e5e7eb', 300: '#d1d5db', 400: '#9ca3af',
  500: '#6b7280', 600: '#4b5563', 700: '#374151', 800: '#1f2937', 900: '#111827',
};
export const blue = '#1f80ff';

/** Height of the on-screen keyboard (0 when hidden). Android pop-up windows
 *  (Modal) don't shrink for the keyboard, so dialogs pad themselves by this. */
export function useKeyboardHeight() {
  const [h, setH] = useState(0);
  useEffect(() => {
    const show = Keyboard.addListener('keyboardDidShow', (e: any) => setH(e?.endCoordinates?.height ?? 0));
    const hide = Keyboard.addListener('keyboardDidHide', () => setH(0));
    return () => { show.remove(); hide.remove(); };
  }, []);
  return h;
}
