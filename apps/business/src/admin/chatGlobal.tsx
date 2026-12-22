// The admin's chat layer that runs on EVERY admin page, as the website's
// always-mounted AdminChatInbox does (components/AdminChatInbox.tsx, drawn
// only on the Chats page but mounted by SidebarLayout for the whole
// dashboard): the chimes, the unread dots (booking chats, enquiries /
// WhatsApp, the team chat), the 15 s enquiry sweep, the booking read-sync
// sweep, the -support and -appointments live topics, the team chat's live
// topic, the outbox's sender and the lists refreshed after it sends, and the
// office's drafts carried between devices (web lib/chatDrafts
// installDraftSync, started by SidebarLayout).
//
// The shell mounts <AdminChatGlobal /> ONCE for the whole admin. The Chats
// page (ChatsPage) runs none of this itself: it tells this layer what is on
// screen (setChatsView) and reads the team chat (useAdminTeamChat) and the
// booking pings (useBookingPings) from here, so nothing listens or chimes
// twice.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';

import { useAdmin } from './AdminData';
import { supabase } from './supabase';
import {
  applyServerReads, bookingChatUnread, markAdminChatRead, markAdminChatUnread, markSupportRead, markSupportUnread,
  pruneSupportUnread, seedSupportUnread, supportThreadUnread, syncBookingReads,
  useAdminChatUnread as useBookingUnreadIds, useSupportUnread,
} from './web/adminChatInbox';
import { upsertChatMessage } from './web/chatMerge';
import { installDraftSync } from './web/chatDrafts';
import { listText } from './web/chatPreview';
import { onOutbox } from './web/chatOutbox';
import { startAdminOutbox } from './web/chatOutboxSend';
import { chimeThen, playChatChime } from './web/chatSound';
import { chimeDueIn } from '@/lib/sounds';
import { useSettings } from './web/data';
import { subscribeBroadcast } from './web/liveChannel';
import { normaliseTeamThreads, teamThreadUnread, teamThreadsKey, useTeamChat, type TeamCaller, type TeamThreadsResponse } from './web/teamChat';
import { whatsappStatus } from './web/whatsappConnect';
import { SUPPORT_THREAD_COLS, threadCacheKey, toThreadCache, warmChatList, type ThreadCache } from './pages/chats/chatData';

// ── What the Chats page shows (web: the inbox's open / activeId / …) ────────
export type ChatsView = {
  /** The Chats page is on screen (web: the inbox panel open). */
  open: boolean;
  /** Booking chat open (appointment id). */
  activeId: string | null;
  /** Enquiry / WhatsApp thread open. */
  activeThreadId: string | null;
  /** Team chat open ('group', 'grp:<id>', 'office:<member id>'). */
  activeTeamKey: string | null;
};
let view: ChatsView = { open: false, activeId: null, activeThreadId: null, activeTeamKey: null };
const viewSubs = new Set<() => void>();
/** The Chats page says what is on screen; only changes are passed on. */
export function setChatsView(next: Partial<ChatsView>) {
  const v = { ...view, ...next };
  if (v.open === view.open && v.activeId === view.activeId && v.activeThreadId === view.activeThreadId && v.activeTeamKey === view.activeTeamKey) return;
  view = v;
  viewSubs.forEach(f => f());
}
const subView = (f: () => void) => { viewSubs.add(f); return () => { viewSubs.delete(f); }; };
const useChatsView = () => useSyncExternalStore(subView, () => view, () => view);
/** Is this conversation the one on screen? (booking id, thread id, team key) */
export function chatOnScreen(kind: 'booking' | 'thread' | 'team', id: string | null | undefined): boolean {
  if (!id || !view.open || AppState.currentState !== 'active') return false;
  return kind === 'booking' ? view.activeId === id : kind === 'thread' ? view.activeThreadId === id : view.activeTeamKey === id;
}

// ── The team chat, owned here, read by the Chats page ──────────────────────
export type AdminTeamChat = ReturnType<typeof useTeamChat>;
let teamNow: AdminTeamChat | null = null;
const teamSubs = new Set<() => void>();
const subTeam = (f: () => void) => { teamSubs.add(f); return () => { teamSubs.delete(f); }; };
/** The admin's team chat (web: the inbox's useTeamChat) — null until the
 *  shell's AdminChatGlobal is mounted. */
