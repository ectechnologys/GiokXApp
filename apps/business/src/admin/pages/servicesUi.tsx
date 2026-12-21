// The web admin's components/ui pieces the Services and Add-ons pages use
// (Button, Badge, Toggle, Spinner, Modal, EmptyState, PageHeader), plus
// FieldLangToggle and PlanGate / usePlan, in native form with the web's
// colours, sizes and radii.
import { LinearGradient } from 'expo-linear-gradient';
import { Lock, X, type LucideIcon } from 'lucide-react-native';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  ActivityIndicator, Animated, KeyboardAvoidingView, Modal as RNModal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput,
  View, useWindowDimensions, type StyleProp, type TextInputProps, type TextStyle, type ViewStyle,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Greyed } from '../Greyed';
import { useMenu } from '../Shell';
import { blue, gray, useKeyboardHeight } from '../ui';
import { useTenant } from '../web/data';
import { effectiveTier, FEATURE_TIER, planAllows, tierAllows, tierLabel, type Feature, type Tier } from '../web/plans';

// ─── BUTTON ─────────────────────────────────────────────────────────────────

export function Button({ variant = 'secondary', size = 'md', loading, disabled, onPress, children, style }: {
  variant?: 'primary' | 'secondary' | 'danger' | 'ghost'; size?: 'sm' | 'md' | 'lg'; loading?: boolean; disabled?: boolean
  onPress?: () => void; children: ReactNode; style?: StyleProp<ViewStyle>
}) {
  const bg = { primary: blue, secondary: gray[100], danger: '#fee2e2', ghost: 'transparent' }[variant];
  const color = { primary: '#fff', secondary: gray[700], danger: '#b91c1c', ghost: gray[600] }[variant];
  const pad = { sm: { paddingHorizontal: 12, paddingVertical: 6 }, md: { paddingHorizontal: 16, paddingVertical: 8 }, lg: { paddingHorizontal: 20, paddingVertical: 10 } }[size];
  const off = disabled || loading;
  return (
    <Pressable onPress={onPress} disabled={off} accessibilityRole="button"
      style={({ pressed }) => [u.btn, pad, { backgroundColor: bg }, off && { opacity: 0.5 }, pressed && { transform: [{ scale: 0.98 }] }, style]}>
      {loading && <ActivityIndicator size="small" color={variant === 'primary' ? '#fff' : blue} style={{ transform: [{ scale: 0.7 }] }} />}
      {typeof children === 'string'
        ? <Text style={{ fontSize: size === 'sm' ? 12 : 14, fontWeight: size === 'lg' ? '600' : '500', color }} numberOfLines={1}>{children}</Text>
        : children}
    </Pressable>
  );
}

// ─── BADGE ──────────────────────────────────────────────────────────────────

export function Badge({ children, variant = 'gray' }: { children: ReactNode; variant?: 'green' | 'blue' | 'yellow' | 'red' | 'gray' | 'orange' | 'rose' }) {
  const c = {
    green: ['#dcfce7', '#166534'], blue: ['#dbeafe', '#1e40af'], yellow: ['#fef9c3', '#854d0e'], red: ['#fee2e2', '#991b1b'],
    gray: [gray[100], gray[700]], orange: ['#ffedd5', '#9a3412'], rose: ['#fff1f2', '#b91c1c'],
  }[variant];
  return <Text style={[u.badge, { backgroundColor: c[0], color: c[1] }]}>{children}</Text>;
}

// ─── TOGGLE ─────────────────────────────────────────────────────────────────
// md: 44×24 track, 20px thumb; sm: 36×20 track, 16px thumb (web's cx-sw look).

