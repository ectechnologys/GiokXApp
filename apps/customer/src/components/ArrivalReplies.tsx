// "Your team has arrived" quick replies (2026-12-16): when the team taps
// Arrived in GiokX Business, a sheet pops up with the company's short replies
// (web admin Settings → Notifications → Team arrived quick replies, app_settings
// `arrival_quick_replies`). One tap sends that reply into the booking's chat,
// through the same outbox as a typed message (it waits for a connection when
// there is none), which also stops the Team arrived ring.
//
// The Team arrived ring goes on until a message is sent (lib/push
// setRingHold). Replying marks that Arrived tap done on this phone; closing only
// hides the sheet until the next ring, or a tap on the ringing notification.
// Shown only while the team is there and hasn't started, the booking's
// chat is open, and for 3 hours after the Arrived tap (opening the app the
// next day shows nothing).
import { useQuery } from '@tanstack/react-query';
import { router, usePathname } from 'expo-router';
import * as SecureStore from 'expo-secure-store';
import { MessageCircle, Send } from 'lucide-react-native';
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import type { CustomerBooking as Booking } from '@/lib/api';
import { Modal, Platform, Pressable, StyleSheet, Text, ToastAndroid, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { tenant } from '@/config/tenant';
import { callFunction } from '@/lib/api';
import { queueMessage } from '@/lib/chatOutbox';
import { uuid, type ChatMessage } from '@/lib/extras';
import { fmtBookingTime, useT } from '@/lib/i18n';
import { answeredSince, hasRung, onRang, onRingAnswered, rangVersionNow, ringAnsweredVersion, setRingHold, stopRinging } from '@/lib/push';
import { useBookings } from '@/lib/queries';
import { useSession } from '@/lib/session';
import { getPublicSettings, useDisplaySettings } from '@/lib/settings';
import { useLaunchOver } from '@/components/LaunchLogo';
import { accent, bf } from '@/lib/theme';

/** Used until the company saves its own (the web card starts from these too). */
const DEFAULTS = ['OK, coming down now', 'Please come up directly', 'I will be there in 10 minutes'];
const WINDOW_MS = 3 * 3_600_000;
const NONE: string[] = [];
const RING_WAIT_MS = 30_000;

// The last setting seen, kept on the phone: opened from a notification the
// replies show at once instead of after the network (2026-12-17).
const CFG_KEY = `arrival_cfg_${tenant.slug}`;
type Cfg = { enabled: boolean; replies: string[] };
function savedCfg(): Cfg | undefined {
  try {
    const v = JSON.parse(SecureStore.getItem(CFG_KEY) ?? 'null');
    return v && typeof v.enabled === 'boolean' && Array.isArray(v.replies) ? v : undefined;
  } catch { return undefined; }
}
function useArrivalReplies() {
  return useQuery({
    queryKey: ['arrival-replies'],
    staleTime: 5 * 60_000,
    initialData: savedCfg,
    initialDataUpdatedAt: 0,
    queryFn: async (): Promise<Cfg> => {
      const s = await getPublicSettings(['arrival_quick_replies']);
      const v = (s.arrival_quick_replies ?? {}) as { enabled?: boolean; replies?: unknown };
      const list = Array.isArray(v.replies) ? v.replies.filter((r): r is string => typeof r === 'string' && !!r.trim()) : DEFAULTS;
      const cfg = { enabled: v.enabled !== false, replies: list.slice(0, 6) };
      SecureStore.setItemAsync(CFG_KEY, JSON.stringify(cfg)).catch(() => {});
      return cfg;
    },
  });
}

// Bookings already answered or closed on this phone (kept across launches).
const KEY = `arrival_done_${tenant.slug}`;
let done: string[] = [];
let loaded = false;
const subs = new Set<() => void>();
void SecureStore.getItemAsync(KEY)
  .then(v => { const a = v ? JSON.parse(v) : []; if (Array.isArray(a)) done = a.filter(x => typeof x === 'string'); })
  .catch(() => {})
  .finally(() => { loaded = true; subs.forEach(f => f()); });
/** One Arrived tap: a later tap on the same booking (the team came back, or a
 *  test) asks again. */
const doneKey = (b: { id: string; team_arrived_at?: string | null }) => `${b.id}@${b.team_arrived_at ?? ''}`;

function markDone(id: string) {
  if (done.includes(id)) return;
  done = [...done, id].slice(-40);
  subs.forEach(f => f());
  SecureStore.setItemAsync(KEY, JSON.stringify(done)).catch(() => {});
}
const subscribe = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };
const snapshot = () => (loaded ? done : null);

/** The arrived booking still waiting for the customer's answer (none sent
 *  since the Arrived tap, from the popup or the chat), with the replies. */
