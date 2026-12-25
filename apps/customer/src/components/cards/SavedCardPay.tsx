// "Pay with my saved card" pieces (web src/components/SavedCardPay.tsx):
// the two-row choice (saved card pre-selected / another way) and the
// "Charge RM x to Visa ••4242?" confirm — no payment page follows a card
// charge, so it is always asked first. The flow itself is usePayment
// (components/booking/Extras.tsx).
import { CreditCard } from 'lucide-react-native';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import { DarkFoot, Sheet, SheetHead } from '@/components/bookflow/atoms';
import { GOLD_TEXT, GOLD_TEXT_LIGHT, goldGlass } from '@/components/GoldFill';

import { cardLabel, type SavedCard } from '@/lib/cards';
import { useT } from '@/lib/i18n';
import { accent, accentSoft, twGray as gray } from '@/lib/theme';
// Pop-up: plain Tailwind colours, like the web's modals (portaled outside .book-flow).

const rm = (n: number) => n.toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** `locked`: shown greyed out with this reason, and can't be picked. */
/** `locked`: greyed out with that reason under it; `off`: greyed out, no reason. */
export function ChoiceRow({ on, title, sub, onPress, locked, off: offProp }: { on: boolean; title: string; sub: string; onPress: () => void; locked?: string; off?: boolean }) {
  const off = !!locked || !!offProp;
  return (
    <Pressable onPress={off ? undefined : onPress} disabled={off}
      style={[st.row, on && !off && { borderColor: accent, backgroundColor: accentSoft }, off && st.rowLocked]}
      accessibilityRole="radio" accessibilityState={{ checked: on && !off, disabled: off }}>
      <View style={[st.radio, on && !off && { borderColor: accent }, off && { opacity: 0.5 }]}>{on && !off && <View style={st.dot} />}</View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={[st.rowTitle, off && st.lockedText]}>{title}</Text>
        <Text style={[st.rowSub, off && st.lockedText]}>{sub}</Text>
        {!!locked && <Text style={st.lockedNote}>{locked}</Text>}
      </View>
    </Pressable>
  );
}

/** Two rows: the saved card (pre-selected by the caller) or another way. */
export function PayMethodChoice({ card, useCard, onChange }: { card: SavedCard; useCard: boolean; onChange: (useCard: boolean) => void }) {
  const { t } = useT();
  return (
    <View style={{ gap: 6 }}>
      <ChoiceRow on={useCard} onPress={() => onChange(true)}
        title={t('Pay with {card}', { card: cardLabel(card) })} sub={t('Charged now — no payment page.')} />
      <ChoiceRow on={!useCard} onPress={() => onChange(false)}
        title={t('Pay another way')} sub={t('Online banking, e-wallet or another card.')} />
    </View>
  );
}

/** "Charge RM x to Visa ••4242?" — Confirm / (Pay another way) / Cancel, in
 *  the booking flow's sheet look: dark charge card, dark footer, gold Confirm. */
