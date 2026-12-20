// Shared pieces for the Settings page, as the web's SettingsPage.tsx and
// components/ui use them: SettingCard (with the Lite/Pro/Max plan lock),
// Toggle, Button, Spinner, Badge, Textarea, the web Modal, PlanGate /
// PlanBadge, PanelErrorBoundary, plus phone stand-ins for browser-only bits
// (colour input, clipboard, file upload, crypto.randomUUID).
import * as Clipboard from 'expo-clipboard';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { Check, Lock, Sparkles, Trash2, X, type LucideIcon } from 'lucide-react-native';
import { Component, createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import {
  ActivityIndicator, Animated, KeyboardAvoidingView, Modal as RNModal, Platform, Pressable, ScrollView, StyleSheet, Text,
  TextInput, View, type StyleProp, type TextInputProps, type ViewStyle,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Label } from '../../form';
import { supabase } from '../../supabase';
import { blue, gray, useKeyboardHeight } from '../../ui';
import { useTenant } from '../../web/data';
import { effectiveTier, FEATURE_TIER, planAllows, tierAllows, tierLabel, type Feature, type Tier } from '../../web/plans';
import { pickImagesAsk } from '../../web/settingsPickImage';
import { siteImagePath } from '../../web/tenantSite';

// ─── PLAN (components/PlanGate) ──────────────────────────────────────────────

/** Which Lite/Pro/Max features this tenant's plan includes (SettingCard `plan`). */
export const PlanAllowsCtx = createContext<(f: Feature) => boolean>(() => true);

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

export function PlanGate({ tenantId, feature, children, style }: {
  tenantId: string | null | undefined; feature: Feature; children: ReactNode; style?: StyleProp<ViewStyle>
}) {
  const { allows } = usePlan(tenantId);
  if (allows(feature)) return <>{children}</>;
  const need = tierLabel(FEATURE_TIER[feature]);
  return (
    <View style={style}>
      <View pointerEvents="none" style={{ opacity: 0.45 }}>{children}</View>
      <View style={[c.planPill, { position: 'absolute', top: 8, right: 8 }]}>
        <Lock size={12} color="#4338ca" strokeWidth={2.5} />
        <Text style={{ fontSize: 11, fontWeight: '600', color: '#4338ca' }}>{need} plan</Text>
      </View>
    </View>
  );
}

/** Small inline badge for places a whole card wrapper doesn't fit. */
export function PlanBadge({ feature }: { feature: Feature }) {
  return (
    <View style={c.planBadge}>
      <Lock size={10} color="#4f46e5" strokeWidth={2.5} />
      <Text style={{ fontSize: 10, fontWeight: '700', color: '#4f46e5' }}>{tierLabel(FEATURE_TIER[feature])}</Text>
    </View>
  );
}

// ─── SETTING CARD ────────────────────────────────────────────────────────────

export function SettingCard({ title, subtitle, icon: Icon, action, children, plan, style }: {
  title: string; subtitle: string; icon?: LucideIcon
  /** The Lite/Pro/Max feature this card belongs to. When the tenant's plan
   *  doesn't include it, the card is greyed out, unclickable, and badged. */
  plan?: Feature
  /** Rendered in the top-right corner, level with the title. */
  action?: ReactNode
  children?: ReactNode
  style?: StyleProp<ViewStyle>
}) {
  const allows = useContext(PlanAllowsCtx);
  const locked = !!plan && !allows(plan);
  return (
    <View style={[c.card, style]}>
      {locked && plan && <View style={{ position: 'absolute', top: 12, right: 12, zIndex: 10 }}><PlanBadge feature={plan} /></View>}
      <View pointerEvents={locked ? 'none' : 'auto'} style={locked ? { opacity: 0.45 } : undefined}>
        <View style={{ flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 16 }}>
          <View style={{ flex: 1, minWidth: 0 }}>
            {Icon ? (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 4 }}>
                <Icon size={20} color="#3b82f6" strokeWidth={2} />
                <Text style={{ fontWeight: '700', fontSize: 16, color: gray[900], flexShrink: 1 }}>{title}</Text>
              </View>
            ) : (
              <Text style={{ fontWeight: '600', fontSize: 14, color: gray[900], marginBottom: 2 }}>{title}</Text>
            )}
            <Text style={{ fontSize: 12, color: gray[500], lineHeight: 17 }}>{subtitle}</Text>
          </View>
          {action}
        </View>
        {children != null && children !== false && <View style={{ marginTop: 20 }}>{children}</View>}
      </View>
      {locked && plan && (
        <Text style={{ marginTop: 12, fontSize: 11, fontWeight: '500', color: '#4f46e5' }}>Available on the {tierLabel(FEATURE_TIER[plan])} plan. Contact us to upgrade.</Text>
      )}
    </View>
  );
}

