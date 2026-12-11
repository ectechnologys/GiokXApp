// Tap anywhere that isn't a text field and the keyboard closes. Wraps a whole
// screen tree (the app root, and full-screen modals, which are their own
// window). Taps on buttons still work: it only listens to raw touches, never
// takes the touch. A drag (scrolling) leaves the keyboard open, and tapping
// another field just moves focus there. Views wrapped in <KeepKeyboard> (the
// chat Send button) are exempt, so the keyboard stays up between messages.
import { useEffect, useRef, type ComponentProps, type ComponentRef, type ReactNode } from 'react';
import { Keyboard, TextInput, View, type GestureResponderEvent } from 'react-native';

type Node = { contains?: (n: unknown) => boolean } | null;

const keep = new Set<{ current: unknown }>();

/** Taps on these children never close the keyboard. */
export function KeepKeyboard({ children }: { children: ReactNode }) {
  const ref = useRef<ComponentRef<typeof View>>(null);
  useEffect(() => { keep.add(ref); return () => { keep.delete(ref); }; }, []);
  return <View ref={ref} collapsable={false}>{children}</View>;
}

export function DismissKeyboard(props: ComponentProps<typeof View>) {
  const start = useRef<{ x: number; y: number; target: unknown; focused: unknown } | null>(null);

  const onTouchStart = (e: GestureResponderEvent) => {
    const focused = TextInput.State.currentlyFocusedInput();
    start.current = focused ? { x: e.nativeEvent.pageX, y: e.nativeEvent.pageY, target: e.target, focused } : null;
    props.onTouchStart?.(e);
  };
  const onTouchEnd = (e: GestureResponderEvent) => {
    const s = start.current;
    start.current = null;
    props.onTouchEnd?.(e);
    if (!s) return;
    if (Math.abs(e.nativeEvent.pageX - s.x) > 10 || Math.abs(e.nativeEvent.pageY - s.y) > 10) return;
    const f = s.focused as Node;
    // A tap on (or inside) the field being typed in keeps the keyboard.
    if (s.target === f || f?.contains?.(s.target)) return;
    for (const k of keep) {
      const n = k.current as Node;
      if (n === s.target || n?.contains?.(s.target)) return;
    }
    // Let a tapped field take focus first; close only if focus didn't move.
    setTimeout(() => {
      if (TextInput.State.currentlyFocusedInput() === s.focused) Keyboard.dismiss();
    }, 0);
  };

  return <View {...props} onTouchStart={onTouchStart} onTouchEnd={onTouchEnd} />;
}
