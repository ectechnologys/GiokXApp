// Payment methods page (web CustomerProfilePage PaymentMethodsCard): the
// default card drawn as a dark card, the saved cards list,
// saved cards with Make default / remove, and "Add a card", which opens
// HitPay's own save-card page. The page comes back through /app-return/… as
// <app link>/account?card_ref=<id>; the card is then read back from HitPay
// (confirm), asked again a few times while HitPay is still attaching it and
// while the server's RM 2.00 card check (charge + refund) runs.
// Remove rules are the server's (customer-cards): the default card goes only
// when it is the only card and no booking is unpaid.
import * as Linking from 'expo-linking';
import { Check, Clock, CreditCard, Plus, RotateCcw, ShieldCheck, Trash2, TriangleAlert } from 'lucide-react-native';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, StyleSheet, Text, View } from 'react-native';

import { CardLogo } from '@/components/account/CardLogo';
import { GOLD_TEXT_LIGHT, goldGlassLight } from '@/components/GoldFill';
import { HeroBackground } from '@/components/HeroBackground';
import { ApiError } from '@/lib/api';
import {
  addCard, cardLabel, cardRefOf, cardsKey, confirmCard, removeCard, setDefaultCard, useCards, type SavedCard,
} from '@/lib/cards';
import { useT } from '@/lib/i18n';
import { openCheckout } from '@/lib/payReturn';
import { queryClient } from '@/lib/queries';
import { accentDeep, bf } from '@/lib/theme';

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
      const back = await openCheckout(url); // iPhone hands the link back here
      const ref = back ? cardRefOf(back) : null;
      if (ref) void confirmRef(ref);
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

  const def = cards.find(c => c.is_default) ?? cards[0] ?? null;

  return (
    <View style={st.wrap}>
      {/* The default card, drawn as a card */}
      <View style={st.hero}>
        <HeroBackground watermark={false} />
        <View style={st.heroTop}>
          <Text style={st.kicker}>{(def ? t('Default card') : t('No card saved')).toUpperCase()}</Text>
          {def ? <CardLogo brand={def.brand} /> : <CreditCard size={22} color={gold} strokeWidth={2} />}
        </View>
        {def ? (
          <>
            <View style={st.chip}><View style={st.chipLine} /><View style={[st.chipLine, { top: 15 }]} /></View>
            <Text style={st.number}>{`•••• •••• •••• ${def.last4}`}</Text>
            <Text style={st.heroSub}>{t('Charged automatically once the job is completed.')}</Text>
          </>
        ) : (
          <>
            <Text style={st.heroTitle}>{t('Pay after the job is done')}</Text>
            <Text style={st.heroSub}>{t('Save a card to pay for a booking after the job is done. Your default card is charged automatically once the job is completed.')}</Text>
          </>
        )}
      </View>

      {/* Stand-out warning: a declined after-the-job charge can restrict the account (web). */}
      <View style={st.warn} accessibilityRole="summary">
        <TriangleAlert size={18} color="#b7791f" strokeWidth={2.3} style={{ marginTop: 1 }} />
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={st.warnTitle}>{t('Important: automatic payments')}</Text>
          <Text style={st.warnText}>{t('Please ensure your saved card is valid and has sufficient funds or available credit. If the automatic charge after a completed service is declined (for example, due to insufficient funds), restrictions may be placed on your account.')}</Text>
        </View>
      </View>

      {!!err && <View style={st.err}><Text style={st.errText}>{t(err)}</Text></View>}
      {!!note && !err && (
        <View style={st.ok}><Check size={14} color="#086048" strokeWidth={3} /><Text style={st.okText}>{note}</Text></View>
      )}

      {cards.length > 0 && (
        <View style={{ gap: 8 }}>
          <Text style={st.section}>{t('Your cards').toUpperCase()}</Text>
          <View style={st.list}>
            {cards.map((c, i) => {
              const canRemove = !c.is_default || (cards.length === 1 && !unpaid);
              return (
                <View key={c.id} style={[st.row, i > 0 && st.rowLine]}>
                  <CardLogo brand={c.brand} />
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text style={st.nameText} numberOfLines={1}>{cardLabel(c)}</Text>
                    {c.is_default
                      ? <View style={st.def}><Check size={11} color={gold} strokeWidth={3} /><Text style={st.defText}>{t('Default').toUpperCase()}</Text></View>
                      : <Text style={st.rowSub}>{t('Saved card')}</Text>}
                  </View>
                  {!c.is_default && (
                    <Pressable disabled={!!busy} onPress={() => run(c.id, () => setDefaultCard(token, c.id), t('Default card changed.'))}
                      style={[st.mk, !!busy && { opacity: 0.5 }]}>
                      <Text style={st.mkText}>{busy === c.id ? '…' : t('Make default')}</Text>
                    </Pressable>
                  )}
                  {canRemove && (
                    <Pressable disabled={!!busy} onPress={() => askRemove(c)} hitSlop={8} accessibilityLabel={t('Remove card')}
                      style={[st.trash, !!busy && { opacity: 0.5 }]}>
                      <Trash2 size={15} color={danger} strokeWidth={2.2} />
                    </Pressable>
                  )}
                </View>
              );
            })}
          </View>
          {(cards.length > 1 || (cards.length === 1 && unpaid)) && (
            <Text style={st.hint}>
              {cards.length > 1
                ? t('To remove your default card, make another card the default first.')
                : t('You have a booking that isn’t paid yet, so this card stays. Add another card to remove it.')}
            </Text>
          )}
        </View>
      )}

      <Pressable onPress={startAdd} disabled={!!busy} style={({ pressed }) => [st.add, (!!busy || pressed) && { opacity: 0.7 }]}>
        {busy === 'add' || busy === 'confirm'
          ? <ActivityIndicator size="small" color={GOLD_TEXT_LIGHT} />
          : <Plus size={17} color={GOLD_TEXT_LIGHT} strokeWidth={2.6} />}
        <Text style={st.addText}>{busy === 'confirm' ? t('Saving your card…') : cards.length ? t('Add another card') : t('Add a card')}</Text>
      </Pressable>

      {/* How it works */}
      <View style={st.info}>
        <Text style={st.infoTitle}>{t('How it works')}</Text>
        <InfoRow icon={<ShieldCheck size={16} color={accentDeep} strokeWidth={2.3} />} text={t('You enter your card on HitPay’s secure payment page.')} />
        <InfoRow icon={<Clock size={16} color={accentDeep} strokeWidth={2.3} />} text={t('Your default card is charged automatically once the job is completed.')} />
        <InfoRow icon={<RotateCcw size={16} color={accentDeep} strokeWidth={2.3} />} text={t('Saving a card charges RM 2.00 to check it works, refunded straight away.')} />
      </View>
    </View>
  );
}

