// Settings → WABA, as the web's WabaSettings: the problems note, the
// WhatsApp Business connection card, then Quick replies / Message templates /
// Payment reminders / Booking reminders tabs.
//
// Connecting: as on any tenant dashboard on the web, Meta's Embedded Signup
// runs on giokx.com/wa-connect — here in an in-app web view standing in for
// the web's popup (WaConnectSheet), which hands the one-time code back and the
// app makes the signed-in save. Fallback (Meta may refuse to sign in inside an
// embedded web view): the web dashboard on giokx.com opened in the browser at
// Settings → WABA (the web's own ?page=…&section=… deep link), where the admin
// connects; on coming back to the app the link is checked again.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import * as SecureStore from 'expo-secure-store';
import { MessageSquare } from 'lucide-react-native';
import { useEffect, useMemo, useState } from 'react';
import { AppState, Linking, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { ask } from '../../dialogs';
import { supabase } from '../../supabase';
import { gray } from '../../ui';
import { useTenant } from '../../web/data';
import { localStore } from '../../web/settingsLocalStore';
import {
  canConnectHere, dashboardOrigin, disconnectWhatsApp, META_CONNECT_HOST, syncWhatsAppHistory, whatsappConfigured, whatsappStatus, type WaAccount,
} from '../../web/whatsappConnect';
import { useTenantLiveDomainNames } from '../../web/settingsData';
import { WaConnectSheet } from './WaConnectSheet';
import { SettingCard } from './common';
import { QuickRepliesCard, WaPaymentReminderCard, WaTemplatesCard } from './WabaCards';

/** The web's adminSlug (App.tsx): the admin address is /<slug>/<page>. */
function adminSlug(name?: string | null): string {
  const s = String(name ?? '').normalize('NFKD').toLowerCase().replace(/[^a-z0-9]/g, '');
  return s || 'admin';
}

function HistoryImportRow(
  { account, busy, onImport }: { account: WaAccount; busy: boolean; onImport: () => void },
) {
  const st = account.history_status ?? null;
  if (st === 'done') {
    return (
      <Text style={w.tiny}>
        Imported {account.history_messages ?? 0} past message{(account.history_messages ?? 0) === 1 ? '' : 's'} from this number.
      </Text>
    );
  }
  if (st === 'syncing' || st === 'requested') {
    return (
      <Text style={w.tiny}>
        {st === 'requested'
          ? 'Asked WhatsApp for your past chats. Approve the prompt on your phone — it can take a few minutes to arrive.'
          : `Importing your past chats… ${account.history_progress ?? 0}%`}
      </Text>
    );
  }
  return (
    <View style={{ flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12, borderTopWidth: 1, borderTopColor: gray[100], paddingTop: 12 }}>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={{ fontSize: 12, fontWeight: '500', color: gray[700] }}>Import past chats</Text>
        <Text style={[w.tiny, { marginTop: 2 }]}>
          {st === 'declined'
            ? 'You declined sharing your chat history on your phone. Start it again to be asked once more.'
            : 'Bring up to six months of existing WhatsApp conversations into Live chats. WhatsApp will ask you to approve this on your phone.'}
        </Text>
        {st === 'unavailable' && !!account.history_detail && (
          <Text style={[w.tiny, { color: '#b45309', marginTop: 4 }]}>WhatsApp refused last time: {account.history_detail}</Text>
        )}
      </View>
      <Pressable onPress={onImport} disabled={busy} style={[w.greyBtn, busy && { opacity: 0.6 }]}>
        <Text style={w.greyBtnText}>{st ? 'Try again' : 'Import'}</Text>
      </Pressable>
    </View>
  );
}

function WhatsAppCard({ tenantId }: { tenantId: string }) {
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const { data: tenant } = useTenant(tenantId);
  const { data: account, isLoading } = useQuery({
    queryKey: ['whatsapp-account', tenantId],
    queryFn: () => whatsappStatus(tenantId),
    enabled: !!tenantId,
    staleTime: 30_000,
  });

  // Back from the browser (where the connect ran): look again.
  const [awaitingReturn, setAwaitingReturn] = useState(false);
  useEffect(() => {
    if (!awaitingReturn) return;
    const sub = AppState.addEventListener('change', (st) => {
      if (st === 'active') {
        setAwaitingReturn(false);
        setBusy(false);
        void qc.invalidateQueries({ queryKey: ['whatsapp-account', tenantId] });
      }
    });
    return () => sub.remove();
  }, [awaitingReturn, qc, tenantId]);

  // The web's popup, in the app (see WaConnectSheet). Needs the tenant's own
  // dashboard address, which the /wa-connect page checks.
  const { data: liveDomains = [] } = useTenantLiveDomainNames(tenantId);
  const origin = dashboardOrigin((tenant as any)?.subdomain, (liveDomains as any[]).map(String));
  const [sheet, setSheet] = useState(false);

  const connect = () => {
    setErr(null); setBusy(true);
    if (origin) setSheet(true);
    else void connectInBrowser();
  };

  const connectInBrowser = async () => {
    setErr(null); setBusy(true);
    try {
      // Meta only runs its signup on META_CONNECT_HOST, in a browser — so the
      // dashboard there is opened at Settings → WABA, where Connect runs.
      const url = `https://${META_CONNECT_HOST}/${adminSlug(tenant?.name)}/settings?page=settings&section=waba`;
      setAwaitingReturn(true);
      await Linking.openURL(url);
    } catch (e: any) {
      setAwaitingReturn(false);
      setErr(e?.message ?? 'Could not connect WhatsApp.');
      setBusy(false);
    }
  };

  const importHistory = async () => {
    setErr(null); setBusy(true);
    try {
      const res = await syncWhatsAppHistory(tenantId);
      if (res.history_status === 'unavailable') {
        setErr(`WhatsApp would not start the import${res.history_detail ? `: ${res.history_detail}` : ''}. Try again in an hour.`);
      }
      await qc.invalidateQueries({ queryKey: ['whatsapp-account', tenantId] });
    } catch (e: any) {
      setErr(e?.message ?? 'Could not start the import.');
    } finally { setBusy(false); }
  };

  const disconnect = async () => {
    if (!(await ask('Disconnect WhatsApp?\n\nYour number keeps working in the WhatsApp Business App on your phone — you just stop receiving and replying to messages here.'))) return;
    setErr(null); setBusy(true);
    try {
      await disconnectWhatsApp(tenantId);
      await qc.invalidateQueries({ queryKey: ['whatsapp-account', tenantId] });
    } catch (e: any) {
      setErr(e?.message ?? 'Could not disconnect.');
    } finally { setBusy(false); }
  };

  return (
    <SettingCard
      icon={MessageSquare}
      plan="whatsapp" title="WhatsApp Business"
      subtitle="Answer WhatsApp messages from Live chats. Your number stays on your phone — nothing moves."
    >
      {isLoading ? (
        <Text style={{ fontSize: 14, color: gray[400] }}>Checking…</Text>
      ) : account ? (
        <View style={{ gap: 12 }}>
          <View style={{ flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12 }}>
            <View style={{ flex: 1, minWidth: 0 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <Text style={{ fontSize: 14, fontWeight: '500', color: gray[800] }}>{account.display_phone || 'WhatsApp connected'}</Text>
                <Text style={[w.tag, account.status === 'connected' ? { backgroundColor: '#dcfce7', color: '#15803d' } : { backgroundColor: '#fee2e2', color: '#b91c1c' }]}>
                  {account.status === 'connected' ? 'CONNECTED' : 'ACTION NEEDED'}
                </Text>
              </View>
              <Text style={{ fontSize: 12, color: gray[500], marginTop: 2 }}>
                {account.verified_name ? `${account.verified_name} · ` : ''}
                Messages arrive in Live chats → Enquiries.
              </Text>
            </View>
            <Pressable onPress={disconnect} disabled={busy} style={[w.greyBtn, busy && { opacity: 0.6 }]}>
              <Text style={w.greyBtnText}>Disconnect</Text>
            </Pressable>
          </View>
          {account.status !== 'connected' && (
            <Text style={{ fontSize: 12, color: '#dc2626', backgroundColor: '#fef2f2', borderRadius: 8, paddingHorizontal: 12, paddingVertical: 8, overflow: 'hidden' }}>
              WhatsApp stopped accepting our connection{account.last_error ? `: ${account.last_error}` : ''}. Reconnect to start receiving messages again.
            </Text>
          )}
          <HistoryImportRow account={account} busy={busy} onImport={importHistory} />
          <Text style={[w.tiny, { color: gray[400] }]}>
            You can still reply from the WhatsApp Business App on your phone — those replies show up here too.
          </Text>
        </View>
      ) : !whatsappConfigured() ? (
        <Text style={w.greyNote}>
          WhatsApp connection isn’t switched on for this platform yet. It needs Meta business
          verification before tenants can link their number.
        </Text>
      ) : (
        <View style={{ gap: 12 }}>
          <Text style={{ fontSize: 12, color: gray[500], lineHeight: 17 }}>
            You’ll scan a QR code with the WhatsApp Business App on your phone, the same way you’d
            link WhatsApp Web. Your number is not moved and nothing is deleted — you keep answering
            on your phone whenever you prefer.
          </Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <Pressable onPress={connect} disabled={busy} style={({ pressed }) => [w.connect, pressed && { backgroundColor: '#16a34a' }, busy && { opacity: 0.6 }]}>
              <Text style={{ fontSize: 14, fontWeight: '700', color: '#fff' }}>{busy ? 'Connecting…' : 'Connect WhatsApp'}</Text>
            </Pressable>
            {/* If the browser never comes back, the button would otherwise sit on "Connecting…" forever. */}
            {busy && (
              <Pressable onPress={() => { setBusy(false); setAwaitingReturn(false); setSheet(false); }} hitSlop={8}>
                <Text style={{ fontSize: 12, color: gray[500], textDecorationLine: 'underline' }}>Cancel</Text>
              </Pressable>
            )}
          </View>
          {!canConnectHere() && !busy && (
            <Text style={[w.tiny, { color: gray[400] }]}>
              {origin
                ? `Opens a secure window on ${META_CONNECT_HOST} to link your account.`
                : `Opens your dashboard on ${META_CONNECT_HOST} in your browser — sign in if asked, tap Connect WhatsApp there, then come back to the app.`}
            </Text>
          )}
        </View>
      )}
      {sheet && !!origin && (
        <WaConnectSheet tenantId={tenantId} origin={origin}
          onDone={() => { setSheet(false); setBusy(false); void qc.invalidateQueries({ queryKey: ['whatsapp-account', tenantId] }); }}
          onCancel={(msg) => {
            setSheet(false); setBusy(false);
            // Closing Meta's window is a choice, not a failure worth shouting about.
            if (msg) setErr(msg);
          }}
          onBrowser={() => { setSheet(false); void connectInBrowser(); }} />
      )}
      {!!err && <Text style={{ fontSize: 12, color: '#dc2626', marginTop: 12 }}>{err}</Text>}
    </SettingCard>
  );
}

const WA_UNDELIVERED_WINDOW_DAYS = 7;
const WA_UNDELIVERED_LIMIT = 20;
const WA_UNDELIVERED_REASONS: Record<string, string> = {
  thread_unavailable:      'an incoming message arrived but no chat thread could be opened for it',
  unknown_phone_number_id: 'a message arrived for a WhatsApp number that is not connected to this account',
  ingest_failed:           'an incoming message hit an error while being saved',
  delivery_failed:         'Meta reported that a message you sent was not delivered',
  media_failed:            'a photo, document or voice note could not be downloaded from WhatsApp',
  echo_failed:             'a reply sent from your phone could not be mirrored into the inbox',
  history_failed:          'part of the chat-history import failed',
  history_shape:           'part of the chat-history import was in a form we could not read',
};
function waUndeliveredDismissKey(tenantId: string) { return `wa-undelivered-dismissed:${tenantId}`; }
// Where the app kept it before it used the web's key name (SecureStore allows
// no ':'), read once so a banner already dismissed stays dismissed.
function oldDismissKey(tenantId: string) { return `wa-undelivered-dismissed.${tenantId.replace(/[^A-Za-z0-9._-]/g, '_')}`; }

function WaUndeliveredNote({ tenantId }: { tenantId: string }) {
  const [dismissedAt, setDismissedAt] = useState<string>(() => {
    try { return localStore.getItem(waUndeliveredDismissKey(tenantId)) ?? ''; } catch { return ''; }
  });
  useEffect(() => {
    if (localStore.getItem(waUndeliveredDismissKey(tenantId)) != null) return;
    let alive = true;
    SecureStore.getItemAsync(oldDismissKey(tenantId)).then((v) => {
      if (!alive || !v) return;
      localStore.setItem(waUndeliveredDismissKey(tenantId), v);
      setDismissedAt(v);
      void SecureStore.deleteItemAsync(oldDismissKey(tenantId)).catch(() => {});
    }).catch(() => {});
    return () => { alive = false; };
  }, [tenantId]);
  const { data } = useQuery({
    queryKey: ['wa-undelivered', tenantId],
    queryFn: async () => {
      const since = new Date(Date.now() - WA_UNDELIVERED_WINDOW_DAYS * 86_400_000).toISOString();
      const { data, error } = await supabase
        .from('whatsapp_undelivered')
        .select('reason, detail, from_phone, created_at')
        .eq('tenant_id', tenantId)
        .not('reason', 'in', '(unrenderable_type,late_content)')
        .gte('created_at', since)
        .order('created_at', { ascending: false })
        .limit(WA_UNDELIVERED_LIMIT + 1);
      // The table arrives with a migration; until it is run, say nothing.
      if (error) return null;
      return data as Array<{ reason: string; detail: string | null; from_phone: string | null; created_at: string }>;
    },
    enabled: !!tenantId,
  });
  const rows = useMemo(() => (data ?? []).filter(r => !dismissedAt || r.created_at > dismissedAt), [data, dismissedAt]);
  if (rows.length === 0) return null;
  const latest = rows[0];
  const capped = rows.length > WA_UNDELIVERED_LIMIT;
  const count = capped ? `${WA_UNDELIVERED_LIMIT}+` : String(rows.length);
  const mediaGone = latest.reason === 'delivery_failed' && /^13105[23]\b/.test(latest.detail ?? '');
  const reasonText = mediaGone
    ? 'a photo or file did not reach the customer — WhatsApp no longer had the file. If it was sent from the WhatsApp app on your phone, attach it again from the gallery instead of forwarding it'
    : WA_UNDELIVERED_REASONS[latest.reason] ?? latest.reason.replace(/_/g, ' ');
  const dismiss = () => {
    try { localStore.setItem(waUndeliveredDismissKey(tenantId), latest.created_at); } catch { /* ignore */ }
    setDismissedAt(latest.created_at);
  };
  return (
    <View style={{ marginBottom: 16, borderRadius: 12, borderWidth: 1, borderColor: '#fde68a', backgroundColor: '#fffbeb', paddingHorizontal: 16, paddingVertical: 12 }}>
      <View style={{ flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12 }}>
        <Text style={{ flex: 1, fontSize: 14, fontWeight: '600', color: '#78350f' }}>
          {rows.length === 1 ? '1 WhatsApp problem in the last 7 days' : `${count} WhatsApp problems in the last 7 days`}
        </Text>
        <Pressable onPress={dismiss} hitSlop={8}>
          <Text style={{ fontSize: 12, fontWeight: '500', color: '#92400e', textDecorationLine: 'underline' }}>Dismiss</Text>
        </Pressable>
      </View>
      <Text style={{ fontSize: 12, color: '#92400e', marginTop: 4, lineHeight: 18 }}>
        Most recent: {reasonText}
        {latest.from_phone ? ` (${latest.from_phone})` : ''}
        {' '}on {new Date(latest.created_at).toLocaleString()}.
        {latest.detail ? ` Detail: ${latest.detail}.` : ''}
        {' '}The full event is kept in the log and can be recovered.
      </Text>
    </View>
  );
}

const WABA_TABS = [
  { id: 'replies',   label: 'Quick replies' },
  { id: 'templates', label: 'Message templates' },
  { id: 'reminders', label: 'Payment reminders' },
  { id: 'bookingrem', label: 'Booking reminders' },
] as const;
type WabaTab = typeof WABA_TABS[number]['id'];

export function WabaSettings({ tenantId }: { tenantId: string }) {
  const [tab, setTab] = useState<WabaTab>('replies');
  return (
    <View style={{ width: '100%', maxWidth: 768 }}>
      <WaUndeliveredNote tenantId={tenantId} />
      {/* The connection stays above the tabs: every tab below is dead without a connected number. */}
      <WhatsAppCard tenantId={tenantId} />

      {/* One row of tabs that scrolls sideways when it doesn't fit, as the web's. */}
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={w.tabs} contentContainerStyle={{ flexGrow: 1, gap: 4, padding: 4 }}>
        {WABA_TABS.map(t => (
          <Pressable key={t.id} onPress={() => setTab(t.id)}
            style={[w.tab, tab === t.id && w.tabOn]}>
            <Text style={[w.tabText, tab === t.id && { color: gray[900] }]} numberOfLines={1}>{t.label}</Text>
          </Pressable>
        ))}
      </ScrollView>

      {tab === 'replies'   && <QuickRepliesCard tenantId={tenantId} />}
      {tab === 'templates' && <WaTemplatesCard tenantId={tenantId} />}
      {tab === 'reminders'  && <WaPaymentReminderCard tenantId={tenantId} kind="payment" />}
      {tab === 'bookingrem' && <WaPaymentReminderCard tenantId={tenantId} kind="booking" />}
    </View>
  );
}

const w = StyleSheet.create({
  tiny: { fontSize: 11, color: gray[500], lineHeight: 16 },
  tag: { fontSize: 9, fontWeight: '700', letterSpacing: 0.5, paddingHorizontal: 6, paddingVertical: 2, borderRadius: 4, overflow: 'hidden' },
  greyBtn: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 8, backgroundColor: gray[100], flexShrink: 0 },
  greyBtnText: { fontSize: 11, fontWeight: '700', color: gray[600] },
  greyNote: { fontSize: 12, color: gray[500], backgroundColor: gray[50], borderRadius: 8, paddingHorizontal: 12, paddingVertical: 8, overflow: 'hidden', lineHeight: 17 },
  connect: { alignSelf: 'flex-start', paddingHorizontal: 16, paddingVertical: 9, borderRadius: 8, backgroundColor: '#22c55e' },
  tabs: { flexGrow: 0, marginBottom: 16, borderRadius: 12, backgroundColor: gray[100] },
  tab: { flexGrow: 1, alignItems: 'center', paddingHorizontal: 12, paddingVertical: 8, borderRadius: 8 },
  tabOn: { backgroundColor: '#fff', elevation: 1, shadowColor: '#000', shadowOpacity: 0.06, shadowRadius: 2, shadowOffset: { width: 0, height: 1 } },
  tabText: { fontSize: 13, fontWeight: '600', color: gray[500] },
});