export function Toggle({ on, onChange, size = 'md' }: { on: boolean; onChange?: (v: boolean) => void; size?: 'sm' | 'md' }) {
  const w = size === 'sm' ? 36 : 44, h = size === 'sm' ? 20 : 24, t = size === 'sm' ? 16 : 20;
  const travel = size === 'sm' ? 18 : 22;
  const x = useRef(new Animated.Value(on ? travel : 2)).current;
  // No spring on mount: the knob already starts where it belongs (a spring per
  // switch made a page of cards slow to open).
  const target = useRef(on ? travel : 2);
  useEffect(() => {
    const to = on ? travel : 2;
    if (target.current === to) return;
    target.current = to;
    Animated.spring(x, { toValue: to, useNativeDriver: true, speed: 20, bounciness: 6 }).start();
  }, [on, travel, x]);
  return (
    <Pressable onPress={() => onChange?.(!on)} accessibilityRole="switch" accessibilityState={{ checked: on }} hitSlop={6}
      style={{ width: w, height: h, borderRadius: h / 2, flexShrink: 0 }}>
      <LinearGradient colors={on ? ['#1769d0', '#3a92ff'] : ['#c3c5ca', '#dfe0e3']} style={[StyleSheet.absoluteFill, { borderRadius: h / 2 }]} />
      <Animated.View style={[u.knob, { width: t, height: t, borderRadius: t / 2, transform: [{ translateX: x }] }]}>
        <LinearGradient colors={['#fff', '#eceef1', '#d7d9df']} locations={[0, 0.52, 1]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }}
          style={[StyleSheet.absoluteFill, { borderRadius: t / 2 }]} />
      </Animated.View>
    </Pressable>
  );
}

// ─── SPINNER ────────────────────────────────────────────────────────────────

export function Spinner({ size = 20 }: { size?: number }) {
  return <ActivityIndicator size={size > 24 ? 'large' : 'small'} color={blue} />;
}

// ─── NUMBER INPUT ───────────────────────────────────────────────────────────
// The web's <input type="number"> held the half-typed text ("12.") itself; a
// TextInput needs it kept here, while the form still gets the number.
// Like type=number, text that isn't a number reads as '' → 0 (never NaN); a
// comma decimal keypad's "12,5" reads as 12.5.

export function numFromText(v: string): number {
  const n = Number(v.trim().replace(',', '.'));
  return Number.isFinite(n) ? n : 0;
}

export function useNumText(value: number, onNumber: (n: number) => void) {
  const [text, setText] = useState(String(value));
  useEffect(() => { if (numFromText(text) !== value) setText(String(value)); }, [value]); // eslint-disable-line react-hooks/exhaustive-deps
  return {
    value: text,
    onChangeText: (v: string) => { setText(v); onNumber(numFromText(v)); },
    // Leaving the box tidies text that read as 0 (e.g. "abc", "-") to what was saved.
    onBlur: () => { const t = text.trim().replace(',', '.'); if (t && !Number.isFinite(Number(t))) setText(String(numFromText(text))); },
  };
}

export function NumInput({ value, onNumber, style, ...rest }: Omit<TextInputProps, 'value'> & { value: number; onNumber: (n: number) => void; style?: StyleProp<TextStyle> }) {
  const p = useNumText(value, onNumber);
  return <TextInput keyboardType="decimal-pad" placeholderTextColor={gray[400]} {...rest} value={p.value} onChangeText={p.onChangeText}
    onBlur={e => { p.onBlur(); rest.onBlur?.(e); }} style={style} />;
}

// Web description <textarea rows={2} resize-none>: text-sm (20px lines) ×2
// + py-2 + border → a fixed 58px box that scrolls inside.
export const DESC_2_ROWS: TextStyle = { minHeight: 58, height: 58, paddingVertical: 8 };

// ─── MODAL ──────────────────────────────────────────────────────────────────

