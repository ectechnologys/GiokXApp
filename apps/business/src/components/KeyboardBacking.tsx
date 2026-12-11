import { useEffect, useSyncExternalStore } from 'react';
import { Platform, StyleSheet } from 'react-native';
import { useReanimatedKeyboardAnimation } from 'react-native-keyboard-controller';
import Reanimated, { useAnimatedStyle } from 'react-native-reanimated';

import { bf } from '@/lib/chatTheme';

/**
 * Fills the keyboard's area with the colour of what sits just above it,
 * moving with the keyboard. The iPhone keyboard has rounded top corners and
 * floats a little off the screen edges; with this under it those corners
 * show the bar or page the keyboard meets (as in Messages), not whatever
 * the page happens to have further down.
 *
 * Put it LAST (on top) in the root layout, and in each Modal that can show
 * the keyboard with that modal's colour (a Modal is its own window, above
 * the root one). A screen whose bar above the keyboard isn't the page cream
 * (the chat's white typing bar) says so with useKeyboardBackingColor.
 * It covers only what the keyboard covers anyway, and lets touches through.
 * iPhone only: Android's keyboard is a plain full-width panel.
 */
export function KeyboardBacking({ color }: { color?: string }) {
  const screenColor = useSyncExternalStore(subscribe, current);
  if (Platform.OS !== 'ios') return null;
  return <Backing color={color ?? screenColor} />;
}

/** While mounted, the root backing uses this colour (latest mounted wins). */
export function useKeyboardBackingColor(color: string) {
  useEffect(() => {
    const entry = { color };
    stack.push(entry);
    emit();
    return () => {
      stack.splice(stack.indexOf(entry), 1);
      emit();
    };
  }, [color]);
}

const stack: { color: string }[] = [];
const listeners = new Set<() => void>();
const current = () => stack.at(-1)?.color ?? bf.ground;
const emit = () => listeners.forEach(l => l());
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => { listeners.delete(l); };
};

function Backing({ color }: { color: string }) {
  const { height } = useReanimatedKeyboardAnimation();
  const style = useAnimatedStyle(() => ({ height: height.value < 0 ? -height.value : 0 }));
  return <Reanimated.View pointerEvents="none" style={[styles.backing, { backgroundColor: color }, style]} />;
}

const styles = StyleSheet.create({
  backing: { position: 'absolute', left: 0, right: 0, bottom: 0 },
});
