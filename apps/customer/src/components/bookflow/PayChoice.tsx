// Checkout "How would you like to pay?" (web BookingFlowPage PayChoice):
// with a default saved card — pay now with it (pre-selected), pay now another
// way, or charge it after the job; without one — Pay now plus a pointer to
// Account → Payment methods.
import { StyleSheet, Text, View } from 'react-native';

import { ChoiceRow } from '@/components/cards/SavedCardPay';
import { cardLabel, type SavedCard } from '@/lib/cards';
import { useT } from '@/lib/i18n';
import { bf, gray } from '@/lib/theme';

export type PayPick = 'card' | 'other' | 'after';

export function PayChoice({ card, pick, onPick }: { card: SavedCard | null; pick: PayPick; onPick: (p: PayPick) => void }) {
  const { t } = useT();
  const name = card ? cardLabel(card) : '';
  return (
    <View style={st.box}>
      <Text style={st.h}>{t('How would you like to pay?')}</Text>
      {card ? (
        <>
          <ChoiceRow on={pick === 'card'} onPress={() => onPick('card')}
            title={t('Pay now with {card}', { card: name })} sub={t('Charged now — no payment page.')} />
          <ChoiceRow on={pick === 'other'} onPress={() => onPick('other')}
            title={t('Pay now another way')} sub={t('Online banking, e-wallet or another card.')} />
          <ChoiceRow on={pick === 'after'} onPress={() => onPick('after')}
            title={t('Charge my saved card after the job')} sub={t('{card} is charged automatically when the job is completed.', { card: name })} />
        </>
      ) : (
        <>
          <ChoiceRow on onPress={() => onPick('other')} title={t('Pay now')} sub={t('Pay online now to confirm your booking.')} />
          <Text style={st.note}>{t('Want to pay after the job instead? Add a card under My account → Payment methods.')}</Text>
        </>
      )}
    </View>
  );
}

const st = StyleSheet.create({
  box: { marginTop: 16, gap: 6, backgroundColor: bf.paper, borderWidth: 1, borderColor: bf.line, borderRadius: 14, padding: 14 },
  h: { fontSize: 14.5, fontWeight: '700', color: gray[900], marginBottom: 4 },
  note: { fontSize: 14, color: gray[500], marginTop: 4, lineHeight: 19 },
});
