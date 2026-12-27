// One booking's chat (web StaffChatModal / the Chats tab's pane): the
// customer, the office and everyone on the job. Sendable while the job is
// live; read-only before and after.
import { DarkChat } from '@/admin/theme/dark';
import { Stack, useLocalSearchParams } from 'expo-router';
import { Car, Users } from 'lucide-react-native';
import { useEffect, useMemo, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { ChatThread, CrewStrip } from '@/components/ChatThread';
import { setMineRule } from '@/components/chat/format';
import type { PickedPhoto } from '@/components/chat/pickPhotos';
import { useFullFrameRate } from '@/admin/rotationGate';
import { isNoConnection } from '@/lib/api';
import { announce, changeChatMessage, chatSend, chatSendFile, driverLegs, markRead, uuid, type ChatMessage } from '@/lib/chat';
import { applyBookingEdit, putOutgoing, useChatStore, useKeepChats } from '@/lib/chatStore';
import type { Mentionable } from '@/lib/mentions';
import { useT } from '@/lib/chatText';
import { useT as useStaffT } from '@/lib/i18n';
import { setViewingChat } from '@/lib/sounds';
import { useSession } from '@/lib/session';

export default function BookingChat() {
  const { id, title, sub, team, sendDrivers, pickupDrivers, h24, avatar, member } = useLocalSearchParams<{ id: string; title?: string; sub?: string; team?: string; sendDrivers?: string; pickupDrivers?: string; h24?: string; avatar?: string; member?: string }>();
  const { t } = useT();
  const { t: st } = useStaffT();
  useFullFrameRate(true);
  const { session } = useSession();
  const me = session!.staff;
  const token = session!.token;
  useEffect(() => { setMineRule((m) => m.sender_type === 'staff' && String(m.sender_id ?? '') === me.id); }, [me.id]);
  useKeepChats(token, me.tenant_id, [id], 4000);
  useEffect(() => { setViewingChat(`b:${id}`); return () => setViewingChat(null); }, [id]);
  const store = useChatStore();
  const e = store.get(id);
  const messages = store.messagesOf(id);
  const [err, setErr] = useState<string | null>(null);
  const server = e?.reply?.messages ?? [];
  const lastAt = server[server.length - 1]?.created_at;
  useEffect(() => {
    if (!lastAt) return;
    const t = setTimeout(() => markRead(id, lastAt), 450);
    return () => clearTimeout(t);
  }, [id, lastAt]);

  const base = (at = new Date()): ChatMessage => ({
    id: uuid(), sender_type: 'staff', sender_id: me.id, sender_role: me.role, sender_name: me.name || 'Staff',
    body: '', created_at: at.toISOString(), pending: true,
  });

  // Who an unsent message @mentions, kept for its retry.
  const [mentionsFor] = useState(() => new Map<string, string[]>());
  const send = async (m: ChatMessage, file?: { uri: string; name: string }) => {
    setErr(null);
    putOutgoing(id, { ...m, pending: true, failed: null });
    if (!file) announce(me.tenant_id, id, { ...m, pending: undefined });
    try {
      const r = file
        ? await chatSendFile(token, id, file, m.id, m.created_at, m.reply_to_id)
        : await chatSend(token, id, m.body, m.id, m.created_at, m.reply_to_id, mentionsFor.get(m.id));
      mentionsFor.delete(m.id);
      putOutgoing(id, { ...m, ...(r?.message ?? {}), pending: false, failed: null });
    } catch (x) {
      putOutgoing(id, { ...m, pending: false, failed: isNoConnection(x) || /network/i.test((x as Error).message) ? 'No connection' : (x as Error).message });
    }
  };
  // Files picked or recorded stay on the phone until sent, so a retry can resend them.
  const [files] = useState(() => new Map<string, { uri: string; name: string }>());
  const sendFile = (m: ChatMessage, f: { uri: string; name: string }) => { files.set(m.id, f); void send(m, f); };

  const teamNames = (team ?? '').split('|').filter(Boolean);
  // Drivers by run, as the customer chat shows them: [car] SEND edward.
  const split = (v?: string) => (v ?? '').split('|').filter(Boolean);
  const legs = driverLegs(e?.reply?.people, { send: split(sendDrivers), pickup: split(pickupDrivers) });
  const driverRows = ([['send', legs.send], ['pickup', legs.pickup], ['', legs.other]] as const).filter(([, l]) => l.length > 0);
  const crew = teamNames.length || driverRows.length ? (
    <CrewStrip>
      <View style={styles.crew}>
        {teamNames.length ? (
          <View style={styles.crewItem}><Users size={12} color="#9ca3af" strokeWidth={2} /><Text style={styles.crewText} numberOfLines={1}>{teamNames.join(', ')}</Text></View>
        ) : null}
        {driverRows.map(([leg, names]) => (
          <View key={leg || 'driver'} style={styles.crewItem}>
            <Car size={12} color="#9ca3af" strokeWidth={2} />
            {leg ? <Text style={styles.legTag}>{st(leg === 'send' ? 'card.legSend' : 'card.legPickup')}</Text> : null}
            <Text style={styles.crewText} numberOfLines={1}>{names.join(', ')}</Text>
          </View>
        ))}
      </View>
    </CrewStrip>
  ) : null;

  const open = !!e?.reply?.open;
  const change = async (action: 'edit' | 'delete' | 'pin' | 'unpin', mid: string, text?: string, days?: 1 | 7 | 30) => {
    const msg = await changeChatMessage(token, action, mid, text, days);
    applyBookingEdit(id, msg);
  };
  // @mentions: the rest of the crew, the office and the customer.
  const people = e?.reply?.people;
  const mention = useMemo(() => {
    if (!people) return null;
    const mine = me.id.toLowerCase();
    const list: Mentionable[] = [
      ...(people.crew ?? []).filter((c) => c.id.toLowerCase() !== mine).map((c) => ({ id: `staff:${c.id}`, name: c.name, sub: c.role })),
      { id: 'office', name: people.office_name, sub: 'Office' },
      ...(people.customer_name ? [{ id: 'customer', name: people.customer_name, sub: 'Customer' }] : []),
    ];
    return { list, me: [me.name].filter(Boolean) as string[] };
  }, [people, me.id, me.name]);
  // Dark mode (Profile tab): the chat's own dark palette, as the admin's Chats.
  return (
    <DarkChat>
      <Stack.Screen options={{ headerShown: false }} />
      <ChatThread
        id={`b:${id}`}
        name={title || t('Message')}
        subtitle={sub}
        avatar={avatar || null}
        member={member === '1'}
        channel="booking"
        banner={crew}
        messages={messages}
        loading={!e?.reply && !e?.error}
        error={err ?? (e?.error && !e.reply ? e.error : null)}
        canSend={open}
        closedNote={!e?.reply ? null : !e.reply.enabled || !e.reply.role_allowed ? t('Chat isn’t available for this booking.')
          : server.length ? t('This chat closed when the job was completed.') : t('Chat opens when the team is on the job.')}
        placeholder={t('Type a message')}
        timeFormat={h24 === '1' ? '24h' : '12h'}
        onSendText={(body, replyToId, mentions) => {
          const m = { ...base(), body, reply_to_id: replyToId };
          if (mentions.length) mentionsFor.set(m.id, mentions);
          void send(m);
        }}
        onSendPhotos={(list: PickedPhoto[], replyToId) => {
          const now = Date.now();
          list.forEach((f, i) => sendFile({ ...base(new Date(now + i)), image_url: f.uri, reply_to_id: i === 0 ? replyToId : null }, f));
        }}
        onSendVoice={(r, replyToId) => sendFile({ ...base(), file_url: r.uri, file_name: r.name, file_mime: 'audio/mp4', reply_to_id: replyToId }, r)}
        onEdit={(m, text) => change('edit', String(m.id), text)}
        onDelete={(m) => change('delete', String(m.id))}
        onPin={(m, days) => change(days ? 'pin' : 'unpin', String(m.id), undefined, days ?? undefined)}
        mentionables={mention?.list}
        myMentionNames={mention?.me}
        onRetry={(m) => { const f = files.get(m.id); void send({ ...m, created_at: m.created_at }, f); }}
        onError={setErr}
      />
    </DarkChat>
  );
}

const styles = StyleSheet.create({
  crew: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 12, rowGap: 2 },
  crewItem: { flexDirection: 'row', alignItems: 'center', gap: 4, minWidth: 0, flexShrink: 1 },
  crewText: { fontSize: 12.5, color: '#6b7280', flexShrink: 1 },
  legTag: { fontSize: 9.5, fontWeight: '700', letterSpacing: 0.5, color: '#9ca3af', textTransform: 'uppercase' },
});
