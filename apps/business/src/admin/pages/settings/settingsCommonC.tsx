// Small layout pieces shared by the Membership, GPS Tracker, Bookings and
// Point settings sections (web SettingsPage.tsx markup in native form).
import type { LucideIcon } from 'lucide-react-native';
import { useState, type ReactNode } from 'react';
import { Text, TextInput, View, type TextInputProps } from 'react-native';
import { blue, gray } from '../../ui';
import { c } from './common';

/** The section's title + subtitle (web h1 text-xl + text-sm). */
export function PageHead({ title, sub }: { title: string; sub: string }) {
  return (
    <View style={{ marginBottom: 24 }}>
      <Text style={{ fontSize: 20, fontWeight: '700', color: gray[900] }}>{title}</Text>
      <Text style={{ fontSize: 14, color: gray[500], marginTop: 2 }}>{sub}</Text>
    </View>
  );
}

/** A block label (web: block text-sm font-medium text-gray-700 mb-1.5). */
export function FieldLabel({ children, icon: Icon, style }: { children: ReactNode; icon?: LucideIcon; style?: any }) {
  return (
    <View style={[{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 6 }, style]}>
      {Icon && <Icon size={16} color={gray[500]} strokeWidth={2} />}
      <Text style={{ fontSize: 14, fontWeight: '500', color: gray[700], flexShrink: 1 }}>{children}</Text>
    </View>
  );
}

/** Grey note under a field (text-xs text-gray-400 mt-2). */
export function Note({ children, mt = 8 }: { children: ReactNode; mt?: number }) {
  return <Text style={{ fontSize: 12, color: gray[400], marginTop: mt, lineHeight: 17 }}>{children}</Text>;
}

/** A row title + description (text-sm font-medium text-gray-800 / text-xs text-gray-500). */
export function RowText({ title, children }: { title: ReactNode; children?: ReactNode }) {
  return (
    <View style={{ flex: 1, minWidth: 0 }}>
      <Text style={{ fontSize: 14, fontWeight: '500', color: gray[800] }}>{title}</Text>
      {children != null && <Text style={{ fontSize: 12, color: gray[500], marginTop: 2, lineHeight: 17 }}>{children}</Text>}
    </View>
  );
}

/** The border-t divider block that opens below a card's switch. */
export function Sub({ children, gap = 20 }: { children: ReactNode; gap?: number }) {
  return <View style={{ marginTop: 16, paddingTop: 16, borderTopWidth: 1, borderTopColor: gray[100], gap }}>{children}</View>;
}

/** The web's uncontrolled `<input type="number" defaultValue onChange>`:
 *  keeps its own text, reports every change. Optional prefix (RM) / suffix. */
export function NumBox({ defaultValue, onChangeText, prefix, suffix, width = 192, decimal, ...rest }: Omit<TextInputProps, 'defaultValue'> & {
  defaultValue: string | number; onChangeText: (t: string) => void; prefix?: string; suffix?: string; width?: number; decimal?: boolean
}) {
  const [text, setText] = useState(String(defaultValue ?? ''));
  const [focus, setFocus] = useState(false);
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
      {prefix != null && <Text style={{ fontSize: 14, color: gray[500] }}>{prefix}</Text>}
      <TextInput value={text} keyboardType={decimal ? 'decimal-pad' : 'number-pad'} placeholderTextColor={gray[400]} {...rest}
        onChangeText={(t) => { setText(t); onChangeText(t); }}
        onFocus={() => setFocus(true)} onBlur={() => setFocus(false)}
        style={[c.input, { width, maxWidth: '100%' }, focus && { borderColor: blue }]} />
      {suffix != null && <Text style={{ fontSize: 14, color: gray[500] }}>{suffix}</Text>}
    </View>
  );
}

/** web `+e.target.value`: '' → 0, junk → NaN. */
export const num = (t: string) => +t;
