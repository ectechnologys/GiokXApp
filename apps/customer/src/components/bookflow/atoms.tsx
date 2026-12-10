// Shared bits of the web booking flow (BookingFlowPage.tsx / .css) for the
// app: --bf-* sizes, the Stepper, step heading, field atoms, the bottom sheet
// the web shows its modals as on a phone, and the web's formatting helpers.
import { ArrowRight, Check, Lock, X } from 'lucide-react-native';
import type { ComponentProps, ReactNode } from 'react';
import { ActivityIndicator, Modal, Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { DismissKeyboard } from '@/components/DismissKeyboard';
import { GOLD_TEXT, GOLD_TEXT_LIGHT, goldGlass, goldGlassLight } from '@/components/GoldFill';

import { getLang, useT } from '@/lib/i18n';
import { KeyboardBacking } from '@/components/KeyboardBacking';
import { accent, bf } from '@/lib/theme';

export const mono = Platform.select({ ios: 'Menlo', default: 'monospace' });
/** --bf-line-2 (not in the app theme). */
export const line2 = '#ecead9';
/** Hover / pressed border on cards (#d5cfba in the web CSS). */
export const pressedLine = '#d5cfba';

// ── Formatting (web formatDate / fmtDate / RM {n}) ──────────────────────────

const round2 = (n: number) => Math.round(n * 100) / 100;
/** The web prints plain numbers: "RM 135", "RM 214.5". */
export const rm = (n: number) => `RM ${round2(Number(n) || 0)}`;

const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const WD_LONG = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MON_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const ZH_WD = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
const ZH_WD_LONG = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'];

const parse = (iso: string) => new Date(`${iso.slice(0, 10)}T00:00:00`);

/** 'EEE, d MMM' → "Tue, 15 Dec" / "12月15日 周二". */
export function fmtDayShort(iso: string): string {
  const d = parse(iso);
  if (isNaN(d.getTime())) return iso;
  if (getLang() === 'zh') return `${d.getMonth() + 1}月${d.getDate()}日 ${ZH_WD[d.getDay()]}`;
  return `${WD[d.getDay()]}, ${d.getDate()} ${MON[d.getMonth()]}`;
}
/** 'EEE, d MMM yyyy' → "Tue, 15 Dec 2026". */
export function fmtDayMid(iso: string): string {
  const d = parse(iso);
  if (isNaN(d.getTime())) return iso;
  if (getLang() === 'zh') return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日 ${ZH_WD[d.getDay()]}`;
  return `${WD[d.getDay()]}, ${d.getDate()} ${MON[d.getMonth()]} ${d.getFullYear()}`;
}
/** 'EEEE, d MMMM yyyy' → "Tuesday, 15 December 2026". */
export function fmtDayLong(iso: string): string {
  const d = parse(iso);
  if (isNaN(d.getTime())) return iso;
  if (getLang() === 'zh') return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日 ${ZH_WD_LONG[d.getDay()]}`;
  return `${WD_LONG[d.getDay()]}, ${d.getDate()} ${MON_LONG[d.getMonth()]} ${d.getFullYear()}`;
}

/** Web formatBookingId: "BK-XXXXXXXX". */
export function formatBookingId(id?: string | null): string {
  if (!id) return '';
  const hex = id.replace(/-/g, '').slice(0, 8).toUpperCase();
  return hex ? `BK-${hex}` : '';
}

// ── Points redemption (web redeemCap / redeemClamp / minChargeRedeem) ───────

const HITPAY_MIN = 0.3;
export function minChargeRedeem(r: number, total: number): number {
  const left = (x: number) => Math.round((total - x) * 100) / 100;
  if (r <= 0 || left(r) <= 0 || left(r) >= HITPAY_MIN) return r;
  let x = Math.floor(r);
  while (x > 0 && left(x) > 0 && left(x) < HITPAY_MIN) x -= 1;
  return Math.max(0, x);
}
export function redeemCap(balance: number, total: number, whole: boolean): number {
  const cap = Math.round(Math.min(Math.max(0, balance), total) * 100) / 100;
  return minChargeRedeem(whole && balance < total ? Math.floor(cap) : cap, total);
}
export function redeemClamp(n: number, cap: number, whole: boolean, total: number): number {
  const r = Math.round(Math.max(0, Math.min(n, cap)) * 100) / 100;
  return minChargeRedeem(whole && r < cap ? Math.floor(r) : r, total);
}

// ── Step heading ────────────────────────────────────────────────────────────

export function StepHead({ title, sub, aside }: { title: string; sub?: string; aside?: ReactNode }) {
  return (
    <>
      {aside ? (
        // Web .bf-step-head: heading left, the control on the same line when
        // it fits (wraps under it on a narrow phone).
        <View style={s.headRow}>
          <Text style={[s.h2, { marginBottom: 0 }]}>{title}</Text>
          {aside}
        </View>
      ) : <Text style={s.h2}>{title}</Text>}
      {sub ? <Text style={s.sub}>{sub}</Text> : <View style={{ height: 16 }} />}
    </>
  );
}

/** Uppercase kicker (10.5px, 700, 0.22em). */
export function Kicker({ children, color = bf.muted, style }: { children: ReactNode; color?: string; style?: object }) {
  return <Text style={[s.kicker, { color }, style]}>{children}</Text>;
}

// ── Field atoms (web Field / .bf-field) ─────────────────────────────────────

export function BfField({ label, required, locked, textarea, icon, ...input }: {
  label: string; required?: boolean; locked?: boolean; textarea?: boolean; icon?: ReactNode;
} & ComponentProps<typeof TextInput>) {
  return (
    <View style={s.field}>
      <View style={s.fieldLabelRow}>
        <Text style={s.fieldLabel}>
          {label}
          {required && <Text style={s.req}>*</Text>}
        </Text>
        {locked && <Lock size={12} color={bf.muted2} strokeWidth={2.5} style={{ marginLeft: 'auto' }} />}
      </View>
      <View>
        {icon && <View style={s.fieldIcon} pointerEvents="none">{icon}</View>}
        <TextInput
          placeholderTextColor={bf.muted2}
          editable={!locked}
          multiline={textarea}
          textAlignVertical={textarea ? 'top' : 'center'}
          // Android shows the END of long single-line text; start from the beginning like the web.
          selection={locked && !textarea ? { start: 0 } : undefined}
          {...input}
          style={[s.input, textarea && s.textarea, locked && s.inputLocked, icon ? { paddingLeft: 34 } : null, input.style]}
        />
      </View>
    </View>
  );
}

/** Fieldset heading: "ADDRESS ───────" (.bf-fset-h). */
export function FsetHead({ label }: { label: string }) {
  return (
    <View style={s.fsetH}>
      <Text style={s.kicker}>{label}</Text>
      <View style={s.fsetRule} />
    </View>
  );
}

/** Square tick (web .bf-palette-tick / checkbox). */
export function Tick({ on, color = bf.ink, size = 18, radius = 5 }: { on: boolean; color?: string; size?: number; radius?: number }) {
  return (
    <View style={[s.tick, { width: size, height: size, borderRadius: radius }, on ? { backgroundColor: color, borderColor: color } : null]}>
      {on && <Check size={size - 6} color="#fff" strokeWidth={3} />}
    </View>
  );
}

// ── Bottom sheet (web .bf-modal at ≤900px: full-width, rounded top). Its
// footer carries its own padding; the sheet only clears the system bar. ──────

export function Sheet({ open, onClose, children }: { open: boolean; onClose: () => void; children: ReactNode }) {
  return (
    <Modal visible={open} transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <DismissKeyboard style={{ flex: 1 }}>
        <KeyboardBacking color={s.sheet.backgroundColor as string} />
        <KeyboardAvoidingView behavior="padding" style={s.scrim}>
          <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
          <View style={s.sheet}>
            <View style={s.grab} />
            {children}
          </View>
        </KeyboardAvoidingView>
      </DismissKeyboard>
    </Modal>
  );
}

/** Sheet heading: gold kicker, big title, a line under it and a round close. */
export function SheetHead({ kicker, title, sub, onClose, kickerColor }: { kicker: string; title: string; sub?: string; onClose: () => void; kickerColor?: string }) {
  const { t } = useT();
  return (
    <View style={s.sheetHead}>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={[s.sheetK, kickerColor ? { color: kickerColor } : null]}>{kicker}</Text>
        <Text style={s.sheetT}>{title}</Text>
        {!!sub && <Text style={s.sheetP}>{sub}</Text>}
      </View>
      <Pressable onPress={onClose} hitSlop={8} style={s.sheetX} accessibilityLabel={t('Close')}>
        <X size={16} color={bf.muted} strokeWidth={2.5} />
      </Pressable>
    </View>
  );
}

/** One extra as a card: tick box, name, note and price; dark with gold when picked. */
export function AddonTile({ on, name: en, description: descEn, zh, price, onPress }: {
  on: boolean; name: string; description?: string | null; price: number; onPress: () => void;
  /** The add-on row's own Chinese (name_zh / description_zh), when it has them. */
  zh?: object;
}) {
  const { t, name: nameT, desc } = useT();
  const own = (zh ?? {}) as { name_zh?: string | null; description_zh?: string | null };
  const name = nameT(en, own.name_zh);
  const description = desc(descEn, own.description_zh);
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [s.tile, pressed && !on && s.tilePressed, on && s.tileOn]}>
      <View style={[s.tileBox, on && s.tileBoxOn]}>
        {on && <Check size={14} color={GOLD_TEXT} strokeWidth={3} />}
      </View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={[s.tileName, on && { color: '#f5f2ea' }]}>{name}</Text>
        {description ? <Text style={[s.tileDesc, on && { color: '#b9b3a3' }]}>{description}</Text> : null}
      </View>
      {Number(price) > 0 ? (
        <Text style={[s.tilePrice, on && { color: GOLD_TEXT }]}>{`+ RM ${Number(price)}`}</Text>
      ) : (
        <View style={[s.free, on && s.freeOn]}><Text style={[s.freeText, on && { color: GOLD_TEXT }]}>{t('Free')}</Text></View>
      )}
    </Pressable>
  );
}

