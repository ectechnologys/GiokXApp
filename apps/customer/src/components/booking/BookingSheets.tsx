// The two sheets a "My appointments" row opens (web BookingPaySheet /
// AddonPickerModal), in the booking flow's look: cream sheet, gold kicker,
// white / dark pick cards and a dark footer with the gold button.
//  - Pay for booking: dark amount-due card, saved card or another way.
//  - Add add-ons: tick cards, the unpaid / after-the-job note, the card choice
//    when paying now, then "Pay RM x" or "Add".
import { useQuery } from '@tanstack/react-query';
import { CreditCard, Plus, Zap } from 'lucide-react-native';
import { useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { AddonTile, DarkFoot, GoldButton, PickCard, Sheet, SheetHead } from '@/components/bookflow/atoms';
import { markBookingPaid, usePayment } from '@/components/booking/Extras';
import { cardLabel } from '@/lib/cards';
import { GOLD_TEXT } from '@/components/GoldFill';
import type { CustomerBooking } from '@/lib/api';
import { addonOptionPrices, bookingCreditMax, getAddonOptions, reschedulePay, startAddonPayment, startBookingPayment, startCancelFeePayment, type RescheduleMove } from '@/lib/extras';
import { PointsRedeemControl } from '@/components/bookflow/SummaryCard';
import { redeemClamp } from '@/components/bookflow/atoms';
import { CARD_MIN } from '@/lib/cards';
import { queryClient, useCoins } from '@/lib/queries';
import { ApiError } from '@/lib/api';
import { fmtBookingDate, nameOf, t } from '@/lib/i18n';
import { bf } from '@/lib/theme';

const rm = (n: number) => n.toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const bkId = (id: string) => `BK-${id.replace(/-/g, '').slice(0, 8).toUpperCase()}`;

// No "I cancelled the payment" link here (2026-12-25): it sat right under the
// pay buttons and was easy to tap by mistake. The sheet's ✕ stops the wait
// instead — the server re-checks with HitPay first, so a payment that did go
// through still counts.
function Waiting() {
  return (
    <View style={{ gap: 8, alignItems: 'center', paddingVertical: 6 }}>
      <ActivityIndicator color="#a8873f" />
      <Text style={{ color: bf.ink, textAlign: 'center', fontSize: 14.5 }}>{t('Confirming your payment…')}</Text>
    </View>
  );
}

type Pay = ReturnType<typeof usePayment>;

/** Saved card or another way, as pick cards. */
function PayChoice({ pay }: { pay: Pay }) {
  if (!pay.card) return null;
  return (
    <>
      <PickCard on={pay.useCard} onPress={() => pay.setUseCard(true)}
        title={t('Pay with {card}', { card: cardLabel(pay.card) })} sub={t('Charged now — no payment page.')} />
      <PickCard on={!pay.useCard} onPress={() => pay.setUseCard(false)}
        title={t('Pay another way')} sub={t('Online banking, e-wallet or another card.')} />
    </>
  );
}

function FootText({ small, big }: { small: string; big: string }) {
  return (
    <View style={{ flex: 1, minWidth: 0 }}>
      <Text style={st.footSmall} numberOfLines={1}>{small}</Text>
      <Text style={st.footBig} numberOfLines={1}>{big}</Text>
    </View>
  );
}

/** Pay an unpaid booking — the web "Pay for booking" sheet. With credit
 *  (2026-12-23): "Use my <credits>" takes as much as it can (the customer may
 *  lower it); the rest is paid by the saved card or another way, and credit
 *  covering it all pays the booking at once. */
export function BookingPaySheet({ b, token, onClose, onResult, move }: {
  b: CustomerBooking; token: string; onClose: () => void; onResult: (msg: string) => void;
  /** Paying a reschedule's difference: the booking moves once this is paid. */
  move?: RescheduleMove;
}) {
  const pay = usePayment(token, { choiceShown: true });
  const coins = useCoins().data;
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const amount = b.outstanding_amount;
  const creditCfg = coins?.redeem ? { enabled: coins.redeem.enabled, whole: coins.redeem.whole !== false, balance: Math.max(0, Number(coins.balance ?? 0)) } : null;
  const maxCredit = move ? 0 : bookingCreditMax(b, creditCfg);
  const canCredit = maxCredit > 0;
  const creditName = coins?.points_name || t('Credits');
  // Off until the customer ticks it: paying a booking keeps their credit.
  const [useCredit, setUseCredit] = useState(false);
  const [creditAmt, setCreditAmt] = useState<number | null>(null);
  const credit = useCredit && canCredit && creditCfg ? redeemClamp(creditAmt ?? maxCredit, maxCredit, creditCfg.whole, amount) : 0;
  const rest = Math.max(0, Math.round((amount - credit) * 100) / 100);
  const allCredit = credit > 0 && rest <= 0;
  const cardOk = !!pay.card && !allCredit && rest >= CARD_MIN;

  const go = async () => {
    setBusy(true); setErr(null);
    try {
      if (allCredit) {
        await startBookingPayment(token, b.id, false, credit);
        markBookingPaid(b.id, credit);
        void queryClient.invalidateQueries({ queryKey: ['bookings'] });
        void queryClient.invalidateQueries({ queryKey: ['coins'] });
        onResult(t('Paid with {points} — your booking is now marked paid.', { points: creditName }));
        onClose();
        return;
      }
      if (move) {
        const moved = () => { void queryClient.invalidateQueries({ queryKey: ['bookings'] }); };
        const out = await pay.run(byCard => reschedulePay(token, b.id, move, byCard), rest, moved);
        if (out === 'cancelled') return;
        moved();
        onResult(out === 'done' ? t('Payment received — your booking has been moved.') : t("The payment didn't complete — nothing was charged."));
        onClose();
        return;
      }
      // Under the card minimum run() takes the payment page itself.
      const out = await pay.run(byCard => startBookingPayment(token, b.id, byCard, credit), rest, () => markBookingPaid(b.id, credit));
      if (out === 'cancelled') return;
      onResult(out === 'done' ? t('Payment received — your booking is now marked paid.') : t("The payment didn't complete — nothing was charged."));
      onClose();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet open onClose={() => { if (pay.waiting) pay.cancel(); else if (!busy) onClose(); }}>
      <SheetHead kicker={t('Payment')} title={t('Pay for booking')} onClose={() => { if (pay.waiting) pay.cancel(); else if (!busy) onClose(); }} />
      <ScrollView style={st.scroll} contentContainerStyle={st.body} keyboardShouldPersistTaps="handled">
        <View style={st.due}>
          <View style={st.dueTop}>
            <Text style={st.dueK}>{t('Amount due')}</Text>
            <Text style={st.dueId}>{bkId(b.id)}</Text>
          </View>
          <Text style={st.dueAmt}>RM {rm(amount)}</Text>
          <Text style={st.dueSub} numberOfLines={1}>{nameOf(b.service_name)} · {fmtBookingDate(b.booking_date)}</Text>
        </View>
        {canCredit && creditCfg && (
          <PointsRedeemControl name={creditName} enabled balance={creditCfg.balance} whole={creditCfg.whole}
            use={useCredit} onToggle={setUseCredit} amount={creditAmt} onAmount={setCreditAmt} applied={credit} total={amount} />
        )}
        {credit > 0 && (
          <View style={st.creditLine}>
            <Text style={st.creditK}>{creditName}</Text>
            <Text style={st.creditV}>− RM {rm(credit)}</Text>
          </View>
        )}
        {!!err && <View style={st.err}><Text style={st.errText}>{t(err)}</Text></View>}
        {cardOk && <PayChoice pay={pay} />}
        {pay.waiting && <Waiting />}
        {!allCredit && !(cardOk && pay.useCard) && <Text style={st.note}>{t("You'll be redirected to our secure payment page.")}</Text>}
      </ScrollView>
      {pay.dialog}
      <DarkFoot>
        <FootText small={t('To pay')} big={`RM ${rm(rest)}`} />
        <GoldButton onPress={go} disabled={pay.waiting || (useCredit && canCredit && credit <= 0)} busy={busy && !pay.dialog && !pay.waiting}
          icon={<Zap size={15} color={GOLD_TEXT} strokeWidth={2.5} />}
          label={busy && !pay.dialog
            ? (allCredit ? t('Paying…') : cardOk && pay.useCard ? t('Charging…') : t('Redirecting…'))
            : allCredit ? t('Pay with {points}', { points: creditName }) : t('Pay now')} />
      </DarkFoot>
    </Sheet>
  );
}

/** Cancel inside the fee window when the credit can't cover the fee: pay the
 *  full fee (credit stays as it is) and the server cancels the booking. */
export function CancelFeePaySheet({ b, fee, balance, pointsName, token, onClose, onResult }: {
  b: CustomerBooking; fee: number; balance: number; pointsName: string; token: string;
  onClose: () => void; onResult: (msg: string) => void;
}) {
  const pay = usePayment(token, { choiceShown: true });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const pts = pointsName || t('points');

  const go = async () => {
    setBusy(true); setErr(null);
    try {
      const out = await pay.run(byCard => startCancelFeePayment(token, b.id, byCard), fee);
      if (out === 'cancelled') return;
      onResult(out === 'done'
        ? (pay.useCard && pay.card
          ? t('Booking cancelled. Cancellation fee RM {fee} paid by {card}.', { fee: rm(fee), card: cardLabel(pay.card) })
          : t('Booking cancelled. Cancellation fee RM {fee} paid.', { fee: rm(fee) }))
        : t("The payment didn't complete — nothing was charged and your booking is still on."));
      onClose();
    } catch (e) {
      const code = e instanceof ApiError ? e.code : '';
      setErr(code === 'payment_disabled'
        ? t('Card payment isn\'t available. Please reload your {points} to cover the fee, then cancel again.', { points: pts })
        : (e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet open onClose={() => { if (pay.waiting) pay.cancel(); else if (!busy) onClose(); }}>
      <SheetHead kicker={t('Cancellation fee')} title={t('Pay the fee to cancel')} onClose={() => { if (pay.waiting) pay.cancel(); else if (!busy) onClose(); }}
        sub={t("Your {points} (RM {bal}) don't cover the RM {fee} fee. Pay it now and the booking is cancelled straight away.", { points: pts, bal: rm(balance), fee: rm(fee) })} />
      <ScrollView style={st.scroll} contentContainerStyle={st.body}>
        <View style={st.due}>
          <View style={st.dueTop}>
            <Text style={st.dueK}>{t('Amount due')}</Text>
            <Text style={st.dueId}>{bkId(b.id)}</Text>
          </View>
          <Text style={st.dueAmt}>RM {rm(fee)}</Text>
          <Text style={st.dueSub} numberOfLines={1}>{t('Cancellation fee')} · {nameOf(b.service_name)} · {fmtBookingDate(b.booking_date)}</Text>
        </View>
        {!!err && <View style={st.err}><Text style={st.errText}>{t(err)}</Text></View>}
        <PayChoice pay={pay} />
        {pay.waiting && <Waiting />}
        {!pay.useCard && <Text style={st.note}>{t("You'll be redirected to our secure payment page.")}</Text>}
      </ScrollView>
      {pay.dialog}
      <DarkFoot>
        <FootText small={t('To pay')} big={`RM ${rm(fee)}`} />
        <GoldButton onPress={go} disabled={pay.waiting} busy={busy && !pay.dialog && !pay.waiting}
          icon={<Zap size={15} color={GOLD_TEXT} strokeWidth={2.5} />}
          label={busy && !pay.dialog ? (pay.useCard ? t('Charging…') : t('Redirecting…')) : t('Pay and cancel')} />
      </DarkFoot>
    </Sheet>
  );
}

/** "Add add-ons" — the web AddonPickerModal. */
export function AddonPickerSheet({ b, token, onClose, onResult }: {
  b: CustomerBooking; token: string; onClose: () => void; onResult: (msg: string) => void;
}) {
  const pay = usePayment(token, { choiceShown: true });
  const [picked, setPicked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const q = useQuery({ queryKey: ['addon-options', b.id], queryFn: () => getAddonOptions(token, b.id) });

  const options = [...(q.data?.addons ?? [])].sort((x, y) => x.name.localeCompare(y.name) || x.id.localeCompare(y.id));
  const { prices, rowPrice } = q.data ? addonOptionPrices(q.data, picked) : { prices: new Map<string, number>(), rowPrice: (a: { price: number }) => a.price };
  const addonSum = Array.from(prices.values()).reduce((s, n) => s + n, 0);
  const status = q.data?.payment_status ?? b.payment_status;
  const isPaid = status === 'paid' || status === 'cash';
  // Unpaid booking: the add-ons are just added and paid with the booking.
  const addOnly = !isPaid && ['unpaid', 'partial'].includes(status);
  const byCard = addOnly && b.pay_by_card === true;
  const total = Math.round(addonSum * 100) / 100;
  const isFree = (addOnly || total <= 0) && picked.length > 0;
  const toggle = (id: string) => setPicked(p => (p.includes(id) ? p.filter(x => x !== id) : [...p, id]));

  const go = async () => {
    if (busy || !picked.length) return;
    setBusy(true); setErr(null);
    try {
      const out = isFree
        // Nothing to charge now: amount 0 keeps the card confirm out of it.
        ? await pay.run(() => startAddonPayment(token, b.id, picked), 0)
        : await pay.run(useCard => startAddonPayment(token, b.id, picked, useCard), total);
      if (out === 'cancelled') return;
      onResult(out === 'done' ? t('Extras added to your booking.') : t('The payment was not completed, so nothing was added.'));
      onClose();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const close = () => { if (pay.waiting) pay.cancel(); else if (!busy) onClose(); };
  const n = picked.length;

  return (
    <Sheet open onClose={close}>
      <SheetHead kicker={t('Add-ons')} title={t('Add to this booking')} onClose={close}
        sub={`${nameOf(b.service_name)} · ${fmtBookingDate(b.booking_date)}`} />
      <ScrollView style={st.scroll} contentContainerStyle={st.body}>
        {q.isPending ? <Text style={st.empty}>{t('Loading add-ons…')}</Text>
          : q.isError ? <Text style={[st.empty, { color: '#ef4444' }]}>{t("Couldn't load add-ons.")}</Text>
          : options.length === 0 ? <Text style={st.empty}>{t('No more add-ons available for this booking.')}</Text>
          : options.map(a => (
            <AddonTile key={a.id} on={picked.includes(a.id)} name={a.name} description={a.description} zh={a}
              price={rowPrice(a)} onPress={() => toggle(a.id)} />
          ))}
        {byCard ? (
          <View style={st.noteRow}>
            <CreditCard size={14} color={bf.muted} strokeWidth={2} style={{ marginTop: 2 }} />
            <Text style={[st.note, { flex: 1, textAlign: 'left' }]}>{t('Charged to your saved card with this booking after the job.')}</Text>
          </View>
        ) : addOnly ? (
          <Text style={[st.note, { textAlign: 'left', paddingHorizontal: 4 }]}>{t('Added to this booking — pay it together with the booking.')}</Text>
        ) : null}
        {!isFree && n > 0 && <PayChoice pay={pay} />}
        {!!err && <View style={st.err}><Text style={st.errText}>{t(err)}</Text></View>}
        {pay.waiting && <Waiting />}
      </ScrollView>
      {pay.dialog}
      <DarkFoot>
        <FootText small={n === 0 ? t('Nothing picked') : n === 1 ? t('{n} add-on', { n }) : t('{n} add-ons', { n })}
          big={`+ RM ${rm(total)}`} />
        <GoldButton onPress={go} disabled={!n || pay.waiting} busy={busy && !pay.dialog && !pay.waiting}
          icon={isFree || !n ? <Plus size={15} color={GOLD_TEXT} strokeWidth={2.75} /> : <Zap size={15} color={GOLD_TEXT} strokeWidth={2.5} />}
          label={busy && !pay.dialog
            ? (isFree ? t('Adding…') : pay.useCard ? t('Charging…') : t('Redirecting…'))
            : isFree || !n ? (n ? t('Add {n}', { n }) : t('Add')) : `${t('Pay')} RM ${rm(total)}`} />
      </DarkFoot>
    </Sheet>
  );
}

const st = StyleSheet.create({
  scroll: { flexGrow: 0, flexShrink: 1 },
  body: { paddingHorizontal: 14, paddingTop: 4, paddingBottom: 14, gap: 6 },
  due: { backgroundColor: '#29292f', borderRadius: 16, paddingVertical: 13, paddingHorizontal: 14, marginBottom: 4 },
  dueTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 10 },
  dueK: { fontSize: 11, fontWeight: '700', letterSpacing: 1.8, textTransform: 'uppercase', color: '#b9b3a3' },
  dueId: { fontSize: 11.5, fontFamily: 'monospace', color: '#b9b3a3' },
  dueAmt: { fontSize: 26, fontWeight: '800', color: GOLD_TEXT, marginTop: 2, letterSpacing: -0.3 },
  dueSub: { fontSize: 13, color: '#b9b3a3', marginTop: 2 },
  err: { borderRadius: 12, backgroundColor: '#fef2f2', paddingHorizontal: 12, paddingVertical: 8 },
  errText: { fontSize: 14, color: '#dc2626' },
  note: { fontSize: 12.5, color: bf.muted, textAlign: 'center', marginTop: 2 },
  creditLine: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', paddingHorizontal: 4 },
  creditK: { fontSize: 14, color: bf.ink3 },
  creditV: { fontSize: 14, fontWeight: '700', color: '#047857' },
  noteRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 6, paddingHorizontal: 4, marginTop: 2 },
  empty: { paddingVertical: 24, textAlign: 'center', fontSize: 15, color: bf.muted },
  footSmall: { fontSize: 12.5, color: '#b9b3a3' },
  footBig: { fontSize: 19, fontWeight: '800', color: '#f5f2ea', marginTop: 1 },
});