/** The column every section sits in (web max-w-xl / max-w-2xl / max-w-3xl). */
export function SectionColumn({ children, max = 576, gap = 0 }: { children: ReactNode; max?: number; gap?: number }) {
  return <View style={{ width: '100%', maxWidth: max, gap }}>{children}</View>;
}

// ─── TOGGLE (web components/ui Toggle, the glossy cx-sw switch) ──────────────

export function Toggle({ on, onChange, size = 'md', disabled }: { on: boolean; onChange?: (v: boolean) => void; size?: 'sm' | 'md'; disabled?: boolean }) {
  const w = size === 'sm' ? 36 : 44;
  const h = size === 'sm' ? 20 : 24;
  const t = size === 'sm' ? 16 : 20;
  const x = useRef(new Animated.Value(on ? w - t - 2 : 2)).current;
  useEffect(() => {
    Animated.spring(x, { toValue: on ? w - t - 2 : 2, useNativeDriver: true, speed: 20, bounciness: 8 }).start();
  }, [on, w, t, x]);
  return (
    <Pressable onPress={() => onChange?.(!on)} disabled={disabled} accessibilityRole="switch" accessibilityState={{ checked: on }} hitSlop={6}
      style={{ width: w, height: h, borderRadius: h / 2, overflow: 'hidden', flexShrink: 0, opacity: disabled ? 0.5 : 1 }}>
      <LinearGradient colors={on ? ['#1769d0', '#3a92ff'] : ['#c3c5ca', '#dfe0e3']} style={StyleSheet.absoluteFill} />
      <Animated.View style={{
        position: 'absolute', top: 2, left: 0, width: t, height: t, borderRadius: t / 2, backgroundColor: '#fff',
        transform: [{ translateX: x }], elevation: 2, shadowColor: '#3c4150', shadowOpacity: 0.45, shadowRadius: 1.5, shadowOffset: { width: 0, height: 1 },
      }}>
        <LinearGradient colors={['#fff', '#eceef1', '#d7d9df']} locations={[0, 0.52, 1]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }}
          style={[StyleSheet.absoluteFill, { borderRadius: t / 2 }]} />
      </Animated.View>
    </Pressable>
  );
}

/** A label + hint with a Toggle on the right (the web's common inline row). */
export function ToggleLine({ label, sub, on, onChange, disabled }: { label: ReactNode; sub?: ReactNode; on: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={{ fontSize: 14, fontWeight: '500', color: gray[700] }}>{label}</Text>
        {sub != null && <Text style={{ fontSize: 12, color: gray[500], marginTop: 2, lineHeight: 17 }}>{sub}</Text>}
      </View>
      <Toggle on={on} onChange={onChange} disabled={disabled} />
    </View>
  );
}

// ─── BUTTON / SPINNER / BADGE ────────────────────────────────────────────────

const BTN: Record<string, { bg: string; fg: string }> = {
  primary: { bg: blue, fg: '#fff' },
  secondary: { bg: gray[100], fg: gray[700] },
  danger: { bg: '#fee2e2', fg: '#b91c1c' },
  ghost: { bg: 'transparent', fg: gray[600] },
};

