// A WhatsApp chat or website enquiry, open in the Chats page — the web's
// AdminSupportThread (components/AdminChatInbox.tsx), workspace look. Same
// reads, live channel, sends (WhatsApp through Meta in typed order; web chat
// stored in typed order), retries, edit / delete / pin, Open / End / Reopen,
// the 24-hour reply window and the booking strip. Photos and voice notes are
// the phone's picked files instead of browser File objects.
import { useOpenCustomer } from '../customers/CustomerDetailsById';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarDays, Car, MapPin, Users } from 'lucide-react-native';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Pressable, StyleSheet, Text, View } from 'react-native';

import type { PickedPhoto } from '@/components/chat/pickPhotos';
import type { Recording } from '@/components/chat/Voice';
import { cw } from '@/components/chatUi';
import { tell } from '../../dialogs';
import { supabase } from '../../supabase';
import { applyEditedMessage, changeChatMessage, pinChatMessage } from '../../web/chatEdit';
import { reconcileChat, sendFailReason, settleSent, showingChat, upsertChatMessage } from '../../web/chatMerge';
import { rememberPreview } from '../../web/chatPreview';
import { inOrder } from '../../web/chatQueue';
import { queueSend, sendDone, sendFailed, type OutboxEntry } from '../../web/chatOutbox';
import { startAdminOutbox } from '../../web/chatOutboxSend';
import { pinInText, type LatLng } from '../../web/coverage';
import { CoverageBadge, CoverageCheckDialog } from './CoverageCheck';
import { chimeThen } from '../../web/chatSound';
import { chatOnScreen } from '../../chatGlobal';
import { sendBroadcast, subscribeBroadcast } from '../../web/liveChannel';
import { AdminThread } from './AdminThread';
import {
  QuickBookButton, fmtDateTime, fnErrorText, normPhone, threadCacheKey, toThreadCache, useCustByPhone, useQuickReplies, useStaffByPhone, uuid,
  waIdent, waSend, type PhoneFile, type ThreadCache,
} from './chatData';
import { WsAvatar, type WsConversation } from './Workspace';

const photoFile = (p: PickedPhoto): PhoneFile => ({ uri: p.uri, name: p.name, type: 'image/jpeg' });
const voiceFile = (r: Recording): PhoneFile => ({ uri: r.uri, name: r.name, type: 'audio/mp4' });
async function upload(path: string, file: PhoneFile) {
  const body = await (await fetch(file.uri)).arrayBuffer();
  const { error } = await supabase.storage.from('booking-photos')
    .upload(path, body, { contentType: file.type || 'application/octet-stream', cacheControl: '3600', upsert: false });
  if (error) throw error;
  return supabase.storage.from('booking-photos').getPublicUrl(path).data.publicUrl;
}

