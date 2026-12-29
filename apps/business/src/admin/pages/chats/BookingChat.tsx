// A booking chat (customer ↔ crew ↔ office) open in the Chats page — the
// web's AdminChatSection (pages/AppointmentsPage.tsx, bare + workspace look)
// inside the booking's WsConvHeader (components/AdminChatInbox.tsx). Same
// read, live channel, open / closed rule, sends, retries, @mentions, push,
// edit / delete / pin. Photos and voice notes are the phone's picked files.
import { useOpenCustomer } from '../customers/CustomerDetailsById';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Linking, Pressable, Text, useWindowDimensions, View } from 'react-native';
import { Car, Users } from 'lucide-react-native';

import type { PickedPhoto } from '@/components/chat/pickPhotos';
import type { Recording } from '@/components/chat/Voice';
import { cw } from '@/components/chatUi';
import type { Mentionable } from '@/lib/mentions';
import { tell } from '../../dialogs';
import { SUPABASE_ANON_KEY, SUPABASE_URL, supabase } from '../../supabase';
import { chatCloseTiming, computeChatOpen, type ChatMode, type CloseMode } from '../../web/adminChatInbox';
import { applyEditedMessage, changeChatMessage, pinChatMessage } from '../../web/chatEdit';
import { placeOnTimeline, sendFailReason, timelineChat } from '../../web/chatMerge';
import { listText, rememberPreview } from '../../web/chatPreview';
import { inOrder } from '../../web/chatQueue';
import { queueSend, sendDone, sendFailed, type OutboxEntry } from '../../web/chatOutbox';
import { startAdminOutbox } from '../../web/chatOutboxSend';
import { chimeThen } from '../../web/chatSound';
import { chatOnScreen } from '../../chatGlobal';
import { useSettings } from '../../web/data';
import { subscribeBroadcast } from '../../web/liveChannel';
import { chatStampNow, syncServerClock } from '../../web/serverClock';
import { AdminThread } from './AdminThread';
import { QuickBookButton, useQuickReplies, uuid, type PhoneFile } from './chatData';
import { WhatsAppMark, WsAvatar, type WsConversation } from './Workspace';

type ChatMsg = any;
const ADMIN_CHAT_COLS = 'id, sender_type, sender_id, sender_role, sender_name, body, image_url, file_url, file_name, file_mime, created_at, reply_to_id, edited_at, deleted_at, pinned_at, pinned_until';

function chatBroadcast(tenantId: string, appointmentId: string, msg: any) {
  const notify = { id: msg.id, appointmentId, sender_type: msg.sender_type, sender_id: msg.sender_id, created_at: msg.created_at, preview: { text: listText(msg).slice(0, 160), name: String(msg.sender_name ?? '') } };
  return [
    { topic: `tenant-${tenantId}-chat-${appointmentId}`, event: 'message', payload: msg, private: false },
    { topic: `tenant-${tenantId}-appointments`, event: 'chat_message', payload: notify, private: false },
    { topic: `tenant-${tenantId}-assignments`, event: 'chat_message', payload: notify, private: false },
  ];
}

export const fetchAdminChat = async (tenantId: string, appointmentId: string, qc?: ReturnType<typeof useQueryClient>) => {
  const { data } = await supabase.from('chat_messages').select(ADMIN_CHAT_COLS)
    .eq('tenant_id', tenantId).eq('appointment_id', appointmentId)
    .order('created_at', { ascending: false }).order('id', { ascending: false }).limit(1000);
  const fresh = ((data ?? []) as ChatMsg[]).reverse();
  if (!qc) return fresh;
  return timelineChat(qc.getQueryData<ChatMsg[]>(['admin-chat', appointmentId]), fresh);
};

const photoFile = (p: PickedPhoto): PhoneFile => ({ uri: p.uri, name: p.name, type: 'image/jpeg' });
const voiceFile = (r: Recording): PhoneFile => ({ uri: r.uri, name: r.name, type: 'audio/mp4' });