export function Button({ variant = 'secondary', size = 'md', loading, disabled, onPress, children, icon: Icon, style, textStyle }: {
  variant?: 'primary' | 'secondary' | 'danger' | 'ghost'; size?: 'sm' | 'md' | 'lg'
  loading?: boolean; disabled?: boolean; onPress?: () => void; children?: ReactNode; icon?: LucideIcon
  style?: StyleProp<ViewStyle>; textStyle?: any
}) {
  const v = BTN[variant];
  const pad = size === 'sm' ? { paddingHorizontal: 12, paddingVertical: 6 } : size === 'lg' ? { paddingHorizontal: 20, paddingVertical: 10 } : { paddingHorizontal: 16, paddingVertical: 8 };
  const fs = size === 'sm' ? 12 : 14;
  const off = disabled || loading;
  return (
    <Pressable onPress={onPress} disabled={off} accessibilityRole="button"
      style={({ pressed }) => [{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, borderRadius: 8, backgroundColor: v.bg },
        pad, off && { opacity: 0.5 }, pressed && { transform: [{ scale: 0.98 }] }, style]}>
      {loading && <Spinner size={14} color={v.fg === '#fff' ? '#fff' : blue} />}
      {Icon && !loading && <Icon size={size === 'sm' ? 14 : 16} color={v.fg} strokeWidth={2} />}
      {typeof children === 'string' || typeof children === 'number'
        ? <Text style={[{ fontSize: fs, fontWeight: size === 'lg' ? '600' : '500', color: v.fg }, textStyle]}>{children}</Text>
        : children}
    </Pressable>
  );
}

export function Spinner({ size = 20, color = blue }: { size?: number; color?: string }) {
  return <ActivityIndicator size={size > 24 ? 'large' : 'small'} color={color} style={size <= 16 ? { transform: [{ scale: size / 20 }] } : undefined} />;
}

/** The centred loading state every section shows first. */
export function Loading() {
  return <View style={{ alignItems: 'center', paddingVertical: 64 }}><Spinner size={28} /></View>;
}

const BADGE: Record<string, [string, string]> = {
  green: ['#dcfce7', '#166534'], blue: ['#dbeafe', '#1e40af'], yellow: ['#fef9c3', '#854d0e'], red: ['#fee2e2', '#991b1b'],
  gray: [gray[100], gray[700]], orange: ['#ffedd5', '#9a3412'], rose: ['#fff1f2', '#b91c1c'],
};
export function Badge({ children, variant = 'gray' }: { children: ReactNode; variant?: keyof typeof BADGE }) {
  const [bg, fg] = BADGE[variant];
  return (
    <View style={{ alignSelf: 'flex-start', backgroundColor: bg, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 2 }}>
      <Text style={{ fontSize: 12, fontWeight: '500', color: fg }}>{children}</Text>
    </View>
  );
}

// ─── TEXT INPUTS ─────────────────────────────────────────────────────────────

/** The web's Textarea (label + multi-line box). `rows` sets the starting height. */
export function Textarea({ label, rows = 3, style, ...props }: TextInputProps & { label?: ReactNode; rows?: number }) {
  const [focus, setFocus] = useState(false);
  return (
    <View style={{ width: '100%' }}>
      {label != null && <Label>{label}</Label>}
      <TextInput multiline textAlignVertical="top" placeholderTextColor={gray[400]} {...props}
        onFocus={(e) => { setFocus(true); props.onFocus?.(e); }}
        onBlur={(e) => { setFocus(false); props.onBlur?.(e); }}
        style={[c.input, { minHeight: 20 * rows + 18 }, focus && { borderColor: blue }, style]} />
    </View>
  );
}

/** A bare one-line input in the web Input style (no label wrapper / no flex:1),
 *  for inline rows. Numbers: pass keyboardType="numeric" / "decimal-pad". */
export function Field({ style, ...props }: TextInputProps) {
  const [focus, setFocus] = useState(false);
  return (
    <TextInput placeholderTextColor={gray[400]} {...props}
      onFocus={(e) => { setFocus(true); props.onFocus?.(e); }}
      onBlur={(e) => { setFocus(false); props.onBlur?.(e); }}
      style={[c.input, focus && { borderColor: blue }, props.editable === false && { backgroundColor: gray[50], color: gray[500] }, style]} />
  );
}

/** Web <input type="checkbox">. */
export function Checkbox({ checked, onChange, disabled, size = 18 }: { checked: boolean; onChange?: (v: boolean) => void; disabled?: boolean; size?: number }) {
  return (
    <Pressable onPress={() => onChange?.(!checked)} disabled={disabled} hitSlop={8} accessibilityRole="checkbox" accessibilityState={{ checked }}
      style={{ width: size, height: size, borderRadius: 4, borderWidth: 1, borderColor: checked ? blue : gray[300], backgroundColor: checked ? blue : '#fff', alignItems: 'center', justifyContent: 'center', opacity: disabled ? 0.5 : 1 }}>
      {checked && <Check size={size - 6} color="#fff" strokeWidth={3} />}
    </Pressable>
  );
}

// ─── MODAL (web components/ui Modal) ─────────────────────────────────────────

