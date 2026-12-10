// Reload (top-up), full screen: the balance as a dark card, 2-column amount
// cards (the picked one turns dark), custom amount, You pay / You receive,
// saved-card choice and a dark "Pay RM x" bar pinned to the bottom.
import { Check, X, Zap } from 'lucide-react-native';
import { useState } from 'react';
import { ActivityIndicator, Modal, Pressable, StyleSheet, Text, TextInput, useWindowDimensions, View } from 'react-native';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import { KeyboardBacking } from '@/components/KeyboardBacking';
import { DismissKeyboard } from '@/components/DismissKeyboard';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { usePayment } from '@/components/booking/Extras';
import { HeroBackground } from '@/components/HeroBackground';
import { PayMethodChoice } from '@/components/cards/SavedCardPay';
import { startPointsReload, type ReloadConfig } from '@/lib/extras';
import { useT } from '@/lib/i18n';
import { useSession } from '@/lib/session';
import { accentDeep, bf } from '@/lib/theme';

const fmtPts = (n: number) => n.toLocaleString('en-MY', { maximumFractionDigits: 2 });
const fmtRm = (n: number) => `RM ${n.toLocaleString('en-MY')}`;
const tabular = { fontVariant: ['tabular-nums' as const] };

export type ReloadResult = { tone: 'ok' | 'warn' | 'error'; text: string };

