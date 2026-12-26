// Sign up for / Extend membership, full screen: a dark membership card with the
// fee and the window after paying, member benefits, saved-card choice and a
// dark "Pay RM x" bar pinned to the bottom. Paying goes
// through the same saved card / HitPay path as Reload (usePayment).
import { Check, Crown, X } from 'lucide-react-native';
import { useState } from 'react';
import { ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { usePayment } from '@/components/booking/Extras';
import { HeroBackground } from '@/components/HeroBackground';
import type { ReloadResult } from '@/components/credits/ReloadSheet';
import { PayMethodChoice } from '@/components/cards/SavedCardPay';
import { startMembership, type MembershipConfig } from '@/lib/extras';
import { fmtShortDate, useT } from '@/lib/i18n';
import { queryClient } from '@/lib/queries';
import { useSession } from '@/lib/session';
import { accentDeep, bf } from '@/lib/theme';

const fmtRm = (n: number) => `RM ${n.toLocaleString('en-MY', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export function MembershipSheet({ mode, cfg, currentExpires, onClose, onResult }: {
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
  // What this payment buys (web/server finalizeMembership): sign-up starts today
  // and counts its first day; extend stacks a whole period onto the current
  // expiry, so it shows only the added days (day after the current expiry → new
  // expiry), not the old window, which would read as if it were being re-bought.
  const stacking = mode === 'extend' && !!currentExpires;
  const fromIso = (() => {
    if (!stacking) return iso(new Date());
    const d = new Date(`${currentExpires!.slice(0, 10)}T00:00:00`);
    d.setDate(d.getDate() + 1);
    return iso(d);
  })();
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
      setErr((e as Error)?.message ?? t('Could not start — please try again.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal visible animationType="slide" statusBarTranslucent onRequestClose={onClose}>
      <View style={[styles.page, { paddingTop: insets.top }]}>
        <View style={styles.top}>
          <Pressable onPress={() => { if (pay.waiting) pay.cancel(); else onClose(); }} hitSlop={10} style={styles.close} accessibilityLabel={t('Close')}>
            <X size={20} color={bf.ink} strokeWidth={2.4} />
          </Pressable>
        </View>

        <ScrollView style={{ flex: 1 }} contentContainerStyle={styles.body}>
          <Text style={styles.pageTitle} accessibilityRole="header">{mode === 'extend' ? t('Extend membership') : t('Sign up for membership')}</Text>

          {/* Membership card: fee and the window after paying */}
          <View style={styles.hero}>
            <HeroBackground />
            <View style={styles.heroRow}>
              <View style={styles.crown}><Crown size={18} color={gold} strokeWidth={2.4} /></View>
              <Text style={styles.kicker}>{t('Membership').toUpperCase()}</Text>
            </View>
            <Text style={styles.fee}>{fmtRm(fee)}</Text>
            <Text style={styles.heroSub}>
              {lifetime ? t('Lifetime membership — no expiry') : t('Adds {n} days of membership', { n: validDays })}
            </Text>
            <View style={styles.valid}>
              <Text style={styles.validKey}>{t('Valid').toUpperCase()}</Text>
              <Text style={styles.validVal}>{`${fmtShortDate(fromIso)} → ${preview ? fmtShortDate(preview) : t('Lifetime')}`}</Text>
            </View>
          </View>

          {pay.waiting ? (
            <View style={styles.wait}>
              <ActivityIndicator color={accentDeep} />
              <Text style={styles.waitText}>{t('Confirming your membership…')}</Text>
            </View>
          ) : (
            <>
              {!!cfg.benefits?.length && (
                <>
                  <Text style={styles.section}>{t('Member benefits').toUpperCase()}</Text>
                  <View style={styles.card}>
                    {cfg.benefits.map((b, i) => (
                      <View key={i} style={styles.benefit}>
                        <View style={styles.tick}><Check size={12} color={accentDeep} strokeWidth={3} /></View>
                        <Text style={styles.benefitText}>{b}</Text>
                      </View>
                    ))}
                  </View>
                </>
              )}

              {pay.card && fee > 0 && (
                <View style={{ marginTop: 16 }}><PayMethodChoice card={pay.card} useCard={pay.useCard} onChange={pay.setUseCard} /></View>
              )}
              {pay.dialog}

              {!!err && <Text style={styles.err}>{t(err)}</Text>}
            </>
          )}
        </ScrollView>

        {!pay.waiting && (
          <View style={[styles.bar, { paddingBottom: 12 + insets.bottom }]}>
            <Pressable onPress={go} disabled={busy || fee <= 0} style={({ pressed }) => [styles.pay, { opacity: busy || fee <= 0 ? 0.5 : pressed ? 0.88 : 1 }]}>
              {busy && !pay.dialog
                ? <><ActivityIndicator size="small" color={gold} /><Text style={styles.payText}>{pay.useCard ? t('Charging…') : t('Redirecting…')}</Text></>
                : <><Crown size={17} color={gold} strokeWidth={2.4} /><Text style={styles.payText}>{t('Pay')} {fmtRm(fee)}</Text></>}
            </Pressable>
            {!pay.useCard && <Text style={styles.note}>{t("You'll be redirected to our secure payment page.")}</Text>}
          </View>
        )}
      </View>
    </Modal>
  );
}

const ink = '#29292f';
const cream = '#f5f2ea';
const gold = '#e9cf9c';

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: bf.ground },
  top: { paddingHorizontal: 12, paddingTop: 8, paddingBottom: 4 },
  close: { width: 40, height: 40, borderRadius: 20, backgroundColor: '#fff', borderWidth: 1, borderColor: bf.line, alignItems: 'center', justifyContent: 'center' },
  body: { padding: 16, paddingTop: 4, paddingBottom: 24 },
  pageTitle: { fontSize: 28, fontWeight: '800', color: bf.ink, letterSpacing: -0.5, marginLeft: 4, marginBottom: 14 },
  hero: { backgroundColor: ink, borderRadius: 22, padding: 18, overflow: 'hidden', boxShadow: '0 18px 36px -20px rgba(20,18,14,0.7)' },
  heroRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  crown: { width: 34, height: 34, borderRadius: 11, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(233,207,156,0.12)', borderWidth: 1, borderColor: 'rgba(233,207,156,0.35)' },
  kicker: { fontSize: 12, fontWeight: '800', letterSpacing: 2.2, color: gold },
  fee: { fontSize: 38, lineHeight: 44, fontWeight: '900', letterSpacing: -1, color: cream, marginTop: 12, fontVariant: ['tabular-nums'] },
  heroSub: { fontSize: 13.5, color: 'rgba(245,242,234,0.65)', marginTop: 2 },
  valid: { marginTop: 14, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10, borderRadius: 14, paddingHorizontal: 14, paddingVertical: 11, backgroundColor: 'rgba(233,207,156,0.1)', borderWidth: 1, borderColor: 'rgba(233,207,156,0.3)' },
  validKey: { fontSize: 11.5, fontWeight: '800', letterSpacing: 1.6, color: gold },
  validVal: { fontSize: 14.5, fontWeight: '700', color: cream, flexShrink: 1, textAlign: 'right' },
  section: { fontSize: 12.5, fontWeight: '800', letterSpacing: 1.8, color: bf.muted, marginLeft: 4, marginTop: 22, marginBottom: 10 },
  card: { backgroundColor: '#fff', borderRadius: 20, borderWidth: 1, borderColor: bf.line, padding: 16, gap: 10 },
  benefit: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  tick: { width: 20, height: 20, borderRadius: 10, backgroundColor: 'rgba(195,164,111,0.18)', alignItems: 'center', justifyContent: 'center', marginTop: 1 },
  benefitText: { flex: 1, fontSize: 15, lineHeight: 21, color: bf.ink2 },
  err: { marginTop: 14, fontSize: 14, color: '#a4381f', backgroundColor: 'rgba(164,56,31,0.08)', borderWidth: 1, borderColor: 'rgba(164,56,31,0.16)', borderRadius: 14, paddingHorizontal: 14, paddingVertical: 10 },
  wait: { marginTop: 18, alignItems: 'center', gap: 10, backgroundColor: '#fff', borderRadius: 20, borderWidth: 1, borderColor: bf.line, padding: 24 },
  waitText: { color: bf.ink2, fontSize: 15 },
  bar: { paddingHorizontal: 16, paddingTop: 12, backgroundColor: bf.ground, borderTopWidth: 1, borderTopColor: bf.line },
  pay: { height: 54, borderRadius: 16, backgroundColor: ink, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, boxShadow: '0 12px 24px -12px rgba(20,18,14,0.6)' },
  payText: { fontSize: 16.5, fontWeight: '800', color: cream, letterSpacing: 0.2 },
  note: { fontSize: 12, color: bf.muted, textAlign: 'center', marginTop: 8 },
});