export function Modal({ title, icon: Icon, onClose, children, footer, wide }: {
  title: string; icon?: string | LucideIcon; onClose: () => void; children: ReactNode; footer?: ReactNode; wide?: boolean
}) {
  const insets = useSafeAreaInsets();
  const kb = useKeyboardHeight();
  return (
    <RNModal transparent animationType="fade" visible onRequestClose={onClose}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1, paddingBottom: Platform.OS === 'android' ? kb : 0 }}>
        <View style={[c.dim, { paddingTop: insets.top + 16, paddingBottom: insets.bottom + 16 }]}>
          <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
          <View style={[c.box, { maxWidth: wide ? 672 : 512 }]}>
            <View style={c.head}>
              {Icon != null && (
                <View style={c.headIcon}>
                  {typeof Icon === 'string' ? <Text>{Icon}</Text> : <Icon size={16} color="#2563eb" strokeWidth={2} />}
                </View>
              )}
              <Text style={c.title} numberOfLines={1}>{title}</Text>
              <Pressable onPress={onClose} hitSlop={10} style={{ marginLeft: 'auto', padding: 4 }} accessibilityLabel="Close"><X size={18} color={gray[400]} /></Pressable>
            </View>
            <ScrollView style={{ flexShrink: 1 }} contentContainerStyle={{ paddingHorizontal: 16, paddingVertical: 20 }} keyboardShouldPersistTaps="handled">
              {children}
            </ScrollView>
            {footer != null && <View style={c.foot}>{footer}</View>}
          </View>
        </View>
      </KeyboardAvoidingView>
    </RNModal>
  );
}

// ─── ERROR BOUNDARY ──────────────────────────────────────────────────────────

export class PanelErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  componentDidCatch(error: Error, info: any) { console.error('[PanelErrorBoundary] caught:', error, info); }
  render() {
    if (this.state.error) {
      return (
        <View style={{ maxWidth: 576, backgroundColor: '#fef2f2', borderWidth: 1, borderColor: '#fecaca', borderRadius: 12, padding: 16 }}>
          <Text style={{ fontWeight: '700', color: '#b91c1c', marginBottom: 4, fontSize: 14 }}>This panel crashed</Text>
          <Text style={{ fontSize: 12, color: '#b91c1c' }}>{this.state.error.message}{this.state.error.stack ? '\n' + this.state.error.stack.split('\n').slice(0, 6).join('\n') : ''}</Text>
        </View>
      );
    }
    return this.props.children;
  }
}

// ─── BROWSER STAND-INS ───────────────────────────────────────────────────────