export function SupportThread({ tenantId, thread, loadingThread = false, adminLabel, timeFormat, onBack, onChanged, wsConv, backUnread, showBack, topInset }: {
  tenantId: string
  thread: any
  loadingThread?: boolean
  adminLabel: string
  timeFormat: '12h' | '24h'
  onBack: () => void
  onChanged: () => void
  wsConv?: Pick<WsConversation, 'id' | 'name' | 'channel' | 'member' | 'avatar'>
  backUnread: number
  showBack: boolean
  topInset: number
}) {
  const qc = useQueryClient();
  // Tapping the name / picture: Customer Details (as the web).
  const openCust = useOpenCustomer(tenantId);
  const threadId = thread?.id as string | undefined;
  const [cached] = useState<ThreadCache | undefined>(() =>
    threadId ? qc.getQueryData<ThreadCache>(threadCacheKey(tenantId, threadId)) : undefined);
  const [messages, setMessages] = useState<any[]>(() => cached?.messages ?? []);
  const [loading, setLoading] = useState(!cached?.messages?.length);
  const [busy, setBusy] = useState(false);
  const quickReplies = useQuickReplies(tenantId);
  useEffect(() => { startAdminOutbox(); }, []);
  // "Check coverage" on a customer's message, and the reply it puts in the box.
  const [covFor, setCovFor] = useState<{ text: string; pin: LatLng | null } | null>(null);
  const [fill, setFill] = useState<{ text: string; at: number } | null>(null);
  const [localStatus, setLocalStatus] = useState<'pending' | 'open' | 'closed'>(thread?.status ?? 'pending');
  useEffect(() => { if (thread?.status) setLocalStatus(thread.status); }, [thread?.status]);

  const isWhatsApp = thread?.channel === 'whatsapp';
  const { data: custMap } = useCustByPhone(tenantId, !!tenantId && isWhatsApp);
  const staffByPhone = useStaffByPhone(tenantId);
  // Reading here marks it read on WhatsApp too — only while the app is on screen.
  const [pageVisible, setPageVisible] = useState(() => AppState.currentState === 'active');
  useEffect(() => {
    const sub = AppState.addEventListener('change', st => setPageVisible(st === 'active'));
    return () => sub.remove();
  }, []);
  const lastCustomerMsgId = (() => {
    for (let i = messages.length - 1; i >= 0; i--) {
      const m = messages[i];
      if (m?.sender_type === 'customer' && /^[0-9a-f-]{36}$/i.test(String(m.id))) return String(m.id);
    }
    return null;
  })();
  // A catalogue cart stored before carts were cards (or whose lookup never
  // ran) asks once for its product names and pictures.
  const cartAskedRef = useRef(new Set<string>());
  const lookupCart = useCallback((m: { id: unknown }) => {
    const id = String(m.id);
    if (!threadId || cartAskedRef.current.has(id)) return;
    cartAskedRef.current.add(id);
    void supabase.functions.invoke('whatsapp-send', { body: { thread_id: threadId, action: 'order', message_id: id } })
      .then(({ data }) => {
        if (!data?.wa_order) return;
        setMessages(prev => prev.map(x => String(x.id) === id
          ? { ...x, wa_order: data.wa_order, ...(data.body ? { body: data.body } : {}) } : x));
      })
      .catch(() => {});
  }, [threadId]);
  const waReadSentRef = useRef<string | null>(null);
  useEffect(() => {
    if (!isWhatsApp || !threadId || !lastCustomerMsgId || !pageVisible) return;
    if (waReadSentRef.current === lastCustomerMsgId) return;
    waReadSentRef.current = lastCustomerMsgId;
    void supabase.functions.invoke('whatsapp-send', { body: { thread_id: threadId, action: 'read' } }).catch(() => {});
  }, [isWhatsApp, threadId, lastCustomerMsgId, pageVisible]);
  const waWindowEndsAt = thread?.wa_window_expires_at ? Date.parse(thread.wa_window_expires_at) : 0;
  const [waNow, setWaNow] = useState(() => Date.now());
  useEffect(() => {
    if (!isWhatsApp) return;
    const t = setInterval(() => setWaNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, [isWhatsApp]);
  const waWindowOpen = isWhatsApp && waWindowEndsAt > waNow;
  const waHoursLeft = waWindowOpen ? Math.max(1, Math.round((waWindowEndsAt - waNow) / 3_600_000)) : 0;

  const bookingId = thread?.booking_id as string | null | undefined;
  const { data: bookingInfo } = useQuery({
    queryKey: ['support-booking', bookingId],
    enabled: !!bookingId,
    staleTime: 30_000,
    queryFn: async () => {
      const [{ data: bk }, { data: asg }] = await Promise.all([
        supabase.from('bookings')
          .select('id, service_name, booking_date, start_time, address, unit_number, postcode, city, status, payment_status')
          .eq('id', bookingId!).maybeSingle(),
        supabase.from('booking_assignments')
          .select('kind, driver_leg, team_members!booking_assignments_team_member_id_fkey(full_name, legal_name, vehicle_number)')
          .eq('tenant_id', tenantId).eq('appointment_id', bookingId!),
      ]);
      if (!bk) return null;
      const crew = { team: [] as string[], send: [] as string[], pickup: [] as string[], driver: [] as string[] };
      for (const r of (asg ?? []) as any[]) {
        const nm = String(r.team_members?.full_name || r.team_members?.legal_name || '').trim();
        if (!nm) continue;
        const veh = String(r.team_members?.vehicle_number || '').trim();
        const label = veh ? `${nm} (${veh})` : nm;
        if (r.kind === 'team') crew.team.push(nm);
        else if (r.driver_leg === 'send') crew.send.push(label);
        else if (r.driver_leg === 'pickup') crew.pickup.push(label);
        else crew.driver.push(label);
      }
      return { bk: bk as any, crew };
    },
  });

  const PAGE = 200;
  const MSG_COLS = 'id, sender_type, sender_id, sender_role, sender_name, body, image_url, file_url, file_name, file_mime, created_at, delivery_status, delivery_error, reply_to_id, ad_referral, wa_order, edited_at, deleted_at, pinned_at, pinned_until';
  const oldestRef = useRef<string | null>(null);
  const [hasEarlier, setHasEarlier] = useState(false);
  const [loadingEarlier, setLoadingEarlier] = useState(false);
  const seenRef = useRef<Set<string>>(new Set());
  const threadIdRef = useRef(threadId);
  threadIdRef.current = threadId;
  const load = async () => {
    if (!threadId) return;
    const tid = threadId;
    const first = !oldestRef.current;
    const { data, error } = await supabase.from('chat_messages').select(MSG_COLS)
      .eq('tenant_id', tenantId).eq('thread_id', tid)
      .order('created_at', { ascending: false }).order('id', { ascending: false }).limit(PAGE);
    if (error || threadIdRef.current !== tid) return;
    const rows = [...((data ?? []) as any[])].reverse();
    if (first) {
      oldestRef.current = rows[0]?.created_at ?? null;
      setHasEarlier(rows.length >= PAGE);
    }
    for (const r of rows) seenRef.current.add(r.id);
    setMessages(prev => {
      if (first || !rows.length || rows.length < PAGE) return reconcileChat(`inbox:${tid}`, prev, rows, { byTime: true });
      const cut = Date.parse(String(rows[0].created_at)) || 0;
      const older = prev.filter(m => !String(m.id).startsWith('temp-') && (Date.parse(String(m.created_at)) || 0) < cut);
      const olderIds = new Set(older.map(m => m.id));
      const next = [...older, ...reconcileChat(`inbox:${tid}`, prev.filter(m => !olderIds.has(m.id)), rows, { byTime: true })];
      // Nothing changed: keep the same list, so the chat isn't redrawn.
      return next.length === prev.length && next.every((m, i) => m === prev[i]) ? prev : next;
    });
    setLoading(false);
  };
  const loadEarlier = async () => {
    const tid = threadId;
    if (!tid || !oldestRef.current || loadingEarlier) return;
    setLoadingEarlier(true);
    try {
      const { data, error } = await supabase.from('chat_messages').select(MSG_COLS)
        .eq('tenant_id', tenantId).eq('thread_id', tid).lt('created_at', oldestRef.current)
        .order('created_at', { ascending: false }).order('id', { ascending: false }).limit(PAGE);
      if (error || threadIdRef.current !== tid) return;
      const older = [...((data ?? []) as any[])].reverse();
      if (older.length) oldestRef.current = older[0].created_at;
      setHasEarlier(older.length >= PAGE);
      for (const r of older) seenRef.current.add(r.id);
      setMessages(prev => {
        const have = new Set(prev.map(m => m.id));
        return [...older.filter(m => !have.has(m.id)), ...prev];
      });
    } finally { setLoadingEarlier(false); }
  };
  useEffect(() => (threadId ? showingChat(`inbox:${threadId}`) : undefined), [threadId]);
  useEffect(() => {
    const c = threadId ? qc.getQueryData<ThreadCache>(threadCacheKey(tenantId, threadId)) : undefined;
    if (c?.messages?.length) {
      setMessages(c.messages);
      setLoading(false);
      seenRef.current = new Set(c.messages.map((m: any) => m.id));
      oldestRef.current = c.oldest;
      setHasEarlier(c.hasEarlier);
    } else {
      setMessages([]);
      setLoading(true);
      seenRef.current = new Set();
      oldestRef.current = null;
      setHasEarlier(false);
    }
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [threadId]);
  useEffect(() => {
    if (!threadId || loading || !messages.length) return;
    qc.setQueryData(threadCacheKey(tenantId, threadId), toThreadCache(messages, oldestRef.current, hasEarlier));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [messages, loading, hasEarlier, threadId, tenantId]);
  useEffect(() => {
    if (!threadId) return;
    const id = setInterval(() => { void load(); }, 5_000);
    // Back from the background (a notification tap, the app icon): what
    // came in meanwhile missed the live feed, so fetch it now rather than at
    // the next 5-second tick.
    const sub = AppState.addEventListener('change', st => { if (st === 'active') void load(); });
    return () => { clearInterval(id); sub.remove(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [threadId]);

  const liveTopic = threadId ? `tenant-${tenantId}-support-${threadId}` : null;
  const sendQueueRef = useRef<Promise<void>>(Promise.resolve());
  const failedFiles = useRef(new Map<string, { file: PhoneFile; replyToId: string | null }>());
  const failedUrls = useRef(new Map<string, string>());
  const onLiveRef = useRef<(msg: any) => void>(() => {});
  useEffect(() => {
    onLiveRef.current = (msg: any) => {
      if (!msg?.id) return;
      if (msg.retract) { setMessages(prev => prev.filter(x => x.id !== msg.id)); return; }
      if (seenRef.current.has(msg.id)) {
        setMessages(prev => prev.some(x => x.id === msg.id) ? upsertChatMessage(prev, msg) : prev);
        return;
      }
      seenRef.current.add(msg.id);
      const show = () => setMessages(prev => {
        if (prev.some(x => x.id === msg.id)) return upsertChatMessage(prev, msg);
        const at = prev.findIndex(x => String(x.id).startsWith('temp-') && x.pending
          && x.sender_type === msg.sender_type
          && (x.sendingMedia ? !!(msg.image_url || msg.file_url) : (x.body ?? '') === (msg.body ?? '')));
        if (at >= 0) { const next = prev.slice(); next[at] = msg; return next; }
        const t = Date.parse(msg.created_at ?? '') || 0;
        let pos = prev.length;
        while (pos > 0 && (Date.parse(prev[pos - 1]?.created_at ?? '') || 0) > t) pos--;
        if (pos === prev.length) return [...prev, msg];
        return [...prev.slice(0, pos), msg, ...prev.slice(pos)];
      });
      if (msg.sender_type === 'admin') show();
      else chimeThen('admin', String(msg.id), chatOnScreen('thread', threadId), show);
    };
  });
  useEffect(() => {
    if (!liveTopic) return;
    return subscribeBroadcast(liveTopic, {
      message: m => onLiveRef.current?.(m),
      edit: m => { if ((m as any)?.id) setMessages(prev => applyEditedMessage(prev, m as any)); },
    });
  }, [liveTopic]);

  const editMsg = async (m: { id: string }, text: string) => {
    const msg = await changeChatMessage({ tenantId }, 'edit', String(m.id), text);
    setMessages(prev => applyEditedMessage(prev, msg));
  };
  const deleteMsg = async (m: { id: string }) => {
    const msg = await changeChatMessage({ tenantId }, 'delete', String(m.id));
    setMessages(prev => applyEditedMessage(prev, msg));
    onChanged();
  };
  const broadcast = (event: string, payload: unknown) => {
    if (liveTopic) sendBroadcast(liveTopic, event, payload);
  };

  const setStatus = async (status: 'open' | 'closed') => {
    if (!threadId || busy) return;
    setBusy(true);
    const stamp = status === 'open' ? { opened_at: new Date().toISOString() } : { closed_at: new Date().toISOString() };
    const { error } = await supabase.from('support_threads').update({ status, ...stamp }).eq('id', threadId);
    setBusy(false);
    if (error) { void tell(`Could not update this enquiry: ${error.message}`); return; }
    setLocalStatus(status);
    broadcast('status', { status });
    onChanged();
  };

  // Every send is written to the outbox first (admin/web/chatOutbox): kept on
  // this phone until stored, and sent by the app itself once the connection
  // is back if it fails for want of one — even with this chat closed.
  const box = (id: string, extra: Partial<OutboxEntry>, file?: PhoneFile | null) => {
    if (!threadId) return;
    queueSend({
      id, key: `admin:t:${threadId}`, kind: isWhatsApp ? 'wa' : 'web', tenantId, threadId, adminLabel, body: '',
      ...extra,
      display: { sender_type: 'admin', sender_id: null, sender_role: null, sender_name: adminLabel, created_at: new Date().toISOString(), ...(extra.display ?? {}) },
    }, file);
  };
  const sendText = async (text: string, replyToId?: string | null, retryId?: string) => {
    if (!threadId) return;
    if (isWhatsApp) {
      const tempId = retryId ?? uuid();
      setMessages(prev => [...prev, {
        id: tempId, sender_type: 'admin', sender_id: null, sender_role: null,
        sender_name: adminLabel, body: text, image_url: null,
        created_at: new Date().toISOString(), pending: true, reply_to_id: replyToId ?? null,
      }]);
      box(tempId, { body: text, replyToId: replyToId ?? null });
      const deliver = async () => {
        const { data, error } = await waSend({
          thread_id: threadId, body: text, admin_label: adminLabel, client_id: tempId,
          ...(replyToId ? { reply_to_id: replyToId } : {}),
        });
        const err = await fnErrorText(error, data);
        if (err) {
          sendFailed(tempId, err);
          setMessages(prev => prev.map(x =>
            x.id === tempId ? { ...x, pending: false, failed: sendFailReason(err) } : x));
          return;
        }
        const msg = (data as any)?.message;
        sendDone(tempId, msg);
        if (msg) {
          seenRef.current.add(String(msg.id));
          setMessages(prev => settleSent(prev, tempId, msg));
        } else {
          setMessages(prev => prev.filter(x => x.id !== tempId));
        }
        onChanged();
      };
      const next = sendQueueRef.current.then(deliver, deliver);
      sendQueueRef.current = next;
      void next.catch(() => {});
      return;
    }
    const id = retryId ?? uuid();
    const msg = {
      id, sender_type: 'admin', sender_id: null, sender_role: null,
      sender_name: adminLabel, body: text, image_url: null, created_at: new Date().toISOString(),
      reply_to_id: replyToId ?? null,
    };
    seenRef.current.add(id);
    setMessages(prev => [...prev, { ...msg, pending: true }]);
    broadcast('message', msg);
    await saveWebText(msg);
  };
  const saveWebText = async (msg: { id: string; body: string; reply_to_id?: string | null }) => {
    if (!threadId) return;
    const { id } = msg;
    box(id, { body: msg.body, replyToId: msg.reply_to_id ?? null });
    const { data: inserted, error } = await inOrder(`send:${threadId}`, async () => await supabase.from('chat_messages').insert({
      id, tenant_id: tenantId, thread_id: threadId, appointment_id: null,
      sender_type: 'admin', sender_name: adminLabel, body: msg.body,
      ...(msg.reply_to_id ? { reply_to_id: msg.reply_to_id } : {}),
    }).select('id, sender_type, sender_id, sender_role, sender_name, body, image_url, created_at, reply_to_id').single());
    if (error?.code === '23505') {
      sendDone(id);
      setMessages(prev => prev.map(x => (x.id === id ? { ...x, pending: false, failed: null } : x)));
      return;
    }
    if (error || !inserted) {
      sendFailed(id, error ?? 'unknown error');
      setMessages(prev => prev.map(x => (x.id === id ? { ...x, pending: false, failed: sendFailReason(error ?? 'unknown error') } : x)));
      broadcast('message', { id, retract: true });
      return;
    }
    sendDone(id, inserted);
    setMessages(prev => upsertChatMessage(prev, inserted as any));
    void supabase.from('support_threads').update({ last_message_at: (inserted as any).created_at }).eq('id', threadId);
    void supabase.functions.invoke('push-send', {
      body: { tenantId, threadId, title: `New message from ${adminLabel}`, preview: msg.body },
    }).catch(() => {});
    onChanged();
  };
  const retry = (m: any) => {
    const drop = () => setMessages(prev => prev.filter(x => x.id !== m.id));
    const u = failedUrls.current.get(String(m.id));
    const sameId = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(m.id)) ? String(m.id) : undefined;
    if (u) { failedUrls.current.delete(String(m.id)); drop(); sendPhotoUrl(u, sameId); return; }
    const f = failedFiles.current.get(String(m.id));
    if (f) {
      failedFiles.current.delete(String(m.id)); drop();
      void (isWhatsApp ? sendWhatsAppFile(f.file, f.replyToId, sameId) : sendImage(f.file, f.replyToId, sameId));
      return;
    }
    if (!m.body) { drop(); return; }
    if (isWhatsApp) { drop(); void sendText(m.body, m.reply_to_id ?? null, sameId); return; }
    const again = { ...m, failed: null, pending: true, created_at: new Date().toISOString() };
    setMessages(prev => [...prev.filter(x => x.id !== m.id), again]);
    broadcast('message', { ...again, failed: undefined, pending: undefined });
    void saveWebText(again);
  };

  const sendWhatsAppFile = async (file: PhoneFile, replyToId?: string | null, retryId?: string) => {
    if (!threadId) return;
    const isImage = (file.type || '').startsWith('image/');
    const isAudio = (file.type || '').startsWith('audio/');
    const tempId = retryId ?? uuid();
    const label = isImage ? '📷 Photo' : isAudio ? '🎤 Voice message' : (file.name || '📎 Attachment');
    const preview = isImage ? file.uri : null;
    setMessages(prev => [...prev, {
      id: tempId, sender_type: 'admin', sender_id: null, sender_role: null,
      sender_name: adminLabel, body: isImage ? '' : label, image_url: preview,
      ...(isAudio ? { file_url: file.uri, file_name: file.name, file_mime: file.type } : {}),
      created_at: new Date().toISOString(), pending: true, sendingMedia: true,
      ...(replyToId ? { reply_to_id: replyToId } : {}),
    }]);
    box(tempId, { replyToId: replyToId ?? null, display: { body: isImage ? '' : label } }, file);
    const rand = uuid().slice(0, 8);
    const safe = (file.name || 'file').replace(/[^\w.\-]+/g, '_').slice(-80);
    const path = `${tenantId}/${threadId}/chat/${Date.now()}-${rand}-${safe}`;
    const uploaded = upload(path, file);
    void uploaded.catch(() => {});
    const deliver = async () => {
      try {
        const publicUrl = await uploaded;
        const { data, error } = await waSend({
          thread_id: threadId, body: '', admin_label: adminLabel, client_id: tempId,
          media_url: publicUrl, media_mime: file.type || 'application/octet-stream',
          media_name: file.name || safe,
          ...(replyToId ? { reply_to_id: replyToId } : {}),
        });
        const err = await fnErrorText(error, data);
        if (err) throw new Error(String(err));
        const msg = (data as any)?.message;
        if (!msg) throw new Error('sent, but nothing came back');
        sendDone(tempId, msg);
        seenRef.current.add(String(msg.id));
        rememberPreview(msg.image_url, preview);
        setMessages(prev => settleSent(prev, tempId, msg));
        onChanged();
      } catch (e: any) {
        sendFailed(tempId, e);
        failedFiles.current.set(tempId, { file, replyToId: replyToId ?? null });
        setMessages(prev => prev.map(x =>
          x.id === tempId ? { ...x, pending: false, failed: sendFailReason(e) } : x));
      }
    };
    const next = sendQueueRef.current.then(deliver, deliver);
    sendQueueRef.current = next;
    void next.catch(() => {});
  };

  const sendPhotoUrl = (url: string, retryId?: string) => {
    if (!threadId) return;
    const tid = threadId;
    if (isWhatsApp) {
      const tempId = retryId ?? uuid();
      setMessages(prev => [...prev, {
        id: tempId, sender_type: 'admin', sender_id: null, sender_role: null,
        sender_name: adminLabel, body: '', image_url: url,
        created_at: new Date().toISOString(), pending: true, sendingMedia: true,
      }]);
      box(tempId, { photoUrl: url });
      const deliver = async () => {
        try {
          const { data, error } = await waSend({
            thread_id: tid, body: '', admin_label: adminLabel, client_id: tempId,
            media_url: url, media_mime: 'image/jpeg', media_name: url.split('/').pop()?.split('?')[0] || 'photo.jpg',
          });
          const err = await fnErrorText(error, data);
          if (err) throw new Error(String(err));
          const msg = (data as any)?.message;
          if (!msg) throw new Error('sent, but nothing came back');
          sendDone(tempId, msg);
          seenRef.current.add(String(msg.id));
          setMessages(prev => settleSent(prev, tempId, msg));
          onChanged();
        } catch (e: any) {
          sendFailed(tempId, e);
          failedUrls.current.set(tempId, url);
          setMessages(prev => prev.map(x =>
            x.id === tempId ? { ...x, pending: false, failed: sendFailReason(e) } : x));
        }
      };
      const next = sendQueueRef.current.then(deliver, deliver);
      sendQueueRef.current = next;
      void next.catch(() => {});
      return;
    }
    const id = retryId ?? uuid();
    const msg = {
      id, sender_type: 'admin', sender_id: null, sender_role: null,
      sender_name: adminLabel, body: '', image_url: url, created_at: new Date().toISOString(), reply_to_id: null,
    };
    seenRef.current.add(id);
    setMessages(prev => [...prev, { ...msg, pending: true }]);
    box(id, { photoUrl: url });
    broadcast('message', msg);
    void (async () => {
      const { data: inserted, error } = await inOrder(`send:${tid}`, async () => await supabase.from('chat_messages').insert({
        id, tenant_id: tenantId, thread_id: tid, appointment_id: null,
        sender_type: 'admin', sender_name: adminLabel, body: '', image_url: url,
      }).select('id, sender_type, sender_id, sender_role, sender_name, body, image_url, file_url, file_name, file_mime, created_at, reply_to_id').single());
      if (error && error.code !== '23505') {
        sendFailed(id, error);
        failedUrls.current.set(id, url);
        setMessages(prev => prev.map(x => (x.id === id ? { ...x, pending: false, failed: sendFailReason(error) } : x)));
        broadcast('message', { id, retract: true });
        return;
      }
      sendDone(id, inserted);
      setMessages(prev => inserted ? upsertChatMessage(prev, inserted as any)
        : prev.map(x => (x.id === id ? { ...x, pending: false } : x)));
      void supabase.from('support_threads').update({ last_message_at: (inserted as any)?.created_at ?? msg.created_at }).eq('id', tid);
      void supabase.functions.invoke('push-send', {
        body: { tenantId, threadId: tid, title: `New message from ${adminLabel}`, preview: '📷 Photo' },
      }).catch(() => {});
      onChanged();
    })();
  };

  const sendImage = async (file: PhoneFile, replyToId?: string | null, retryId?: string) => {
    if (!threadId) return;
    const tid = threadId;
    const isImage = (file.type || '').startsWith('image/');
    const isAudio = (file.type || '').startsWith('audio/');
    const fileLabel = isAudio ? '🎤 Voice message' : (file.name || '📎 Attachment');
    const id = retryId ?? uuid();
    const preview = isImage ? file.uri : null;
    seenRef.current.add(id);
    setMessages(prev => [...prev, {
      id, sender_type: 'admin', sender_id: null, sender_role: null, sender_name: adminLabel,
      body: isImage ? '' : fileLabel, image_url: preview, created_at: new Date().toISOString(),
      ...(isAudio ? { file_url: file.uri, file_name: file.name, file_mime: file.type } : {}),
      pending: true, ...(replyToId ? { reply_to_id: replyToId } : {}),
    }]);
    box(id, { replyToId: replyToId ?? null, display: { body: isImage ? '' : fileLabel } }, file);
    const rand = id.slice(0, 8);
    const safe = (file.name || 'file').replace(/[^\w.\-]+/g, '_').slice(-60);
    const path = `${tenantId}/${tid}/chat/${Date.now()}-${rand}${isImage ? '.jpg' : `-${safe}`}`;
    const uploaded = upload(path, { ...file, type: file.type || 'image/jpeg' });
    void uploaded.catch(() => {});
    try {
      const { data: inserted, error } = await inOrder(`send:${tid}`, async () => {
        const publicUrl = await uploaded;
        return await supabase.from('chat_messages').insert({
          id, tenant_id: tenantId, thread_id: tid, appointment_id: null,
          sender_type: 'admin', sender_name: adminLabel,
          body: isImage ? '' : fileLabel,
          ...(isImage
            ? { image_url: publicUrl }
            : { file_url: publicUrl, file_name: file.name || safe, file_mime: file.type || null }),
          ...(replyToId ? { reply_to_id: replyToId } : {}),
        }).select('id, sender_type, sender_id, sender_role, sender_name, body, image_url, file_url, file_name, file_mime, created_at, reply_to_id').single();
      });
      if (error?.code === '23505') {
        sendDone(id);
        setMessages(prev => prev.map(x => (x.id === id ? { ...x, pending: false, failed: null } : x)));
        return;
      }
      if (error || !inserted) throw error ?? new Error('unknown error');
      sendDone(id, inserted);
      rememberPreview((inserted as any).image_url, preview);
      setMessages(prev => upsertChatMessage(prev, inserted as any));
      broadcast('message', inserted);
      void supabase.from('support_threads').update({ last_message_at: (inserted as any).created_at }).eq('id', tid);
      void supabase.functions.invoke('push-send', {
        body: { tenantId, threadId: tid, title: `New message from ${adminLabel}`, preview: isImage ? '📷 Photo' : fileLabel },
      }).catch(() => {});
      onChanged();
    } catch (e: any) {
      sendFailed(id, e);
      failedFiles.current.set(id, { file, replyToId: replyToId ?? null });
      setMessages(prev => prev.map(x => (x.id === id ? { ...x, pending: false, failed: sendFailReason(e) } : x)));
    }
  };
  const sendFile = (f: PhoneFile, replyToId: string | null) => (isWhatsApp ? sendWhatsAppFile(f, replyToId) : sendImage(f, replyToId));

  if (!thread) {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
        <Text style={{ fontSize: 14, color: '#9ca3af' }}>{loadingThread ? 'Loading…' : 'Enquiry not found.'}</Text>
      </View>
    );
  }
  const status = localStatus;
  const cust = thread.customers ?? {};
  const custName: string = cust.name
    || (isWhatsApp ? (staffByPhone[normPhone(thread.wa_phone)]?.name || custMap?.[normPhone(thread.wa_phone)]?.name) : '') || '';
  const bookPhone = isWhatsApp
    ? (String(thread.wa_phone ?? '').replace(/\D/g, '') || (cust.phone ? `${cust.phone_country_code ?? ''}${cust.phone}` : ''))
    : cust.phone ? `${cust.phone_country_code ?? ''}${cust.phone}` : '';

  const name = custName || (isWhatsApp ? (waIdent(thread) || 'WhatsApp') : 'Customer');
  const phone = isWhatsApp ? waIdent(thread) : cust.phone ? `${cust.phone_country_code ?? ''} ${cust.phone}`.trim() : '';
  const sub = isWhatsApp
    ? `${phone ? `${phone} · ` : ''}${waWindowOpen ? `reply window ${waHoursLeft}h left` : 'reply window closed'}`
    : `${phone ? `${phone} · ` : ''}Website enquiry${status === 'pending' ? ' · waiting for you' : status === 'closed' ? ' · ended' : ''}`;
  const btn = (label: string, onPress: () => void, primary = false) => (
    <Pressable onPress={onPress} disabled={busy}
      style={[s.btn, { backgroundColor: primary ? cw.accent : cw.chip, opacity: busy ? 0.6 : 1 }]}>
      <Text style={{ fontSize: 12.5, fontWeight: '600', color: primary ? '#fff' : cw.chipText }}>{label}</Text>
    </Pressable>
  );
  const c = bookingInfo?.crew;
  const crewBits: Array<[string, string[]]> = c ? [['Team', c.team], ['Send', c.send], ['Pickup', c.pickup], ['Driver', c.driver]] : [];
  const conv = wsConv ?? { id: String(threadId), name, channel: (isWhatsApp ? 'whatsapp' : 'web') as WsConversation['channel'] };
  const canSend = isWhatsApp ? (status !== 'closed' && waWindowOpen) : status === 'open';

  const banner = (
    <>
      {!isWhatsApp && status === 'pending' && (
        <View style={[s.strip, { backgroundColor: cw.warn }]}>
          <Text style={{ fontSize: 12.5, color: cw.warnText }}>The customer is waiting. Open the chat to reply — they can't write until you do.</Text>
        </View>
      )}
      {bookingInfo?.bk && (
        <View style={[s.strip, { backgroundColor: '#fff', flexDirection: 'row', flexWrap: 'wrap', columnGap: 12, rowGap: 2, alignItems: 'center' }]}>
          <View style={s.bit}>
            <CalendarDays size={14} color={cw.accent} strokeWidth={2.2} />
            <Text style={{ fontSize: 12.5, fontWeight: '600', color: cw.text }}>{bookingInfo.bk.service_name ?? 'Booking'}</Text>
          </View>
          <Text style={s.bitText}>{fmtDateTime(bookingInfo.bk.booking_date, bookingInfo.bk.start_time, timeFormat)}</Text>
          {!!(bookingInfo.bk.address || bookingInfo.bk.unit_number) && (
            <View style={[s.bit, { flexShrink: 1, minWidth: 0 }]}>
              <MapPin size={14} color={cw.sub} strokeWidth={2} />
              <Text style={[s.bitText, { flexShrink: 1 }]} numberOfLines={1}>
                {[bookingInfo.bk.unit_number, bookingInfo.bk.address, bookingInfo.bk.postcode, bookingInfo.bk.city].filter(Boolean).join(', ')}
              </Text>
            </View>
          )}
          {crewBits.filter(([, v]) => v.length).map(([label, v]) => (
            <View key={label} style={s.bit}>
              {label === 'Team' ? <Users size={14} color={cw.sub} strokeWidth={2} /> : <Car size={14} color={cw.sub} strokeWidth={2} />}
              <Text style={s.bitLabel}>{label.toUpperCase()}</Text>
              <Text style={s.bitText}>{v.join(', ')}</Text>
            </View>
          ))}
        </View>
      )}
    </>
  );

  return (
    <>
    <AdminThread
      draftKey={threadId ? `admin:t:${threadId}` : null}
      fillText={fill}
      onCartLookup={isWhatsApp ? lookupCart : undefined}
      onSendDocument={(f, replyToId) => void sendFile(f, replyToId)}
      msgActions={m => m.sender_type !== 'admin' && (m.body?.trim() || pinInText(m.body))
        ? [{ label: 'Check coverage', onPress: () => setCovFor({ text: m.body ?? '', pin: pinInText(m.body) }) }]
        : []}
      bubbleExtra={m => {
        const p = m.sender_type !== 'admin' ? pinInText(m.body) : null;
        return p ? <CoverageBadge tenantId={tenantId} pin={p} onOpen={() => setCovFor({ text: m.body ?? '', pin: p })} /> : null;
      }}
      name={conv.name || name}
      member={conv.member}
      avatarNode={<WsAvatar c={conv} size={40} />}
      onOpenContact={() => { void openCust.open({ customerId: thread.customer_id, bookingId: thread.booking_id, phone: bookPhone || null }); }}
      subtitle={sub}
      subtitleWarn={isWhatsApp && !waWindowOpen}
      backUnread={backUnread}
      showBack={showBack}
      topInset={topInset}
      onBack={onBack}
      right={(
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <QuickBookButton tenantId={tenantId} phone={bookPhone}
            name={custName || (wsConv?.name && !/^[+\d\s()-]+$/.test(wsConv.name) && !wsConv.name.startsWith('@') ? wsConv.name : null)} />
          {!isWhatsApp && (
            status === 'pending' ? btn('Open chat', () => setStatus('open'), true)
              : status === 'open' ? btn('End chat', () => setStatus('closed'))
                : btn('Reopen', () => setStatus('open'))
          )}
        </View>
      )}
      banner={banner}
      messages={messages}
      loading={loading}
      canSend={canSend}
      closedNote={
        isWhatsApp
          ? (status === 'closed'
              ? 'This chat is closed.'
              : 'WhatsApp only allows a free reply for 24 hours after the customer’s last message. That window has closed — they need to message again, or send an approved template.')
          : status === 'pending' ? 'Open the chat to reply.' : 'This enquiry is closed.'}
      timeFormat={timeFormat}
      quickReplies={quickReplies}
      onSendPhotoUrl={url => sendPhotoUrl(url)}
      onLoadEarlier={hasEarlier ? loadEarlier : undefined}
      loadingEarlier={loadingEarlier}
      onSendText={(body, replyToId) => void sendText(body, replyToId)}
      onSendPhotos={(files, replyToId) => { for (const f of files) void sendFile(photoFile(f), replyToId); }}
      onSendVoice={(rec, replyToId) => void sendFile(voiceFile(rec), replyToId)}
      onRetry={retry}
      onError={msg => void tell(msg)}
      onEdit={isWhatsApp ? undefined : editMsg}
      onDelete={isWhatsApp ? undefined : deleteMsg}
      onPin={async (m, days) => {
        const msg = await pinChatMessage({ tenantId }, String(m.id), days);
        setMessages(prev => applyEditedMessage(prev, msg));
      }}
    />
    {covFor && (
      <CoverageCheckDialog tenantId={tenantId} text={covFor.text} pin={covFor.pin} quickReplies={quickReplies}
        onReply={text => setFill({ text, at: Date.now() })} onClose={() => setCovFor(null)} />
    )}
    {openCust.dialog}
    </>
  );
}

const s = StyleSheet.create({
  btn: { paddingHorizontal: 14, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  strip: { paddingHorizontal: 16, paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: cw.line },
  bit: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  bitText: { fontSize: 12.5, color: cw.sub },
  bitLabel: { fontSize: 10.5, fontWeight: '700', color: cw.sub, opacity: 0.7, letterSpacing: 0.4 },
});
