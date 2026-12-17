// The Chats list (Customer Service + each live booking chat) with unread
// flags, shared by the Chat tab and the open chat's back-arrow badge
// (web ChatWorkspace backUnread, 2026-11-30). Same query keys as before, so
// the two screens share one cache and one poll.
import { useQueries, useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { AppState } from 'react-native';

import { isAudio } from '@/components/chat/format';
import { tenant } from '@/config/tenant';
import { inOutbox, useOutboxEntries } from '@/lib/chatOutbox';
import { useChatReads } from '@/lib/chatReads';
import type { CustomerBooking } from '@/lib/api';
import { chatList, supportList, type ChatMessage, type VanEta } from '@/lib/extras';
import { fmtBookingDate, fmtBookingTime, t as tr, useT } from '@/lib/i18n';
import { alertEarly } from '@/lib/push';
import { holdLive, useHeldAll, useLiveTopics, withHeld } from '@/lib/live';
import { queryClient, useBookings } from '@/lib/queries';

export interface Conv { id: string; name: string; channel: 'web' | 'booking'; preview: string; at: string; unread: boolean; tags?: string[]; pinned?: boolean;
  /** Its last line is a message still on its way: a clock, or ⚠ if refused. */
  waiting?: 'sending' | 'refused' }

/** `every`: how often to ask for new messages (ms). The open chat's badge asks
 *  more often, since the web gets them live. */
export function useChatConvs(token: string, timeFormat: '12h' | '24h', every = { support: 10_000, chats: 15_000 }) {
  const { t, name: sName } = useT();
  const reads = useChatReads();
  const support = useQuery({ queryKey: ['support'], queryFn: () => supportList(token), refetchInterval: every.support });
  const bookings = useBookings();
  const live = (bookings.data ?? []).filter(b => b.chat_open);
  const bookingChats = useQueries({
    queries: live.map(b => ({ queryKey: ['chat', b.id], queryFn: () => chatList(token, b.id), refetchInterval: every.chats })),
  });

  // Live, as the web's chat button: each open booking chat's topic and the
  // Customer Service one bring a new message the moment it is sent (held
  // until the server has it), and the bookings topic brings a chat that has
  // just opened. The timed checks stay as a backstop.
  const tid = tenant.tenantId;
  const thread0 = support.data?.thread ?? null;
  const chatTopic = (id: string) => `tenant-${tid}-chat-${id}`;
  const supportTopic = thread0 ? `tenant-${tid}-support-${thread0.id}` : null;
  useLiveTopics(
    [`tenant-${tid}-appointments`, ...live.map(b => chatTopic(b.id)), ...(supportTopic ? [supportTopic] : [])],
    (topic, event, p) => {
      if (topic === `tenant-${tid}-appointments`) {
        // `status` is the server's early ping (status and times only, sent
        // before it works out the chat flags); `changed` follows with those
        // flags and asks for the bookings to be checked again.
        if (event === 'status') applyStatusTap(p);
        else if (event === 'changed') {
          applyStatusTap(p);
          void queryClient.invalidateQueries({ queryKey: ['bookings'] });
        }
        return;
      }
      if (topic === supportTopic) {
        if (event === 'message' && p?.id && !inOutbox(String(p.id))) holdLive('s:support', p);
        else if (event === 'status' || event === 'joined') void queryClient.invalidateQueries({ queryKey: ['support'] });
        return;
      }
      const id = topic.slice(`tenant-${tid}-chat-`.length);
      if (event === 'message' && p?.id && !inOutbox(String(p.id))) holdLive(`b:${id}`, p);
      else if (event === 'joined') void queryClient.invalidateQueries({ queryKey: ['chat', id] });
    },
  );
  const heldAll = useHeldAll();

  const msgText = (m: ChatMessage) => (m.image_url ? `📷 ${t('Photo')}` : isAudio(m) ? `🎤 ${t('Voice message')}` : String(m.body ?? ''));
  const unreadSince = (id: string, at: string) => !reads[id] || reads[id] < at;

  const thread = support.data?.thread ?? null;
  const sLast = withHeld(support.data?.messages ?? [], heldAll.get('s:support')).slice(-1)[0];
  const convs: Conv[] = [{
    id: 's:support',
    name: t('Customer Service'),
    channel: 'web',
    preview: sLast
      ? `${sLast.sender_type === 'customer' ? `${t('You')}: ` : ''}${msgText(sLast)}`
      : thread ? t('Waiting for the team to open this chat') : t('Ask about anything — prices, invoices, a visit'),
    at: sLast?.created_at ?? '',
    unread: !!thread && !!sLast && sLast.sender_type !== 'customer' && unreadSince('s:support', sLast.created_at),
    tags: thread?.status === 'pending' ? [t('Requested')] : undefined,
    pinned: true,
  }];
  live.forEach((b, i) => {
    const msgs = withHeld(bookingChats[i]?.data?.messages ?? [], heldAll.get(`b:${b.id}`));
    const last = msgs[msgs.length - 1];
    convs.push({
      id: `b:${b.id}`,
      name: sName(b.service_name) || t('Booking'),
      channel: 'booking',
      preview: last
        ? `${last.sender_type === 'customer' ? `${t('You')}: ` : last.sender_name ? `${String(last.sender_name).split(' ')[0]}: ` : ''}${msgText(last)}`
        : `${fmtBookingDate(b.booking_date)} · ${fmtBookingTime(b.start_time, timeFormat)}`,
      at: last?.created_at ?? '',
      unread: !!last && last.sender_type !== 'customer' && unreadSince(`b:${b.id}`, last.created_at),
      tags: [`${t('Live')} · ${fmtBookingDate(b.booking_date)}`],
    });
  });

  // A message still waiting in the outbox is the chat's last line, with a
  // clock (or ⚠ if refused), as WhatsApp shows it (web 766bbac).
  const waitingAll = useOutboxEntries();
  for (const c of convs) {
    const box = waitingAll.filter(e => e.key === c.id);
    const e = box[box.length - 1];
    if (!e || (c.at && e.msg.created_at < c.at)) continue;
    c.preview = `${t('You')}: ${e.photo ? `📷 ${t('Photo')}` : e.body}`;
    c.at = e.msg.created_at;
    c.waiting = e.state;
  }

  // The pull-down spinner is for a pull only: the timed checks and live
  // updates refresh quietly, as on the web.
  const [pulling, setPulling] = useState(false);
  const refresh = () => {
    setPulling(true);
    void Promise.allSettled([support.refetch(), bookings.refetch()]).then(() => setPulling(false));
  };
  return { convs, refreshing: pulling, refresh };
}

const FAST = { support: 5_000, chats: 5_000 };

/** A team or driver status tap (staff-update-status broadcast) carries the new
 *  status, its times and the chat flags: put them on the booking straight
 *  away, so Home's steps tick the moment the crew taps instead of after the
 *  ~2 s bookings reload (which still runs, to confirm). A driver's tap also
 *  asks for the van's distance now, so On The Way fills the arrival panel. */
function applyStatusTap(p: any) {
  const id = p?.appointmentId;
  if (!id || p?.source !== 'staff-status') return;
  // One of this customer's bookings, a fresh team tap: chime now (the push
  // follows a few seconds later and passes quietly).
  if (p.kind === 'team') {
    const mine = queryClient.getQueriesData<CustomerBooking[]>({ queryKey: ['bookings'] }).some(([, l]) => l?.some(b => b.id === id));
    const fresh = (iso: unknown) => typeof iso === 'string' && Math.abs(Date.now() - Date.parse(iso)) < 60_000;
    let chimed = false;
    if (mine && p.job_status === 'arrived' && fresh(p.arrived_at)) {
      chimed = alertEarly('arrived', id, p.arrived_at, tenant.name, tr('Your team has arrived and will begin shortly. 👋'));
    } else if (mine && p.job_status === 'in_progress' && fresh(p.started_at)) {
      chimed = alertEarly('started', id, p.started_at, tenant.name, tr("Your service has started — we'll let you know once it's complete. 🧹"));
    } else if (mine && p.job_status === 'done' && fresh(p.completed_at)) {
      // Completed: the same chime as Started (2026-12-17).
      chimed = alertEarly('completed', id, p.completed_at, tenant.name, tr('Your service is complete — thank you for choosing us! ⭐'));
    }
    // The phone takes ~0.3 s to start the chime: the tick waits for it, so
    // the two land together (2026-12-17). Copies of the same tap that come in
    // meanwhile wait too.
    if (chimed) tickHeldUntil.set(id, Date.now() + TICK_WAIT_MS);
  }
  const wait = (tickHeldUntil.get(id) ?? 0) - Date.now();
  if (wait > 0) { setTimeout(() => patchBooking(id, p), wait); return; }
  patchBooking(id, p);
}

const TICK_WAIT_MS = 300;
const tickHeldUntil = new Map<string, number>();

function patchBooking(id: string, p: any) {
  if (p.kind === 'driver') {
    // The crew's driver tapped Arrived (or past it): drop their van from the
    // ETA now, so Home's "Crew arrives at" line goes at once; the refetch
    // below confirms it.
    if (p.driver_leg !== 'pickup' && p.job_status && p.job_status !== 'in_progress') {
      queryClient.setQueryData<{ vans: VanEta[]; now: number }>(['van-eta', id], d => d && { ...d, vans: d.vans.filter(v => v.leg === 'pickup') });
    }
    void queryClient.invalidateQueries({ queryKey: ['van-eta', id] });
  }
  queryClient.setQueriesData<CustomerBooking[]>({ queryKey: ['bookings'] }, list => list?.map(b => {
    if (b.id !== id) return b;
    const next = { ...b };
    if (typeof p.chat_open === 'boolean') next.chat_open = p.chat_open;
    if (typeof p.chat_active === 'boolean') next.chat_active = p.chat_active;
    if (p.kind === 'team') {
      // The first time each step happens counts (as the bookings list does).
      if (p.arrived_at && !next.team_arrived_at) next.team_arrived_at = p.arrived_at;
      if (p.started_at && !next.team_started_at) next.team_started_at = p.started_at;
      if (p.completed_at) next.team_completed_at = p.completed_at;
    }
    return next;
  }));
}

/** Other chats with unread messages — the back arrow's badge. Chats, not messages. */
export function useOtherUnread(token: string, openId: string): number {
  // While a chat is open: other chats every 5 s, and the bookings every 30 s
  // so a booking chat that opens meanwhile (team arrived) is counted too.
  // Straight away when the app comes back to the front.
  useEffect(() => {
    const again = () => {
      void queryClient.invalidateQueries({ queryKey: ['bookings'] });
      void queryClient.invalidateQueries({ queryKey: ['support'] });
      void queryClient.invalidateQueries({ queryKey: ['chat'] });
    };
    const timer = setInterval(() => { void queryClient.invalidateQueries({ queryKey: ['bookings'] }); }, 30_000);
    const sub = AppState.addEventListener('change', st => { if (st === 'active') again(); });
    return () => { clearInterval(timer); sub.remove(); };
  }, []);
  return useChatConvs(token, '12h', FAST).convs.filter(c => c.id !== openId && c.unread).length;
}

/** One chat's unread state (Home's Message crew button): whether it has a
 *  message the customer hasn't read, and when its last one came in (a new
 *  value = a new message). Shares the Chat tab badge's checks. */
export function useChatUnread(token: string, chatId: string): { unread: boolean; at: string } {
  const c = useChatConvs(token, '12h', FAST).convs.find(x => x.id === chatId);
  return { unread: !!c?.unread, at: c?.at ?? '' };
}