/** crypto.randomUUID() (RFC 4122 v4 shape). */
export function uuid(): string {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (ch) => {
    const r = (Math.random() * 16) | 0;
    return (ch === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
}

/** navigator.clipboard.writeText. */
export async function copyText(text: string): Promise<void> {
  await Clipboard.setStringAsync(text);
}

const SWATCHES = [
  '#ffffff', '#f3f4f6', '#9ca3af', '#4b5563', '#111827', '#000000',
  '#fee2e2', '#ef4444', '#b91c1c', '#ffedd5', '#f97316', '#c2410c',
  '#fef9c3', '#eab308', '#a16207', '#dcfce7', '#22c55e', '#15803d',
  '#ccfbf1', '#14b8a6', '#0f766e', '#dbeafe', '#3b82f6', '#1f80ff',
  '#1d4ed8', '#e0e7ff', '#6366f1', '#4338ca', '#f3e8ff', '#a855f7',
  '#7e22ce', '#fce7f3', '#ec4899', '#be185d', '#d4af37', '#8b5a2b',
];
const HEX = /^#[0-9a-fA-F]{6}$/;

/** <input type="color">: a swatch that opens a palette with a hex box. */
export function ColorInput({ value, onChange, size = 36, radius = 8 }: { value: string; onChange: (hex: string) => void; size?: number; radius?: number }) {
  const [open, setOpen] = useState(false);
  const [hex, setHex] = useState(value);
  useEffect(() => { setHex(value); }, [value]);
  const pick = (v: string) => { setOpen(false); if (v.toLowerCase() !== (value || '').toLowerCase()) onChange(v.toLowerCase()); };
  return (
    <>
      <Pressable onPress={() => setOpen(true)} accessibilityLabel="Pick a colour"
        style={{ width: size, height: size, borderRadius: radius, borderWidth: 1, borderColor: gray[200], backgroundColor: HEX.test(value) ? value : '#ffffff' }} />
      {open && (
        <RNModal transparent animationType="fade" visible onRequestClose={() => setOpen(false)}>
          <Pressable style={c.dim} onPress={() => setOpen(false)}>
            <Pressable style={[c.box, { maxWidth: 320, padding: 16 }]} onPress={() => {}}>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, justifyContent: 'center' }}>
                {SWATCHES.map((sw) => (
                  <Pressable key={sw} onPress={() => pick(sw)}
                    style={{ width: 36, height: 36, borderRadius: 8, backgroundColor: sw, borderWidth: sw.toLowerCase() === (value || '').toLowerCase() ? 3 : 1, borderColor: sw.toLowerCase() === (value || '').toLowerCase() ? blue : gray[200] }} />
                ))}
              </View>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 14 }}>
                <View style={{ width: 32, height: 32, borderRadius: 6, borderWidth: 1, borderColor: gray[200], backgroundColor: HEX.test(hex) ? hex : '#fff' }} />
                <TextInput value={hex} onChangeText={(t) => setHex(t.startsWith('#') ? t : `#${t}`)} autoCapitalize="none" autoCorrect={false} maxLength={7}
                  style={[c.input, { flex: 1, fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace' }]} />
                <Button variant="primary" size="sm" disabled={!HEX.test(hex)} onPress={() => pick(hex)}>OK</Button>
              </View>
            </Pressable>
          </Pressable>
        </RNModal>
      )}
    </>
  );
}

/** A picked photo, ready to upload: local uri, its bytes, mime type and extension. */
export type PickedImage = { uri: string; body: ArrayBuffer; type: string; ext: string; size: number; width: number; height: number; name: string };

/** <input type="file" accept="image/*">: pick from the photo library. With
 *  `maxSide` the picture is resized (long side) and saved as JPEG at `quality`,
 *  standing in for the web's canvas re-encode. Returns null when cancelled. */
export async function pickImage(opts: { maxSide?: number; quality?: number; multiple?: boolean; limit?: number } = {}): Promise<PickedImage[] | null> {
  const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
  if (!perm.granted) throw new Error('Photo access was not given.');
  const r = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ['images'], quality: 1, allowsMultipleSelection: !!opts.multiple, selectionLimit: opts.limit ?? (opts.multiple ? 0 : 1),
  });
  if (r.canceled || !r.assets?.length) return null;
  const out: PickedImage[] = [];
  for (const a of r.assets) {
    let uri = a.uri; let type = a.mimeType || 'image/jpeg'; let width = a.width; let height = a.height;
    const name = a.fileName || uri.split('/').pop() || 'image.jpg';
    let ext = (name.split('.').pop() || 'jpg').toLowerCase();
    if (opts.maxSide || opts.quality != null) {
      const ctx = ImageManipulator.manipulate(a.uri);
      const long = Math.max(a.width || 0, a.height || 0);
      if (opts.maxSide && long > opts.maxSide) ctx.resize(a.width >= a.height ? { width: opts.maxSide } : { height: opts.maxSide });
      const img = await (await ctx.renderAsync()).saveAsync({ compress: opts.quality ?? 0.85, format: SaveFormat.JPEG });
      uri = img.uri; type = 'image/jpeg'; ext = 'jpg'; width = img.width; height = img.height;
    }
    const body = await (await fetch(uri)).arrayBuffer();
    out.push({ uri, body, type, ext, size: body.byteLength, width, height, name });
  }
  return out;
}

/** Upload bytes to a public storage bucket and return the public URL. */
export async function uploadPublic(bucket: string, path: string, img: PickedImage, upsert = true): Promise<string> {
  const { error } = await supabase.storage.from(bucket).upload(path, img.body, { upsert, contentType: img.type });
  if (error) throw error;
  return supabase.storage.from(bucket).getPublicUrl(path).data.publicUrl;
}

/** The web's SiteImageUpload (Website + App Ads): upload to `site-images` at
 *  siteImagePath(tenantId, kind, ext), or remove. The picture comes from
 *  Photos or Files (the web's accept="image/*" box offers both on a phone).
 *  `square`: the empty upload tile is square (the gallery grid's tiles). */
