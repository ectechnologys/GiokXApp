// The web admin's small UI pieces the Billing page uses (components/ui:
// Button, Badge, statusBadgeVariant, Spinner, Modal), with the same colours,
// sizes and radii, plus the web's PlanGate (components/PlanGate.tsx).
import { Lock, X, type LucideIcon } from 'lucide-react-native';
import type { ReactNode } from 'react';
import {
  ActivityIndicator, KeyboardAvoidingView, Modal as RNModal, Platform, Pressable, ScrollView, StyleSheet, Text, View,
  useWindowDimensions, type StyleProp, type ViewStyle,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Greyed } from '../../Greyed';
import { blue, gray, useKeyboardHeight } from '../../ui';
import { useTenant } from '../../web/data';
import { effectiveTier, FEATURE_TIER, planAllows, tierAllows, tierLabel, type Feature, type Tier } from '../../web/plans';

// ─── BUTTON ───────────────────────────────────────────────────────────────────

type Variant = 'primary' | 'secondary' | 'danger' | 'ghost';
const BTN: Record<Variant, { bg: string; fg: string }> = {
  primary: { bg: blue, fg: '#fff' },
  secondary: { bg: gray[100], fg: gray[700] },
  danger: { bg: '#fee2e2', fg: '#b91c1c' },
  ghost: { bg: 'transparent', fg: gray[600] },
};

export function Button({ variant = 'secondary', size = 'md', loading, disabled, onPress, icon: Icon, children, style }: {
  variant?: Variant; size?: 'sm' | 'md'; loading?: boolean; disabled?: boolean; onPress?: () => void
  icon?: LucideIcon; children?: ReactNode; style?: StyleProp<ViewStyle>
}) {
  const c = BTN[variant];
  const sm = size === 'sm';
  const off = disabled || loading;
  return (
    <Pressable onPress={onPress} disabled={off} accessibilityRole="button"
      style={({ pressed }) => [k.btn, { backgroundColor: pressed && variant === 'ghost' ? gray[100] : c.bg, paddingHorizontal: sm ? 12 : 16, paddingVertical: sm ? 6 : 8 },
        pressed && variant !== 'ghost' && { transform: [{ scale: 0.98 }] }, off && { opacity: 0.5 }, style]}>
      {loading && <ActivityIndicator size="small" color={variant === 'primary' ? '#fff' : blue} style={{ transform: [{ scale: 0.7 }] }} />}
      {Icon && <Icon size={sm ? 14 : 16} color={c.fg} strokeWidth={2} />}
      {typeof children === 'string'
        ? <Text style={{ fontSize: sm ? 12 : 14, fontWeight: '500', color: c.fg }} numberOfLines={1}>{children}</Text>
        : children}
    </Pressable>
  );
}

// ─── BADGE ────────────────────────────────────────────────────────────────────

export type BadgeVariant = 'green' | 'blue' | 'yellow' | 'red' | 'gray' | 'orange';
const BADGE: Record<BadgeVariant, { bg: string; fg: string }> = {
  green: { bg: '#dcfce7', fg: '#166534' },
  blue: { bg: '#dbeafe', fg: '#1e40af' },
  yellow: { bg: '#fef9c3', fg: '#854d0e' },
  red: { bg: '#fee2e2', fg: '#991b1b' },
  gray: { bg: gray[100], fg: gray[700] },
  orange: { bg: '#ffedd5', fg: '#9a3412' },
};

export function Badge({ children, variant = 'gray', bg, fg }: { children: ReactNode; variant?: BadgeVariant; bg?: string; fg?: string }) {
  const c = BADGE[variant];
  return (
    <View style={[k.badge, { backgroundColor: bg ?? c.bg }]}>
      <Text style={{ fontSize: 12, fontWeight: '500', color: fg ?? c.fg }} numberOfLines={1}>{children}</Text>
    </View>
  );
}

export function statusBadgeVariant(status: string): BadgeVariant {
  const map: Record<string, BadgeVariant> = {
    active: 'green', confirmed: 'blue', completed: 'green',
    paid: 'green', sent: 'blue', pending: 'yellow', unpaid: 'yellow',
    partial: 'orange', draft: 'gray', cancelled: 'red', suspended: 'red',
    inactive: 'gray', hidden: 'gray', visible: 'blue',
  };
  return map[status?.toLowerCase()] ?? 'gray';
}

export function Spinner() {
  return <View style={{ alignItems: 'center', paddingVertical: 64 }}><ActivityIndicator size="large" color={blue} /></View>;
}

// ─── MODAL ────────────────────────────────────────────────────────────────────

/** The web's Modal: a white card with an icon + title, × close, a scrolling
 *  body and a footer row of buttons. `wide` is the web's max-w-2xl. */
