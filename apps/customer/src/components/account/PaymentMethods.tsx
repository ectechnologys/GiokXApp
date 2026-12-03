// Account → Payment methods (web CustomerProfilePage PaymentMethodsCard):
// saved cards with Make default / remove, and "Add a card", which opens
// HitPay's own save-card page. The page comes back through /app-return/… as
// <app link>/account?card_ref=<id>; the card is then read back from HitPay
// (confirm), asked again a few times while HitPay is still attaching it and
// while the server's RM 2.00 card check (charge + refund) runs.
// Remove rules are the server's (customer-cards): the default card goes only
// when it is the only card and no booking is unpaid.
import * as Linking from 'expo-linking';
import * as WebBrowser from 'expo-web-browser';
import { Check, CreditCard, Plus, Trash2 } from 'lucide-react-native';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, StyleSheet, Text, View } from 'react-native';

import { GOLD_INK, GoldFill, goldEdge } from '@/components/GoldFill';
import { InfoCard } from '@/components/web';
import { ApiError } from '@/lib/api';
import {
  addCard, cardBrand, cardLabel, cardRefOf, cardsKey, confirmCard, removeCard, setDefaultCard, useCards, type SavedCard,
} from '@/lib/cards';
import { useT } from '@/lib/i18n';
import { queryClient } from '@/lib/queries';
import { accent, gray } from '@/lib/theme';

