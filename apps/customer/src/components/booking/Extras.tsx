// Paying for a booking (usePayment) and the van-on-the-way line (VanPills),
// used by the Appt tab's booking rows and the payment sheets.
import { useQuery } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { View } from 'react-native';

import { CardChargeConfirm } from '@/components/cards/SavedCardPay';
import { Notice } from '@/components/ui';
import { ApiError, type CustomerBooking } from '@/lib/api';
import { paymentStatus } from '@/lib/booking';
import { CARD_MIN, useSavedCard } from '@/lib/cards';
import { payWithHitPay, vanEta } from '@/lib/extras';
import { todayIso } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { queryClient } from '@/lib/queries';

const refreshBooking = () => Promise.all([
  queryClient.invalidateQueries({ queryKey: ['bookings'] }),
  queryClient.invalidateQueries({ queryKey: ['coins'] }),
  // Whether the only card may be removed depends on unpaid bookings.
  queryClient.invalidateQueries({ queryKey: ['customer-cards'] }),
]);

/** The server settled this booking's balance: show it paid at once (card
 *  "Paid", nothing due, the credit on it and off the balance) instead of
 *  waiting ~3 s for the bookings list to reload; the reload still follows. */
export function markBookingPaid(bookingId: string, credit = 0) {
  queryClient.setQueriesData<import('@/lib/api').CustomerBooking[]>({ queryKey: ['bookings'] }, old =>
    Array.isArray(old) ? old.map(b => b.id === bookingId
      ? { ...b, payment_status: 'paid', outstanding_amount: 0, redeemed_amount: (b.redeemed_amount ?? 0) + credit, ...(b.refund_amount != null ? { refund_amount: b.refund_amount + credit } : {}), card_declined: null }
      : b) : old);
  if (credit > 0) {
    queryClient.setQueriesData<{ balance: number }>({ queryKey: ['coins'] }, old =>
      old && typeof old.balance === 'number' ? { ...old, balance: Math.max(0, Math.round((old.balance - credit) * 100) / 100) } : old);
  }
}

type StartResult = { checkout_url?: string; hold_token?: string; free?: boolean; paid_by_card?: boolean; by_card?: boolean };
export type PayOutcome = 'done' | 'not-paid' | 'cancelled';

/** Runs a payment and reports the outcome; one in flight at a time.
 *  With a default saved card (web useCardCheckout) the card is pre-selected:
 *  run() first asks "Charge RM x to Visa ••4242?" (render `dialog`), then
 *  charges it with no payment page; "Pay another way" is the HitPay page.
 *  `start(byCard)` calls the *-start API with use_saved_card = byCard.
 *  `choiceShown`: the screen shows PayMethodChoice, so the confirm offers
 *  "Pay another way" only after a declined card. */