/** Dark bar at the bottom of a sheet; clears the system bar itself. */
export function DarkFoot({ children }: { children: ReactNode }) {
  const insets = useSafeAreaInsets();
  return <View style={[s.foot, { paddingBottom: Math.max(14, insets.bottom + 8) }]}>{children}</View>;
}

/** Gold-glass button for the dark footers. */
export function GoldButton({ label, icon, onPress, disabled, busy }: {
  label: string; icon?: ReactNode; onPress: () => void; disabled?: boolean; busy?: boolean;
}) {
  return (
    <Pressable onPress={onPress} disabled={disabled || busy}
      style={({ pressed }) => [s.footBtn, pressed && { opacity: 0.85 }, (disabled || busy) && { opacity: 0.45 }]}>
      {busy ? <ActivityIndicator size="small" color={GOLD_TEXT} /> : icon}
      <Text style={s.footBtnText} numberOfLines={1}>{label}</Text>
    </Pressable>
  );
}

/** Radio choice as a card: dark with a gold dot when picked. */
export function PickCard({ on, title, sub, onPress }: { on: boolean; title: string; sub?: string; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="radio" accessibilityState={{ checked: on }}
      style={({ pressed }) => [s.tile, pressed && !on && s.tilePressed, on && s.tileOn]}>
      <View style={[s.radio, on && { borderColor: '#c3a46f' }]}>{on && <View style={s.radioDot} />}</View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={[s.tileName, on && { color: '#f5f2ea' }]}>{title}</Text>
        {!!sub && <Text style={[s.tileDesc, on && { color: '#b9b3a3' }]}>{sub}</Text>}
      </View>
    </Pressable>
  );
}

