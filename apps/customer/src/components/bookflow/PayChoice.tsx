// Checkout "How would you like to pay?" (web BookingFlowPage PayChoice):
// with a default saved card — pay now with it (pre-selected), pay now another
// way, or charge it after the job; without one — Pay now plus a pointer to
// Account → Payment methods. A restricted customer (Settings → Restricted
// Period → Pay Now Only) sees the "after the job" option greyed out with the reason.
import { StyleSheet, Text, View } from 'react-native';

import { CardLogo } from '@/components/account/CardLogo';
import { ChoiceRow } from '@/components/cards/SavedCardPay';
import { cardLabel, type SavedCard } from '@/lib/cards';
import { useT } from '@/lib/i18n';
import { bf, gray } from '@/lib/theme';

export type PayPick = 'card' | 'other' | 'after';

export function PayChoice({ card, allowAfter = true, pick: picked, onPick, covered = false }: { card: SavedCard | null; allowAfter?: boolean; pick: PayPick; onPick: (p: PayPick) => void; covered?: boolean }) {
  const { t } = useT();
  // Credit covers the whole booking: nothing to pay, so no way to pay is
  // picked and the choices are greyed out (2026-12-25, web parity).
  const pick: PayPick | null = covered ? null : picked;
  const name = card ? cardLabel(card) : '';
  return (
    <View style={st.box}>
      <View style={st.hRow}>
        <Text style={st.h}>{t('How would you like to pay?')}</Text>
        {card && <CardLogo brand={card.brand} />}
      </View>
      {covered && <Text style={[st.note, { marginTop: 0, marginBottom: 4 }]}>{t('Fully covered by your credits — no payment needed.')}</Text>}
      {card ? (
        <>
          <ChoiceRow on={pick === 'card'} off={covered} onPress={() => onPick('card')}
            title={t('Pay now with {card}', { card: name })} sub={t('Charged now — no payment page.')} />
          <ChoiceRow on={pick === 'other'} off={covered} onPress={() => onPick('other')}
            title={t('Pay now another way')} sub={t('Online banking, e-wallet or another card.')} />
          <ChoiceRow on={pick === 'after'} off={covered} onPress={() => onPick('after')}
            title={t('Charge my saved card after the job')} sub={t('{card} is charged automatically when the job is completed.', { card: name })}
            locked={allowAfter ? undefined : t('Not available while your account is restricted. Please pay now.')} />
        </>
      ) : (
        <>
          <ChoiceRow on={!covered} off={covered} onPress={() => onPick('other')} title={t('Pay now')} sub={t('Pay online now to confirm your booking.')} />
          {allowAfter && <Text style={st.note}>{t('Want to pay after the job instead? Add a card under My account → Payment methods.')}</Text>}
        </>
      )}
    </View>
  );
}

const st = StyleSheet.create({
  box: { marginTop: 16, gap: 6, backgroundColor: '#fff', borderWidth: 1, borderColor: bf.line, borderRadius: 20, padding: 16 },
  hRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginBottom: 4 },
  h: { flex: 1, fontSize: 16, fontWeight: '700', color: gray[900] },
  note: { fontSize: 14, color: gray[500], marginTop: 4, lineHeight: 19 },
});
