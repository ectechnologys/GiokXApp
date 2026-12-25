// Cancelling a booking: the fee preview the web shows, the confirm dialog, and
// the call. Shared by the appointment rows.
import { useState } from 'react';

import { cancelBooking, type CustomerBooking } from '@/lib/api';
import { todayIso, wallClockToUtcMs } from '@/lib/format';
import { t } from '@/lib/i18n';
import { queryClient } from '@/lib/queries';
import type { DisplaySettings } from '@/lib/settings';

export const isPaid = (b: CustomerBooking) => b.payment_status === 'paid' || b.payment_status === 'cash';

/** What a cancel gives back before any fee. The server's figure takes off what
 *  a reschedule already returned and adds a top-up; an older server's list
 *  falls back to the booking's own amounts. */
export const cancelRefund = (b: CustomerBooking) =>
  b.refund_amount != null ? Number(b.refund_amount) : isPaid(b) ? Number(b.total_amount ?? 0) : Number(b.redeemed_amount ?? 0);

/** Same rule as the web: not cancelled/completed, the crew hasn't started. */
/** No cancelling once the team has arrived (2026-12-17), started or finished. */
export const canCancel = (b: CustomerBooking) =>
  b.status !== 'cancelled' && b.status !== 'completed' && !b.team_arrived_at && !b.team_started_at && !b.team_completed_at;

/** Cancellation fee the server will apply (web: feePreview). */
export function feePreview(b: CustomerBooking, fee: DisplaySettings['cancelFee'] | undefined, member?: { is_member: boolean; member_start: string | null; member_expires: string | null }) {
  if (!fee?.enabled || fee.amount <= 0) return null;
  if (fee.waiveMember && member) {
    const bd = b.booking_date.slice(0, 10);
    const ms = String(member.member_start ?? '').slice(0, 10);
    const me = String(member.member_expires ?? '').slice(0, 10);
    if (ms && me && bd >= ms && bd <= me && (bd < todayIso() || member.is_member)) return null;
  }
  const hoursUntil = (wallClockToUtcMs(fee.timezone, b.booking_date, b.start_time ?? '00:00') - Date.now()) / 3_600_000;
  if (fee.hours > 0 && hoursUntil > fee.hours) return null;
  const gross = cancelRefund(b);
  if (gross > 0) {
    // What's withheld is capped at the refund (the server does the same), but
    // the notice states the company's full fee, as the web does.
    const f = Math.min(fee.amount, gross);
    return { fee: fee.amount, net: Math.round((gross - f) * 100) / 100, hours: fee.hours, fromCredit: false };
  }
  return { fee: fee.amount, net: 0, hours: fee.hours, fromCredit: true };
}

export type Msg = { tone: 'ok' | 'error' | 'warn'; text: string };

export function useCancelBooking(token: string, settings: DisplaySettings | undefined, member: Parameters<typeof feePreview>[2], pointsName: string) {
  const [busyId, setBusyId] = useState<string | null>(null);
  const [msg, setMsg] = useState<Msg | null>(null);
  const [target, setTarget] = useState<CustomerBooking | null>(null);
  const [err, setErr] = useState<string | null>(null);
  /** Credit too low for the fee: the "pay the fee to cancel" sheet. */
  const [feePay, setFeePay] = useState<null | { b: CustomerBooking; fee: number; balance: number }>(null);

  const run = async (b: CustomerBooking) => {
    setBusyId(b.id);
    setMsg(null);
    try {
      const r = await cancelBooking(token, b.id);
      if (r.ok === false) {
        // Pay the fee by card / another way instead (2026-12-06).
        setTarget(null);
        setFeePay({ b, fee: r.cancellation_fee, balance: r.points_balance });
        return;
      }
      // Show it cancelled at once (2026-12-25): the card moves to Cancelled
      // and the sheet closes as soon as the server says yes, instead of after
      // a full reload of the list (4–6 s). The reload still runs behind it.
      queryClient.setQueriesData<CustomerBooking[]>({ queryKey: ['bookings'] }, old =>
        Array.isArray(old) ? old.map(x => x.id === b.id ? { ...x, status: 'cancelled' } : x) : old);
      if (typeof r.points_balance === 'number') {
        const bal = r.points_balance;
        queryClient.setQueriesData<{ balance: number }>({ queryKey: ['coins'] }, old => old ? { ...old, balance: bal } : old);
      }
      setTarget(null);
      setMsg({ tone: 'ok', text: t('Booking cancelled.') });
      void queryClient.invalidateQueries({ queryKey: ['bookings'] });
      void queryClient.invalidateQueries({ queryKey: ['coins'] });
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusyId(null);
    }
  };

  // The web-style "Cancel this booking?" sheet (components/booking/CancelSheet).
  const confirm = (b: CustomerBooking) => { setMsg(null); setErr(null); setTarget(b); };
  const sheet = {
    b: target,
    fee: target ? feePreview(target, settings?.cancelFee, member) : null,
    pointsName,
    timeFormat: settings?.timeFormat ?? '12h',
    busy: !!target && busyId === target.id,
    err,
    onKeep: () => { setTarget(null); setErr(null); },
    onCancel: () => { if (target) run(target); },
  };

  const feeSheet = feePay && {
    ...feePay, pointsName,
    onClose: () => setFeePay(null),
    onResult: (text: string) => setMsg({ tone: text.startsWith(t('Booking cancelled.')) ? 'ok' : 'warn', text }),
  };

  return { confirm, busyId, msg, sheet, feeSheet, clear: () => setMsg(null) };
}
