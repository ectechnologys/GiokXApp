// "Customer Service" — the general enquiry chat (web SupportChatModal). The
// first message is a request; it becomes a two-way chat once the business
// opens it.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { ChatThread } from '@/components/ChatThread';
import type { PickedPhoto } from '@/components/chat/pickPhotos';
import { isNoConnection } from '@/lib/api';
import { dropMessage, inOutbox, queueMessage, retryMessage, useOutbox } from '@/lib/chatOutbox';
import { markRead } from '@/lib/chatReads';
import { supportList, changeChatMessage, uuid, type ChatMessage } from '@/lib/extras';
import { useT } from '@/lib/i18n';
import { editHeld, editMessage, holdLive, useLive, useWithHeld } from '@/lib/live';
import { useViewingChat } from '@/lib/push';
import { useSession } from '@/lib/session';
import { useDisplaySettings } from '@/lib/settings';
import { tenant } from '@/config/tenant';

export default function Support() {
  const { t } = useT();
  useViewingChat('/support');
  const { session } = useSession();
  const token = session!.token;
  const timeFormat = useDisplaySettings().data?.timeFormat ?? '12h';
  const q = useQuery({ queryKey: ['support'], queryFn: () => supportList(token), refetchInterval: 4000 });
  const qc = useQueryClient();
  // Live (web): a reply lands the moment it is sent; the 4 s check stays as a
  // backstop. Listens on the current enquiry (open, waiting or just closed).
  const watchId = q.data?.thread?.id ?? null;
  useLive(watchId ? `tenant-${tenant.tenantId}-support-${watchId}` : null, {
    message: (m: ChatMessage) => {
      // Not one this phone is still sending: its live copy is our own instant
      // announcement, which must not show a tick before the server has it.
      // Everything else lands now — the team's, and this customer's own from
      // the web or another phone.
      if (!m?.id || inOutbox(String(m.id))) return;
      // Held beside the server's list until it has it: a refresh made before
      // it is stored would otherwise drop it and it would flick back.
      holdLive('s:support', m);
    },
    edit: (m: ChatMessage) => {
      if (!m?.id) return;
      qc.setQueryData(['support'], (old: any) => (old ? { ...old, messages: editMessage(old.messages, m) } : old));
      editHeld('s:support', m);
    },
    status: () => { void qc.invalidateQueries({ queryKey: ['support'] }); },
    joined: () => { void qc.invalidateQueries({ queryKey: ['support'] }); },
  });
  const [err, setErr] = useState<string | null>(null);
  // Edit / delete my own message, pin / unpin any: the changed row shows at
  // once (everyone else gets it live from the server).
  const change = async (action: 'edit' | 'delete' | 'pin' | 'unpin', mid: string, text?: string, days?: 1 | 7 | 30) => {
    const msg = await changeChatMessage(token, action, mid, text, days);
    qc.setQueryData(['support'], (old: any) => (old ? { ...old, messages: editMessage(old.messages, msg) } : old));
    editHeld('s:support', msg);
  };
  const outbox = useOutbox('s:support', session!.customer.id);

  const thread = q.data?.thread && q.data.thread.status !== 'closed' ? q.data.thread : null;
  const server = thread ? q.data?.messages ?? [] : [];
  const messages = outbox.merge(useWithHeld('s:support', server));
  const lastAt = server[server.length - 1]?.created_at;
  useEffect(() => { if (lastAt) markRead('s:support', lastAt); }, [lastAt]);

  const base = (at = new Date()): ChatMessage => ({ id: uuid(), sender_type: 'customer', sender_name: session!.customer.name, body: '', created_at: at.toISOString(), pending: true });

  // Through the app-wide outbox (lib/chatOutbox): it keeps going after this
  // screen closes, and waits for the connection when there is none.
  const queue = (m: ChatMessage, photo?: { uri: string; name: string }) => {
    setErr(null);
    queueMessage({ id: m.id, key: 's:support', who: session!.customer.id, threadId: thread?.id ?? null, body: m.body, photo, msg: m });
  };
  const sendText = (m: ChatMessage) => queue(m);
  const sendPhoto = (m: ChatMessage, f: PickedPhoto) => { if (thread) queue(m, f); };

  const allowed = q.data?.allowed !== false;
  const status = thread?.status;
  const pending = status === 'pending';
  const canSend = allowed && (!thread || status === 'open');

  return (
    <ChatThread
      id="s:support"
      name={t('Customer Service')}
      subtitle={status === 'open' ? t('The team can reply here') : pending ? t('Waiting for the team to open this chat') : t('Ask us anything — we reply here')}
      channel="web"
      banner={pending ? (
        <View style={styles.pending}>
          <Text style={styles.pendingText}>{t("Request sent. We'll open this chat shortly — no need to send it again.")}</Text>
        </View>
      ) : null}
      messages={messages}
      loading={q.isPending}
      error={err ?? (q.isError && !isNoConnection(q.error) ? t((q.error as Error).message) : null)}
      canSend={canSend}
      closedNote={!allowed ? t("Messaging isn't available right now. Please call us instead.") : pending ? t('You can write again once the team opens the chat.') : null}
      emptyHint={!thread ? t("We'll open the chat as soon as someone picks it up, and you'll see their reply here.") : undefined}
      placeholder={!thread ? t('Type your question…') : undefined}
      timeFormat={timeFormat}
      onSendText={(body, replyTo) => sendText({ ...base(), body, reply_to_id: replyTo })}
      onSendPhotos={thread ? (files, replyTo) => {
        const now = Date.now();
        files.forEach((f, i) => sendPhoto({ ...base(new Date(now + i)), image_url: f.uri, reply_to_id: i === 0 ? replyTo : null }, f));
      } : undefined}
      onSendVoice={thread ? (r, replyTo) => queue({ ...base(), file_url: r.uri, file_name: r.name, file_mime: 'audio/mp4', reply_to_id: replyTo }, r) : undefined}
      onRetry={m => { setErr(null); if (m.image_url || m.file_url || m.body) retryMessage(m.id); else dropMessage(m.id); }}
      onEdit={(m, text) => change('edit', String(m.id), text)}
      onDelete={m => change('delete', String(m.id))}
      onPin={(m, days) => change(days ? 'pin' : 'unpin', String(m.id), undefined, days ?? undefined)}
      onError={setErr}
    />
  );
}

const styles = StyleSheet.create({
  pending: { paddingHorizontal: 16, paddingVertical: 10, backgroundColor: 'rgba(182,137,63,0.10)', borderBottomWidth: 1, borderBottomColor: '#fef3c7' },
  pendingText: { fontSize: 14, color: '#92400e' },
});