function useWaiting(ignoreClosed: string[] = NONE) {
  const bookings = useBookings();
  const display = useDisplaySettings();
  const cfg = useArrivalReplies();
  const seen = useSyncExternalStore(subscribe, snapshot);
  const answered = useSyncExternalStore(onRingAnswered, ringAnsweredVersion);
  const rung = useSyncExternalStore(onRang, rangVersionNow);
  // Re-check the 3-hour window now and then while the app stays open.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const id = setInterval(() => setNow(Date.now()), 60_000); return () => clearInterval(id); }, []);
  const holding = cfg.data ? cfg.data.enabled && cfg.data.replies.length > 0 && display.data?.chatEnabled !== false : null;
  const booking = useMemo(() => {
    if (!seen || !holding) return null;
    return (bookings.data ?? []).find(b =>
      !!b.team_arrived_at && !b.team_started_at && !b.team_completed_at
      && b.status !== 'cancelled' && b.status !== 'completed' && b.chat_open
      && now - Date.parse(b.team_arrived_at) < WINDOW_MS && !seen.includes(doneKey(b))
      && !answeredSince(b.id, Date.parse(b.team_arrived_at)) && !ignoreClosed.includes(b.id)
      // After the chime: once the ring reaches the phone, or 30 s on if it
      // doesn't (no signal, notifications off) — or at once when the app
      // opens on an arrival that has been ringing a while.
      && (hasRung(b.id, Date.parse(b.team_arrived_at)) || now - Date.parse(b.team_arrived_at) >= RING_WAIT_MS)) ?? null;
  }, [bookings.data, holding, seen, answered, rung, now, ignoreClosed]);
  // The 30 s fallback: look again when it is up.
  const pending = (bookings.data ?? []).find(b => b.team_arrived_at && !hasRung(b.id, Date.parse(b.team_arrived_at)) && now - Date.parse(b.team_arrived_at) < RING_WAIT_MS);
  useEffect(() => {
    if (!pending?.team_arrived_at) return;
    const t = setTimeout(() => setNow(Date.now()), Date.parse(pending.team_arrived_at) + RING_WAIT_MS - Date.now() + 200);
    return () => clearTimeout(t);
  }, [pending?.team_arrived_at]);
  return { booking, replies: cfg.data?.replies ?? [], holding };
}

/** Send a quick reply into the booking's chat, like a typed message. */
function useSendReply() {
  const { t } = useT();
  const { session } = useSession();
  return (booking: Booking, body: string) => {
    if (!session) return;
    const id = booking.id;
    const m: ChatMessage = { id: uuid(), sender_type: 'customer', sender_name: session.customer.name, body, created_at: new Date().toISOString(), pending: true };
    queueMessage({ id: m.id, key: `b:${id}`, who: session.customer.id, appointmentId: id, body, msg: m });
    markDone(doneKey(booking));
    // Sent: the ring stops now (the message itself also stops the server's
    // next rounds, but it may still be waiting for a connection).
    stopRinging(id);
    void callFunction('customer-push', { action: 'ack', appointment_id: id }, session.token).catch(() => {});
    if (Platform.OS === 'android') ToastAndroid.show(t('Sent to your team'), ToastAndroid.SHORT);
  };
}

/** In the booking's chat (a tap on the team's message notification lands
 *  here): the same replies as a strip above the message box. */
export function ArrivalChips({ bookingId, replied }: { bookingId: string; replied: boolean }) {
  const { t } = useT();
  const { booking, replies } = useWaiting();
  const send = useSendReply();
  const mine = booking && booking.id === bookingId ? booking : null;
  // The chat already has the customer's own message since the team arrived
  // (typed here, or from the web / another phone): answered (2026-12-17).
  useEffect(() => {
    if (!mine || !replied) return;
    markDone(doneKey(mine));
    stopRinging(mine.id);
  }, [mine, replied]);
  if (!mine || replied) return null;
  return (
    <View>
      {/* The chat above dims, as Home does under the popup; the message box
          below stays free to write their own. */}
      <View style={styles.dim} onStartShouldSetResponder={() => true} />
      <View style={styles.card}>
      <Text style={styles.cardTitle}>{t('Your team has arrived')}</Text>
      <Text style={styles.cardHint}>{t('Tap a reply to send it to your team')}</Text>
      <View style={styles.list}>
        {replies.map((r, i) => (
          <Pressable key={`${i}:${r}`} onPress={() => send(mine, r)} style={({ pressed }) => [styles.reply, styles.replyTight, pressed && { backgroundColor: bf.hover }]}
            accessibilityRole="button" accessibilityLabel={`${t('Send')}: ${r}`}>
            <Text style={styles.replyText}>{r}</Text>
            <Send size={17} color={accent} strokeWidth={2.2} />
          </Pressable>
        ))}
      </View>
      </View>
    </View>
  );
}

