// The two centred sheets a "My appointments" row opens, laid out like the web
// (CustomerProfilePage BookingPaySheet / AddonPickerModal):
//  - Pay for booking: booking summary + amount due, saved card (pre-selected)
//    or another way, "Pay RM x" → "Charge RM x to Visa ••4242?".
//  - Add add-ons: bordered tick rows, the unpaid / after-the-job note, the
//    card choice when paying now, then "Pay RM x" or "Add · RM x".
import { useQuery } from '@tanstack/react-query';
import { Check, CreditCard, Plus, X, Zap } from 'lucide-react-native';
import { useState, type ReactNode } from 'react';
import { ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { usePayment } from '@/components/booking/Extras';
import { PayMethodChoice } from '@/components/cards/SavedCardPay';
import type { CustomerBooking } from '@/lib/api';
import { addonOptionPrices, getAddonOptions, startAddonPayment, startBookingPayment } from '@/lib/extras';
import { fmtBookingDate, t } from '@/lib/i18n';
import { accent, accentDeep, accentSoft, twGray as gray } from '@/lib/theme';
// Pop-up: plain Tailwind colours, like the web's modals (portaled outside .book-flow).

const rm = (n: number) => n.toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const bkId = (id: string) => `BK-${id.replace(/-/g, '').slice(0, 8).toUpperCase()}`;

function Sheet({ title, onClose, busy, children, footer }: {
  title: string; onClose: () => void; busy?: boolean; children: ReactNode; footer?: ReactNode;
}) {
  const close = () => { if (!busy) onClose(); };
  return (
    <Modal visible transparent animationType="fade" onRequestClose={close} statusBarTranslucent>
      <Pressable style={st.backdrop} onPress={close}>
        <Pressable style={st.card} onPress={() => {}}>
          <View style={st.head}>
            <Text style={st.title}>{title}</Text>
            <Pressable onPress={close} hitSlop={10} accessibilityLabel={t('Close')} style={{ padding: 4 }}>
              <X size={16} color={gray[400]} />
            </Pressable>
          </View>
          {children}
          {footer}
        </Pressable>
      </Pressable>
    </Modal>
  );
}

function Waiting({ onCancel }: { onCancel: () => void }) {
  return (
    <View style={{ gap: 8, alignItems: 'center', paddingVertical: 6 }}>
      <ActivityIndicator color={accent} />
      <Text style={{ color: gray[700], textAlign: 'center', fontSize: 14.5 }}>{t('Confirming your payment…')}</Text>
      <Pressable onPress={onCancel} hitSlop={8}><Text style={{ color: '#dc2626', fontWeight: '600', fontSize: 14.5 }}>{t('I cancelled the payment')}</Text></Pressable>
    </View>
  );
}

function MainButton({ onPress, disabled, busy, busyLabel, icon, label }: {
  onPress: () => void; disabled?: boolean; busy?: boolean; busyLabel: string; icon: ReactNode; label: string;
}) {
  return (
    <Pressable onPress={onPress} disabled={disabled || busy} style={[st.btn, (disabled || busy) && { opacity: 0.5 }]}>
      {busy ? <ActivityIndicator size="small" color="#fff" /> : icon}
      <Text style={st.btnText}>{busy ? busyLabel : label}</Text>
    </Pressable>
  );
}

/** Pay an unpaid booking — the web "Pay for booking" sheet. */
export function BookingPaySheet({ b, token, onClose, onResult }: {
  b: CustomerBooking; token: string; onClose: () => void; onResult: (msg: string) => void;
}) {
  const pay = usePayment(token, { choiceShown: true });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const amount = b.outstanding_amount;

  const go = async () => {
    setBusy(true); setErr(null);
    try {
      const out = await pay.run(byCard => startBookingPayment(token, b.id, byCard), amount);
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
    <Sheet title={t('Pay for booking')} onClose={onClose} busy={busy}>
      <View style={st.body}>
        <View style={st.summary}>
          <View style={st.sumTop}>
            <Text style={st.sumName} numberOfLines={1}>{b.service_name}</Text>
            <Text style={st.sumId}>{bkId(b.id)}</Text>
          </View>
          <Text style={st.sumDate}>{fmtBookingDate(b.booking_date)}</Text>
          <View style={st.sumDue}>
            <Text style={st.sumDueLabel}>{t('Amount due')}</Text>
            <Text style={st.sumDueAmt}>RM {rm(amount)}</Text>
          </View>
        </View>
        {!!err && <View style={st.err}><Text style={st.errText}>{t(err)}</Text></View>}
        {pay.card && <PayMethodChoice card={pay.card} useCard={pay.useCard} onChange={pay.setUseCard} />}
        {pay.dialog}
        {pay.waiting ? <Waiting onCancel={pay.cancel} /> : (
          <MainButton onPress={go} busy={busy && !pay.dialog} busyLabel={pay.useCard ? t('Charging…') : t('Redirecting…')}
            icon={<Zap size={16} color="#fff" strokeWidth={2.5} />} label={`${t('Pay')} RM ${rm(amount)}`} />
        )}
        {!pay.useCard && <Text style={st.foot}>{t("You'll be redirected to our secure payment page.")}</Text>}
      </View>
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

  const footer = (
    <View style={st.footer}>
      {byCard ? (
        <View style={st.noteRow}>
          <CreditCard size={14} color={gray[500]} strokeWidth={2} style={{ marginTop: 1 }} />
          <Text style={st.note}>{t('Charged to your saved card with this booking after the job.')}</Text>
        </View>
      ) : addOnly ? (
        <Text style={st.note}>{t('Added to this booking — pay it together with the booking.')}</Text>
      ) : null}
      {pay.card && !isFree && picked.length > 0 && (
        <PayMethodChoice card={pay.card} useCard={pay.useCard} onChange={pay.setUseCard} />
      )}
      {!!err && <View style={st.err}><Text style={st.errText}>{t(err)}</Text></View>}
      {pay.dialog}
      {pay.waiting ? <Waiting onCancel={pay.cancel} /> : (
        <MainButton onPress={go} disabled={!picked.length} busy={busy && !pay.dialog}
          busyLabel={isFree ? t('Adding…') : pay.useCard ? t('Charging…') : t('Redirecting…')}
          icon={isFree || !picked.length ? <Plus size={16} color="#fff" strokeWidth={2.75} /> : <Zap size={16} color="#fff" strokeWidth={2.5} />}
          label={isFree || !picked.length
            ? `${t('Add')}${addOnly && total > 0 ? ` · RM ${rm(total)}` : ''}`
            : `${t('Pay')} RM ${rm(total)}`} />
      )}
    </View>
  );

  return (
    <Sheet title={t('Add add-ons')} onClose={onClose} busy={busy} footer={footer}>
      <ScrollView style={{ flexGrow: 0, flexShrink: 1 }} contentContainerStyle={st.list}>
        <Text style={st.sub} numberOfLines={1}>{b.service_name} · {fmtBookingDate(b.booking_date)}</Text>
        {q.isPending ? <Text style={st.empty}>{t('Loading add-ons…')}</Text>
          : q.isError ? <Text style={[st.empty, { color: '#ef4444' }]}>{t("Couldn't load add-ons.")}</Text>
          : options.length === 0 ? <Text style={st.empty}>{t('No more add-ons available for this booking.')}</Text>
          : options.map(a => {
            const on = picked.includes(a.id);
            const p = rowPrice(a);
            const foc = !!q.data?.is_member && a.is_member_special && p === 0;
            return (
              <Pressable key={a.id} onPress={() => toggle(a.id)} accessibilityRole="checkbox" accessibilityState={{ checked: on }}
                style={[st.row, on && { borderColor: accentDeep, backgroundColor: accentSoft }]}>
                <View style={[st.box, on && { backgroundColor: accentDeep, borderColor: accentDeep }]}>
                  {on && <Check size={12} color="#fff" strokeWidth={3} />}
                </View>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={st.rowName} numberOfLines={1}>{a.name}</Text>
                  {!!a.description && <Text style={st.rowDesc}>{a.description}</Text>}
                </View>
                <Text style={st.rowPrice}>{foc ? t('FREE') : `RM ${rm(p)}`}</Text>
              </Pressable>
            );
          })}
      </ScrollView>
    </Sheet>
  );
}

const st = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.4)', alignItems: 'center', justifyContent: 'center', padding: 16 },
  card: { width: '100%', maxWidth: 384, maxHeight: '85%', backgroundColor: '#fff', borderRadius: 16, overflow: 'hidden' },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 20, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: gray[100] },
  title: { fontSize: 16, fontWeight: '700', color: gray[900] },
  body: { paddingHorizontal: 20, paddingVertical: 16, gap: 14 },
  summary: { borderRadius: 12, backgroundColor: gray[50], paddingHorizontal: 14, paddingVertical: 12 },
  sumTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  sumName: { flex: 1, fontSize: 16, fontWeight: '600', color: gray[900] },
  sumId: { fontSize: 11.5, fontFamily: 'monospace', color: gray[400] },
  sumDate: { fontSize: 14, color: gray[500], marginTop: 2 },
  sumDue: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', marginTop: 10, paddingTop: 10, borderTopWidth: 1, borderTopColor: gray[200] },
  sumDueLabel: { fontSize: 16, color: gray[500] },
  sumDueAmt: { fontSize: 16, fontFamily: 'monospace', fontWeight: '700', color: gray[900] },
  err: { borderRadius: 8, backgroundColor: '#fef2f2', paddingHorizontal: 12, paddingVertical: 8 },
  errText: { fontSize: 14, color: '#dc2626' },
  btn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, borderRadius: 12, paddingVertical: 11, backgroundColor: accent },
  btnText: { fontSize: 16, fontWeight: '700', color: '#fff' },
  foot: { fontSize: 12.5, color: gray[400], textAlign: 'center', marginTop: -4 },
  list: { paddingHorizontal: 20, paddingVertical: 16, gap: 8 },
  sub: { fontSize: 14, color: gray[500], marginBottom: 4 },
  empty: { paddingVertical: 24, textAlign: 'center', fontSize: 16, color: gray[400] },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 12, paddingVertical: 9, borderRadius: 12, borderWidth: 1, borderColor: gray[200], backgroundColor: '#fff' },
  box: { width: 16, height: 16, borderRadius: 4, borderWidth: 1, borderColor: '#d1d5db', alignItems: 'center', justifyContent: 'center' },
  rowName: { fontSize: 16, fontWeight: '500', color: gray[800] },
  rowDesc: { fontSize: 14, color: gray[400], lineHeight: 18, marginTop: 1 },
  rowPrice: { fontSize: 16, fontWeight: '600', color: accentDeep },
  footer: { paddingHorizontal: 20, paddingVertical: 16, borderTopWidth: 1, borderTopColor: gray[100], gap: 10 },
  noteRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 6 },
  note: { flex: 1, fontSize: 14, color: gray[500] },
});
