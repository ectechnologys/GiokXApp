// The office's team chat (Team group, an extra group, or a private chat with
// one member) open in the Chats page — the web's TeamChatThread
// (components/chat/TeamChatThread.tsx) on the admin's side. Same list and
// paging, read marks, sends with automatic retries on a dropped connection,
// files, edit / delete / pin.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { AppState } from 'react-native';

import type { PickedPhoto } from '@/components/chat/pickPhotos';
import type { Recording } from '@/components/chat/Voice';
import { tell } from '../../dialogs';
import { reconcileChat, sendFailReason, showingChat, upsertChatMessage } from '../../web/chatMerge';
import { rememberPreview } from '../../web/chatPreview';
import { queueSend, sendDone, sendFailed, type OutboxEntry } from '../../web/chatOutbox';
import { startAdminOutbox } from '../../web/chatOutboxSend';
import { chatStampNow, syncServerClock } from '../../web/serverClock';
import {
  applyTeamEdit, applyTeamMessage, teamChatCall, teamChatSendFile, teamMsgsKey, type PickedFile, type TeamCaller, type TeamChatMessage,
} from '../../web/teamChat';
import { AdminThread } from './AdminThread';
import { readSavedTeam, saveTeam } from '../../web/teamSaved';
import { uuid } from './chatData';
import { WsAvatar, type WsConversation } from './Workspace';

const OFFLINE_NOTE = "no connection. It will send by itself when you're back online";
const RETRY_WAITS = [1500, 4000, 8000];
const isNoConnection = (e: unknown) => sendFailReason(e) === 'no connection';
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const photoFile = (p: PickedPhoto): PickedFile => ({ uri: p.uri, name: p.name, type: 'image/jpeg' });
const voiceFile = (r: Recording): PickedFile => ({ uri: r.uri, name: r.name, type: 'audio/mp4' });

