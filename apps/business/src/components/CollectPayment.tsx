// On-site payment collection on a team card, as the staff web page
// (StaffApp JobCard canCollect): Cash → photo of the cash; Bank transfer →
// the company's uploaded Payment QR + account, then a photo of the proof.
// With no uploaded QR the server makes a HitPay DuitNow charge instead: its
// payment page shows in the card and the webhook settles the booking (polled).
// Only from the job's own day: the card's owner passes `on` already gated, and
// the server refuses a booking dated after today anyway.
import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { Image } from 'expo-image';
import { WebView } from 'react-native-webview';

import { staffBankCharge, staffBankInfo, staffBankStatus, staffCollectPayment, type BankInfo } from '@/lib/api';
import { filePart, postEarly, shrinkPhoto, takeRawPhoto } from '@/lib/chat';
import { useT } from '@/lib/i18n';

type Authed = <T>(fn: (token: string) => Promise<T>) => Promise<T>;

// The uploaded QR + bank details are the same for every booking: one copy per
// sign-in, fetched once (web getStaticBank).
let bankCache: { key: string; info: BankInfo } | null = null;
let bankInflight: Promise<BankInfo> | null = null;
function getBank(authed: Authed, key: string, appointmentId: string): Promise<BankInfo> {
  if (bankCache?.key === key) return Promise.resolve(bankCache.info);
  if (bankInflight) return bankInflight;
  bankInflight = authed((tk) => staffBankInfo(tk, appointmentId)).then(
    (d) => { bankCache = { key, info: d }; bankInflight = null; return d; },
    (e) => { bankInflight = null; throw e; },
  );
  return bankInflight;
}

/** A cash / bank-proof photo onto the booking (kept 24 months: kind=payment). */
async function uploadProof(token: string, appointmentId: string, f: { uri: string; name: string }) {
  const form = new FormData();
  form.append('appointmentId', appointmentId);
  form.append('file', filePart(f));
  form.append('kind', 'payment');
  return postEarly<{ url: string }>(token, form, 'staff-upload-attachment');
}

