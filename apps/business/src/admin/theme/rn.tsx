// `react-native` for the admin screens (metro.config.js points every
// src/admin/** import here, except this folder): everything is the real
// module, except the components below, which pass their colours through the
// dark-mode tables (./dark.tsx) while the admin's Dark mode is on — the web's
// admin-theme.css override layer. With dark mode off they render exactly as
// the originals.
import { forwardRef, useContext } from 'react';
import * as RN from 'react-native';
import { DARK_PLACEHOLDER, InTextCtx, isDarkMode, remapStyle, useThemeMode } from './dark';

export * from 'react-native';

function wrap<P extends Record<string, any>>(Comp: any, keys: string[], name: string) {
  const W = forwardRef<any, P>((props, ref) => {
    const mode = useThemeMode();
    if (mode === 'off' || mode === 'light') return <Comp {...props} ref={ref} />;
    const next: any = { ...props };
    for (const k of keys) {
      const s = (props as any)[k];
      if (s != null) next[k] = typeof s === 'function' ? (st: any) => remapStyle(s(st), mode) : remapStyle(s, mode);
    }
    return <Comp {...next} ref={ref} />;
  });
  W.displayName = name;
  return W;
}

export const View = wrap(RN.View, ['style'], 'View');
export const ScrollView = wrap(RN.ScrollView, ['style', 'contentContainerStyle'], 'ScrollView');
export const FlatList = wrap(RN.FlatList, ['style', 'contentContainerStyle', 'columnWrapperStyle', 'ListHeaderComponentStyle', 'ListFooterComponentStyle'], 'FlatList') as unknown as typeof RN.FlatList;
export const SectionList = wrap(RN.SectionList, ['style', 'contentContainerStyle'], 'SectionList') as unknown as typeof RN.SectionList;
export const Pressable = wrap(RN.Pressable, ['style'], 'Pressable');
export const TouchableOpacity = wrap(RN.TouchableOpacity, ['style'], 'TouchableOpacity');
export const TouchableHighlight = wrap(RN.TouchableHighlight, ['style'], 'TouchableHighlight');
export const SafeAreaView = wrap(RN.SafeAreaView, ['style'], 'SafeAreaView');
export const KeyboardAvoidingView = wrap(RN.KeyboardAvoidingView, ['style', 'contentContainerStyle'], 'KeyboardAvoidingView');

/** The outermost Text with no colour gets the dark page's text colour (web
 *  body color); nested ones inherit as usual. */
export const Text = forwardRef<any, RN.TextProps>((props, ref) => {
  const mode = useThemeMode();
  const inText = useContext(InTextCtx);
  if (mode === 'off' || mode === 'light') return <RN.Text {...props} ref={ref} />;
  const style = remapStyle(props.style, mode, { defaultText: !inText && isDarkMode(mode) });
  if (inText) return <RN.Text {...props} style={style} ref={ref} />;
  return <InTextCtx.Provider value><RN.Text {...props} style={style} ref={ref} /></InTextCtx.Provider>;
});
Text.displayName = 'Text';

export const TextInput = forwardRef<any, RN.TextInputProps>((props, ref) => {
  const mode = useThemeMode();
  if (!isDarkMode(mode)) return <RN.TextInput {...props} ref={ref} />;
  return <RN.TextInput {...props} ref={ref}
    style={remapStyle(props.style, mode, { defaultText: true })}
    placeholderTextColor={mode === 'chat' ? '#6b7590' : DARK_PLACEHOLDER}
    keyboardAppearance={props.keyboardAppearance ?? 'dark'} />;
});
TextInput.displayName = 'TextInput';

// Animated.View / Text / ScrollView / FlatList the same way.
const animated: Record<string, any> = {
  View: wrap(RN.Animated.View, ['style'], 'Animated.View'),
  Text: wrap(RN.Animated.Text, ['style'], 'Animated.Text'),
  ScrollView: wrap(RN.Animated.ScrollView, ['style', 'contentContainerStyle'], 'Animated.ScrollView'),
  FlatList: wrap(RN.Animated.FlatList, ['style', 'contentContainerStyle'], 'Animated.FlatList'),
};
export const Animated = new Proxy(RN.Animated, {
  get: (t, k) => (typeof k === 'string' && k in animated ? animated[k] : (t as any)[k]),
}) as typeof RN.Animated;