export function PaymentMethods({ token }: { token: string }) {
  const { t } = useT();
  const q = useCards(token);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const handled = useRef(new Set<string>());

  const putCards = (cards: SavedCard[], unpaid?: boolean) =>
    queryClient.setQueryData(cardsKey(token), (old: any) => ({ ok: true, enabled: old?.enabled ?? true, unpaid: unpaid ?? old?.unpaid ?? false, cards }));

  // Back from HitPay: read the new card. HitPay may take a moment to attach it.
  const confirmRef = async (ref: string) => {
    if (handled.current.has(ref)) return;
    handled.current.add(ref);
    setErr(null); setNote(null); setBusy('confirm');
    // 'testing' = the RM 2.00 card check is still running in another call.
    for (let i = 0; i < 8; i++) {
      try {
        const r = await confirmCard(token, ref);
        putCards(r.cards, r.unpaid);
        setNote(r.test_refunded ? t('Card saved. The RM 2.00 check was refunded.') : t('Card saved. The RM 2.00 check will be refunded shortly.'));
        break;
      } catch (e) {
        const code = e instanceof ApiError ? e.code : '';
        if ((code !== 'not_attached' && code !== 'testing') || i === 7) { setErr((e as Error).message); break; }
        await new Promise(res => setTimeout(res, 2000));
      }
    }
    setBusy(null);
  };

  // Back from HitPay's save-card page (lib/payReturn.ts).
  useEffect(() => {
    const sub = Linking.addEventListener('url', ({ url }) => { const ref = cardRefOf(url); if (ref) void confirmRef(ref); });
    return () => sub.remove();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  if (!q.data?.enabled && busy !== 'confirm') return null;
  const cards = q.data?.cards ?? [];
  const unpaid = q.data?.unpaid === true;

  const run = async (id: string, fn: () => Promise<{ cards: SavedCard[]; unpaid?: boolean }>, done: string) => {
    setErr(null); setNote(null); setBusy(id);
    try { const r = await fn(); putCards(r.cards, r.unpaid); setNote(done); }
    catch (e) { setErr((e as Error).message); }
    finally { setBusy(null); }
  };

  const startAdd = async () => {
    setErr(null); setNote(null); setBusy('add');
    try {
      const { url } = await addCard(token);
      // Same browser tab as the payments: HitPay's page returns through
      // /app-return/… to <app link>/account?card_ref=…, caught by the link
      // listener above. Closed without saving → the button frees up.
      setBusy(null);
      await WebBrowser.openBrowserAsync(url);
    } catch (e) {
      setErr((e as Error).message);
      setBusy(null);
    }
  };

  const askRemove = (c: SavedCard) => {
    Alert.alert(t('Remove {card}?', { card: cardLabel(c) }), undefined, [
      { text: t('Cancel'), style: 'cancel' },
      { text: t('Remove'), style: 'destructive', onPress: () => run(c.id, () => removeCard(token, c.id), t('Card removed.')) },
    ]);
  };

  return (
    <InfoCard title={t('Payment methods')} icon={<CreditCard size={16} color={accent} />}>
      <Text style={st.intro}>
        {t('Save a card to pay for a booking after the job is done. Your default card is charged automatically once the job is completed.')}
      </Text>
      {cards.length > 0 && (
        <View style={st.list}>
          {cards.map((c, i) => {
            const canRemove = !c.is_default || (cards.length === 1 && !unpaid);
            return (
              <View key={c.id} style={[st.row, i > 0 && st.rowLine]}>
                <View style={st.logo}><Text style={st.logoText}>{cardBrand(c.brand).slice(0, 4).toUpperCase()}</Text></View>
                <View style={st.name}>
                  <Text style={st.nameText}>{cardLabel(c)}</Text>
                  {c.is_default && <View style={st.def}><Text style={st.defText}>{t('Default')}</Text></View>}
                </View>
                {!c.is_default && (
                  <Pressable disabled={!!busy} onPress={() => run(c.id, () => setDefaultCard(token, c.id), t('Default card changed.'))}
                    style={[st.mk, !!busy && { opacity: 0.5 }]}>
                    <Text style={st.mkText}>{busy === c.id ? '…' : t('Make default')}</Text>
                  </Pressable>
                )}
                {canRemove && (
                  <Pressable disabled={!!busy} onPress={() => askRemove(c)} hitSlop={8} accessibilityLabel={t('Remove card')}
                    style={[{ padding: 6 }, !!busy && { opacity: 0.5 }]}>
                    <Trash2 size={16} color={gray[400]} />
                  </Pressable>
                )}
              </View>
            );
          })}
        </View>
      )}
      {(cards.length > 1 || (cards.length === 1 && unpaid)) && (
        <Text style={st.hint}>
          {cards.length > 1
            ? t('To remove your default card, make another card the default first.')
            : t('You have a booking that isn’t paid yet, so this card stays. Add another card to remove it.')}
        </Text>
      )}
      {!!err && <View style={st.err}><Text style={st.errText}>{t(err)}</Text></View>}
      {!!note && !err && (
        <View style={st.ok}><Check size={12} color="#086048" strokeWidth={3} /><Text style={st.okText}>{note}</Text></View>
      )}
      <Text style={st.check}>{t('Saving a card charges RM 2.00 to check it works, refunded straight away.')}</Text>
      <Pressable onPress={startAdd} disabled={!!busy} style={[st.add, !!busy && { opacity: 0.6 }]}>
        <GoldFill />
        {busy === 'add' || busy === 'confirm'
          ? <ActivityIndicator size="small" color={GOLD_INK} />
          : <Plus size={15} color={GOLD_INK} strokeWidth={2.6} />}
        <Text style={st.addText}>{busy === 'confirm' ? t('Saving your card…') : t('Add a card')}</Text>
      </Pressable>
    </InfoCard>
  );
}

const st = StyleSheet.create({
  intro: { fontSize: 14, color: gray[500], lineHeight: 20 },
  list: { borderRadius: 12, borderWidth: 1, borderColor: gray[200], overflow: 'hidden' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 14, paddingVertical: 12, backgroundColor: '#fff' },
  rowLine: { borderTopWidth: 1, borderTopColor: gray[200] },
  logo: { width: 36, height: 36, borderRadius: 18, backgroundColor: accent, alignItems: 'center', justifyContent: 'center' },
  logoText: { fontSize: 11.5, fontWeight: '800', fontStyle: 'italic', color: '#fff' },
  name: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  nameText: { fontSize: 16, fontWeight: '500', color: gray[900] },
  def: { backgroundColor: gray[100], borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2 },
  defText: { fontSize: 12.5, fontWeight: '600', color: gray[500] },
  mk: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8, borderWidth: 1, borderColor: gray[200], backgroundColor: '#fff' },
  mkText: { fontSize: 14, fontWeight: '600', color: gray[700] },
  hint: { fontSize: 12.5, color: gray[400] },
  check: { fontSize: 12.5, lineHeight: 17, color: gray[500], marginBottom: -4 },
  err: { borderRadius: 8, backgroundColor: 'rgba(164,56,31,0.08)', borderWidth: 1, borderColor: 'rgba(164,56,31,0.16)', paddingHorizontal: 12, paddingVertical: 8 },
  errText: { fontSize: 14, color: '#a4381f' },
  ok: { flexDirection: 'row', alignItems: 'center', gap: 6, borderRadius: 8, backgroundColor: 'rgba(8,96,72,0.08)', borderWidth: 1, borderColor: 'rgba(8,96,72,0.16)', paddingHorizontal: 12, paddingVertical: 8 },
  okText: { fontSize: 14, color: '#086048' },
  add: { alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: accent, borderRadius: 999, paddingHorizontal: 18, paddingVertical: 10, ...goldEdge },
  addText: { fontSize: 14, fontWeight: '800', color: GOLD_INK, letterSpacing: 0.2 },
});