export function CardChargeConfirm({ amount, card, busy, error, onConfirm, onCancel, onOtherWay }: {
  amount: number | null;
  card: SavedCard;
  busy: boolean;
  error?: string | null;
  onConfirm: () => void;
  onCancel: () => void;
  /** Pay the same thing on the HitPay page instead. */
  onOtherWay?: () => void;
}) {
  const { t } = useT();
  const close = () => { if (!busy) onCancel(); };
  return (
    <Sheet open onClose={close}>
      <SheetHead kicker={t('Saved card')} title={t('Pay with your saved card')} onClose={close} />
      <View style={st.body}>
        <View style={st.charge}>
          <View style={st.chargeTop}>
            <Text style={st.chargeK}>{t('Charge now')}</Text>
            <CreditCard size={16} color="#b9b3a3" strokeWidth={2.2} />
          </View>
          <Text style={st.chargeAmt}>{amount != null ? `RM ${rm(amount)}` : t('This payment')}</Text>
          <Text style={st.chargeSub}>{t('to {card} · no payment page', { card: cardLabel(card) })}</Text>
        </View>
        {!!error && <View style={st.err}><Text style={st.errText}>{t(error)}</Text></View>}
        {onOtherWay && !error && (
          <Pressable onPress={onOtherWay} disabled={busy} hitSlop={6} style={({ pressed }) => [st.other, (pressed || busy) && { opacity: 0.6 }]}>
            <Text style={st.otherText}>{t('Pay another way')}</Text>
          </Pressable>
        )}
      </View>
      <DarkFoot>
        <Pressable onPress={onCancel} disabled={busy} style={({ pressed }) => [st.cancel, (pressed || busy) && { opacity: 0.6 }]}>
          <Text style={st.cancelText}>{error ? t('Close') : t('Cancel')}</Text>
        </Pressable>
        {!error ? (
          <Pressable onPress={onConfirm} disabled={busy} style={({ pressed }) => [st.confirm, (pressed || busy) && { opacity: 0.75 }]}>
            {busy && <ActivityIndicator size="small" color={GOLD_TEXT} />}
            <Text style={st.confirmText}>{busy ? t('Charging…') : t('Confirm')}</Text>
          </Pressable>
        ) : onOtherWay ? (
          <Pressable onPress={onOtherWay} disabled={busy} style={({ pressed }) => [st.confirm, (pressed || busy) && { opacity: 0.75 }]}>
            <Text style={st.confirmText}>{t('Pay another way')}</Text>
          </Pressable>
        ) : null}
      </DarkFoot>
    </Sheet>
  );
}

const st = StyleSheet.create({
  rowLocked: { backgroundColor: '#f6f5f2' },
  lockedText: { color: '#a8a59d' },
  lockedNote: { marginTop: 3, fontSize: 12.5, fontWeight: '600', color: '#b4553b', lineHeight: 17 },
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, borderRadius: 12, borderWidth: 1, borderColor: gray[200], backgroundColor: '#fff', paddingHorizontal: 12, paddingVertical: 10 },
  radio: { width: 16, height: 16, borderRadius: 8, borderWidth: 1.5, borderColor: gray[300], alignItems: 'center', justifyContent: 'center', marginTop: 2 },
  dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: accent },
  rowTitle: { fontSize: 16, fontWeight: '600', color: gray[900] },
  rowSub: { fontSize: 14, color: gray[500], marginTop: 1 },
  body: { paddingHorizontal: 14, paddingTop: 4, paddingBottom: 14, gap: 8 },
  charge: { backgroundColor: '#29292f', borderRadius: 16, paddingVertical: 13, paddingHorizontal: 14 },
  chargeTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  chargeK: { fontSize: 11, fontWeight: '700', letterSpacing: 1.8, textTransform: 'uppercase', color: '#b9b3a3' },
  chargeAmt: { fontSize: 28, fontWeight: '800', color: GOLD_TEXT, marginTop: 2, letterSpacing: -0.3 },
  chargeSub: { fontSize: 13, color: '#b9b3a3', marginTop: 2 },
  other: { alignSelf: 'center', paddingVertical: 6, paddingHorizontal: 12 },
  otherText: { fontSize: 14, fontWeight: '700', color: GOLD_TEXT_LIGHT, textDecorationLine: 'underline' },
  cancel: { flex: 1, borderRadius: 14, paddingVertical: 12, alignItems: 'center', borderWidth: 1, borderColor: 'rgba(245,242,234,0.25)' },
  cancelText: { fontSize: 15, fontWeight: '700', color: '#f5f2ea' },
  confirm: { flex: 1, flexDirection: 'row', gap: 6, borderRadius: 14, paddingVertical: 12, alignItems: 'center', justifyContent: 'center', ...goldGlass },
  confirmText: { fontSize: 15, fontWeight: '700', color: GOLD_TEXT },
  err: { borderRadius: 8, backgroundColor: '#fef2f2', paddingHorizontal: 12, paddingVertical: 8 },
  errText: { fontSize: 14, color: '#b91c1c' },
});
