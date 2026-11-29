// The Chats list (Customer Service + each live booking chat) with unread
// flags, shared by the Chat tab and the open chat's back-arrow badge
// (web ChatWorkspace backUnread, 2026-11-30). Same query keys as before, so
// the two screens share one cache and one poll.
import { useQueries, useQuery } from '@tanstack/react-query';

import { useChatReads } from '@/lib/chatReads';
import { chatList, supportList, type ChatMessage } from '@/lib/extras';
import { fmtBookingDate, fmtBookingTime, useT } from '@/lib/i18n';
import { useBookings } from '@/lib/queries';

export interface Conv { id: string; name: string; channel: 'web' | 'booking'; preview: string; at: string; unread: boolean; tags?: string[]; pinned?: boolean }

export function useChatConvs(token: string, timeFormat: '12h' | '24h') {
  const { t } = useT();
  const reads = useChatReads();
  const support = useQuery({ queryKey: ['support'], queryFn: () => supportList(token), refetchInterval: 10_000 });
  const bookings = useBookings();
  const live = (bookings.data ?? []).filter(b => b.chat_open);
  const bookingChats = useQueries({
    queries: live.map(b => ({ queryKey: ['chat', b.id], queryFn: () => chatList(token, b.id), refetchInterval: 15_000 })),
  });

  const msgText = (m: ChatMessage) => (m.image_url ? `📷 ${t('Photo')}` : String(m.body ?? ''));
  const unreadSince = (id: string, at: string) => !reads[id] || reads[id] < at;

  const thread = support.data?.thread ?? null;
  const sLast = (support.data?.messages ?? []).slice(-1)[0];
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
    const msgs = bookingChats[i]?.data?.messages ?? [];
    const last = msgs[msgs.length - 1];
    convs.push({
      id: `b:${b.id}`,
      name: b.service_name || t('Booking'),
      channel: 'booking',
      preview: last
        ? `${last.sender_type === 'customer' ? `${t('You')}: ` : last.sender_name ? `${String(last.sender_name).split(' ')[0]}: ` : ''}${msgText(last)}`
        : `${fmtBookingDate(b.booking_date)} · ${fmtBookingTime(b.start_time, timeFormat)}`,
      at: last?.created_at ?? '',
      unread: !!last && last.sender_type !== 'customer' && unreadSince(`b:${b.id}`, last.created_at),
      tags: [`${t('Live')} · ${fmtBookingDate(b.booking_date)}`],
    });
  });

  const refresh = () => { void support.refetch(); void bookings.refetch(); };
  return { convs, refreshing: support.isRefetching, refresh };
}

/** Other chats with unread messages — the back arrow's badge. Chats, not messages. */
export function useOtherUnread(token: string, openId: string): number {
  return useChatConvs(token, '12h').convs.filter(c => c.id !== openId && c.unread).length;
}