export function Modal({ title, icon: Icon, onClose, children, footer, wide }: {
  title: string; icon?: LucideIcon; onClose: () => void; children: ReactNode; footer?: ReactNode; wide?: boolean
}) {
  const insets = useSafeAreaInsets();
  const kb = useKeyboardHeight();
  // Web: max-h-[90vh]; px-4 md:px-6 (24 from 768 wide).
  const px = useWindowDimensions().width >= 768 ? 24 : 16;
  return (
    <RNModal transparent animationType="fade" visible statusBarTranslucent navigationBarTranslucent onRequestClose={onClose}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1, paddingBottom: Platform.OS === 'android' ? kb : 0 }}>
        <View style={[k.dim, { paddingTop: insets.top + 16, paddingBottom: (kb ? 0 : insets.bottom) + 16 }]}>
          <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel="Close" />
          <View style={[k.box, { maxWidth: wide ? 672 : 512, maxHeight: '90%' }]}>
            <View style={[k.head, { paddingHorizontal: px }]}>
              {Icon && <View style={k.headIcon}><Icon size={16} color="#2563eb" strokeWidth={2} /></View>}
              <Text style={k.title} numberOfLines={1}>{title}</Text>
              <Pressable onPress={onClose} hitSlop={10} style={{ marginLeft: 'auto', padding: 4 }} accessibilityLabel="Close">
                <X size={20} color={gray[400]} />
              </Pressable>
            </View>
            <ScrollView style={{ flexShrink: 1 }} contentContainerStyle={{ paddingHorizontal: px, paddingVertical: 20 }} keyboardShouldPersistTaps="handled">
              {children}
            </ScrollView>
            {footer && <View style={[k.foot, { paddingHorizontal: px }]}>{footer}</View>}
          </View>
        </View>
      </KeyboardAvoidingView>
    </RNModal>
  );
}

// ─── PLAN GATE (web components/PlanGate.tsx) ──────────────────────────────────

/** The tenant's tier and a feature check. Unknown tenant row → Max (open),
 *  matching the server, which fails open too. */
export function usePlan(tenantId: string | null | undefined) {
  const { data: tenant } = useTenant(tenantId ?? '');
  const tier: Tier = effectiveTier(tenant as any);
  return {
    tier,
    allows: (f: Feature) => (tenant ? planAllows(tenant as any, f) : tierAllows('max', f)),
  };
}

/** Greys out a feature the tenant's plan does not include, with the plan note;
 *  the greyed part cannot be tapped. */
export function PlanGate({ tenantId, feature, children }: { tenantId: string | null | undefined; feature: Feature; children: ReactNode }) {
  const { allows } = usePlan(tenantId);
  if (allows(feature)) return <>{children}</>;
  const need = tierLabel(FEATURE_TIER[feature]);
  return (
    <View>
      <Greyed>{children}</Greyed>
      <View style={k.gate} accessibilityLabel={`Available on the ${need} plan. Contact us to upgrade.`}>
        <Lock size={12} color="#4338ca" strokeWidth={2.5} />
        <Text style={{ fontSize: 11, fontWeight: '600', color: '#4338ca' }}>{need} plan</Text>
      </View>
    </View>
  );
}

export const k = StyleSheet.create({
  btn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, borderRadius: 8 },
  badge: { alignSelf: 'flex-start', paddingHorizontal: 10, paddingVertical: 2, borderRadius: 999 },
  dim: { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', paddingHorizontal: 16, alignItems: 'center', justifyContent: 'center' },
  box: { width: '100%', maxHeight: '100%', backgroundColor: '#fff', borderRadius: 16, overflow: 'hidden', elevation: 12, shadowColor: '#000', shadowOpacity: 0.25, shadowRadius: 24, shadowOffset: { width: 0, height: 12 } },
  head: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 16, paddingTop: 20 },
  headIcon: { width: 28, height: 28, borderRadius: 8, backgroundColor: '#eff6ff', alignItems: 'center', justifyContent: 'center' },
  title: { fontSize: 16, fontWeight: '700', color: gray[900], flexShrink: 1 },
  foot: { flexDirection: 'row', justifyContent: 'flex-end', alignItems: 'center', gap: 8, paddingHorizontal: 16, paddingVertical: 16, borderTopWidth: 1, borderTopColor: gray[100] },
  gate: { position: 'absolute', top: 8, right: 8, flexDirection: 'row', alignItems: 'center', gap: 6, borderRadius: 999, backgroundColor: '#eef2ff', borderWidth: 1, borderColor: '#c7d2fe', paddingHorizontal: 10, paddingVertical: 4 },
  // Form controls (web: text-xs label, rounded-lg bordered input)
  label: { fontSize: 12, fontWeight: '500', color: gray[500], marginBottom: 4 },
  input: { borderWidth: 1, borderColor: gray[200], borderRadius: 8, paddingHorizontal: 12, paddingVertical: 8, fontSize: 14, color: gray[900], backgroundColor: '#fff' },
  focus: { borderColor: blue },
});