export function CollectPayment({ bookingId, balance, authed, cacheKey, onCollected }: {
  bookingId: string;
  balance: number;
  authed: Authed;
  /** Who is signed in (the bank details are cached per sign-in). */
  cacheKey: string;
  /** Recorded: flip the pill at once ('cash' | 'paid') and reload the jobs. */
  onCollected: (ps: 'cash' | 'paid') => void;
}) {
  const { t } = useT();
  const amt = balance.toFixed(2);
  const [open, setOpen] = useState(false);
  const [method, setMethod] = useState<'cash' | 'bank' | null>(null);
  const [bank, setBank] = useState<BankInfo | null>(null);
  const [charge, setCharge] = useState<{ amount: number; url: string | null } | null>(null);
  const [loadingBank, setLoadingBank] = useState(false);
  const [busy, setBusy] = useState(false);
  const [paidDone, setPaidDone] = useState(false);
  const [err, setErr] = useState('');

  const reset = () => { setOpen(false); setMethod(null); setBank(null); setCharge(null); setLoadingBank(false); setPaidDone(false); setErr(''); };

  // Warm the bank details while the card shows, so Bank transfer opens at once.
  useEffect(() => { void getBank(authed, cacheKey, bookingId).catch(() => {}); }, [authed, cacheKey, bookingId]);

  const openBank = async () => {
    setMethod('bank'); setErr(''); setBank(null); setCharge(null);
    if (bankCache?.key === cacheKey && bankCache.info.bank_qr) { setBank(bankCache.info); return; }
    setLoadingBank(true);
    try {
      const info = await getBank(authed, cacheKey, bookingId);
      if (info.bank_qr) { setBank(info); return; }
      const r = await authed((tk) => staffBankCharge(tk, bookingId));
      if (r.mode === 'static') setBank({ bank_qr: r.bank_qr, bank_account_name: r.bank_account_name, bank_name: r.bank_name, bank_account_number: r.bank_account_number });
      else setCharge({ amount: r.amount, url: r.checkout_url });
    } catch (e) { setErr((e as Error).message || t('collect.errBank')); }
    finally { setLoadingBank(false); }
  };

  // DuitNow charge showing: poll until the webhook marks the booking paid.
  useEffect(() => {
    if (!(open && method === 'bank' && charge)) return;
    let stopped = false;
    const id = setInterval(async () => {
      try {
        const s = await authed((tk) => staffBankStatus(tk, bookingId));
        if (!stopped && s.paid) {
          clearInterval(id);
          setPaidDone(true);
          onCollected('paid');
          setTimeout(() => { if (!stopped) reset(); }, 1800);
        }
      } catch { /* keep polling */ }
    }, 3000);
    return () => { stopped = true; clearInterval(id); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, method, charge, bookingId]);

  // Photo of the cash, or of the customer's transfer proof → recorded.
  const record = async (how: 'cash' | 'bank') => {
    setErr('');
    let raw;
    try { raw = await takeRawPhoto('camera'); } catch (e) { setErr((e as Error).message); return; }
    if (!raw) return;
    setBusy(true);
    try {
      const photo = await shrinkPhoto(raw, 1280, 0.6);
      const up = await authed((tk) => uploadProof(tk, bookingId, photo));
      await authed((tk) => staffCollectPayment(tk, bookingId, balance, how, up.url));
      onCollected(how === 'cash' ? 'cash' : 'paid');
      reset();
    } catch (e) { setErr((e as Error).message || t('collect.errRecord')); }
    finally { setBusy(false); }
  };

  if (!open) {
    return (
      <Pressable onPress={() => { reset(); setOpen(true); }} style={({ pressed }) => [s.open, pressed && s.down]}>
        <Text style={s.openText}>{t('collect.button', { amt })}</Text>
      </Pressable>
    );
  }

  const ErrLine = err ? <Text style={s.err}>{err}</Text> : null;
  return (
    <View style={s.panel}>
      {!method && (
        <>
          <Text style={s.title}>{t('collect.title', { amt })}</Text>
          <Text style={s.hint}>{t('collect.howPaying')}</Text>
          <View style={s.row}>
            <Pressable onPress={() => { setMethod('cash'); setErr(''); }} style={({ pressed }) => [s.btn, s.solid, pressed && s.down]}>
              <Text style={s.solidText}>{t('collect.cash')}</Text>
            </Pressable>
            <Pressable onPress={() => void openBank()} style={({ pressed }) => [s.btn, s.outline, pressed && s.down]}>
              <Text style={s.outlineText}>{t('collect.bank')}</Text>
            </Pressable>
          </View>
          <Pressable onPress={reset} hitSlop={6}><Text style={s.ghost}>{t('collect.cancel')}</Text></Pressable>
        </>
      )}

      {method === 'cash' && (
        <>
          <Text style={s.title}>{t('collect.cashTitle', { amt })}</Text>
          <Text style={s.hint}>{t('collect.cashHint')}</Text>
          {ErrLine}
          <View style={s.row}>
            <Pressable disabled={busy} onPress={() => void record('cash')} style={({ pressed }) => [s.btn, s.solid, busy && s.off, pressed && s.down]}>
              <Text style={s.solidText}>{busy ? t('collect.recording') : t('collect.takePhoto')}</Text>
            </Pressable>
            <Pressable disabled={busy} onPress={() => { setMethod(null); setErr(''); }} hitSlop={6} style={s.back}>
              <Text style={s.backText}>{t('collect.back')}</Text>
            </Pressable>
          </View>
        </>
      )}

      {method === 'bank' && (
        <>
          <Text style={s.title}>{t('collect.bankTitle', { amt })}</Text>
          {paidDone ? (
            <Text style={s.paid}>✓ {t('collect.qrPaid')}</Text>
          ) : loadingBank ? (
            <View style={s.inline}><ActivityIndicator size="small" color="#047857" /><Text style={s.hint}>{t('collect.qrLoading')}</Text></View>
          ) : bank ? (
            <>
              {!!bank.bank_qr && (
                <Image source={{ uri: bank.bank_qr }} contentFit="contain" style={s.qr} accessibilityLabel="Payment QR" />
              )}
              {bank.bank_name || bank.bank_account_number ? (
                <View style={s.details}>
                  {!!bank.bank_name && <Text style={s.detail}><Text style={s.label}>{t('collect.bankLabelBank')}: </Text>{bank.bank_name}</Text>}
                  {!!bank.bank_account_name && <Text style={s.detail}><Text style={s.label}>{t('collect.bankLabelName')}: </Text>{bank.bank_account_name}</Text>}
                  {!!bank.bank_account_number && <Text style={[s.detail, s.mono]} selectable><Text style={s.label}>{t('collect.bankLabelAccount')}: </Text>{bank.bank_account_number}</Text>}
                </View>
              ) : !bank.bank_qr ? <Text style={s.err}>{t('collect.noBank')}</Text> : null}
              <Text style={s.hint}>{t(bank.bank_qr ? 'collect.staticHint' : 'collect.bankHint', { amt })}</Text>
              {ErrLine}
              <View style={s.row}>
                <Pressable disabled={busy} onPress={() => void record('bank')} style={({ pressed }) => [s.btn, s.solid, busy && s.off, pressed && s.down]}>
                  <Text style={s.solidText}>{busy ? t('collect.recording') : t('collect.proofPhoto')}</Text>
                </Pressable>
                <Pressable disabled={busy} onPress={() => { setMethod(null); setBank(null); setErr(''); }} hitSlop={6} style={s.back}>
                  <Text style={s.backText}>{t('collect.back')}</Text>
                </Pressable>
              </View>
            </>
          ) : charge ? (
            <>
              <Text style={s.hint}>{t('collect.qrHint', { amt: charge.amount.toFixed(2) })}</Text>
              {/* HitPay's own DuitNow page draws the QR (no QR library in the app). */}
              {!!charge.url && (
                <View style={s.web}>
                  <WebView source={{ uri: charge.url }} style={s.flex} startInLoadingState />
                </View>
              )}
              <View style={s.inline}><ActivityIndicator size="small" color="#6b7280" /><Text style={s.hint}>{t('collect.qrWaiting')}</Text></View>
              <Pressable onPress={() => { setMethod(null); setCharge(null); setErr(''); }} hitSlop={6}><Text style={s.ghost}>{t('collect.back')}</Text></Pressable>
            </>
          ) : (
            <>
              {ErrLine}
              <Pressable onPress={() => { setMethod(null); setErr(''); }} hitSlop={6}><Text style={s.ghost}>{t('collect.back')}</Text></Pressable>
            </>
          )}
        </>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  flex: { flex: 1 },
  open: { alignSelf: 'flex-start', backgroundColor: '#ecfdf5', borderWidth: 1, borderColor: '#a7f3d0', borderRadius: 8, paddingHorizontal: 12, paddingVertical: 6 },
  openText: { fontSize: 14, fontWeight: '700', color: '#047857' },
  down: { opacity: 0.8, transform: [{ scale: 0.97 }] },
  off: { opacity: 0.6 },
  panel: { borderWidth: 1, borderColor: '#a7f3d0', backgroundColor: 'rgba(236,253,245,0.6)', borderRadius: 12, padding: 12, gap: 8 },
  title: { fontSize: 16, fontWeight: '700', color: '#1f2937' },
  hint: { fontSize: 14, fontWeight: '600', color: '#4b5563', lineHeight: 20, flexShrink: 1 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  inline: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  btn: { flex: 1, minHeight: 44, borderRadius: 10, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 10, paddingVertical: 8 },
  solid: { backgroundColor: '#059669' },
  solidText: { fontSize: 16, fontWeight: '700', color: '#fff', textAlign: 'center' },
  outline: { backgroundColor: '#fff', borderWidth: 1, borderColor: '#6ee7b7' },
  outlineText: { fontSize: 16, fontWeight: '700', color: '#047857' },
  back: { paddingHorizontal: 10, paddingVertical: 8 },
  backText: { fontSize: 16, fontWeight: '600', color: '#4b5563' },
  ghost: { fontSize: 14, fontWeight: '600', color: '#6b7280' },
  err: { fontSize: 14, fontWeight: '600', color: '#dc2626' },
  paid: { fontSize: 16, fontWeight: '700', color: '#047857' },
  qr: { alignSelf: 'center', width: 220, height: 220, borderRadius: 8, backgroundColor: '#fff' },
  details: { backgroundColor: '#fff', borderRadius: 8, borderWidth: 1, borderColor: '#e5e7eb', padding: 10, gap: 2 },
  detail: { fontSize: 14, fontWeight: '600', color: '#1f2937' },
  label: { color: '#6b7280' },
  mono: { fontVariant: ['tabular-nums'] },
  web: { height: 460, borderRadius: 8, overflow: 'hidden', backgroundColor: '#fff' },
});
