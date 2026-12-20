// `expo-linear-gradient` for the admin screens (metro.config.js): in dark
// mode the gradient's colours go through the background table, and the
// settings switch (web .cx-sw) gets its own dark track and knob.
import { forwardRef } from 'react';
import { LinearGradient as Real, type LinearGradientProps } from 'expo-linear-gradient';
import { isDarkMode, tablesFor, useThemeMode } from './dark';

export * from 'expo-linear-gradient';

const SWITCH: Record<string, string[]> = {
  // .cx-sw (off track), .cx-sw.cx-sw-on, .cx-sw .switch-knob
  '#c3c5ca|#dfe0e3': ['#0d0f13', '#22252c'],
  '#1769d0|#3a92ff': ['#2f90ff', '#1668d2'],
  '#fff|#eceef1|#d7d9df': ['#e9ecf1', '#cdd2da', '#aab1bd'],
};

export const LinearGradient = forwardRef<any, LinearGradientProps>((props, ref) => {
  const mode = useThemeMode();
  if (!isDarkMode(mode)) return <Real {...props} ref={ref} />;
  const { bg } = tablesFor(mode);
  const list = props.colors as unknown as string[];
  const key = list.map(c => String(c).toLowerCase()).join('|');
  const colors = (SWITCH[key] ?? list.map(c => bg(c) as string)) as unknown as LinearGradientProps['colors'];
  return <Real {...props} colors={colors} ref={ref} />;
});
LinearGradient.displayName = 'LinearGradient';