export function usePayment(token: string, opts: { choiceShown?: boolean } = {}) {
  const { t } = useT();
  const [waiting, setWaiting] = useState(false);
  const cancelled = useRef(false);
  const card = useSavedCard(token);
  const [pick, setPick] = useState(true);
  const useCard = !!card && pick;
  const [pending, setPending] = useState<null | {
    amount: number | null; start: (byCard: boolean) => Promise<StartResult>;
    resolve: (o: PayOutcome) => void; reject: (e: unknown) => void; onPaid?: () => void;
  }>(null);
  const [cardBusy, setCardBusy] = useState(false);
  const [cardErr, setCardErr] = useState<string | null>(null);
  const [noRetry, setNoRetry] = useState(false);

  // Paid: with `onPaid` the screen updates itself at once and the reload runs
  // behind it; without, wait for the reload as before.
  const settled = async (onPaid?: () => void) => {
    if (onPaid) { onPaid(); void refreshBooking(); } else await refreshBooking();
  };

  const viaHitPay = async (start: (byCard: boolean) => Promise<StartResult>, onPaid?: () => void): Promise<PayOutcome> => {
    cancelled.current = false;
    const r = await start(false);
    if (r.free || !r.checkout_url || !r.hold_token) { await settled(onPaid); return 'done'; }
    setWaiting(true);
    try {
      const s = await payWithHitPay(token, r.checkout_url, r.hold_token, () => cancelled.current);
      if (s.status === 'confirmed') await settled(onPaid); else await refreshBooking();
      return s.status === 'confirmed' ? 'done' : 'not-paid';
    } finally {
      setWaiting(false);
    }
  };

  // The server charged the card and completed the payment before answering;
  // payments-status confirms it the way it does after HitPay's page.
  const viaCard = async (start: (byCard: boolean) => Promise<StartResult>, onPaid?: () => void): Promise<PayOutcome> => {
    const r = await start(true);
    if (!r.paid_by_card && r.checkout_url && r.hold_token) {
      // Server sent the payment page after all — carry on there.
      setWaiting(true);
      try {
        const s = await payWithHitPay(token, r.checkout_url, r.hold_token, () => cancelled.current);
        if (s.status === 'confirmed') await settled(onPaid); else await refreshBooking();
        return s.status === 'confirmed' ? 'done' : 'not-paid';
      } finally { setWaiting(false); }
    }
    // The server finished the payment before answering (card-pay-now).
    if (r.paid_by_card && onPaid) { await settled(onPaid); return 'done'; }
    if (r.hold_token) {
      for (let i = 0; i < 5; i++) {
        try { if ((await paymentStatus(token, r.hold_token)).status === 'confirmed') break; } catch { /* ask again */ }
        await new Promise(res => setTimeout(res, 1200));
      }
    }
    await refreshBooking();
    return 'done';
  };

  const run = (start: (byCard: boolean) => Promise<StartResult>, amount: number | null = null, onPaid?: () => void): Promise<PayOutcome> => {
    if (!useCard || (amount != null && amount < CARD_MIN)) return viaHitPay(start, onPaid);
    setCardErr(null); setNoRetry(false);
    return new Promise((resolve, reject) => setPending({ amount, start, resolve, reject, onPaid }));
  };

  const confirm = async () => {
    if (!pending || cardBusy) return;
    setCardBusy(true); setCardErr(null);
    try {
      const out = await viaCard(pending.start, pending.onPaid);
      pending.resolve(out);
      setPending(null);
    } catch (e) {
      setCardErr((e as Error)?.message ?? t('Could not take the payment. Please try again.'));
      // An unclear card answer: the money may have moved — never offer to pay again.
      setNoRetry(e instanceof ApiError && e.code === 'card_unknown');
    } finally {
      setCardBusy(false);
    }
  };
  const otherWay = () => {
    const p = pending;
    if (!p) return;
    setPending(null);
    viaHitPay(p.start, p.onPaid).then(p.resolve, p.reject);
  };
  const close = () => {
    if (cardBusy || !pending) return;
    pending.resolve('cancelled');
    setPending(null);
  };

  const dialog = card && pending ? (
    <CardChargeConfirm amount={pending.amount} card={card} busy={cardBusy} error={cardErr}
      onConfirm={confirm} onCancel={close}
      onOtherWay={noRetry || (opts.choiceShown && !cardErr) ? undefined : otherWay} />
  ) : null;

  return { waiting, run, cancel: () => { cancelled.current = true; }, card, useCard, setUseCard: setPick, dialog };
}

// ── Amount due ───────────────────────────────────────────────────────────────

// ── Add extras to this booking ───────────────────────────────────────────────

// ── Photos ───────────────────────────────────────────────────────────────────

// ── Van on the way (today, driver assigned) ──────────────────────────────────

export function VanPills({ b, token }: { b: CustomerBooking; token: string }) {
  const { t } = useT();
  const show = b.status !== 'cancelled' && !b.team_completed_at && b.booking_date === todayIso()
    && (b.assignees ?? []).some(a => a.role.startsWith('Driver'));
  const q = useQuery({ queryKey: ['van-eta', b.id], queryFn: async () => ({ vans: await vanEta(token, b.id), now: Date.now() }), enabled: show, refetchInterval: 30_000 });
  if (!show || !q.data?.vans.length) return null;
  const now = q.data.now;
  const plates: Record<string, string> = {};
  for (const a of b.assignees ?? []) {
    if (!a.vehicle) continue;
    if (a.role.includes('Pickup')) plates.pickup = a.vehicle; else plates.send = a.vehicle;
  }
  return (
    <View style={{ gap: 6 }}>
      {q.data.vans.map((v, i) => {
        const plate = v.plate || plates[v.leg];
        const sec = v.at ? Math.max(1, Math.round((now - Date.parse(v.at)) / 1000)) : null;
        const dist = v.km == null ? '' : v.km < 1 ? `${Math.round(v.km * 1000)} m` : `${v.km.toFixed(1)} km`;
        const time = v.min == null ? '' : v.min < 60 ? t('{n} min', { n: v.min }) : t('{h} h {m} min', { h: Math.floor(v.min / 60), m: v.min % 60 });
        const pickup = v.leg === 'pickup';
        const who = plate ? t(pickup ? 'Pick-up {plate} on the way' : '{plate} on the way', { plate }) : t(pickup ? 'Pick-up on the way' : 'Crew on the way');
        const ago = sec == null ? '' : sec < 120 ? t('{n}s ago', { n: sec }) : t('{n}m ago', { n: Math.round(sec / 60) });
        return (
          <Notice key={i} tone="ok">
            {`🚐 ${who}${dist && time ? ` · ${dist} · ${time}` : ''}${ago ? ` · ${ago}` : ''}`}
          </Notice>
        );
      })}
    </View>
  );
}
