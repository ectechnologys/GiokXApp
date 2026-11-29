// "Pay with my saved card" pieces (web src/components/SavedCardPay.tsx):
// the two-row choice (saved card pre-selected / another way) and the
// "Charge RM x to Visa ••4242?" confirm — no payment page follows a card
// charge, so it is always asked first. The flow itself is usePayment
// (components/booking/Extras.tsx).
import { CreditCard, X } from 'lucide-react-native';
import { ActivityIndicator, Modal, Pressable, StyleSheet, Text, View } from 'react-native';

import { cardLabel, type SavedCard } from '@/lib/cards';
import { useT } from '@/lib/i18n';
import { accent, accentSoft, twGray as gray } from '@/lib/theme';
// Pop-up: plain Tailwind colours, like the web's modals (portaled outside .book-flow).

const rm = (n: number) => n.toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function ChoiceRow({ on, title, sub, onPress }: { on: boolean; title: string; sub: string; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} style={[st.row, on && { borderColor: accent, backgroundColor: accentSoft }]} accessibilityRole="radio" accessibilityState={{ checked: on }}>
      <View style={[st.radio, on && { borderColor: accent }]}>{on && <View style={st.dot} />}</View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={st.rowTitle}>{title}</Text>
        <Text style={st.rowSub}>{sub}</Text>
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

/** "Charge RM x to Visa ••4242?" — Confirm / (Pay another way) / Cancel. */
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
  return (
    <Modal visible transparent animationType="fade" onRequestClose={() => { if (!busy) onCancel(); }} statusBarTranslucent>
      <Pressable style={st.backdrop} onPress={() => { if (!busy) onCancel(); }}>
        <Pressable style={st.card} onPress={() => {}}>
          <View style={st.head}>
            <View style={st.headL}>
              <CreditCard size={16} color={accent} strokeWidth={2.25} />
              <Text style={st.title}>{t('Pay with your saved card')}</Text>
            </View>
            {!busy && <Pressable onPress={onCancel} hitSlop={10} accessibilityLabel={t('Close')}><X size={18} color={gray[400]} /></Pressable>}
          </View>
          <View style={st.body}>
            <Text style={st.q}>
              {amount != null
                ? t('Charge RM {amount} to {card}?', { amount: rm(amount), card: cardLabel(card) })
                : t('Charge this payment to {card}?', { card: cardLabel(card) })}
            </Text>
            {!!error && <View style={st.err}><Text style={st.errText}>{t(error)}</Text></View>}
          </View>
          <View style={st.btns}>
            {!error && (
              <Pressable onPress={onConfirm} disabled={busy} style={[st.primary, busy && { opacity: 0.6 }]}>
                {busy ? <><ActivityIndicator size="small" color="#fff" /><Text style={st.primaryText}>{t('Charging…')}</Text></>
                  : <Text style={st.primaryText}>{t('Confirm')}</Text>}
              </Pressable>
            )}
            {onOtherWay && (
              <Pressable onPress={onOtherWay} disabled={busy} style={[error ? st.primary : st.outline, busy && { opacity: 0.6 }]}>
                <Text style={error ? st.primaryText : st.outlineText}>{t('Pay another way')}</Text>
              </Pressable>
            )}
            <Pressable onPress={onCancel} disabled={busy} style={[st.outline, busy && { opacity: 0.6 }]}>
              <Text style={st.outlineText}>{error ? t('Close') : t('Cancel')}</Text>
            </Pressable>
          </View>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const st = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, borderRadius: 12, borderWidth: 1, borderColor: gray[200], backgroundColor: '#fff', paddingHorizontal: 12, paddingVertical: 10 },
  radio: { width: 16, height: 16, borderRadius: 8, borderWidth: 1.5, borderColor: gray[300], alignItems: 'center', justifyContent: 'center', marginTop: 2 },
  dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: accent },
  rowTitle: { fontSize: 16, fontWeight: '600', color: gray[900] },
  rowSub: { fontSize: 14, color: gray[500], marginTop: 1 },
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.4)', alignItems: 'center', justifyContent: 'center', padding: 16 },
  card: { width: '100%', maxWidth: 384, backgroundColor: '#fff', borderRadius: 16, overflow: 'hidden' },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 20, paddingVertical: 14, borderBottomWidth: 1, borderBottomColor: gray[100] },
  headL: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  title: { fontSize: 16, fontWeight: '700', color: gray[900] },
  body: { paddingHorizontal: 20, paddingVertical: 16 },
  q: { fontSize: 16, color: gray[700], lineHeight: 22 },
  err: { marginTop: 12, borderRadius: 8, backgroundColor: '#fef2f2', paddingHorizontal: 12, paddingVertical: 8 },
  errText: { fontSize: 14, color: '#b91c1c' },
  btns: { paddingHorizontal: 20, paddingBottom: 16, gap: 8 },
  primary: { flexDirection: 'row', gap: 6, alignItems: 'center', justifyContent: 'center', borderRadius: 12, paddingVertical: 11, backgroundColor: accent },
  primaryText: { fontSize: 16, fontWeight: '700', color: '#fff' },
  outline: { alignItems: 'center', borderRadius: 12, paddingVertical: 11, borderWidth: 1, borderColor: gray[200], backgroundColor: '#fff' },
  outlineText: { fontSize: 16, fontWeight: '600', color: gray[600] },
});
