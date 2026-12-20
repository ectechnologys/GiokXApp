// Settings → Payment, as the web's PaymentSettings: the HitPay master switch,
// credentials (mode, API key, webhook salt, currency), saved cards, and the
// payment history (grouped multi-slot checkouts, 20 at a time).
import { useQuery } from '@tanstack/react-query';
import { Clock, CreditCard, Power } from 'lucide-react-native';
import { useMemo, useRef, useState } from 'react';
import { Platform, Pressable, Text, View } from 'react-native';
import { Label } from '../../form';
import { tell } from '../../dialogs';
import { supabase, SUPABASE_URL } from '../../supabase';
import { blue, gray } from '../../ui';
import { formatBookingId } from '../../web/bookingId';
import { useSettings, useUpdateSettings } from '../../web/data';
import { Field, Loading, SettingCard, Spinner, Toggle } from './common';

const mono = Platform.OS === 'ios' ? 'Menlo' : 'monospace';

export function PaymentSettings({ tenantId }: { tenantId: string }) {
  const { data: s0, isLoading } = useSettings(tenantId);
  const s = s0 as any;
  const update = useUpdateSettings();
  const debounces = useRef<Record<string, ReturnType<typeof setTimeout>>>({});

  const save = (updates: any) => update.mutateAsync({ tenantId, updates })
    .catch((e: any) => { void tell(`Save failed: ${e?.message ?? e}`); });

  const saveDebounced = (updates: any, delay = 700) => {
    const key = Object.keys(updates)[0];
    clearTimeout(debounces.current[key]);
    debounces.current[key] = setTimeout(() => save(updates), delay);
  };

  if (isLoading) return <Loading />;

  const enabled = s?.payment_enabled ?? false;
  const mode = s?.payment_hitpay_mode ?? 'sandbox';
  const currency = s?.payment_currency ?? s?.currency ?? 'MYR';

  return (
    <View style={{ width: '100%', maxWidth: 672 }}>
      <View style={{ marginBottom: 24 }}>
        <Text style={{ fontSize: 20, fontWeight: '700', color: gray[900] }}>Payment</Text>
        <Text style={{ fontSize: 14, color: gray[500], marginTop: 2 }}>Require successful payment before a booking is confirmed</Text>
      </View>

      <SettingCard icon={Power} plan="online_payment" title="Payment Required" subtitle="When enabled, customers pay via HitPay after Review your booking"
        action={<Toggle on={enabled} onChange={v => save({ payment_enabled: v })} />}>
        <View>
          <Text style={{ fontSize: 14, fontWeight: '500', color: gray[800] }}>Require payment to confirm booking</Text>
          <Text style={{ fontSize: 12, color: gray[500], marginTop: 2, lineHeight: 17 }}>
            Customer taps <Text style={{ fontWeight: '500' }}>Proceed to payment</Text>, pays on HitPay, and the appointment is created on webhook success.
          </Text>
        </View>
      </SettingCard>

      {/* Everything below only renders when the master toggle is on. */}
      {enabled && (<>
        <SettingCard icon={CreditCard} plan="online_payment" title="HitPay Credentials" subtitle="Get these from your HitPay dashboard → Settings → Payment Gateway → API keys / Webhook">
          <View style={{ gap: 16 }}>
            <View>
              <Label>Mode</Label>
              <View style={{ flexDirection: 'row', gap: 8 }}>
                {(['sandbox', 'live'] as const).map(m => (
                  <Pressable key={m} onPress={() => save({ payment_hitpay_mode: m })}
                    style={{ paddingHorizontal: 16, paddingVertical: 8, borderRadius: 8, borderWidth: 1,
                      backgroundColor: mode === m ? blue : '#fff', borderColor: mode === m ? blue : gray[200] }}>
                    <Text style={{ fontSize: 14, fontWeight: '500', color: mode === m ? '#fff' : gray[700] }}>{m === 'sandbox' ? 'Sandbox (test)' : 'Live'}</Text>
                  </Pressable>
                ))}
              </View>
              <Text style={{ fontSize: 12, color: gray[400], marginTop: 8 }}>
                Sandbox uses <Text style={{ fontFamily: mono }}>sandbox.hit-pay.com</Text>; Live uses <Text style={{ fontFamily: mono }}>api.hit-pay.com</Text>.
              </Text>
            </View>

            <View>
              <Label>API Key</Label>
              <Field secureTextEntry defaultValue={s?.payment_hitpay_api_key ?? ''} autoComplete="off" autoCapitalize="none" autoCorrect={false}
                onChangeText={v => saveDebounced({ payment_hitpay_api_key: v })}
                placeholder="Paste your HitPay API key" style={{ fontFamily: mono }} />
              <Text style={{ fontSize: 12, color: gray[400], marginTop: 8 }}>Kept server-side only — never exposed to the customer.</Text>
            </View>

            <View>
              <Label>Webhook Salt</Label>
              <Field secureTextEntry defaultValue={s?.payment_hitpay_webhook_salt ?? ''} autoComplete="off" autoCapitalize="none" autoCorrect={false}
                onChangeText={v => saveDebounced({ payment_hitpay_webhook_salt: v })}
                placeholder="Paste your HitPay webhook salt" style={{ fontFamily: mono }} />
              <Text style={{ fontSize: 12, color: gray[400], marginTop: 8 }}>Used to verify the HMAC signature on the payment webhook.</Text>
            </View>

            <View>
              <Label>Currency</Label>
              <Field defaultValue={currency} maxLength={3} autoCapitalize="characters" autoCorrect={false}
                onChangeText={v => saveDebounced({ payment_currency: v.toUpperCase() })}
                style={{ width: 128, fontFamily: mono }} />
              <Text style={{ fontSize: 12, color: gray[400], marginTop: 8 }}>3-letter ISO code (MYR, SGD, USD…). Defaults to the store currency.</Text>
            </View>
          </View>
        </SettingCard>

        <SettingCard icon={CreditCard} plan="online_payment" title="Saved Cards" subtitle="Customers save a card and are charged after the job is done"
          action={<Toggle on={s?.payment_saved_cards_enabled ?? false} onChange={v => save({ payment_saved_cards_enabled: v })} />}>
          <Text style={{ fontSize: 12, color: gray[500], lineHeight: 19 }}>
            Customers add cards under <Text style={{ fontWeight: '500' }}>My account → Payment methods</Text> (entered on HitPay's
            own page — card numbers never reach this system). Once a customer has a saved card,{' '}
            <Text style={{ fontWeight: '500' }}>every unpaid booking</Text> of theirs — made by them or by the office — is charged
            to their default card as soon as every team member marks the job done (at checkout they can still choose to pay
            now instead). Customers without a saved card pay the usual way. If the charge fails, the
            WhatsApp payment reminder sends the payment link straight away and the card is tried once more the next day at 12:00.
            With two or more cards the default can't be removed (make another the default first); the only card can be removed only when the customer has no unpaid booking.
          </Text>
        </SettingCard>

        <PaymentHistoryCard tenantId={tenantId} />
      </>)}
    </View>
  );
}

