// One team conversation (web TeamChatThread): the Team group, a group, the
// office or a private chat with a teammate. Always sendable.
import { DarkChat } from '@/admin/theme/dark';
import { Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { ChatThread } from '@/components/ChatThread';
import type { PickedPhoto } from '@/components/chat/pickPhotos';
import { useFullFrameRate } from '@/admin/rotationGate';
import { isNoConnection } from '@/lib/api';
import { uuid } from '@/lib/chat';
import { useT } from '@/lib/chatText';
import { setViewingChat } from '@/lib/sounds';
import { useSession } from '@/lib/session';
import { TEAM_GROUP_KEY, applyTeamMessage, markTeamRead, refreshMessages, teamChange, teamMentionables, teamSend, teamSendFile, useTeamStore, type TeamMessage, type TeamThreads } from '@/lib/teamChat';

export default function TeamChat() {
  const { key, title, sub, channel, h24 } = useLocalSearchParams<{ key: string; title?: string; sub?: string; channel?: string; h24?: string }>();
  const { t } = useT();
  const { session } = useSession();
  useFullFrameRate(true);
  const me = session!.staff;
  const token = session!.token;
  const store = useTeamStore();
  // A conversation nobody has written in yet opens empty, not "Loading…".
  const never = !!store.threads && !store.threads.threads.some((th) => th.thread_key === key);
  const messages = store.messagesOf(key) ?? (never ? [] : null);
  const [err, setErr] = useState<string | null>(null);
  const [files] = useState(() => new Map<string, { uri: string; name: string }>());

  useEffect(() => { setViewingChat(`t:${key}`); return () => setViewingChat(null); }, [key]);
  // Fetch on open; live messages arrive through the dashboard's listener.
  // (Shortly after opening: the saved copy is already showing, and a fresh
  // answer arriving mid-slide redrew everything and dropped frames.)
  useEffect(() => {
    const first = setTimeout(() => void refreshMessages(token, key), 450);
    const id = setInterval(() => void refreshMessages(token, key), 30_000);
    return () => { clearTimeout(first); clearInterval(id); };
  }, [token, key]);
  const last = messages?.filter((m) => !m.pending && !m.failed).at(-1);
  useEffect(() => {
    if (!last || String(last.sender_id ?? '').toLowerCase() === me.id.toLowerCase()) return;
    const id = setTimeout(() => markTeamRead(token, key, last.created_at), 450);
    return () => clearTimeout(id);
  }, [last, me.id, token, key]);

  const base = (at = new Date()): TeamMessage => ({
    id: uuid(), thread_key: key, sender_type: 'staff', sender_id: me.id, sender_role: me.role, sender_name: me.name || 'Staff',
    body: '', created_at: at.toISOString(), pending: true,
  });
  const [mentionsFor] = useState(() => new Map<string, string[]>());
  const send = async (m: TeamMessage, file?: { uri: string; name: string }) => {
    setErr(null);
    applyTeamMessage({ ...m, pending: true, failed: null });
    try {
      const r = file
        ? await teamSendFile(token, key, file, m.id, m.created_at, m.reply_to_id)
        : await teamSend(token, key, m.body, m.id, m.created_at, m.reply_to_id, mentionsFor.get(m.id));
      mentionsFor.delete(m.id);
      applyTeamMessage({ ...m, ...(r?.message ?? {}), pending: false, failed: null });
    } catch (x) {
      applyTeamMessage({ ...m, pending: false, failed: isNoConnection(x) || /network/i.test((x as Error).message) ? 'No connection' : (x as Error).message });
    }
  };
  const sendFile = (m: TeamMessage, f: { uri: string; name: string }) => { files.set(m.id, f); void send(m, f); };
  const threads = store.threads;
  const mention = useMemo(() => (threads ? teamMentionables(key, me.id, me.name ?? '') : null), [threads, key, me.id, me.name]);

  // Dark mode (Profile tab): the chat's own dark palette, as the admin's Chats.
  return (
    <DarkChat>
      <Stack.Screen options={{ headerShown: false }} />
      <ChatThread
        id={`g:${key}`}
        name={title || nameOf(threads, key, me.id) || t('Chats')}
        subtitle={sub || undefined}
        avatar={dmAvatar(threads, key, me.id)}
        channel={channel === 'group' ? 'group' : 'person'}
        messages={messages ?? []}
        loading={!messages}
        error={err}
        canSend
        emptyHint={t('No messages yet.')}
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
        onEdit={(m, text) => teamChange(token, key, 'edit', String(m.id), text)}
        onDelete={(m) => teamChange(token, key, 'delete', String(m.id))}
        onPin={(m, days) => teamChange(token, key, days ? 'pin' : 'unpin', String(m.id), undefined, days ?? undefined)}
        mentionables={mention?.list}
        myMentionNames={mention?.me}
        onRetry={(m) => void send(m as TeamMessage, files.get(m.id))}
        onError={setErr}
      />
    </DarkChat>
  );
}

/** A conversation's name when opened from a notification (no title given). */
function nameOf(d: TeamThreads | null, key: string, myId: string): string {
  if (!d) return '';
  if (key === TEAM_GROUP_KEY) return `${d.office_name || 'Office'} Team`;
  if (key.startsWith('grp:')) return d.groups.find((g) => `grp:${g.id.toLowerCase()}` === key)?.name ?? '';
  if (key.startsWith('office:')) return d.office_name || 'Office';
  const other = key.replace(/^dm:/, '').split(':').find((x) => x !== myId.toLowerCase());
  return d.members.find((m) => m.id.toLowerCase() === other)?.name ?? '';
}

/** The other person's photo in a private chat between two team members. */
function dmAvatar(d: TeamThreads | null, key: string, myId: string): string | null {
  if (!d || !key.startsWith('dm:')) return null;
  const other = key.replace(/^dm:/, '').split(':').find((x) => x !== myId.toLowerCase());
  return d.members.find((m) => m.id.toLowerCase() === other)?.avatar ?? null;
}