export function ReloadSheet({ cfg, pointsName, balance, onClose, onResult }: {
  cfg: ReloadConfig; pointsName: string; balance: number; onClose: () => void; onResult: (r: ReloadResult) => void;
}) {
  const { t } = useT();
  const insets = useSafeAreaInsets();
  const tierW = Math.floor((useWindowDimensions().width - 32 - 10) / 2);
  const { session } = useSession();
  const pay = usePayment(session!.token, { choiceShown: true });
  const [selected, setSelected] = useState<number | null>(cfg.tiers[0]?.amount ?? null);
  const [customText, setCustomText] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [focus, setFocus] = useState(false);

  const customAmount = customText ? Math.floor(parseInt(customText.replace(/[^\d]/g, ''), 10) || 0) : 0;
  const usingCustom = customText.length > 0;
  const amount = usingCustom ? customAmount : (selected ?? 0);
  const bonus = cfg.tiers.find(x => x.amount === amount)?.bonus ?? 0;
  const credited = amount + bonus;
  const belowMin = usingCustom && customAmount > 0 && customAmount < cfg.custom_min;
  const canPay = amount > 0 && !belowMin && !busy;

  const go = async () => {
    if (!canPay) return;
    setBusy(true); setErr(null);
    try {
      const out = await pay.run(byCard => startPointsReload(session!.token, amount, byCard), amount);
      if (out === 'cancelled') return;
      onResult(out === 'done'
        ? { tone: 'ok', text: `${fmtPts(credited)} ${pointsName} ${t('added')}.` }
        : { tone: 'warn', text: t("The reload payment didn't complete — nothing was charged and no {points} were added.", { points: pointsName }) });
      onClose();
    } catch (e) {
      setErr((e as Error)?.message ?? t('Could not start the reload — please try again.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal visible animationType="slide" statusBarTranslucent onRequestClose={onClose}>
      <DismissKeyboard style={[styles.page, { paddingTop: insets.top }]}>
        <View style={styles.top}>
          <Pressable onPress={onClose} hitSlop={10} style={styles.close} accessibilityLabel={t('Close')}>
            <X size={20} color={bf.ink} strokeWidth={2.4} />
          </Pressable>
        </View>

        <KeyboardAwareScrollView bottomOffset={48} style={{ flex: 1 }} contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
          <Text style={styles.pageTitle} accessibilityRole="header">{t('Reload {points}', { points: pointsName })}</Text>

          {/* Balance card */}
          <View style={styles.hero}>
            <HeroBackground watermark={false} />
            <View style={styles.heroRow}>
              <View style={styles.bolt}><Zap size={18} color={gold} strokeWidth={2.4} /></View>
              <Text style={styles.kicker}>{t('Current balance').toUpperCase()}</Text>
            </View>
            <Text style={[styles.balance, tabular]}>{fmtPts(balance)}</Text>
            <Text style={styles.heroSub}>{`1 ${pointsName.replace(/s$/i, '')} = RM 1 — ${t('usable on any booking')}`}</Text>
          </View>

          {pay.waiting ? (
            <View style={styles.wait}>
              <ActivityIndicator color={accentDeep} />
              <Text style={styles.waitText}>{t('Confirming your {points} reload…', { points: pointsName })}</Text>
              <Pressable onPress={pay.cancel} hitSlop={8}><Text style={styles.waitCancel}>{t('I cancelled the payment')}</Text></Pressable>
            </View>
          ) : (
            <>
              {cfg.tiers.length > 0 && (
                <>
                  <Text style={styles.section}>{t('Choose an amount').toUpperCase()}</Text>
                  <View style={styles.grid}>
                    {cfg.tiers.map(x => {
                      const on = !usingCustom && selected === x.amount;
                      return (
                        <Pressable key={x.amount} onPress={() => { setSelected(x.amount); setCustomText(''); }}
                          style={[styles.tier, { width: tierW }, on && styles.tierOn]}>
                          {on && <HeroBackground watermark={false} />}
                          {on && <View style={styles.check}><Check size={12} color={ink} strokeWidth={3.2} /></View>}
                          <Text style={[styles.tierKicker, on && { color: gold }]} numberOfLines={1}>{pointsName.toUpperCase()}</Text>
                          <Text style={[styles.tierAmt, tabular, on && { color: cream }]}>{x.amount.toLocaleString('en-MY')}</Text>
                          {x.bonus > 0 && (
                            <View style={styles.bonus}><Text style={styles.bonusText}>{`+${x.bonus.toLocaleString('en-MY')} ${t('reward')}`.toUpperCase()}</Text></View>
                          )}
                          <Text style={[styles.tierPay, on && { color: 'rgba(245,242,234,0.6)' }]}>{t('Pay')} {fmtRm(x.amount)}</Text>
                        </Pressable>
                      );
                    })}
                  </View>
                </>
              )}

              {cfg.custom_enabled && (
                <>
                  <Text style={styles.section}>
                    {t('Or a custom amount').toUpperCase()}
                    <Text style={styles.sectionMin}>{`  ·  ${t('min')} RM ${cfg.custom_min}`}</Text>
                  </Text>
                  <View style={[styles.inputBox, focus && styles.inputFocus, belowMin && styles.inputBad]}>
                    <Text style={styles.rm}>RM</Text>
                    <TextInput
                      value={customText}
                      onChangeText={v => setCustomText(v.split(/[.,]/)[0].replace(/[^\d]/g, ''))}
                      keyboardType="number-pad"
                      placeholder={t('e.g. {n}', { n: cfg.custom_min })}
                      placeholderTextColor={bf.muted2}
                      onFocus={() => setFocus(true)}
                      onBlur={() => setFocus(false)}
                      style={[styles.input, tabular]}
                    />
                  </View>
                  {belowMin && <Text style={styles.minErr}>{t('Minimum reload is RM {n}.', { n: cfg.custom_min })}</Text>}
                </>
              )}

              {amount > 0 && !belowMin && (
                <View style={styles.sum}>
                  <View style={styles.sumRow}>
                    <Text style={styles.sumKey}>{t('You pay')}</Text>
                    <Text style={[styles.sumVal, tabular]}>{fmtRm(amount)}</Text>
                  </View>
                  {bonus > 0 && (
                    <View style={styles.sumRow}>
                      <Text style={styles.sumKey}>{t('Reward')}</Text>
                      <Text style={[styles.sumVal, tabular, { color: accentDeep }]}>+{bonus.toLocaleString('en-MY')} {pointsName}</Text>
                    </View>
                  )}
                  <View style={[styles.sumRow, styles.sumTotal]}>
                    <Text style={[styles.sumKey, { color: bf.ink, fontWeight: '700' }]}>{t('You receive')}</Text>
                    <Text style={[styles.receive, tabular]}>{credited.toLocaleString('en-MY')} {pointsName}</Text>
                  </View>
                </View>
              )}

              {pay.card && amount > 0 && !belowMin && (
                <View style={{ marginTop: 14 }}><PayMethodChoice card={pay.card} useCard={pay.useCard} onChange={pay.setUseCard} /></View>
              )}
              {pay.dialog}

              {err && <Text style={styles.err}>{t(err)}</Text>}
            </>
          )}
        </KeyboardAwareScrollView>

        {!pay.waiting && (
          <View style={[styles.bar, { paddingBottom: 12 + insets.bottom }]}>
            <Pressable onPress={go} disabled={!canPay} style={({ pressed }) => [styles.pay, { opacity: !canPay ? 0.4 : pressed ? 0.88 : 1 }]}>
              {busy && !pay.dialog ? (
                <><ActivityIndicator size="small" color={gold} /><Text style={styles.payText}>{pay.useCard ? t('Charging…') : t('Redirecting to payment…')}</Text></>
              ) : amount > 0 ? (
                <><Zap size={17} color={gold} strokeWidth={2.5} /><Text style={styles.payText}>{t('Pay')} {fmtRm(amount)}</Text></>
              ) : (
                <Text style={styles.payText}>{t('Choose an amount')}</Text>
              )}
            </Pressable>
            <Text style={styles.note}>{t('Secure payment via HitPay. {points} are credited the moment payment completes.', { points: pointsName })}</Text>
          </View>
        )}
      </DismissKeyboard>
      <KeyboardBacking color={bf.ground} />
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
  bolt: { width: 34, height: 34, borderRadius: 11, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(233,207,156,0.12)', borderWidth: 1, borderColor: 'rgba(233,207,156,0.35)' },
  kicker: { fontSize: 12, fontWeight: '800', letterSpacing: 2.2, color: gold },
  balance: { fontSize: 38, lineHeight: 44, fontWeight: '900', letterSpacing: -1, color: cream, marginTop: 12 },
  heroSub: { fontSize: 13, color: 'rgba(245,242,234,0.6)', marginTop: 2 },
  section: { fontSize: 12.5, fontWeight: '800', letterSpacing: 1.8, color: bf.muted, marginLeft: 4, marginTop: 22, marginBottom: 10 },
  sectionMin: { fontWeight: '600', letterSpacing: 0.3 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  tier: { borderRadius: 18, padding: 14, backgroundColor: '#fff', borderWidth: 1, borderColor: bf.line, overflow: 'hidden' },
  tierOn: { backgroundColor: ink, borderColor: '#d4b066', borderWidth: 1.5 },
  check: { position: 'absolute', top: 12, right: 12, width: 20, height: 20, borderRadius: 10, backgroundColor: gold, alignItems: 'center', justifyContent: 'center' },
  tierKicker: { fontSize: 11, fontWeight: '800', letterSpacing: 1.2, color: bf.muted, paddingRight: 24 },
  tierAmt: { fontSize: 26, lineHeight: 30, fontWeight: '900', letterSpacing: -0.5, color: bf.ink, marginTop: 4 },
  bonus: { marginTop: 6, alignSelf: 'flex-start', borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2, backgroundColor: gold },
  bonusText: { fontSize: 11, fontWeight: '800', letterSpacing: 0.5, color: '#5a4520' },
  tierPay: { marginTop: 6, fontSize: 13, fontWeight: '600', color: bf.muted },
  inputBox: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#fff', borderRadius: 16, borderWidth: 1, borderColor: bf.line, paddingHorizontal: 16, height: 54 },
  inputFocus: { borderColor: '#c3a46f', borderWidth: 1.5 },
  inputBad: { borderColor: '#e08a76', borderWidth: 1.5 },
  rm: { fontSize: 16, fontWeight: '800', color: bf.muted, marginRight: 10 },
  input: { flex: 1, fontSize: 18, fontWeight: '700', color: bf.ink, paddingVertical: 0 },
  minErr: { fontSize: 13, color: '#a4381f', marginTop: 6, marginLeft: 4 },
  sum: { marginTop: 18, backgroundColor: '#fff', borderRadius: 20, borderWidth: 1, borderColor: bf.line, padding: 16, gap: 10 },
  sumRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  sumTotal: { borderTopWidth: 1, borderTopColor: bf.line, paddingTop: 12 },
  sumKey: { fontSize: 15, color: bf.muted },
  sumVal: { fontSize: 15, fontWeight: '800', color: bf.ink },
  receive: { fontSize: 18, fontWeight: '900', color: accentDeep },
  err: { marginTop: 14, fontSize: 14, color: '#a4381f', backgroundColor: 'rgba(164,56,31,0.08)', borderWidth: 1, borderColor: 'rgba(164,56,31,0.16)', borderRadius: 14, paddingHorizontal: 14, paddingVertical: 10 },
  wait: { marginTop: 18, alignItems: 'center', gap: 10, backgroundColor: '#fff', borderRadius: 20, borderWidth: 1, borderColor: bf.line, padding: 24 },
  waitText: { color: bf.ink2, fontSize: 15 },
  waitCancel: { color: '#a4381f', fontWeight: '700', fontSize: 14.5 },
  bar: { paddingHorizontal: 16, paddingTop: 12, backgroundColor: bf.ground, borderTopWidth: 1, borderTopColor: bf.line },
  pay: { height: 54, borderRadius: 16, backgroundColor: ink, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, boxShadow: '0 12px 24px -12px rgba(20,18,14,0.6)' },
  payText: { fontSize: 16.5, fontWeight: '800', color: cream, letterSpacing: 0.2 },
  note: { fontSize: 12, color: bf.muted, textAlign: 'center', marginTop: 8 },
});