// ─── PAYMENT HISTORY CARD ─────────────────────────────────────────────────────

interface PaymentEvent {
  id: string
  event_type: 'initiated' | 'completed' | 'failed' | 'cancelled' | 'expired' | 'billing_failed'
  amount_cents: number | null
  raw_payload?: { outcome?: string; detail?: string; source?: string } | null
  currency: string | null
  provider_ref: string | null
  hold_token: string | null
  appointment_id: string | null
  created_at: string
  customer: { id: string; name: string | null; phone_e164: string | null; email: string | null } | null
  appointment: { id: string; appointment_date: string; appointment_time: string; guest_name: string | null; service: { name: string } | null } | null
  snapshot: { appointment_date: string | null; appointment_time: string | null; service_name: string | null; customer_name?: string | null }
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const p2 = (n: number) => String(n).padStart(2, '0');
/** toLocaleDateString({day:'2-digit',month:'short',year:'numeric'}) · toLocaleTimeString({hour:'2-digit',minute:'2-digit'}) */
function whenLabel(dt: Date) {
  const h = dt.getHours();
  return `${p2(dt.getDate())} ${MONTHS[dt.getMonth()]} ${dt.getFullYear()} · ${p2(h % 12 === 0 ? 12 : h % 12)}:${p2(dt.getMinutes())} ${h >= 12 ? 'pm' : 'am'}`;
}

function PaymentHistoryCard({ tenantId }: { tenantId: string }) {
  const { data, isLoading, refetch, isFetching } = useQuery({
    queryKey: ['payment-history', tenantId],
    queryFn: async () => {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.access_token) throw new Error('Not authenticated');
      const res = await fetch(`${SUPABASE_URL}/functions/v1/admin-payment-history?tenantId=${encodeURIComponent(tenantId)}&limit=100`, {
        headers: { Authorization: `Bearer ${session.access_token}` },
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body?.error ?? `Request failed (${res.status})`);
      return body.events as PaymentEvent[];
    },
    enabled: !!tenantId,
  });

  const events = data ?? [];
  // Multi-slot checkouts share a hold_token — collapse token + status into one row.
  const groups = useMemo(() => {
    const map = new Map<string, PaymentEvent[]>();
    const order: string[] = [];
    for (const e of events) {
      const key = e.hold_token ? `t:${e.hold_token}:${e.event_type}` : `e:${e.id}`;
      if (!map.has(key)) { map.set(key, []); order.push(key); }
      map.get(key)!.push(e);
    }
    return order.map(k => map.get(k)!);
  }, [events]);
  // Reveal 20 at a time.
  const [visibleCount, setVisibleCount] = useState(20);
  const shown = groups.slice(0, visibleCount);

  return (
    <SettingCard icon={Clock} plan="online_payment" title="Payment History" subtitle="Every payment attempt against your tenant — successful, failed, or abandoned">
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
        <Text style={{ fontSize: 12, color: gray[500] }}>{isFetching ? 'Refreshing…' : shown.length < groups.length ? `Showing ${shown.length} of ${groups.length}` : `${groups.length} event${groups.length === 1 ? '' : 's'}`}</Text>
        <Pressable onPress={() => refetch()} hitSlop={8}><Text style={{ fontSize: 12, fontWeight: '500', color: blue }}>Refresh</Text></Pressable>
      </View>

      {isLoading ? (
        <View style={{ alignItems: 'center', paddingVertical: 32 }}><Spinner size={20} /></View>
      ) : events.length === 0 ? (
        <Text style={{ textAlign: 'center', paddingVertical: 32, fontSize: 14, color: gray[400] }}>No payment attempts yet.</Text>
      ) : (
        <View style={{ borderWidth: 1, borderColor: gray[100], borderRadius: 8, overflow: 'hidden' }}>
          {shown.map((group, gi) => {
            const e = group[0];
            const isBundle = group.length > 1;
            const when = whenLabel(new Date(e.created_at));
            const totalCents = group.reduce((s, g) => s + (g.amount_cents ?? 0), 0);
            const amount = group.some(g => g.amount_cents != null) ? (totalCents / 100).toFixed(2) : '—';
            const svc = e.appointment?.service?.name ?? e.snapshot.service_name ?? '—';
            const badge = STATUS_BADGES[e.event_type] ?? STATUS_BADGES.initiated;
            const slots = group.map(g => {
              const d = g.appointment?.appointment_date ?? g.snapshot.appointment_date;
              const t = g.appointment?.appointment_time ?? g.snapshot.appointment_time;
              return d ? `${d}${t ? ` ${String(t).slice(0, 5)}` : ''}` : '';
            }).filter(Boolean);
            return (
              <View key={e.hold_token ? `t:${e.hold_token}:${e.event_type}` : e.id}
                style={{ paddingHorizontal: 12, paddingVertical: 10, flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12, backgroundColor: '#fff', borderTopWidth: gi ? 1 : 0, borderTopColor: gray[100] }}>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 2, flexWrap: 'wrap' }}>
                    <Text style={{ fontSize: 10, fontWeight: '600', paddingHorizontal: 6, paddingVertical: 2, borderRadius: 4, overflow: 'hidden', backgroundColor: badge.bg, color: badge.fg }}>{badge.label}</Text>
                    {isBundle && <Text style={{ fontSize: 10, fontWeight: '600', paddingHorizontal: 6, paddingVertical: 2, borderRadius: 4, overflow: 'hidden', backgroundColor: '#dbeafe', color: '#1d4ed8' }}>{group.length} BOOKINGS</Text>}
                    <Text style={{ fontSize: 12, color: gray[500], flexShrink: 1 }} numberOfLines={1}>{when}</Text>
                  </View>
                  <Text style={{ fontSize: 14, fontWeight: '500', color: gray[900] }} numberOfLines={1}>{e.customer?.name ?? e.appointment?.guest_name ?? e.snapshot.customer_name ?? '—'}</Text>
                  {isBundle ? (
                    <View>
                      <Text style={{ fontSize: 12, color: gray[500] }} numberOfLines={1}>{svc}</Text>
                      {slots.map((sl, i) => <Text key={i} style={{ fontSize: 11, color: gray[400] }} numberOfLines={1}>· {sl}</Text>)}
                    </View>
                  ) : (
                    <Text style={{ fontSize: 12, color: gray[500] }} numberOfLines={1}>{svc}{slots[0] ? ` · ${slots[0]}` : ''}</Text>
                  )}
                  {!isBundle && e.appointment_id && (
                    <Text style={{ fontSize: 10, color: gray[400], fontFamily: mono, marginTop: 2 }} numberOfLines={1}>{formatBookingId(e.appointment_id)}</Text>
                  )}
                  {e.event_type === 'billing_failed' && (
                    <Text style={{ fontSize: 11, color: '#dc2626', marginTop: 4 }}>
                      Invoice not created ({e.raw_payload?.outcome ?? 'error'}{e.raw_payload?.source ? ` · ${e.raw_payload.source}` : ''}): {String(e.raw_payload?.detail ?? '').split('\n')[0] || 'no detail recorded'}
                    </Text>
                  )}
                </View>
                <Text style={{ fontSize: 14, fontWeight: '600', color: gray[900], flexShrink: 0 }}>{e.currency ?? 'MYR'} {amount}</Text>
              </View>
            );
          })}
        </View>
      )}

      {shown.length < events.length && (
        <Pressable onPress={() => setVisibleCount(c => c + 20)}
          style={({ pressed }) => [{ marginTop: 12, paddingVertical: 8, borderWidth: 1, borderColor: gray[200], borderRadius: 8, alignItems: 'center' }, pressed && { backgroundColor: '#eff6ff' }]}>
          <Text style={{ fontSize: 12, fontWeight: '500', color: blue }}>Show more ({events.length - shown.length} remaining)</Text>
        </Pressable>
      )}
    </SettingCard>
  );
}

const STATUS_BADGES: Record<string, { label: string; bg: string; fg: string }> = {
  initiated: { label: 'PENDING', bg: '#fef3c7', fg: '#b45309' },
  completed: { label: 'PAID', bg: '#d1fae5', fg: '#047857' },
  failed: { label: 'FAILED', bg: '#fee2e2', fg: '#b91c1c' },
  cancelled: { label: 'CANCELLED', bg: gray[100], fg: gray[600] },
  expired: { label: 'EXPIRED', bg: gray[100], fg: gray[500] },
  // Payment captured but the invoice could not be written.
  billing_failed: { label: 'BILLING FAILED', bg: '#fee2e2', fg: '#b91c1c' },
};