export function useAdminTeamChat(): AdminTeamChat | null {
  return useSyncExternalStore(subTeam, () => teamNow, () => teamNow);
}

// ── Booking chats announced live (web: the inbox's `pinged`) ───────────────
export type BookingPing = { text: string; at: string; from: string; name: string };
let pinged: Record<string, BookingPing> = {};
const pingSubs = new Set<() => void>();
const subPing = (f: () => void) => { pingSubs.add(f); return () => { pingSubs.delete(f); }; };
/** The latest line of each booking chat as announced on the -appointments
 *  topic, newer than the conversation list's last read. */
export function useBookingPings(): Record<string, BookingPing> {
  return useSyncExternalStore(subPing, () => pinged, () => pinged);
}

// ── Queries shared with the Chats page (one fetch serves both) ─────────────
/** The WhatsApp number linked (web: the same key the WhatsApp settings card uses). */
export const waAccountQuery = (tenantId: string) => ({
  queryKey: ['whatsapp-account', tenantId],
  queryFn: () => whatsappStatus(tenantId),
  enabled: !!tenantId,
  staleTime: 30_000,
  refetchOnWindowFocus: true,
  retry: false,
});
/** Enquiry and WhatsApp threads, newest first (web: the inbox's support-threads). */
export const supportThreadsQuery = (tenantId: string) => ({
  queryKey: ['support-threads', tenantId],
  queryFn: async () => {
    const { data, error } = await supabase.from('support_threads')
      .select(SUPPORT_THREAD_COLS)
      .eq('tenant_id', tenantId)
      .order('last_message_at', { ascending: false, nullsFirst: false })
      .order('created_at', { ascending: false }).order('id', { ascending: false }).limit(200);
    if (error) throw error;
    return (data ?? []) as any[];
  },
  enabled: !!tenantId,
});

// ── Unread counts (web SidebarLayout: the menu dot and the chat button's) ──
/** The same unread the web's menu dot and chat button dot use: booking chats
 *  (useAdminChatUnread), enquiries / WhatsApp (useSupportUnread) and the team
 *  chat (team threads unread, read from the cache AdminChatGlobal's
 *  useTeamChat fills — this never fetches by itself). `total` > 0 ⇔ the web
 *  shows the dot. */
export function useAdminChatUnread(): { total: number; booking: number; enquiry: number; team: number } {
  const { tenantId } = useAdmin();
  const booking = useBookingUnreadIds().length;
  const enquiry = useSupportUnread().length;
  const { data: teamThreads } = useQuery<TeamThreadsResponse>({
    queryKey: teamThreadsKey({ side: 'admin', tenantId, adminLabel: 'Office' }),
    enabled: false,
    select: d => normaliseTeamThreads(d) as TeamThreadsResponse,
  });
  const team = teamThreads ? teamThreads.threads.filter(t => teamThreadUnread(teamThreads.me, t, teamThreads.reads[t.thread_key])).length : 0;
  return useMemo(() => ({ total: booking + enquiry + team, booking, enquiry, team }), [booking, enquiry, team]);
}

/** Mounted ONCE by the admin shell: every chat chime, dot and live channel of
 *  the admin, on every page. Draws nothing. */
