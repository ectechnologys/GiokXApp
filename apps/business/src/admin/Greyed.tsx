// The web's locked look for a plan-gated block: `inert` + `opacity-45
// grayscale pointer-events-none select-none`. RN has no CSS grayscale filter
// on both platforms, so a layer with mixBlendMode 'saturation' takes the
// colour out of what is under it (isolated to this box). The layer is white
// (no saturation, like any grey): where the content is see-through it leaves
// a faint white veil at 45% instead of a grey patch. Locked content is
// hidden from screen readers and can't be touched, like `inert`.
// `locked={false}` keeps the same box (no remount) without the look.
import type { ReactNode } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

export function Greyed({ children, style, locked = true }: { children: ReactNode; style?: StyleProp<ViewStyle>; locked?: boolean }) {
  return (
    <View pointerEvents={locked ? 'none' : 'auto'}
      importantForAccessibility={locked ? 'no-hide-descendants' : 'auto'} accessibilityElementsHidden={locked}
      style={[locked && { opacity: 0.45, isolation: 'isolate' }, style]}>
      {children}
      {locked && <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: '#fff', mixBlendMode: 'saturation' }]} />}
    </View>
  );
}
