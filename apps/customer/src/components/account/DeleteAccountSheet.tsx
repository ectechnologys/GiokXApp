// "Delete your account?" — Account tab → Delete account (Apple requires it in
// the app). The server (customer-delete-account) first says whether anything
// is still open: an upcoming booking, an amount owed, or any credit left
// (even 0.01). Any of those and the account can't go yet; the sheet lists
// them. Otherwise it warns what is erased and what the business keeps, and
// deleting signs this phone out.
import { CalendarClock, Coins, ReceiptText, TriangleAlert } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { DarkFoot, Sheet, SheetHead } from '@/components/bookflow/atoms';
import { ApiError, callFunction } from '@/lib/api';
import { money } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { bf } from '@/lib/theme';

type Blocker =
  | { kind: 'upcoming'; count: number }
  | { kind: 'outstanding'; amount: number }
  | { kind: 'credit'; amount: number };

const amount = (n: number) => n.toLocaleString('en-MY', { maximumFractionDigits: 2 });

export function DeleteAccountSheet({ open, token, pointsName, onClose, onDeleted }: {
  open: boolean;
  token: string;
  pointsName: string;
  onClose: () => void;
  onDeleted: () => void;
}) {
  const { t } = useT();
  const [blockers, setBlockers] = useState<Blocker[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setBlockers(null); setErr(null);
    callFunction<{ blockers: Blocker[] }>('customer-delete-account', { check: true }, token)
      .then(r => setBlockers(r.blockers ?? []))
      .catch(e => setErr(e instanceof ApiError ? e.message : t('No connection. Check your internet and try again.')));
  }, [open, token, t]);

  const close = () => { if (!busy) onClose(); };

  const remove = async () => {
    setBusy(true); setErr(null);
    try {
      await callFunction('customer-delete-account', {}, token);
      onDeleted();
    } catch (e) {
      if (e instanceof ApiError && e.code === 'account_not_clear') {
        // Something changed since the check (a new booking, say): show it.
        const again = await callFunction<{ blockers: Blocker[] }>('customer-delete-account', { check: true }, token).catch(() => null);
        if (again) setBlockers(again.blockers ?? []);
      } else setErr(e instanceof ApiError ? e.message : t('No connection. Check your internet and try again.'));
    } finally { setBusy(false); }
  };

  const clear = blockers?.length === 0;
  const pts = pointsName || t('Credits');

  return (
    <Sheet open={open} onClose={close}>
      <SheetHead kicker={t('Delete account')} kickerColor="#c2410c"
        title={blockers && !clear ? t("Your account can't be deleted yet") : t('Delete your account?')} onClose={close} />
      <ScrollView style={{ flexGrow: 0, flexShrink: 1 }} contentContainerStyle={st.body}>
        {!blockers && !err && <View style={st.loading}><ActivityIndicator color={bf.muted} /></View>}

        {blockers && !clear && (
          <>
            <Text style={st.lead}>{t('Please clear these first, then delete your account:')}</Text>
            {blockers.map(b => (
              <View key={b.kind} style={st.row}>
                {b.kind === 'upcoming' ? <CalendarClock size={16} color="#9a4a12" strokeWidth={2.2} style={st.icon} />
                  : b.kind === 'outstanding' ? <ReceiptText size={16} color="#9a4a12" strokeWidth={2.2} style={st.icon} />
                    : <Coins size={16} color="#9a4a12" strokeWidth={2.2} style={st.icon} />}
                <Text style={st.rowText}>
                  {b.kind === 'upcoming'
                    ? (b.count === 1 ? t('You have 1 upcoming booking. Cancel it or wait until it is done.') : t('You have {n} upcoming bookings. Cancel them or wait until they are done.', { n: b.count }))
                    : b.kind === 'outstanding'
                      ? t('You still owe {amount} on your bookings. Pay it first.', { amount: money(b.amount) })
                      : t('You have {amount} {points} left. Use it up first, or ask us for help.', { amount: amount(b.amount), points: pts })}
                </Text>
              </View>
            ))}
          </>
        )}

        {clear && (
          <>
            <View style={st.warn}>
              <TriangleAlert size={16} color="#b42318" strokeWidth={2.2} style={st.icon} />
              <Text style={st.warnText}>{t("This can't be undone.")}</Text>
            </View>
            <View style={st.info}>
              <Text style={st.infoHead}>{t('Erased now')}</Text>
              <Text style={st.infoText}>{t('Your name, phone number, email, addresses, profile photo, saved cards and sign-in. You are signed out on every phone.')}</Text>
              <Text style={[st.infoHead, { marginTop: 8 }]}>{t('Kept by the business')}</Text>
              <Text style={st.infoText}>{t('Your past bookings and invoices, for their accounts.')}</Text>
            </View>
          </>
        )}

        {!!err && <View style={st.err}><Text style={st.errText}>{err}</Text></View>}
      </ScrollView>

      <DarkFoot>
        <Pressable onPress={close} disabled={busy} style={({ pressed }) => [st.keep, pressed && { opacity: 0.8 }, busy && { opacity: 0.5 }]}>
          <Text style={st.keepText}>{clear ? t('Keep account') : t('Close')}</Text>
        </Pressable>
        {clear && (
          <Pressable onPress={remove} disabled={busy} style={({ pressed }) => [st.go, pressed && { backgroundColor: '#c53d37' }, busy && { opacity: 0.6 }]}>
            {busy
              ? <><ActivityIndicator size="small" color="#fff" /><Text style={st.goText}>{t('Deleting…')}</Text></>
              : <Text style={st.goText}>{t('Delete account')}</Text>}
          </Pressable>
        )}
      </DarkFoot>
    </Sheet>
  );
}