function InfoRow({ icon, text }: { icon: React.ReactNode; text: string }) {
  return (
    <View style={st.infoRow}>
      <View style={st.infoTile}>{icon}</View>
      <Text style={st.infoText}>{text}</Text>
    </View>
  );
}

const ink = '#29292f';
const cream = '#f5f2ea';
const gold = '#e9cf9c';
const danger = '#a4381f';

const st = StyleSheet.create({
  warn: { flexDirection: 'row', gap: 10, backgroundColor: '#fdf3e1', borderWidth: 1, borderColor: '#f0d9a8', borderRadius: 16, paddingHorizontal: 14, paddingVertical: 12 },
  warnTitle: { fontSize: 15, fontWeight: '700', color: '#7a4a0c' },
  warnText: { fontSize: 13.5, color: '#8a5a1c', lineHeight: 19, marginTop: 3 },
  wrap: { gap: 16 },
  hero: { backgroundColor: ink, borderRadius: 22, padding: 20, gap: 10, overflow: 'hidden', minHeight: 190, boxShadow: '0 18px 36px -20px rgba(20,18,14,0.7)' },
  heroTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  kicker: { fontSize: 12, fontWeight: '800', letterSpacing: 2.4, color: gold },
  chip: { width: 44, height: 32, borderRadius: 7, backgroundColor: '#d9bd84', borderWidth: 1, borderColor: '#f1dcae', marginTop: 8, overflow: 'hidden' },
  chipLine: { position: 'absolute', left: 0, right: 0, top: 9, height: 1, backgroundColor: 'rgba(90,69,32,0.35)' },
  number: { fontSize: 22, fontWeight: '700', color: cream, letterSpacing: 2.5, fontVariant: ['tabular-nums'], marginTop: 4 },
  heroTitle: { fontSize: 22, fontWeight: '800', color: cream, marginTop: 6 },
  heroSub: { fontSize: 13.5, lineHeight: 19, color: 'rgba(245,242,234,0.65)' },
  section: { fontSize: 12.5, fontWeight: '800', letterSpacing: 2, color: bf.muted, marginLeft: 4 },
  list: { borderRadius: 20, borderWidth: 1, borderColor: bf.line, backgroundColor: '#fff', overflow: 'hidden' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 14, paddingVertical: 14 },
  rowLine: { borderTopWidth: 1, borderTopColor: bf.line },
  nameText: { fontSize: 16, fontWeight: '800', color: bf.ink },
  rowSub: { fontSize: 13, color: bf.muted, marginTop: 2 },
  def: { flexDirection: 'row', alignItems: 'center', gap: 4, alignSelf: 'flex-start', backgroundColor: ink, borderRadius: 999, paddingHorizontal: 8, paddingVertical: 3, marginTop: 4 },
  defText: { fontSize: 10.5, fontWeight: '800', letterSpacing: 1, color: gold },
  mk: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 999, ...goldGlassLight },
  mkText: { fontSize: 13, fontWeight: '800', color: GOLD_TEXT_LIGHT },
  trash: { width: 34, height: 34, borderRadius: 17, backgroundColor: 'rgba(164,56,31,0.08)', alignItems: 'center', justifyContent: 'center' },
  hint: { fontSize: 13, lineHeight: 18, color: bf.muted, marginHorizontal: 4 },
  err: { borderRadius: 14, backgroundColor: 'rgba(164,56,31,0.08)', borderWidth: 1, borderColor: 'rgba(164,56,31,0.16)', paddingHorizontal: 14, paddingVertical: 10 },
  errText: { fontSize: 14, color: danger },
  ok: { flexDirection: 'row', alignItems: 'center', gap: 8, borderRadius: 14, backgroundColor: 'rgba(8,96,72,0.08)', borderWidth: 1, borderColor: 'rgba(8,96,72,0.16)', paddingHorizontal: 14, paddingVertical: 10 },
  okText: { flex: 1, fontSize: 14, color: '#086048' },
  add: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, height: 52, borderRadius: 16, ...goldGlassLight },
  addText: { fontSize: 15.5, fontWeight: '800', color: GOLD_TEXT_LIGHT, letterSpacing: 0.2 },
  info: { borderRadius: 20, borderWidth: 1, borderColor: bf.line, backgroundColor: '#fff', padding: 16, gap: 12 },
  infoTitle: { fontSize: 16, fontWeight: '800', color: bf.ink },
  infoRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  infoTile: { width: 34, height: 34, borderRadius: 11, backgroundColor: 'rgba(195,164,111,0.16)', alignItems: 'center', justifyContent: 'center' },
  infoText: { flex: 1, fontSize: 14, lineHeight: 19, color: bf.ink2 },
});