export function SiteImageUpload({ tenantId, kind, label, value, onChange, height = 192, square }: {
  tenantId: string; kind: string; label: string; value?: string; onChange: (url: string | undefined) => void; height?: number; square?: boolean
}) {
  const [uploading, setUploading] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const upload = async () => {
    setErr(null);
    try {
      const picked = await pickImagesAsk({ title: 'Upload an image' });
      if (!picked?.length) return;
      setUploading(true);
      const f = picked[0];
      const body = await (await fetch(f.uri)).arrayBuffer();
      const ext = (f.name.split('.').pop() || 'jpg').toLowerCase();
      const file: PickedImage = { uri: f.uri, body, type: f.mimeType, ext, size: body.byteLength, width: f.width, height: f.height, name: f.name };
      const path = siteImagePath(tenantId, kind, file.ext);
      onChange(await uploadPublic('site-images', path, file));
    } catch (e: any) {
      setErr(e?.message || 'Upload failed');
    } finally {
      setUploading(false);
    }
  };
  return (
    <View>
      {!!label && <Text style={{ fontSize: 11, fontWeight: '600', color: gray[600], marginBottom: 4 }}>{label}</Text>}
      {value ? (
        <View style={{ borderWidth: 1, borderColor: gray[200], borderRadius: 8, overflow: 'hidden', backgroundColor: gray[50] }}>
          <Image source={{ uri: value }} style={{ width: '100%', height }} contentFit="cover" />
          <Pressable onPress={() => onChange(undefined)} hitSlop={6}
            style={{ position: 'absolute', top: 8, right: 8, padding: 6, backgroundColor: 'rgba(255,255,255,0.9)', borderRadius: 8 }}>
            <Trash2 size={14} color={gray[600]} />
          </Pressable>
        </View>
      ) : (
        <Pressable onPress={upload} disabled={uploading}
          style={{ ...(square ? { aspectRatio: 1 } : { height: 128 }), borderWidth: 2, borderStyle: 'dashed', borderColor: gray[200], borderRadius: 8, alignItems: 'center', justifyContent: 'center', gap: 8 }}>
          <Sparkles size={20} color={gray[400]} />
          <Text style={{ fontSize: 12, color: gray[500], textAlign: 'center', paddingHorizontal: 4 }}>{uploading ? 'Uploading…' : 'Tap to upload an image'}</Text>
        </Pressable>
      )}
      {err && <Text style={{ fontSize: 10, color: '#ef4444', marginTop: 4 }}>{err}</Text>}
    </View>
  );
}

export const c = StyleSheet.create({
  card: { backgroundColor: '#fff', borderWidth: 1, borderColor: gray[100], borderRadius: 12, padding: 20, marginBottom: 16 },
  input: { borderWidth: 1, borderColor: gray[200], borderRadius: 8, paddingHorizontal: 12, paddingVertical: 9, fontSize: 14, color: gray[900], backgroundColor: '#fff' },
  planPill: { flexDirection: 'row', alignItems: 'center', gap: 6, borderRadius: 999, backgroundColor: '#eef2ff', borderWidth: 1, borderColor: '#c7d2fe', paddingHorizontal: 10, paddingVertical: 4 },
  planBadge: { flexDirection: 'row', alignItems: 'center', gap: 4, borderRadius: 999, backgroundColor: '#eef2ff', paddingHorizontal: 6, paddingVertical: 2 },
  dim: { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', paddingHorizontal: 16, alignItems: 'center', justifyContent: 'center' },
  box: { width: '100%', maxHeight: '100%', backgroundColor: '#fff', borderRadius: 16, overflow: 'hidden' },
  head: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 16, paddingTop: 20 },
  headIcon: { width: 28, height: 28, borderRadius: 8, backgroundColor: '#eff6ff', alignItems: 'center', justifyContent: 'center' },
  title: { fontSize: 16, fontWeight: '700', color: gray[900], flexShrink: 1 },
  foot: { flexDirection: 'row', justifyContent: 'flex-end', gap: 8, paddingHorizontal: 16, paddingVertical: 16, borderTopWidth: 1, borderTopColor: gray[100] },
  // Small text styles used across sections.
  hint: { fontSize: 12, color: gray[500], lineHeight: 17 },
  small: { fontSize: 11, color: gray[400], lineHeight: 15 },
  rowLabel: { fontSize: 14, fontWeight: '500', color: gray[700] },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
});