export function Modal({ title, icon: Icon, onClose, children, footer, wide }: {
  title: string; icon?: LucideIcon; onClose: () => void; children: ReactNode; footer?: ReactNode; wide?: boolean
}) {
  const insets = useSafeAreaInsets();
  const kb = useKeyboardHeight();
  // Web: max-h-[90vh] (90% of the room the dim layer leaves); px-4 md:px-6 (24 from 768 wide).
  const win = useWindowDimensions();
  const px = win.width >= 768 ? 24 : 16;
  return (
    <RNModal transparent animationType="fade" visible onRequestClose={onClose}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1, paddingBottom: Platform.OS === 'android' ? kb : 0 }}>
        <View style={[u.dim, { paddingTop: insets.top + 16, paddingBottom: insets.bottom + 16 }]}>
          <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel="Close" />
          <View style={[u.box, { maxWidth: wide ? 672 : 512, maxHeight: '90%' }]}>
            <View style={[u.head, { paddingHorizontal: px }]}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1, minWidth: 0 }}>
                {Icon && <View style={u.headIcon}><Icon size={16} color="#2563eb" strokeWidth={2} /></View>}
                <Text style={u.title} numberOfLines={1}>{title}</Text>
              </View>
              <Pressable onPress={onClose} hitSlop={10} accessibilityLabel="Close" style={{ padding: 4 }}><X size={20} color={gray[400]} /></Pressable>
            </View>
            <ScrollView style={{ flexShrink: 1 }} contentContainerStyle={{ paddingHorizontal: px, paddingVertical: 20 }} keyboardShouldPersistTaps="handled">
              {children}
            </ScrollView>
            {footer && <View style={[u.foot, { paddingHorizontal: px }]}>{footer}</View>}
          </View>
        </View>
      </KeyboardAvoidingView>
    </RNModal>
  );
}

// ─── EMPTY STATE ────────────────────────────────────────────────────────────

export function EmptyState({ icon: Icon, title, subtitle, action }: { icon: LucideIcon; title: string; subtitle?: string; action?: ReactNode }) {
  return (
    <View style={{ alignItems: 'center', justifyContent: 'center', paddingVertical: 64 }}>
      <View style={{ marginBottom: 16 }}><Icon size={48} color={gray[400]} strokeWidth={1.5} /></View>
      <Text style={{ fontSize: 16, fontWeight: '600', color: gray[800], marginBottom: 4, textAlign: 'center' }}>{title}</Text>
      {!!subtitle && <Text style={{ fontSize: 14, color: gray[500], marginBottom: 16, textAlign: 'center' }}>{subtitle}</Text>}
      {action}
    </View>
  );
}

// ─── PAGE HEADER ────────────────────────────────────────────────────────────
// On a phone the menu logo sits at the left and opens the menu (web: MobileMenuLogo).

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: string; actions?: ReactNode }) {
  const menu = useMenu();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 24, gap: 12 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1, minWidth: 0 }}>
        {menu.isMobile && (
          <Pressable onPress={menu.openMenu} accessibilityLabel="Open menu" style={{ justifyContent: 'center' }}>
            {menu.renderLogo(42)}
          </Pressable>
        )}
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={{ fontSize: 20, fontWeight: '700', color: gray[900] }}>{title}</Text>
          {!!subtitle && <Text style={{ fontSize: 14, color: gray[500], marginTop: 2 }}>{subtitle}</Text>}
        </View>
      </View>
      {!!actions && <View style={{ flexDirection: 'row', gap: 8, flexShrink: 0 }}>{actions}</View>}
    </View>
  );
}

// ─── FIELD LANG TOGGLE (components/FieldLangToggle) ─────────────────────────

export type FieldLang = 'en' | 'zh';

export function FieldLangToggle({ lang, onChange, filled, what = 'name and description' }: {
  lang: FieldLang; onChange: (l: FieldLang) => void; filled?: boolean; what?: string
}) {
  const btn = (l: FieldLang, label: string) => (
    <Pressable onPress={() => onChange(l)} accessibilityState={{ selected: lang === l }}
      style={[u.langBtn, lang === l && { backgroundColor: gray[900] }]}>
      <Text style={{ fontSize: 12, fontWeight: '600', color: lang === l ? '#fff' : gray[500] }}>{label}</Text>
      {l === 'zh' && filled && lang !== 'zh' && <View style={u.langDot} />}
    </Pressable>
  );
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
      <Text style={{ flex: 1, fontSize: 12, color: gray[500], lineHeight: 16 }}>
        {lang === 'zh'
          ? 'Chinese text: customers see it when they switch to 中文. Leave blank to show the English.'
          : `Switch to 中文 to type the Chinese ${what}.`}
      </Text>
      <View style={u.langWrap}>
        {btn('en', 'EN')}
        {btn('zh', '中文')}
      </View>
    </View>
  );
}