export function BookingChat({ tenantId, appointmentId, conv, subtitle = '', crew = { team: [], send: [], pickup: [] }, wa = null, bookPhone, bookName = '', backUnread = 0, showBack = false, topInset = 0, onBack = () => {}, compact = false }: {
  /** The booking details window's chat: no header, nothing when chat is off. */
  compact?: boolean
  tenantId: string
  appointmentId: string
  conv?: Pick<WsConversation, 'id' | 'name' | 'channel' | 'member' | 'avatar'>
  subtitle?: string
  crew?: { team: string[]; send: string[]; pickup: string[] }
  /** wa.me link for the customer, when the number is known. */
  wa?: string | null
  bookPhone?: string | null
  bookName?: string
  backUnread?: number
  showBack?: boolean
  topInset?: number
  onBack?: () => void
}) {
  const qc = useQueryClient();
  // Tapping the name / picture: Customer Details (as the web).
  const openCust = useOpenCustomer(tenantId);
  const { width } = useWindowDimensions();
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [adminLabel, setAdminLabel] = useState('Support');
  const [timeFormat, setTimeFormat] = useState<'12h' | '24h'>('12h');
  const [liveOpen, setLiveOpen] = useState<boolean | null>(null);
  const chatKey = ['admin-chat', appointmentId];
  useEffect(() => { void syncServerClock(); startAdminOutbox(); }, []);
  const { data: messages = [], isLoading, isFetching, isFetchedAfterMount } = useQuery({ queryKey: chatKey, queryFn: () => fetchAdminChat(tenantId, appointmentId, qc), staleTime: 15_000, refetchOnMount: 'always', refetchInterval: 5_000 });
  const { data: chatCfg } = useSettings(tenantId);
  const { data: chatStateRaw, dataUpdatedAt: chatStateAt } = useQuery({
    queryKey: ['admin-chat-state', appointmentId],
    queryFn: async () => {
      const [{ data: asg }, { data: bk }] = await Promise.all([
        supabase.from('booking_assignments').select('job_status, kind').eq('appointment_id', appointmentId),
        supabase.from('bookings').select('booking_date, start_time, duration_minutes, service_duration_minutes, duration_hrs').eq('id', appointmentId).maybeSingle(),
      ]);
      const rows = (asg ?? []).map((r: any) => ({ job_status: String(r.job_status ?? 'pending'), role: r.kind === 'team' ? 'cleaner' : 'driver' }));
      const b: any = bk ?? null;
      const dur = b ? (Number(b.duration_minutes) || Number(b.service_duration_minutes) || (Number(b.duration_hrs) || 0) * 60) : 0;
      return { rows, bookingDate: b?.booking_date ?? null, startTime: b?.start_time ?? null, durationMin: dur > 0 ? dur : null };
    },
    staleTime: 15_000,
  });
  const chatState = chatStateRaw && typeof chatStateRaw === 'object' && Array.isArray((chatStateRaw as any).rows) ? chatStateRaw : undefined;
  const [stateTick, setStateTick] = useState(() => Date.now());
  useEffect(() => { const id = setInterval(() => setStateTick(Date.now()), 30_000); return () => clearInterval(id); }, []);
  const jobComplete = !!chatState && chatState.rows.length > 0 && chatState.rows.every(r => r.job_status === 'done');
  const cfgAny = (chatCfg ?? {}) as any;
  const closeModeCfg = (['on_complete', 'after_end_3h', 'end_of_day'].includes(cfgAny.chat_close_mode) ? cfgAny.chat_close_mode : 'on_complete') as CloseMode;
  const openBeforeCfg = Number(cfgAny.chat_open_before_min) || 0;
  const timing = chatCloseTiming(chatState?.bookingDate, chatState?.startTime, chatState?.durationMin, openBeforeCfg, closeModeCfg, stateTick);
  const ruleOpen = !chatState ? true : computeChatOpen(
    ((cfgAny.chat_mode ?? 'both') as ChatMode), true,
    chatState.rows, timing.timeOpen, openBeforeCfg > 0, closeModeCfg, timing.pastClose);
  useEffect(() => { setLiveOpen(null); }, [chatStateAt]);
  const appendMsg = (m: ChatMsg) => qc.setQueryData<ChatMsg[]>(chatKey, (old = []) => placeOnTimeline(old, m));
  const liveRef = useRef({ appendMsg });
  liveRef.current = { appendMsg };
  const failedFiles = useRef(new Map<string, { file: PhoneFile; replyToId: string | null }>());
  useEffect(() => {
    let alive = true;
    setLiveOpen(null);
    // A failed read is not "chat turned off": that blanked the whole chat (no
    // messages, no note at the bottom) until it was opened again. Try again.
    let tries = 0;
    const loadCfg = () => { void supabase.from('app_settings').select('id, value').eq('tenant_id', tenantId).in('id', ['chat_enabled', 'chat_admin_label', 'time_format'])
      .then(({ data, error }) => {
        if (!alive) return;
        if (error || !data) { if (++tries < 5) setTimeout(loadCfg, 1500 * tries); return; }
        const cfg: Record<string, any> = {};
        for (const r of (data ?? []) as any[]) cfg[r.id] = (r.value as any)?.value ?? r.value;
        setEnabled(cfg['chat_enabled'] === true);
        setAdminLabel(String(cfg['chat_admin_label'] || 'Support'));
        setTimeFormat(cfg['time_format'] === '24h' ? '24h' : '12h');
      }) };
    loadCfg();
    const off = subscribeBroadcast(`tenant-${tenantId}-chat-${appointmentId}`, {
      message: (p: any) => {
        if (!p) return;
        if (!p.sender_type || p.sender_type === 'admin') { liveRef.current.appendMsg(p as ChatMsg); return; }
        chimeThen('admin', String(p.id), chatOnScreen('booking', appointmentId), () => liveRef.current.appendMsg(p as ChatMsg));
      },
      edit: (p: any) => {
        if (p?.id) qc.setQueryData<ChatMsg[]>(['admin-chat', appointmentId], old => applyEditedMessage(old, p));
      },
      chat_state: (p: any) => {
        if (p && p.open != null) {
          setLiveOpen(!!p.open);
          qc.invalidateQueries({ queryKey: ['admin-chat-state', appointmentId] });
        }
      },
    });
    return () => { alive = false; off(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tenantId, appointmentId]);
  const pushAdminMessage = async (preview: string, mentions?: string[]) => {
    try {
      const token = (await supabase.auth.getSession()).data.session?.access_token;
      await fetch(`${SUPABASE_URL}/functions/v1/push-send`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${token ?? SUPABASE_ANON_KEY}` },
        body: JSON.stringify({
          tenantId, appointmentId, title: `New message from ${adminLabel || 'Support'}`, preview,
          ...(mentions?.length ? { mentions, mentionTitle: `${adminLabel || 'Support'} mentioned you` } : {}),
        }),
      });
    } catch { /* ignore */ }
  };
  const { data: chatPeople } = useQuery({
    queryKey: ['admin-chat-people', appointmentId],
    queryFn: async () => {
      const [{ data: asg }, { data: appt }] = await Promise.all([
        supabase.from('booking_assignments')
          .select('kind, team_members!booking_assignments_team_member_id_fkey(id, full_name)')
          .eq('tenant_id', tenantId).eq('appointment_id', appointmentId),
        supabase.from('appointments').select('guest_name, customer_id').eq('id', appointmentId).maybeSingle(),
      ]);
      const list: Mentionable[] = [];
      for (const r of (asg ?? []) as any[]) {
        const tm = r.team_members;
        if (!tm?.id || !String(tm.full_name ?? '').trim() || list.some(x => x.id === `staff:${tm.id}`)) continue;
        list.push({ id: `staff:${tm.id}`, name: String(tm.full_name).trim(), sub: r.kind === 'team' ? 'Team' : 'Driver' });
      }
      let cust = String((appt as any)?.guest_name ?? '').trim();
      if (!cust && (appt as any)?.customer_id) {
        const { data: c } = await supabase.from('customers').select('name').eq('id', (appt as any).customer_id).maybeSingle();
        cust = String((c as any)?.name ?? '').trim();
      }
      if (cust) list.push({ id: 'customer', name: cust, sub: 'Customer' });
      return list;
    },
    staleTime: 60_000,
  });
  const echoFetch = (msgs: unknown) => fetch(`${SUPABASE_URL}/realtime/v1/api/broadcast`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${SUPABASE_ANON_KEY}` },
    body: JSON.stringify({ messages: msgs }),
  });
  const send = async (text: string, replyToId?: string | null, mentions?: string[]) => {
    const id = uuid();
    const msg = {
      id, sender_type: 'admin', sender_id: null, sender_role: null,
      sender_name: adminLabel || 'Support', body: text, image_url: null, created_at: chatStampNow(`chat:${appointmentId}`),
      reply_to_id: replyToId ?? null,
    } as ChatMsg;
    appendMsg({ ...msg, pending: true });
    void inOrder(`echo:${appointmentId}`, () => echoFetch(chatBroadcast(tenantId, appointmentId, msg))).catch(() => {});
    void pushAdminMessage(text || '', mentions);
    await saveText(msg, mentions);
  };
  // Every send is written to the outbox first (admin/web/chatOutbox).
  const box = (m: ChatMsg, extra: Partial<OutboxEntry>, file?: PhoneFile | null) => queueSend({
    id: String(m.id), key: `admin:b:${appointmentId}`, kind: 'booking-admin', tenantId, appointmentId,
    adminLabel: adminLabel || 'Support', body: m.body || '', replyToId: m.reply_to_id ?? null, ...extra,
    display: { sender_type: 'admin', sender_id: null, sender_role: null, sender_name: m.sender_name, created_at: m.created_at, body: m.body },
  }, file);
  const saveText = async (m: ChatMsg, mentions?: string[]) => {
    box(m, mentions?.length ? { mentions } : {});
    const { error } = await supabase.from('chat_messages').insert({
      id: m.id, tenant_id: tenantId, appointment_id: appointmentId, sender_type: 'admin', sender_name: adminLabel || 'Support', body: m.body,
      created_at: m.created_at,
      ...(m.reply_to_id ? { reply_to_id: m.reply_to_id } : {}),
    });
    if (!error || error.code === '23505') sendDone(String(m.id));
    else sendFailed(String(m.id), error);
    appendMsg(!error || error.code === '23505'
      ? { ...m, pending: undefined, failed: undefined }
      : { ...m, pending: false, failed: sendFailReason(error) });
  };
  const failedUrls = useRef(new Map<string, string>());
  const retry = (m: ChatMsg) => {
    const f = failedFiles.current.get(String(m.id));
    const drop = () => qc.setQueryData<ChatMsg[]>(chatKey, (old = []) => old.filter(x => x.id !== m.id));
    const u = failedUrls.current.get(String(m.id));
    if (u) { failedUrls.current.delete(String(m.id)); drop(); sendPhotoUrl(u, String(m.id)); return; }
    if (f) { failedFiles.current.delete(String(m.id)); drop(); void sendImage(f.file, f.replyToId, String(m.id)); return; }
    if (!m.body) { drop(); return; }
    const again = { ...m, failed: null, pending: true, created_at: chatStampNow(`chat:${appointmentId}`) } as ChatMsg;
    appendMsg(again);
    void inOrder(`echo:${appointmentId}`, () => echoFetch(chatBroadcast(tenantId, appointmentId, { ...again, failed: undefined, pending: undefined }))).catch(() => {});
    void saveText(again);
  };
  const echo = (m: ChatMsg) => void inOrder(`echo:${appointmentId}`, () => echoFetch(chatBroadcast(tenantId, appointmentId, m))).catch(() => {});
  const sendPhotoUrl = (url: string, retryId?: string) => {
    const id = retryId ?? uuid();
    const msg = {
      id, sender_type: 'admin', sender_id: null, sender_role: null,
      sender_name: adminLabel || 'Support', body: '', image_url: url, created_at: chatStampNow(`chat:${appointmentId}`),
      reply_to_id: null,
    } as ChatMsg;
    appendMsg({ ...msg, pending: true });
    box(msg, { photoUrl: url });
    echo(msg);
    void pushAdminMessage('📷 Photo');
    void (async () => {
      const { error } = await supabase.from('chat_messages').insert({
        id, tenant_id: tenantId, appointment_id: appointmentId, sender_type: 'admin',
        sender_name: adminLabel || 'Support', body: '', image_url: url, created_at: msg.created_at,
      });
      if (!error || error.code === '23505') { sendDone(id); appendMsg({ ...msg, pending: undefined, failed: undefined }); return; }
      sendFailed(id, error);
      failedUrls.current.set(id, url);
      appendMsg({ ...msg, pending: false, failed: sendFailReason(error) });
    })();
  };
  const sendImage = async (file: PhoneFile, replyToId?: string | null, retryId?: string) => {
    const isImage = (file.type || '').startsWith('image/');
    const isAudio = (file.type || '').startsWith('audio/');
    const fileLabel = isAudio ? '🎤 Voice message' : (file.name || '📎 Attachment');
    const id = retryId ?? uuid();
    const createdAt = chatStampNow(`chat:${appointmentId}`);
    const local = {
      id, sender_type: 'admin', sender_id: null, sender_role: null, sender_name: adminLabel || 'Support',
      body: isImage ? '' : fileLabel, image_url: isImage ? file.uri : null,
      ...(isAudio ? { file_url: file.uri, file_name: file.name, file_mime: file.type } : {}),
      created_at: createdAt, reply_to_id: replyToId ?? null, pending: true,
    } as ChatMsg;
    appendMsg(local);
    box(local, {}, file);
    try {
      const rand = id.slice(0, 8);
      const safe = (file.name || 'file').replace(/[^\w.\-]+/g, '_').slice(-60);
      const path = `${tenantId}/${appointmentId}/chat/${Date.now()}-${rand}${isImage ? '.jpg' : `-${safe}`}`;
      const body = await (await fetch(file.uri)).arrayBuffer();
      const { error: upErr } = await supabase.storage.from('booking-photos')
        .upload(path, body, { contentType: file.type || 'image/jpeg', cacheControl: '3600', upsert: false });
      if (upErr) throw upErr;
      const { data: { publicUrl } } = supabase.storage.from('booking-photos').getPublicUrl(path);
      const { data, error } = await supabase.from('chat_messages').insert({
        id, tenant_id: tenantId, appointment_id: appointmentId, sender_type: 'admin',
        sender_name: adminLabel || 'Support', created_at: createdAt,
        body: isImage ? '' : fileLabel,
        ...(isImage
          ? { image_url: publicUrl }
          : { file_url: publicUrl, file_name: file.name || safe, file_mime: file.type || null }),
        ...(replyToId ? { reply_to_id: replyToId } : {}),
      }).select(ADMIN_CHAT_COLS).single();
      if (error?.code === '23505') { sendDone(id); appendMsg({ ...local, pending: undefined, failed: undefined }); return; }
      if (error) throw error;
      sendDone(id, data);
      rememberPreview((data as ChatMsg).image_url, local.image_url);
      appendMsg({ ...(data as ChatMsg), pending: undefined, failed: undefined });
      echo(data as ChatMsg);
      void pushAdminMessage(isImage ? '📷 Photo' : fileLabel);
    } catch (e: any) {
      sendFailed(id, e);
      failedFiles.current.set(id, { file, replyToId: replyToId ?? null });
      appendMsg({ ...local, pending: false, failed: sendFailReason(e) });
    }
  };
  const quickReplies = useQuickReplies(tenantId);
  const loading = messages.length === 0 && (isLoading || (isFetching && !isFetchedAfterMount));
  const chatOpen = liveOpen != null ? liveOpen : ruleOpen;
  const closedReason = timing.pastClose
    ? (closeModeCfg === 'end_of_day' ? 'Chat closed — closed at the end of the booking day.' : 'Chat closed — 3 hours after the visit ended.')
    : jobComplete ? 'Chat closed — job completed.' : 'Chat not open yet.';
  const changeMsg = async (action: 'edit' | 'delete', m: ChatMsg, text?: string) => {
    const msg = await changeChatMessage({ tenantId }, action, String(m.id), text);
    qc.setQueryData<ChatMsg[]>(chatKey, old => applyEditedMessage(old, msg));
  };

  // The crew, shown beside the name on a wide screen only (web: hidden lg:flex
  // — a phone shows no crew in the header).
  const drivers = [...crew.send.map(n => `${n} (send)`), ...crew.pickup.map(n => `${n} (pickup)`)];
  const crewLines: ReactNode = (crew.team.length > 0 || drivers.length > 0) ? (
    <View style={{ gap: 2 }}>
      {crew.team.length > 0 && (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
          <Users size={14} color={cw.sub} strokeWidth={2} />
          <Text style={{ fontSize: 12, color: cw.sub, flexShrink: 1 }} numberOfLines={1}>{crew.team.join(', ')}</Text>
        </View>
      )}
      {drivers.length > 0 && (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
          <Car size={14} color={cw.sub} strokeWidth={2} />
          <Text style={{ fontSize: 12, color: cw.sub, flexShrink: 1 }} numberOfLines={1}>{drivers.join(', ')}</Text>
        </View>
      )}
    </View>
  ) : null;
  const crewBeside = width >= 1024;
  const c = conv ?? { id: `b:${appointmentId}`, name: bookName || 'Customer', channel: 'booking' as const };
  if (compact && enabled === false) return null;

  return (
    <>
    <AdminThread
      draftKey={`admin:b:${appointmentId}`}
      hideHeader={compact}
      noBody={enabled === false}
      canReply={!compact}
      classic={compact}
      onSendDocument={(f, replyToId) => void sendImage(f, replyToId)}
      name={c.name}
      member={c.member}
      avatarNode={<WsAvatar c={c} size={40} />}
      onOpenContact={compact ? undefined : () => { void openCust.open({ bookingId: appointmentId, phone: bookPhone }); }}
      subtitle={subtitle}
      backUnread={backUnread}
      showBack={showBack}
      topInset={topInset}
      onBack={onBack}
      right={(
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          {crewBeside && crewLines ? <View style={{ maxWidth: 260, alignItems: 'flex-end' }}>{crewLines}</View> : null}
          <QuickBookButton tenantId={tenantId} phone={bookPhone} name={bookName} />
          {wa && (
            <Pressable onPress={() => void Linking.openURL(wa)} accessibilityLabel="Open WhatsApp" hitSlop={4}
              style={{ width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' }}>
              <WhatsAppMark size={20} />
            </Pressable>
          )}
        </View>
      )}
      messages={messages}
      loading={loading}
      canSend={enabled !== false && chatOpen}
      closedNote={closedReason}
      timeFormat={timeFormat}
      quickReplies={quickReplies}
      onSendPhotoUrl={url => sendPhotoUrl(url)}
      mentionables={chatPeople}
      myMentionNames={[adminLabel || 'Support']}
      onSendText={(body, replyToId, mentions) => void send(body, replyToId, mentions)}
      onSendPhotos={(files, replyToId) => { for (const f of files) void sendImage(photoFile(f), replyToId); }}
      onSendVoice={compact ? undefined : (rec, replyToId) => void sendImage(voiceFile(rec), replyToId)}
      onRetry={retry}
      onError={msg => void tell(msg)}
      onEdit={(m, t) => changeMsg('edit', m, t)}
      onDelete={m => changeMsg('delete', m)}
      onPin={async (m, days) => {
        const msg = await pinChatMessage({ tenantId }, String(m.id), days);
        qc.setQueryData<ChatMsg[]>(chatKey, old => applyEditedMessage(old, msg));
      }}
    />
    {openCust.dialog}
    </>
  );
}