/** Dark footer of the extras sheets: "n extras added / + RM x" and a gold button. */
export function SheetFoot({ count, total, button, onPress }: { count: number; total: number; button: string; onPress: () => void }) {
  const { t } = useT();
  return (
    <DarkFoot>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={s.footSmall} numberOfLines={1}>
          {count === 0 ? t('No extras') : count === 1 ? t('{n} extra added', { n: count }) : t('{n} extras added', { n: count })}
        </Text>
        <Text style={s.footBig} numberOfLines={1}>{`+ RM ${total.toFixed(2).replace(/\.00$/, '')}`}</Text>
      </View>
      <Pressable onPress={onPress} style={({ pressed }) => [s.footBtn, pressed && { opacity: 0.85 }]}>
        <Text style={s.footBtnText} numberOfLines={1}>{button}</Text>
        <ArrowRight size={15} color={GOLD_TEXT} strokeWidth={2.5} />
      </Pressable>
    </DarkFoot>
  );
}

export const s = StyleSheet.create({
  headRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', columnGap: 12, rowGap: 10, marginBottom: 6 },
  h2: { fontSize: 26, fontWeight: '800', letterSpacing: -0.5, color: bf.ink, marginBottom: 6, lineHeight: 31 },
  sub: { fontSize: 14.5, color: bf.muted, lineHeight: 21, marginBottom: 16 },
  kicker: { fontSize: 12, fontWeight: '700', letterSpacing: 2.3, textTransform: 'uppercase', color: bf.muted },

  field: { gap: 5 },
  fieldLabelRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  fieldLabel: { fontSize: 13, fontWeight: '600', color: bf.ink2 },
  req: { color: accent, fontWeight: '700' },
  fieldIcon: { position: 'absolute', left: 12, top: 0, bottom: 0, justifyContent: 'center', zIndex: 1 },
  input: { paddingVertical: 10, paddingHorizontal: 12, backgroundColor: '#fff', borderWidth: 1, borderColor: bf.line, borderRadius: 12, fontSize: 14.5, color: bf.ink },
  textarea: { minHeight: 68 },
  inputLocked: { backgroundColor: bf.raised, color: bf.ink3 },
  fsetH: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingBottom: 4 },
  fsetRule: { flex: 1, height: 1, backgroundColor: bf.line },
  tick: { borderWidth: 1.5, borderColor: bf.muted2, backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center' },

  scrim: { flex: 1, backgroundColor: 'rgba(20,20,15,0.35)', justifyContent: 'flex-end' },
  sheet: {
    backgroundColor: '#f5f2ea', borderTopLeftRadius: 24, borderTopRightRadius: 24,
    maxHeight: '86%', overflow: 'hidden',
    shadowColor: '#14140f', shadowOpacity: 0.35, shadowRadius: 30, shadowOffset: { width: 0, height: -8 }, elevation: 12,
  },
  grab: { alignSelf: 'center', width: 40, height: 4, borderRadius: 2, backgroundColor: '#d6cfbf', marginTop: 10 },
  sheetHead: { flexDirection: 'row', alignItems: 'flex-start', gap: 12, paddingTop: 12, paddingHorizontal: 18, paddingBottom: 10 },
  sheetK: { fontSize: 11.5, fontWeight: '700', letterSpacing: 2, textTransform: 'uppercase', color: GOLD_TEXT_LIGHT },
  sheetT: { fontSize: 21, fontWeight: '800', letterSpacing: -0.3, color: bf.ink, marginTop: 4 },
  sheetP: { fontSize: 13.5, color: bf.muted, lineHeight: 19, marginTop: 4 },
  sheetX: { width: 32, height: 32, borderRadius: 16, backgroundColor: '#fff', borderWidth: 1, borderColor: bf.line, alignItems: 'center', justifyContent: 'center' },
  tile: { flexDirection: 'row', alignItems: 'center', gap: 11, paddingVertical: 10, paddingHorizontal: 12, backgroundColor: '#fff', borderWidth: 1, borderColor: bf.line, borderRadius: 14 },
  tilePressed: { borderColor: pressedLine, backgroundColor: bf.hover },
  tileOn: { backgroundColor: bf.ink, borderColor: bf.ink },
  tileBox: { width: 22, height: 22, borderRadius: 7, borderWidth: 1.5, borderColor: '#cfc8b8', alignItems: 'center', justifyContent: 'center' },
  tileBoxOn: { borderColor: '#c3a46f', backgroundColor: 'rgba(233,207,156,0.16)' },
  tileName: { fontSize: 15, fontWeight: '600', color: bf.ink },
  tileDesc: { fontSize: 12.5, color: bf.muted, marginTop: 1, lineHeight: 17 },
  tilePrice: { fontSize: 14, fontWeight: '700', color: bf.ink },
  free: { paddingVertical: 2, paddingHorizontal: 8, borderRadius: 999, ...goldGlassLight },
  freeOn: { backgroundColor: 'rgba(233,207,156,0.12)', borderColor: 'rgba(233,207,156,0.4)' },
  freeText: { fontSize: 11, fontWeight: '700', letterSpacing: 0.6, textTransform: 'uppercase', color: GOLD_TEXT_LIGHT },
  foot: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingTop: 14, paddingHorizontal: 16, backgroundColor: '#29292f', borderTopLeftRadius: 24, borderTopRightRadius: 24 },
  radio: { width: 20, height: 20, borderRadius: 10, borderWidth: 1.5, borderColor: '#cfc8b8', alignItems: 'center', justifyContent: 'center' },
  radioDot: { width: 9, height: 9, borderRadius: 5, backgroundColor: GOLD_TEXT },
  footSmall: { fontSize: 12.5, color: '#b9b3a3' },
  footBig: { fontSize: 19, fontWeight: '800', color: '#f5f2ea', marginTop: 1 },
  footBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: 11, paddingHorizontal: 14, borderRadius: 14, ...goldGlass },
  footBtnText: { color: GOLD_TEXT, fontSize: 14.5, fontWeight: '700' },
});