export function ArrivalReplies() {
  const { t } = useT();
  const insets = useSafeAreaInsets();
  const { session } = useSession();
  const { booking: waiting, replies, holding } = useWaiting();
  // With quick replies on, only a sent message stops the Team arrived ring.
  useEffect(() => { if (holding != null) setRingHold(holding); }, [holding]);
  const sendReply = useSendReply();
  const display = useDisplaySettings();
  // In that booking's chat the replies sit above the message box instead
  // (ArrivalChips), with the chat dimmed behind them.
  const path = usePathname();
  const launched = useLaunchOver();
  const booking = launched && waiting && path !== `/booking/${waiting.id}/chat` ? waiting : null;

  if (!booking || !session) return null;
  const id = booking.id;

  // No way to close it: it stays until a message is sent (a reply here, or
  // one written in the chat, where the replies show above the message box;
  // leaving the chat unanswered brings it back) (2026-12-17).
  const send = (body: string) => sendReply(booking, body);
  const openChat = () => { router.push(`/booking/${id}/chat` as never); };

  return (
    <Modal visible transparent animationType="slide" statusBarTranslucent onRequestClose={() => {}}>
      <View style={styles.backdrop}>
        <View style={[styles.sheet, { paddingBottom: 14 + insets.bottom }]}>
          <View style={styles.head}>
            <View style={{ flex: 1 }}>
              <Text style={styles.title}>{t('Your team has arrived')}</Text>
              <Text style={styles.sub} numberOfLines={1}>
                {booking.service_name} · {fmtBookingTime(booking.start_time, display.data?.timeFormat)}
              </Text>
            </View>
          </View>
          <Text style={styles.hint}>{t('Tap a reply to send it to your team')}</Text>
          <View style={styles.list}>
            {replies.map((r, i) => (
              <Pressable key={`${i}:${r}`} onPress={() => send(r)} style={({ pressed }) => [styles.reply, pressed && { backgroundColor: bf.hover }]}
                accessibilityRole="button" accessibilityLabel={`${t('Send')}: ${r}`}>
                <Text style={styles.replyText}>{r}</Text>
                <Send size={17} color={accent} strokeWidth={2.2} />
              </Pressable>
            ))}
          </View>
          <Pressable onPress={openChat} style={({ pressed }) => [styles.chat, pressed && { opacity: 0.85 }]} accessibilityRole="button">
            <MessageCircle size={17} color={bf.ink} strokeWidth={2.2} />
            <Text style={styles.chatText}>{t('Write my own message')}</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(10,10,12,0.55)', justifyContent: 'flex-end' },
  sheet: { backgroundColor: bf.ground, borderTopLeftRadius: 30, borderTopRightRadius: 30, paddingHorizontal: 20, paddingTop: 8 },
  head: { flexDirection: 'row', alignItems: 'flex-start', gap: 12, paddingTop: 14 },
  title: { fontSize: 23, fontWeight: '800', color: bf.ink, letterSpacing: -0.3 },
  sub: { fontSize: 14, color: bf.muted, marginTop: 2 },
  hint: { fontSize: 13.5, color: bf.ink3, marginTop: 14, marginBottom: 8 },
  list: { backgroundColor: bf.paper, borderRadius: 18, borderWidth: 1, borderColor: bf.line, overflow: 'hidden' },
  reply: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 15, borderTopWidth: 1, borderTopColor: bf.line, marginTop: -1 },
  replyText: { flex: 1, fontSize: 16, fontWeight: '600', color: bf.ink },
  chat: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, height: 50, marginTop: 12, borderRadius: 999, borderWidth: 1.5, borderColor: bf.line, backgroundColor: bf.paper },
  chatText: { fontSize: 15, fontWeight: '700', color: bf.ink },
  card: { backgroundColor: bf.ground, borderTopLeftRadius: 22, borderTopRightRadius: 22, borderTopWidth: 1, borderColor: bf.line, paddingHorizontal: 14, paddingTop: 12, paddingBottom: 10 },
  dim: { position: 'absolute', left: 0, right: 0, bottom: 0, top: -3000, backgroundColor: 'rgba(10,10,12,0.55)' },
  cardTitle: { fontSize: 17, fontWeight: '800', color: bf.ink, letterSpacing: -0.2 },
  cardHint: { fontSize: 13, color: bf.ink3, marginTop: 2, marginBottom: 8 },
  replyTight: { paddingVertical: 12 },
});
