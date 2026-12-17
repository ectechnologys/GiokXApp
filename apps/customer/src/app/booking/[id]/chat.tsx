// Chat with the team on one booking (web CustomerChatModal). Sendable while a
// team member is live on the job; read-only before and after. Polls every 4 s.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Stack, useLocalSearchParams } from 'expo-router';
import { Car, Users } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { ArrivalChips } from '@/components/ArrivalReplies';
import { ChatThread, CrewStrip } from '@/components/ChatThread';
import type { PickedPhoto } from '@/components/chat/pickPhotos';
import { isNoConnection } from '@/lib/api';
import { dropMessage, inOutbox, queueMessage, retryMessage, useOutbox } from '@/lib/chatOutbox';
import { markRead } from '@/lib/chatReads';
import { chatList, changeChatMessage, uuid, type ChatMessage } from '@/lib/extras';
import { fmtBookingDate, fmtBookingTime, useT } from '@/lib/i18n';
import { editHeld, editMessage, holdLive, useLive, useWithHeld } from '@/lib/live';
import { useViewingChat } from '@/lib/push';
import { useBookings } from '@/lib/queries';
import { useSession } from '@/lib/session';
import { useDisplaySettings } from '@/lib/settings';
import { tenant } from '@/config/tenant';

export default function BookingChat() {
  const { t, name: sName } = useT();
  const { id } = useLocalSearchParams<{ id: string }>();
  useViewingChat(`/booking/${id}/chat`);
  const { session } = useSession();
  const token = session!.token;
  const timeFormat = useDisplaySettings().data?.timeFormat ?? '12h';
  const b = useBookings().data?.find(x => x.id === id);
  const q = useQuery({ queryKey: ['chat', id], queryFn: () => chatList(token, id), refetchInterval: 4000 });
  const qc = useQueryClient();
  // Live (web): the team's message lands the moment it is sent; the 4 s check
  // stays as a backstop. After a (re)join, fetch what was said meanwhile.
  useLive(`tenant-${tenant.tenantId}-chat-${id}`, {
    message: (m: ChatMessage) => {
      // Not one this phone is still sending: its live copy is our own instant
      // announcement, which must not show a tick before the server has it.
      // Everything else lands now — the team's, and this customer's own from
      // the web or another phone.
      if (!m?.id || inOutbox(String(m.id))) return;
      // Held beside the server's list until it has it: a refresh made before
      // it is stored would otherwise drop it and it would flick back.
      holdLive(`b:${id}`, m);
    },
    edit: (m: ChatMessage) => {
      if (!m?.id) return;
      qc.setQueryData(['chat', id], (old: any) => (old ? { ...old, messages: editMessage(old.messages, m) } : old));
      editHeld(`b:${id}`, m);
    },
    joined: () => { void qc.invalidateQueries({ queryKey: ['chat', id] }); },
  });
  const [err, setErr] = useState<string | null>(null);
  // Edit / delete my own message, pin / unpin any: the changed row shows at
  // once (everyone else gets it live from the server).
  const change = async (action: 'edit' | 'delete' | 'pin' | 'unpin', mid: string, text?: string, days?: 1 | 7 | 30) => {
    const msg = await changeChatMessage(token, action, mid, text, days);
    qc.setQueryData(['chat', id], (old: any) => (old ? { ...old, messages: editMessage(old.messages, msg) } : old));
    editHeld(`b:${id}`, msg);
  };
  const outbox = useOutbox(`b:${id}`, session!.customer.id);

  const server = q.data?.messages ?? [];
  const messages = outbox.merge(useWithHeld(`b:${id}`, server));
  const lastAt = server[server.length - 1]?.created_at;
  useEffect(() => { if (lastAt) markRead(`b:${id}`, lastAt); }, [id, lastAt]);

  const base = (at = new Date()): ChatMessage => ({ id: uuid(), sender_type: 'customer', sender_name: session!.customer.name, body: '', created_at: at.toISOString(), pending: true });
  // Through the app-wide outbox (lib/chatOutbox): it keeps going after this
  // screen closes, and waits for the connection when there is none.
  const queue = (m: ChatMessage, photo?: { uri: string; name: string }) => {
    setErr(null);
    queueMessage({ id: m.id, key: `b:${id}`, who: session!.customer.id, appointmentId: id, body: m.body, photo, msg: m });
  };
  const sendText = (m: ChatMessage) => queue(m);
  const sendPhoto = (m: ChatMessage, f: PickedPhoto) => queue(m, f);

  // Who is on the job, as the web crew strip lists them.
  const people = q.data?.participants ?? [];
  const team = people.filter(p => p.role === 'Team').map(p => p.name);
  const legs = ([['Send', 'Driver · Send'], ['Pickup', 'Driver · Pickup'], ['', 'Driver']] as const)
    .map(([tag, role]) => [tag, people.filter(p => p.role === role).map(p => p.name)] as const)
    .filter(([, names]) => names.length > 0);
  const crew = team.length || legs.length ? (
    <CrewStrip>
      <View style={styles.crew}>
        {team.length ? (
          <View style={styles.crewItem}>
            <Users size={12} color="#9ca3af" strokeWidth={2} />
            <Text style={styles.crewText} numberOfLines={1}>{team.join(', ')}</Text>
          </View>
        ) : null}
        {legs.map(([tag, names]) => (
          <View key={tag || 'driver'} style={styles.crewItem}>
            <Car size={12} color="#9ca3af" strokeWidth={2} />
            {tag ? <Text style={styles.crewTag}>{t(tag).toUpperCase()}</Text> : null}
            <Text style={styles.crewText} numberOfLines={1}>{names.join(', ')}</Text>
          </View>
        ))}
      </View>
    </CrewStrip>
  ) : null;

  const open = !!q.data?.open;
  // A message of theirs since the team arrived hides the quick replies.
  const arrivedAt = b?.team_arrived_at ? Date.parse(b.team_arrived_at) : 0;
  const repliedSinceArrival = !!arrivedAt && messages.some(m => m.sender_type === 'customer' && Date.parse(m.created_at) >= arrivedAt - 5000);

  return (
    <>
      <Stack.Screen options={{ headerShown: false }} />
      <ChatThread
        id={`b:${id}`}
        name={sName(b?.service_name) || t('Booking')}
        subtitle={b ? `${fmtBookingDate(b.booking_date)} · ${fmtBookingTime(b.start_time, timeFormat)}` : undefined}
        channel="booking"
        banner={crew}
        aboveComposer={<ArrivalChips bookingId={id} replied={repliedSinceArrival} />}
        messages={messages}
        loading={q.isPending}
        error={err ?? (q.isError && !isNoConnection(q.error) ? t((q.error as Error).message) : null)}
        canSend={open}
        closedNote={!q.data ? null
          : !q.data.enabled ? t('Chat isn’t available for this booking.')
          : server.length ? t('This chat closed when the job was completed.')
          : t('Chat opens when the team is on the job.')}
        timeFormat={timeFormat}
        onSendText={(body, replyTo) => sendText({ ...base(), body, reply_to_id: replyTo })}
        onSendPhotos={(files, replyTo) => {
          const now = Date.now();
          files.forEach((f, i) => sendPhoto({ ...base(new Date(now + i)), image_url: f.uri, reply_to_id: i === 0 ? replyTo : null }, f));
        }}
        onSendVoice={(r, replyTo) => queue({ ...base(), file_url: r.uri, file_name: r.name, file_mime: 'audio/mp4', reply_to_id: replyTo }, r) }
        onRetry={m => { setErr(null); if (m.image_url || m.file_url || m.body) retryMessage(m.id); else dropMessage(m.id); }}
        onEdit={(m, text) => change('edit', String(m.id), text)}
        onDelete={m => change('delete', String(m.id))}
        onPin={(m, days) => change(days ? 'pin' : 'unpin', String(m.id), undefined, days ?? undefined)}
        onError={setErr}
      />
    </>
  );
}

const styles = StyleSheet.create({
  crew: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 12, rowGap: 2 },
  crewItem: { flexDirection: 'row', alignItems: 'center', gap: 4, minWidth: 0, flexShrink: 1 },
  crewTag: { fontSize: 10.5, fontWeight: '700', letterSpacing: 0.5, color: '#9ca3af' },
  crewText: { fontSize: 12.5, color: '#6b7280', flexShrink: 1 },
});