export function TeamThread({ caller, threadKey, conv, subtitle, onBack, timeFormat, markRead, right, officeName, mention, backUnread, showBack, topInset }: {
  caller: TeamCaller
  threadKey: string
  conv: Pick<WsConversation, 'id' | 'name' | 'channel' | 'avatar'>
  subtitle?: string
  onBack: () => void
  timeFormat: '12h' | '24h'
  markRead: (threadKey: string, at?: string) => void
  right?: ReactNode
  officeName?: string
  mention?: { list: { id: string; name: string; sub?: string }[]; me: string[] } | null
  backUnread: number
  showBack: boolean
  topInset: number
}) {
  const qc = useQueryClient();
  const key = teamMsgsKey(caller, threadKey);
  const showKey = key.join(':');
  const [hasEarlier, setHasEarlier] = useState(false);
  const [loadingEarlier, setLoadingEarlier] = useState(false);
  const pagedBack = useRef(false);
  useEffect(() => { pagedBack.current = false; setHasEarlier(false); }, [showKey]);
  const { data, isLoading, error } = useQuery<TeamChatMessage[]>({
    queryKey: key,
    queryFn: async () => {
      const r = await teamChatCall<{ messages: TeamChatMessage[]; more?: boolean }>(caller, { action: 'list', thread_key: threadKey });
      const fresh = r.messages ?? [];
      if (!pagedBack.current) setHasEarlier(!!r.more);
      const prev = qc.getQueryData<TeamChatMessage[]>(key) ?? [];
      if (!r.more || !fresh.length) return reconcileChat(showKey, prev, fresh, { byTime: true });
      const cut = Date.parse(String(fresh[0].created_at)) || 0;
      const older = prev.filter(m => !m.pending && !m.failed && (Date.parse(String(m.created_at)) || 0) < cut);
      const olderIds = new Set(older.map(m => m.id));
      return [...older, ...reconcileChat(showKey, prev.filter(m => !olderIds.has(m.id)), fresh, { byTime: true })];
    },
    staleTime: 15_000,
    refetchInterval: 8_000,
    initialData: () => readSavedTeam(showKey),
    initialDataUpdatedAt: 0,
  });
  useEffect(() => {
    const t = setTimeout(() => saveTeam(showKey, data ?? []), 1500);
    return () => clearTimeout(t);
  }, [data, showKey]);
  useEffect(() => showingChat(showKey), [showKey]);
  const loadEarlier = async () => {
    const cur = qc.getQueryData<TeamChatMessage[]>(key) ?? [];
    const oldest = cur.find(m => !m.pending && !m.failed);
    if (!oldest || loadingEarlier) return;
    setLoadingEarlier(true);
    try {
      const r = await teamChatCall<{ messages: TeamChatMessage[]; more?: boolean }>(caller, { action: 'list', thread_key: threadKey, before: oldest.created_at });
      const older = r.messages ?? [];
      pagedBack.current = true;
      setHasEarlier(!!r.more);
      qc.setQueryData<TeamChatMessage[]>(key, (now = []) => {
        const have = new Set(now.map(m => m.id));
        return [...older.filter(m => !have.has(m.id)), ...now];
      });
    } catch { /* the button stays; try again */ } finally { setLoadingEarlier(false); }
  };
  const raw = data ?? [];
  const messages = officeName ? raw.map(m => (m.sender_type === 'admin' && m.sender_name !== officeName ? { ...m, sender_name: officeName } : m)) : raw;

  const myId = caller.side === 'staff' ? caller.staffId : null;
  const lastTheirs = [...messages].reverse().find(m =>
    !m.pending && !m.failed && (caller.side === 'admin' ? m.sender_type !== 'admin' : m.sender_id !== myId));
  const lastAt = lastTheirs?.created_at;
  useEffect(() => {
    const mark = () => { if (AppState.currentState === 'active') markRead(threadKey, lastAt); };
    mark();
    const sub = AppState.addEventListener('change', mark);
    return () => sub.remove();
  }, [threadKey, lastAt, markRead]);

  const set = (fn: (old: TeamChatMessage[]) => TeamChatMessage[]) =>
    qc.setQueryData<TeamChatMessage[]>(key, old => fn(old ?? []));
  const stamp = () => chatStampNow(`team:${threadKey}`);
  useEffect(() => { void syncServerClock(); startAdminOutbox(); }, []);
  const boxKey = caller.side === 'staff' ? `team:s:${caller.staffId}:${threadKey}` : `team:a:${caller.tenantId}:${threadKey}`;
  // Every send is written to the outbox first (admin/web/chatOutbox).
  const box = (m: TeamChatMessage, extra: Partial<OutboxEntry>, file?: PickedFile | null) => queueSend({
    id: String(m.id), kind: 'team', threadKey, key: boxKey, teamSide: caller.side,
    ...(caller.side === 'admin' ? { tenantId: caller.tenantId, adminLabel: caller.adminLabel } : {}),
    body: m.body || '', replyToId: m.reply_to_id ?? null, ...extra,
    display: { sender_type: m.sender_type, sender_id: m.sender_id, sender_role: m.sender_role, sender_name: m.sender_name, created_at: m.created_at, body: m.body },
  }, file);

  const mine = (body: string, extra: Partial<TeamChatMessage> = {}): TeamChatMessage => ({
    id: uuid(),
    thread_key: threadKey,
    sender_type: caller.side, sender_id: myId, sender_role: null,
    sender_name: caller.side === 'admin' ? caller.adminLabel : '',
    body, image_url: null, created_at: stamp(), pending: true, ...extra,
  });

  const send = (text: string, replyToId?: string | null, mentions?: string[]) => {
    const temp = mine(text, { reply_to_id: replyToId ?? null, ...(mentions?.length ? { mentions } : {}) });
    set(old => [...old, temp]);
    saveText(temp);
  };
  // The send answered without its stored message (seen after opening the
  // chat from a notification): look the message up instead of reading an id
  // off nothing. Found → it was stored; not found → an ordinary "Not sent".
  const storedCopy = async (temp: TeamChatMessage, reply: unknown): Promise<TeamChatMessage> => {
    console.warn('[team-send] reply without message', typeof reply, reply instanceof Response ? `Response ${reply.status} ${reply.headers.get('content-type')}` : JSON.stringify(reply)?.slice(0, 300));
    const l = await teamChatCall<{ messages?: TeamChatMessage[] }>(caller, { action: 'list', thread_key: threadKey });
    const hit = (l.messages ?? []).find(m => m?.id === temp.id);
    if (!hit) throw new Error('No reply from the server');
    return hit;
  };
  const saveText = (temp: TeamChatMessage) => {
    box(temp, temp.mentions?.length ? { mentions: temp.mentions } : {});
    void (async () => {
      const call = () => teamChatCall<{ message: TeamChatMessage }>(caller, {
        action: 'send', early: 1, thread_key: threadKey, body: temp.body, message_id: temp.id, sent_at: temp.created_at,
        ...(temp.reply_to_id ? { reply_to_id: temp.reply_to_id } : {}),
        ...(temp.mentions?.length ? { mentions: temp.mentions } : {}),
      });
      try {
        let r: { message: TeamChatMessage } | undefined;
        for (let i = 0; !r; i++) {
          try { r = await call(); } catch (e) {
            if (!isNoConnection(e) || i >= RETRY_WAITS.length) throw e;
            await sleep(RETRY_WAITS[i]);
          }
        }
        const sent = r.message?.id ? r.message : await storedCopy(temp, r);
        sendDone(String(temp.id), sent);
        set(old => upsertChatMessage(old, sent));
        applyTeamMessage(qc, caller, sent);
      } catch (e) {
        console.warn('[team-send] failed', (e as Error)?.stack ?? e);
        sendFailed(String(temp.id), e);
        const reason = isNoConnection(e) ? OFFLINE_NOTE : sendFailReason(e);
        set(old => old.map(m => (m.id === temp.id ? { ...m, pending: false, failed: reason } : m)));
      }
    })();
  };
  const failedFiles = useRef(new Map<string, { file: PickedFile; replyToId: string | null }>());
  const retry = (m: TeamChatMessage) => {
    const f = failedFiles.current.get(String(m.id));
    if (f) {
      failedFiles.current.delete(String(m.id));
      set(old => old.filter(x => x.id !== m.id));
      void sendFile(f.file, f.replyToId, String(m.id));
      return;
    }
    const again = { ...m, failed: null, pending: true, created_at: stamp() };
    set(old => [...old.filter(x => x.id !== m.id), again]);
    saveText(again);
  };

  const sendFile = async (file: PickedFile, replyToId?: string | null, retryId?: string) => {
    const isImage = (file.type || '').startsWith('image/');
    const isAudio = (file.type || '').startsWith('audio/');
    const temp = mine(isImage ? '' : isAudio ? '🎤 Voice message' : (file.name || '📎 Attachment'), {
      image_url: isImage ? file.uri : null,
      ...(isAudio ? { file_url: file.uri, file_name: file.name, file_mime: file.type } : {}),
      reply_to_id: replyToId ?? null,
      ...(retryId ? { id: retryId } : {}),
    });
    set(old => [...old, temp]);
    box(temp, {}, file);
    void (async () => {
      try {
        const r0 = await teamChatSendFile(caller, threadKey, file, replyToId, temp.id, temp.created_at);
        const r = r0?.message?.id ? r0 : { message: await storedCopy(temp, r0) };
        sendDone(String(temp.id), r.message);
        rememberPreview(r.message.image_url, temp.image_url);
        set(old => r.message.id === temp.id
          ? upsertChatMessage(old, r.message)
          : old.some(m => m.id === r.message.id)
          ? upsertChatMessage(old.filter(m => m.id !== temp.id), r.message)
          : old.some(m => m.id === temp.id)
            ? old.map(m => (m.id === temp.id ? r.message : m))
            : [...old, r.message]);
        applyTeamMessage(qc, caller, r.message);
      } catch (e) {
        sendFailed(String(temp.id), e);
        failedFiles.current.set(temp.id, { file, replyToId: replyToId ?? null });
        set(old => old.map(m => (m.id === temp.id ? { ...m, pending: false, failed: sendFailReason(e) } : m)));
      }
    })();
  };

  return (
    <AdminThread
      draftKey={boxKey}
      onSendDocument={(f, replyToId) => void sendFile(f, replyToId)}
      name={conv.name}
      avatarNode={<WsAvatar c={conv} size={40} />}
      subtitle={subtitle}
      backUnread={backUnread}
      showBack={showBack}
      topInset={topInset}
      onBack={onBack}
      right={right}
      messages={messages as any}
      loading={isLoading && !data}
      error={error && !data ? ((error as Error).message || 'Could not load this chat.') : null}
      canSend
      timeFormat={timeFormat}
      onLoadEarlier={hasEarlier ? loadEarlier : undefined}
      loadingEarlier={loadingEarlier}
      mentionables={mention?.list}
      myMentionNames={mention?.me}
      onSendText={(body, replyToId, mentions) => send(body, replyToId, mentions)}
      onSendPhotos={(files, replyToId) => { for (const f of files) void sendFile(photoFile(f), replyToId); }}
      onSendVoice={(rec, replyToId) => void sendFile(voiceFile(rec), replyToId)}
      onRetry={m => retry(m as unknown as TeamChatMessage)}
      onError={msg => void tell(msg)}
      onEdit={async (m, text) => {
        const r = await teamChatCall<{ message: TeamChatMessage }>(caller, { action: 'edit', thread_key: threadKey, message_id: String(m.id), body: text });
        applyTeamEdit(qc, caller, r.message);
      }}
      onDelete={async m => {
        const r = await teamChatCall<{ message: TeamChatMessage }>(caller, { action: 'delete', thread_key: threadKey, message_id: String(m.id) });
        applyTeamEdit(qc, caller, r.message);
      }}
      onPin={async (m, days) => {
        const r = await teamChatCall<{ message: TeamChatMessage }>(caller, { action: days ? 'pin' : 'unpin', thread_key: threadKey, message_id: String(m.id), ...(days ? { days } : {}) });
        applyTeamEdit(qc, caller, r.message);
      }}
    />
  );
}