const st = StyleSheet.create({
  body: { paddingHorizontal: 14, paddingTop: 4, paddingBottom: 14, gap: 8 },
  loading: { paddingVertical: 28, alignItems: 'center' },
  lead: { fontSize: 14, color: bf.ink3, lineHeight: 20, paddingHorizontal: 2 },
  row: { flexDirection: 'row', gap: 10, backgroundColor: '#fdf3e7', borderWidth: 1, borderColor: '#f0c89a', borderRadius: 14, paddingHorizontal: 13, paddingVertical: 11 },
  rowText: { flex: 1, fontSize: 14, color: '#9a4a12', lineHeight: 20 },
  icon: { marginTop: 2 },
  warn: { flexDirection: 'row', gap: 10, backgroundColor: '#fef2f2', borderWidth: 1, borderColor: '#fecaca', borderRadius: 14, paddingHorizontal: 13, paddingVertical: 11 },
  warnText: { flex: 1, fontSize: 14, fontWeight: '700', color: '#b42318', lineHeight: 20 },
  info: { backgroundColor: '#fff', borderWidth: 1, borderColor: bf.line, borderRadius: 14, paddingHorizontal: 13, paddingVertical: 11 },
  infoHead: { fontSize: 12.5, fontWeight: '800', color: bf.muted, textTransform: 'uppercase', letterSpacing: 0.6 },
  infoText: { fontSize: 14, color: bf.ink3, lineHeight: 20, marginTop: 3 },
  err: { borderRadius: 12, backgroundColor: '#fef2f2', borderWidth: 1, borderColor: '#fee2e2', paddingHorizontal: 12, paddingVertical: 8 },
  errText: { fontSize: 14, color: '#dc2626' },
  keep: { flex: 1, borderRadius: 14, paddingVertical: 12, alignItems: 'center', borderWidth: 1, borderColor: 'rgba(245,242,234,0.25)' },
  keepText: { fontSize: 15, fontWeight: '700', color: '#f5f2ea' },
  go: { flex: 1, borderRadius: 14, paddingVertical: 12, alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: 8, backgroundColor: '#dc4b45' },
  goText: { fontSize: 15, fontWeight: '700', color: '#fff' },
});