// ─── PLAN GATE (components/PlanGate) ────────────────────────────────────────

/** The tenant's tier and a feature check. Unknown tenant row → Max (open),
 *  matching the server, which fails open too. */
export function usePlan(tenantId: string | null | undefined) {
  const { data: tenant } = useTenant(tenantId ?? '');
  const tier: Tier = effectiveTier(tenant);
  return {
    tier,
    allows: (f: Feature) => (tenant ? planAllows(tenant, f) : tierAllows('max', f)),
  };
}

export function PlanGate({ tenantId, feature, children }: { tenantId: string | null | undefined; feature: Feature; children: ReactNode }) {
  const { allows } = usePlan(tenantId);
  if (allows(feature)) return <>{children}</>;
  const need = tierLabel(FEATURE_TIER[feature]);
  return (
    <View>
      <Greyed>{children}</Greyed>
      <View style={u.gate} accessibilityLabel={`Available on the ${need} plan. Contact us to upgrade.`}>
        <Lock size={12} color="#4338ca" strokeWidth={2.5} />
        <Text style={{ fontSize: 11, fontWeight: '600', color: '#4338ca' }}>{need} plan</Text>
      </View>
    </View>
  );
}

export const u = StyleSheet.create({
  btn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, borderRadius: 8 },
  badge: { fontSize: 12, fontWeight: '500', paddingHorizontal: 10, paddingVertical: 2, borderRadius: 999, overflow: 'hidden' },
  knob: { position: 'absolute', top: 2, left: 0, backgroundColor: '#fff', shadowColor: '#3c4150', shadowOpacity: 0.45, shadowRadius: 1.5, shadowOffset: { width: 0, height: 1 }, elevation: 2 },
  dim: { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', paddingHorizontal: 16, alignItems: 'center', justifyContent: 'center' },
  box: { width: '100%', maxHeight: '100%', backgroundColor: '#fff', borderRadius: 16, overflow: 'hidden', elevation: 12, shadowColor: '#000', shadowOpacity: 0.25, shadowRadius: 24, shadowOffset: { width: 0, height: 12 } },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, paddingTop: 20 },
  headIcon: { width: 28, height: 28, borderRadius: 8, backgroundColor: '#eff6ff', alignItems: 'center', justifyContent: 'center' },
  title: { flexShrink: 1, fontSize: 16, fontWeight: '700', color: gray[900] },
  foot: { flexDirection: 'row', justifyContent: 'flex-end', gap: 8, paddingHorizontal: 16, paddingVertical: 16, borderTopWidth: 1, borderTopColor: gray[100] },
  langWrap: { flexDirection: 'row', alignItems: 'center', gap: 2, flexShrink: 0, borderWidth: 1, borderColor: gray[200], backgroundColor: '#fff', borderRadius: 999, padding: 2 },
  langBtn: { paddingHorizontal: 12, paddingVertical: 4, borderRadius: 999 },
  langDot: { position: 'absolute', top: -2, right: -2, width: 8, height: 8, borderRadius: 4, backgroundColor: '#3b82f6' },
  gate: { position: 'absolute', top: 8, right: 8, flexDirection: 'row', alignItems: 'center', gap: 6, borderRadius: 999, backgroundColor: '#eef2ff', borderWidth: 1, borderColor: '#c7d2fe', paddingHorizontal: 10, paddingVertical: 4 },
});
