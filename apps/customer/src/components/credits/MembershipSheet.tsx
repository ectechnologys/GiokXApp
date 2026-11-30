// Sign up for / Extend membership bottom sheet — the web MembershipModal: dark
// header with a gold crown tile, member benefits, fee + the membership window
// after paying, saved-card choice and a dark "Pay RM x" button. Paying goes
// through the same saved card / HitPay path as Reload (usePayment).
import { LinearGradient } from 'expo-linear-gradient';
import { Check, Crown, X } from 'lucide-react-native';
import { useState } from 'react';
import { ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Circle, Defs, RadialGradient, Stop } from 'react-native-svg';

import { usePayment } from '@/components/booking/Extras';
import type { ReloadResult } from '@/components/credits/ReloadSheet';
import { PayMethodChoice } from '@/components/cards/SavedCardPay';
import { startMembership, type MembershipConfig } from '@/lib/extras';
import { fmtShortDate, useT } from '@/lib/i18n';
import { queryClient } from '@/lib/queries';
import { useSession } from '@/lib/session';
import { accent, twGray as gray } from '@/lib/theme';
// Pop-up: plain Tailwind colours, like the web's modals (portaled outside .book-flow).

const fmtRm = (n: number) => `RM ${n.toLocaleString('en-MY', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export function MembershipSheet({ mode, cfg, currentStart, currentExpires, onClose, onResult }: {
  mode: 'signup' | 'extend';
  cfg: MembershipConfig;
  currentStart: string | null;
  currentExpires: string | null;
  onClose: () => void;
  onResult: (r: ReloadResult) => void;
}) {
  const { t } = useT();
  const insets = useSafeAreaInsets();
  const { session } = useSession();
  const token = session!.token;
  const pay = usePayment(token, { choiceShown: true });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const fee = Number(cfg.fee ?? 0);
  const validDays = Number(cfg.valid_days ?? 0);
  const lifetime = validDays <= 0;
  // Window after paying (web/server finalizeMembership): sign-up starts today
  // and counts its first day; extend keeps the start and stacks a whole period
  // onto the current expiry.
  const stacking = mode === 'extend' && !!currentExpires;
  const fromIso = mode === 'extend' && currentStart ? currentStart : iso(new Date());
  const preview = (() => {
    if (lifetime) return null;
    const d = stacking ? new Date(`${currentExpires!.slice(0, 10)}T00:00:00`) : new Date();
    d.setDate(d.getDate() + (stacking ? validDays : validDays - 1));
    return iso(d);
  })();

  const go = async () => {
    if (busy || fee <= 0) return;
    setBusy(true); setErr(null);
    try {
      const out = await pay.run(byCard => startMembership(token, mode, byCard), fee);
      if (out === 'cancelled') return;
      if (out === 'done') {
        // The new membership window comes from the profile.
        await queryClient.invalidateQueries({ queryKey: ['profile'] });
        const exp = queryClient.getQueriesData<any>({ queryKey: ['profile'] })[0]?.[1]?.customer?.member_expires as string | null | undefined;
        const head = mode === 'extend' ? t('Membership extended') : t('Membership activated');
        onResult({ tone: 'ok', text: exp ? `${head} — ${t('valid until')} ${fmtShortDate(exp)}.` : `${head} (${t('lifetime')}).` });
      } else {
        onResult({ tone: 'warn', text: t("The membership payment didn't complete — nothing was charged.") });
      }
      onClose();
    } catch (e) {
      setErr((e as Error)?.message ?? 'Could not start — please try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal visible transparent animationType="slide" statusBarTranslucent onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
        <View style={styles.sheet}>
          <View style={styles.head}>
            <LinearGradient colors={['#0b1220', '#131b2c', '#0b1220']} locations={[0, 0.55, 1]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={StyleSheet.absoluteFill} />
            <Svg style={StyleSheet.absoluteFill} pointerEvents="none">
              <Defs>
                <RadialGradient id="m1" cx="50%" cy="50%" r="50%">
                  <Stop offset="0" stopColor={accent} stopOpacity={0.22} />
                  <Stop offset="0.5" stopColor={accent} stopOpacity={0.15} />
                  <Stop offset="1" stopColor={accent} stopOpacity={0} />
                </RadialGradient>
              </Defs>
              <Circle cx="85%" cy="10%" r={190} fill="url(#m1)" />
            </Svg>
            <View style={styles.headRow}>
              <View style={styles.headLeft}>
                <View style={styles.crown}><Crown size={16} color="#f5d27e" strokeWidth={2.5} /></View>
                <View style={{ flexShrink: 1 }}>
                  <Text style={styles.title}>{mode === 'extend' ? t('Extend membership') : t('Sign up for membership')}</Text>
                  <Text style={styles.subline}>
                    {lifetime ? t('Lifetime membership — no expiry') : t('Adds {n} days of membership', { n: validDays })}
                  </Text>
                </View>
              </View>
              <Pressable onPress={onClose} hitSlop={10} style={{ padding: 6 }} accessibilityLabel={t('Close')}>
                <X size={16} color="rgba(255,255,255,0.4)" strokeWidth={2.5} />
              </Pressable>
            </View>
          </View>

          <ScrollView style={{ flexGrow: 0 }} contentContainerStyle={[styles.body, { paddingBottom: 20 + insets.bottom }]}>
            {pay.waiting ? (
              <View style={{ alignItems: 'center', gap: 10, paddingVertical: 20 }}>
                <ActivityIndicator color={gray[600]} />
                <Text style={{ color: gray[600], fontSize: 14.5 }}>{t('Confirming your membership…')}</Text>
                <Pressable onPress={pay.cancel} hitSlop={8}><Text style={{ color: '#dc2626', fontWeight: '600', fontSize: 14.5 }}>{t('I cancelled the payment')}</Text></Pressable>
              </View>
            ) : (
              <>
                {!!cfg.benefits?.length && (
                  <View style={{ marginBottom: 16 }}>
                    <Text style={styles.kicker}>{t('Member benefits').toUpperCase()}</Text>
                    <View style={{ gap: 6 }}>
                      {cfg.benefits.map((b, i) => (
                        <View key={i} style={styles.benefit}>
                          <Check size={16} color="#10b981" strokeWidth={2.75} style={{ marginTop: 2 }} />
                          <Text style={styles.benefitText}>{b}</Text>
                        </View>
                      ))}
                    </View>
                  </View>
                )}

                <View style={styles.sum}>
                  <View style={styles.sumRow}>
                    <Text style={styles.sumKey}>{t('Membership fee')}</Text>
                    <Text style={styles.fee}>{fmtRm(fee)}</Text>
                  </View>
                  <View style={[styles.sumRow, styles.sumLine]}>
                    <Text style={styles.sumKey}>{t('Valid')}</Text>
                    <Text style={styles.sumVal}>{`${fmtShortDate(fromIso)} → ${preview ? fmtShortDate(preview) : t('Lifetime')}`}</Text>
                  </View>
                </View>

                {!!err && <Text style={styles.err}>{t(err)}</Text>}

                {pay.card && fee > 0 && (
                  <View style={{ marginTop: 16 }}><PayMethodChoice card={pay.card} useCard={pay.useCard} onChange={pay.setUseCard} /></View>
                )}
                {pay.dialog}

                <Pressable onPress={go} disabled={busy || fee <= 0} style={({ pressed }) => [{ marginTop: 16, opacity: busy || fee <= 0 ? 0.6 : pressed ? 0.9 : 1 }]}>
                  <LinearGradient colors={['#0b1220', '#131b2c']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.pay}>
                    {busy && !pay.dialog
                      ? <><ActivityIndicator size="small" color="#fff" /><Text style={styles.payText}>{pay.useCard ? t('Charging…') : t('Redirecting…')}</Text></>
                      : <Text style={styles.payText}>{t('Pay')} {fmtRm(fee)}</Text>}
                  </LinearGradient>
                </Pressable>
                {!pay.useCard && <Text style={styles.note}>{t("You'll be redirected to our secure payment page.")}</Text>}
              </>
            )}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.7)', justifyContent: 'flex-end' },
  sheet: {
    backgroundColor: '#fff', borderTopLeftRadius: 24, borderTopRightRadius: 24, overflow: 'hidden', maxHeight: '86%',
    shadowColor: '#000', shadowOpacity: 0.25, shadowRadius: 50, shadowOffset: { width: 0, height: 25 }, elevation: 24,
  },
  head: { paddingHorizontal: 20, paddingTop: 20, paddingBottom: 20, overflow: 'hidden' },
  headRow: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between' },
  headLeft: { flexDirection: 'row', alignItems: 'center', gap: 12, flexShrink: 1 },
  crown: {
    width: 36, height: 36, borderRadius: 12, alignItems: 'center', justifyContent: 'center',
    backgroundColor: 'rgba(245,192,90,0.14)', borderWidth: 1, borderColor: 'rgba(245,192,90,0.3)',
  },
  title: { fontSize: 18, lineHeight: 22, fontWeight: '700', letterSpacing: -0.4, color: '#fff' },
  subline: { fontSize: 12.5, lineHeight: 18, marginTop: 2, color: 'rgba(255,255,255,0.55)' },
  body: { padding: 20 },
  kicker: { fontSize: 12.5, fontWeight: '700', letterSpacing: 0.8, color: gray[400], marginBottom: 8 },
  benefit: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  benefitText: { flex: 1, fontSize: 16, lineHeight: 22, color: gray[700] },
  sum: { borderRadius: 16, borderWidth: 1, borderColor: gray[100], backgroundColor: gray[50], paddingHorizontal: 16, paddingVertical: 14, gap: 10 },
  sumRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  sumLine: { paddingTop: 10, borderTopWidth: 1, borderTopColor: gray[200] },
  sumKey: { fontSize: 16, color: gray[500] },
  fee: { fontSize: 16, fontWeight: '900', color: gray[900], fontVariant: ['tabular-nums'] },
  sumVal: { fontSize: 16, fontWeight: '600', color: gray[800], flexShrink: 1, textAlign: 'right' },
  err: { marginTop: 12, fontSize: 14, color: '#dc2626', backgroundColor: '#fef2f2', borderRadius: 8, paddingHorizontal: 12, paddingVertical: 8 },
  pay: { borderRadius: 12, paddingVertical: 13, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  payText: { fontSize: 16, fontWeight: '700', color: '#fff' },
  note: { fontSize: 12.5, color: gray[400], textAlign: 'center', marginTop: 10 },
});
