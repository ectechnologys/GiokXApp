// "Cancel this booking?" — the web's cancel dialog (CustomerProfilePage
// cancelTarget) in the booking flow's sheet look: red kicker, service · date ·
// time, the refund note, the amber cancellation-fee note, and a dark footer
// with Keep booking / Cancel booking.
import { Coins, TriangleAlert } from 'lucide-react-native';
import { Fragment, type ReactNode } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { DarkFoot, Sheet, SheetHead } from '@/components/bookflow/atoms';
import type { CustomerBooking } from '@/lib/api';
import { cancelRefund } from '@/lib/cancel';
import { fmtBookingDate, fmtBookingTime, useT } from '@/lib/i18n';
import { bf } from '@/lib/theme';

/** t() with some placeholders rendered bold (web `fill`). */
function fill(template: string, parts: Record<string, ReactNode>): ReactNode {
  return template.split(/(\{\w+\})/g).map((seg, i) => {
    const k = seg.match(/^\{(\w+)\}$/)?.[1];
    return k && k in parts ? <Fragment key={i}>{parts[k]}</Fragment> : seg;
  });
}

const rm = (n: number) => `RM ${n.toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export interface FeePreview { fee: number; net: number; hours: number; fromCredit: boolean }

export function CancelSheet({ b, fee, pointsName, timeFormat, busy, err, onKeep, onCancel }: {
  b: CustomerBooking | null;
  fee: FeePreview | null;
  pointsName: string;
  timeFormat: '12h' | '24h';
  busy: boolean;
  err: string | null;
  onKeep: () => void;
  onCancel: () => void;
}) {
  const { t, name: sName } = useT();
  const pts = pointsName || t('points');
  const B = (s: string) => <Text style={st.b}>{s}</Text>;
  const paid = b && (b.payment_status === 'paid' || b.payment_status === 'cash');
  // After a reschedule (or money + credit together) the booking's own amounts
  // aren't what comes back: say the real figure (2026-12-24).
  const back = b ? cancelRefund(b) : 0;
  const mixed = !!b && back > 0 && (!!b.rescheduled || (!!paid && b.redeemed_amount > 0));

  const keep = () => { if (!busy) onKeep(); };

  return (
    <Sheet open={!!b} onClose={keep}>
      {b && (
        <>
          <SheetHead kicker={t('Cancel booking')} kickerColor="#c2410c" title={t('Cancel this booking?')} onClose={keep}
            sub={`${sName(b.service_name)} · ${fmtBookingDate(b.booking_date)} · ${fmtBookingTime(b.start_time, timeFormat)}`} />
          <ScrollView style={{ flexGrow: 0, flexShrink: 1 }} contentContainerStyle={st.body}>
            <View style={st.info}>
              <Coins size={16} color="#a8873f" strokeWidth={2.2} style={{ marginTop: 2 }} />
              <Text style={st.infoText}>
                {mixed
                  ? fill(t("{amount} will be returned to your account as {points} you can use on your next booking — no cash refund.", { points: pts }), { amount: B(rm(back)) })
                  : paid
                  ? fill(t("You've paid {amount} for this booking. It'll be returned to your account as {points} you can use on your next booking — no cash refund.", { points: pts }), { amount: B(`RM ${b.total_amount.toLocaleString()}`) })
                  : b.redeemed_amount > 0
                    ? fill(t('The {amount} {points} you redeemed will be returned to your account.', { points: pts }), { amount: B(b.redeemed_amount.toLocaleString()) })
                    : t('This booking will be cancelled. Any {points} you paid are returned to your account.', { points: pts })}
              </Text>
            </View>

            {fee && (
              <View style={st.fee}>
                <TriangleAlert size={16} color="#9a4a12" strokeWidth={2.2} style={{ marginTop: 2 }} />
                <Text style={st.feeText}>
                  {fee.hours > 0
                    ? fill(t('A {fee} cancellation fee applies for cancelling within {hours} of the booking time.'), {
                      fee: B(rm(fee.fee)), hours: B(fee.hours === 1 ? t('1 hour') : t('{n} hours', { n: fee.hours })),
                    })
                    : fill(t('A {fee} cancellation fee applies for cancelling this booking.'), { fee: B(rm(fee.fee)) })}
                  {' '}
                  {fee.fromCredit
                    ? t("It's taken from your account credit. If your credit is short, you can pay it by card instead.")
                    : t("It's deducted from your {points} wallet.", { points: pts })}
                </Text>
              </View>
            )}

            {!!err && <View style={st.err}><Text style={st.errText}>{err}</Text></View>}
          </ScrollView>

          <DarkFoot>
            <Pressable onPress={onKeep} disabled={busy} style={({ pressed }) => [st.keep, pressed && { opacity: 0.8 }, busy && { opacity: 0.5 }]}>
              <Text style={st.keepText}>{t('Keep booking')}</Text>
            </Pressable>
            <Pressable onPress={onCancel} disabled={busy} style={({ pressed }) => [st.go, pressed && { backgroundColor: '#c53d37' }, busy && { opacity: 0.6 }]}>
              {busy
                ? <><ActivityIndicator size="small" color="#fff" /><Text style={st.goText}>{t('Cancelling…')}</Text></>
                : <Text style={st.goText}>{t('Cancel booking')}</Text>}
            </Pressable>
          </DarkFoot>
        </>
      )}
    </Sheet>
  );
}

const st = StyleSheet.create({
  body: { paddingHorizontal: 14, paddingTop: 4, paddingBottom: 14, gap: 8 },
  info: { flexDirection: 'row', gap: 10, backgroundColor: '#fff', borderWidth: 1, borderColor: bf.line, borderRadius: 14, paddingHorizontal: 13, paddingVertical: 11 },
  infoText: { flex: 1, fontSize: 14, color: bf.ink3, lineHeight: 20 },
  fee: { flexDirection: 'row', gap: 10, backgroundColor: '#fdf3e7', borderWidth: 1, borderColor: '#f0c89a', borderRadius: 14, paddingHorizontal: 13, paddingVertical: 11 },
  feeText: { flex: 1, fontSize: 14, color: '#9a4a12', lineHeight: 20 },
  b: { fontWeight: '700' },
  err: { borderRadius: 12, backgroundColor: '#fef2f2', borderWidth: 1, borderColor: '#fee2e2', paddingHorizontal: 12, paddingVertical: 8 },
  errText: { fontSize: 14, color: '#dc2626' },
  keep: { flex: 1, borderRadius: 14, paddingVertical: 12, alignItems: 'center', borderWidth: 1, borderColor: 'rgba(245,242,234,0.25)' },
  keepText: { fontSize: 15, fontWeight: '700', color: '#f5f2ea' },
  go: { flex: 1, borderRadius: 14, paddingVertical: 12, alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: 8, backgroundColor: '#dc4b45' },
  goText: { fontSize: 15, fontWeight: '700', color: '#fff' },
});
