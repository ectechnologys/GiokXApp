// `expo-image` for the admin screens (metro.config.js): in dark mode a
// picture's background and border colours follow the same tables as View
// (the web remaps an <img class="bg-white"> like any other element).
import { forwardRef } from 'react';
import { Image as Real, type ImageProps } from 'expo-image';
import { remapStyle, useThemeMode } from './dark';

export * from 'expo-image';

export const Image = forwardRef<any, ImageProps>((props, ref) => {
  const mode = useThemeMode();
  if (mode === 'off' || mode === 'light') return <Real {...props} ref={ref} />;
  return <Real {...props} style={remapStyle(props.style, mode)} ref={ref} />;
});
Image.displayName = 'Image';
// Keep Image.prefetch, Image.clearMemoryCache … working.
for (const k of Object.getOwnPropertyNames(Real)) {
  if (['length', 'name', 'prototype', 'displayName', '$$typeof', 'render'].includes(k) || k in Image) continue;
  try { (Image as any)[k] = (Real as any)[k]; } catch { /* read-only */ }
}