export function AdminChatGlobal() {
  const { tenantId } = useAdmin();
  const qc = useQueryClient();
  const { data: settings } = useSettings(tenantId);
  const chatsView = useChatsView();
  // The app in the background counts as not reading (web: the tab hidden).
  const [appActive, setAppActive] = useState(() => AppState.currentState === 'active');
  useEffect(() => {
    const sub = AppState.addEventListener('change', st => setAppActive(st === 'active'));
    return () => sub.remove();
  }, []);
  const open = chatsView.open && appActive;
  const chatEnabled = (settings as any)?.chat_enabled === true;

  // A thread only counts as "being read" while the Chats page is on screen
  // and showing it.
  const openRef = useRef(open);
  openRef.current = open;
  const activeThreadRef = useRef<string | null>(chatsView.activeThreadId);
  activeThreadRef.current = chatsView.activeThreadId;
  const activeIdRef = useRef<string | null>(chatsView.activeId);
  activeIdRef.current = chatsView.activeId;
  const isReading = (id: string) => openRef.current && !!id && id === activeThreadRef.current;
  /** Enquiry message ids already announced here, so the two copies of one
   *  message can't chime twice. */
  const heardRef = useRef<Set<string>>(new Set());
  const polledOnceRef = useRef(false);
  /** Ring once for a message id not seen before (unless its thread is the one
   *  being read). Shared by the realtime handler and the poll. */
  const chimeForId = (threadId: string, msgId: string, senderType?: string): boolean => {
    if (!msgId || heardRef.current.has(msgId)) return false;
    heardRef.current.add(msgId);
    if (senderType === 'admin') return false;
    playChatChime('admin', msgId, isReading(threadId));
    return true;
  };

  // The chat list's details, loaded soon after the admin starts and kept fresh
  // while the Chats page is not on screen (it polls its own while open), so
  // the list is already there when it opens (pages/chats/chatData warmChatList).
  useEffect(() => {
    if (!tenantId || !appActive || open || settings == null) return;
    let stop = false;
    const run = () => { if (!stop) void warmChatList(qc, tenantId, chatEnabled); };
    const first = setTimeout(run, 1200);
    const every = setInterval(run, 60_000);
    return () => { stop = true; clearTimeout(first); clearInterval(every); };
  }, [tenantId, appActive, open, chatEnabled, settings == null, qc]);

  const { data: waAccount, isSuccess: waKnown } = useQuery(waAccountQuery(tenantId));
  const waConnected = !waKnown || !!waAccount;
  const { data: allThreads = [], isSuccess: threadsLoaded } = useQuery({
    ...supportThreadsQuery(tenantId),
    refetchInterval: open ? 10_000 : false,
  });
  const threads = useMemo(
    () => (waConnected ? allThreads : allThreads.filter(t => t.channel !== 'whatsapp')),
    [allThreads, waConnected],
  );
  // Dots only for threads that are on the list (web: visibleThreadIdsRef).
  const visibleThreadIdsRef = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (!threadsLoaded) return;
    const ids = new Set<string>(threads.map(t => String(t.id)));
    visibleThreadIdsRef.current = ids;
    pruneSupportUnread(ids);
  }, [threads, threadsLoaded]);
  const refetchThreads = () => qc.invalidateQueries({ queryKey: ['support-threads', tenantId] });
  const refetchPreviews = () => qc.invalidateQueries({ queryKey: ['support-previews', tenantId] });

  // Safety net for enquiry / WhatsApp chimes and dots (every 15 s).
  useEffect(() => {
    if (!tenantId) return;
    let stop = false;
    const sweep = async () => {
      const since = Date.now();
      const { data } = await supabase.from('chat_messages')
        .select('id, thread_id, created_at, received_at, sender_type')
        .eq('tenant_id', tenantId).not('thread_id', 'is', null).eq('sender_type', 'customer')
        .order('created_at', { ascending: false }).limit(60);
      if (stop || !data?.length) return;
      const arrived = (m: any) => Math.max(Date.parse(String(m.created_at)) || 0, Date.parse(String(m.received_at ?? '')) || 0);
      const latestByThread = new Map<string, { id: string; ms: number }>();
      for (const m of data as any[]) {
        const tid = String(m.thread_id);
        const cur = latestByThread.get(tid);
        if (!cur || arrived(m) > cur.ms) latestByThread.set(tid, { id: String(m.id), ms: arrived(m) });
      }
      const { data: reads } = await supabase.from('support_threads')
        .select('id, admin_read_at').in('id', [...latestByThread.keys()]);
      if (stop) return;
      if (reads) applyServerReads(reads as any[], new Map([...latestByThread].map(([t, v]) => [t, v.ms])), since);
      const visible = visibleThreadIdsRef.current;
      const unread = [...latestByThread.entries()]
        .filter(([tid, v]) => !isReading(tid) && supportThreadUnread(tid, v.ms) && (!visible || visible.has(tid)));
      seedSupportUnread(unread.map(([threadId, v]) => ({ threadId, latestMs: v.ms })));
      if (!polledOnceRef.current) {
        polledOnceRef.current = true;
        for (const [, v] of latestByThread) heardRef.current.add(v.id);
        return;
      }
      let rang = false;
      for (const [tid, v] of latestByThread) {
        if (heardRef.current.has(v.id)) continue;
        if (chimeForId(tid, v.id) && !rang) rang = true;
      }
    };
    void sweep();
    const id = setInterval(sweep, 15_000);
    return () => { stop = true; clearInterval(id); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tenantId]);

  // Enquiries and WhatsApp, live (web: tenant-*-support).
  const onListRef = useRef<Record<string, (p: any) => void>>({});
  useEffect(() => {
    onListRef.current = {
      request: (payload: any) => {
        void refetchThreads(); void refetchPreviews();
        const tid = String(payload?.threadId ?? '');
        chimeForId(tid, String(payload?.message?.id ?? tid), payload?.message?.sender_type);
        markSupportUnread(tid);
      },
      thread: (payload: any) => {
        const row = payload?.message ?? payload;
        const id = String(payload?.threadId ?? row?.id ?? '');
        if (!id || !row) return;
        qc.setQueryData(['support-threads', tenantId], (old: any[] | undefined) =>
          (old ?? []).map(t => (t.id === id ? { ...t, ...row } : t)));
        void refetchThreads();
      },
      message: (payload: any) => {
        const id = String(payload?.threadId ?? '');
        const msg = payload?.message;
        const msgId = String(msg?.id ?? '');
        // A new message from the customer: the chime first, the list line and
        // its unread mark when the chime is heard.
        if (msg && !msg.retract && msg.sender_type !== 'admin' && msgId && !heardRef.current.has(msgId)) {
          chimeForId(id, msgId, msg.sender_type);
          const w = chimeDueIn();
          if (w > 0) { setTimeout(() => onListRef.current.message(payload), w); return; }
        }
        if (id && msg?.created_at && !msg.retract) {
          qc.setQueryData(['support-previews', tenantId], (old: any) => ({
            ...(old ?? {}),
            [id]: { text: listText(msg), at: msg.created_at, from: msg.sender_type },
          }));
        }
        if (id && msg?.id) {
          qc.setQueryData<ThreadCache>(threadCacheKey(tenantId, id), old => {
            if (!old) return old;
            if (msg.retract) return { ...old, messages: old.messages.filter((m: any) => m.id !== msg.id) };
            return toThreadCache(upsertChatMessage(old.messages, msg), old.oldest, old.hasEarlier);
          });
        }
        void refetchThreads(); void refetchPreviews();
        if (msg?.retract) return;
        if (isReading(id)) {
          if (msgId) heardRef.current.add(msgId);
          markSupportRead(id);
          return;
        }
        chimeForId(id, msgId, msg?.sender_type);
        if (msg?.sender_type === 'admin') {
          if (msg?.created_at) markSupportRead(id, Date.parse(String(msg.created_at)), { local: true });
        } else markSupportUnread(id);
      },
    };
  });
  useEffect(() => {
    if (!tenantId) return;
    return subscribeBroadcast(`tenant-${tenantId}-support`, {
      request: p => onListRef.current.request?.(p),
      message: p => onListRef.current.message?.(p),
      thread: p => onListRef.current.thread?.(p),
    });
  }, [tenantId]);

  // Booking chats, live (web: tenant-*-appointments, on every page). The
  // app's Appointments page does not chime on this topic (its realtime only
  // refreshes lists), so this one listens there too. The line it carries is
  // kept for the Chats list (web: `pinged`).
  useEffect(() => {
    if (!tenantId) return;
    pinged = {};
    pingSubs.forEach(f => f());
    return subscribeBroadcast(`tenant-${tenantId}-appointments`, {
      chat_message: (p: any) => {
        const id = p?.appointmentId ? String(p.appointmentId) : '';
        // Someone else's message: its chime first, and the list line when the
        // chime is heard (chimeThen), so the two come together.
        const theirs = !!p?.sender_type && p.sender_type !== 'admin';
        if (theirs) chimeThen('admin', String(p.id), chatOnScreen('booking', id || null), () => {});
        const later = (f: () => void) => { const w = theirs ? chimeDueIn() : 0; if (w > 0) setTimeout(f, w); else f(); };
        later(() => {
        if (id && p?.preview && p?.created_at) {
          const at = String(p.created_at);
          const cur = pinged[id];
          if (!cur || (Date.parse(cur.at) || 0) <= (Date.parse(at) || 0)) {
            pinged = { ...pinged, [id]: { text: String(p.preview.text ?? ''), at, from: String(p.sender_type ?? ''), name: String(p.preview.name ?? '') } };
            pingSubs.forEach(f => f());
          }
        }
        if (theirs && p.appointmentId) markAdminChatUnread(p.appointmentId);
        qc.invalidateQueries({ queryKey: ['admin-inbox-convos', tenantId] });
        });
      },
      changed: () => {
        qc.invalidateQueries({ queryKey: ['admin-inbox-crew', tenantId] });
        qc.invalidateQueries({ queryKey: ['assignments'] });
      },
    });
  }, [tenantId, qc]);

  // Booking-chat read sync. Every 15 s (Chats page open or not, so the menu
  // dot is right): the newest messages per booking against the shared read
  // times in admin_chat_reads. The chat on screen counts as read.
  useEffect(() => {
    if (!tenantId || !chatEnabled) return;
    let stop = false;
    const sweep = async () => {
      const since = Date.now();
      const { data } = await supabase.from('chat_messages')
        .select('appointment_id, created_at, sender_type')
        .eq('tenant_id', tenantId).not('appointment_id', 'is', null)
        .order('created_at', { ascending: false }).limit(300);
      if (stop || !data) return;
      const latest = new Map<string, number>(), officeAt = new Map<string, number>();
      for (const m of data as any[]) {
        const id = String(m.appointment_id), ms = Date.parse(String(m.created_at)) || 0;
        const into = m.sender_type === 'admin' ? officeAt : latest;
        if (ms > (into.get(id) ?? 0)) into.set(id, ms);
      }
      const reading = openRef.current && AppState.currentState === 'active' ? activeIdRef.current : null;
      if (reading && bookingChatUnread(reading, latest.get(reading) ?? 0)) markAdminChatRead(reading, latest.get(reading));
      const ids = [...new Set([...latest.keys(), ...officeAt.keys()])];
      const { data: reads, error } = ids.length
        ? await supabase.from('admin_chat_reads').select('appointment_id, read_at').in('appointment_id', ids)
        : { data: [] as any[], error: null };
      if (stop) return;
      syncBookingReads((reads ?? []) as any[], latest, officeAt, since, !error);
    };
    void sweep();
    const id = setInterval(sweep, 15_000);
    return () => { stop = true; clearInterval(id); };
  }, [tenantId, chatEnabled]);

  // The team chat: its list, live topic and chime (web: the inbox's useTeamChat).
  const teamOn = (settings as any)?.team_driver_enabled === true;
  const teamCaller = useMemo<TeamCaller>(() => ({ side: 'admin', tenantId, adminLabel: 'Office' }), [tenantId]);
  const team = useTeamChat(teamCaller, {
    enabled: teamOn,
    openKey: open ? chatsView.activeTeamKey : null,
    chimeSide: 'admin',
  });
  useEffect(() => {
    teamNow = team;
    teamSubs.forEach(f => f());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [team.data, team.loading, team.disabled, team.byKey, team.unread, team.anyUnread, team.markRead, team.exists, team.refetch, team.savePins]);
  useEffect(() => () => { teamNow = null; teamSubs.forEach(f => f()); }, []);

  // The outbox's sender, and the chat lists refreshed once a burst it sent
  // has gone (web main.tsx: the server doesn't announce our own message back).
  useEffect(() => {
    startAdminOutbox();
    let t: ReturnType<typeof setTimeout> | undefined;
    const off = onOutbox(ev => {
      if (ev.type !== 'sent' || !ev.byOutbox) return;
      clearTimeout(t);
      t = setTimeout(() => {
        void qc.invalidateQueries({ queryKey: ['support-threads', tenantId] });
        void qc.invalidateQueries({ queryKey: ['support-previews', tenantId] });
        void qc.invalidateQueries({ queryKey: ['admin-inbox-convos', tenantId] });
        void qc.invalidateQueries({ queryKey: ['team-chat-threads'] });
      }, 600);
    });
    return () => { clearTimeout(t); off(); };
  }, [qc, tenantId]);

  // The office's drafts follow this user between their devices.
  useEffect(() => (tenantId ? installDraftSync() : undefined), [tenantId]);

  return null;
}
