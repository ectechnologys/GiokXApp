// Chats — the web's full-page Chats screen (components/AdminChatInbox.tsx,
// variant "page"): booking chats, WhatsApp chats, website enquiries and the
// internal team chat in one list, newest first, with pins, Mark as unread,
// search (including the server-side search), filters, groups and every
// conversation's live updates, chimes and read sync. The same queries, live
// topics, sweeps and shared settings (chat_pinned, chat_marked_unread) as the
// web, so the phone and the website agree on what is read, pinned and open.
//
// The chimes, dots, sweeps, live topics, the team chat's topic and the outbox
// run on every admin page in AdminChatGlobal (admin/chatGlobal, mounted once
// by the shell, as the web's always-mounted inbox); this page tells it what
// is on screen and reads the shared state from it.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { DarkChat, useAdminTheme } from '../theme/dark';
import { Plus, Settings2, Trash2, UsersRound } from 'lucide-react-native';
import { memo, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Pressable, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { cw } from '@/components/chatUi';
import { useAdmin } from '../AdminData';
import { ask, tell } from '../dialogs';
import { usePageActive } from '../pageActive';
import { useMenu } from '../Shell';
import { supabase } from '../supabase';
import {
  chatCloseTiming, computeChatOpen, markAdminChatRead, markSupportRead, useAdminChatUnread, useSupportUnread,
  type ChatMode, type CloseMode,
} from '../web/adminChatInbox';
import { setChatsView, supportThreadsQuery, useAdminTeamChat, useBookingPings, waAccountQuery, type AdminTeamChat } from '../chatGlobal';
import { useAssignments } from '../web/assignments';
import { listText } from '../web/chatPreview';
import { useSettings, useUpdateSettings } from '../web/data';
import {
  TEAM_GROUP_KEY, deleteTeamGroup, fetchTeamMsgs, groupKey, officeKey, saveTeamGroup, saveTeamGroupMembers, teamMentionables, teamMsgsKey,
  type TeamCaller, type TeamGroup,
} from '../web/teamChat';
import { readSavedTeam } from '../web/teamSaved';
import { AdminGroupEditor } from './chats/AdminGroupEditor';
import { BookingChat, fetchAdminChat } from './chats/BookingChat';
import {
  SUPPORT_THREAD_COLS, THREAD_CACHE_MAX, dayMonth, durationMinOf, fmtDateTime, normPhone, prettyPhone, threadCacheKey, toThreadCache, type ThreadCache,
  inboxSeedKey, loadInboxBookings, loadInboxConvos, loadOlderConvos, loadOlderThreads, loadSupportPreviews, type InboxBookingSeed, type InboxConvos, type ThreadPreviews,
  useCustByPhone, useStaffByPhone, waIdent,
} from './chats/chatData';
import { SupportThread } from './chats/SupportThread';
import { samePropsIgnoringFns, useStableSet } from './chats/stable';
import { TeamThread } from './chats/TeamThread';
import { localStore } from '../web/settingsLocalStore';
import { ChatWorkspace, useWideChats, type WsConversation } from './chats/Workspace';

const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const VISIBLE_STATUS = new Set(['arrived', 'in_progress', 'done']);
const rolesForMode = (mode: string) => mode === 'driver' ? ['driver'] : mode === 'team' ? ['cleaner'] : ['cleaner', 'driver'];

/** Empty answers that stay the same object, so nothing below redraws for them. */
const NO_THREADS: any[] = [];
const NO_PREVIEWS: Record<string, { text: string; at: string; from: string; st?: string | null }> = {};
const NO_IDS: string[] = [];

// The open chat is drawn again only when what it is given changes — not each
// time one of the list's queries comes back. (Their onBack / onChanged only
// call state setters and refetches, which never change.)
const BookingChatPane = memo(BookingChat, samePropsIgnoringFns as any);
const SupportThreadPane = memo(SupportThread, samePropsIgnoringFns as any);

/** The team chat before the shell's AdminChatGlobal has published it. */
const NO_TEAM = {
  data: undefined, loading: false, disabled: false, byKey: new Map(), unread: () => false, anyUnread: false,
  markRead: () => {}, exists: () => true, refetch: async () => ({}) as any, savePins: () => {},
} as unknown as AdminTeamChat;

/** `openChat`: the web's ?chat= value from a notification — `b:<booking id>`,
 *  `t:<WhatsApp / enquiry thread id>`, `g:<team thread key>`, or a bare
 *  booking id. Opened each time a new value is passed, and again whenever
 *  `openChatNonce` changes (the shell bumps it on every notification tap, so
 *  the same chat re-opens). */
function ChatsPageInner({ openChat: initialChatId, openChatNonce }: { openChat?: string; openChatNonce?: number } = {}) {
  const { tenantId } = useAdmin();
  const menu = useMenu();
  // The dashboard's dark mode — the Chats screen follows it and can flip it (web onToggleDark).
  const { dark, setDark } = useAdminTheme();
  const insets = useSafeAreaInsets();
  const wide = useWideChats();
  const qc = useQueryClient();
  const { data: settings } = useSettings(tenantId);
  const saveSettings = useUpdateSettings();
  const unreadIds = useAdminChatUnread();
  // The page is open whenever it is on screen (web: the panel open); the
  // shared layer counts the app in the background as not reading. A page
  // kept built but hidden behind another one is not on screen.
  const open = usePageActive();
  useEffect(() => { setChatsView({ open }); }, [open]);
  useEffect(() => () => setChatsView({ open: false, activeId: null, activeThreadId: null, activeTeamKey: null }), []);
  const asgStart = isoDay(Date.now() - 2 * 86_400_000);
  const asgEnd = isoDay(Date.now() + 2 * 86_400_000);
  const { data: assignMap } = useAssignments(tenantId, asgStart, asgEnd);

  const chatEnabled = (settings as any)?.chat_enabled === true;
  const openBeforeMin = Number((settings as any)?.chat_open_before_min) || 0;
  const closeMode = (['on_complete', 'after_end_3h', 'end_of_day'].includes((settings as any)?.chat_close_mode) ? (settings as any).chat_close_mode : 'on_complete') as CloseMode;
  const timeBasedClose = closeMode === 'after_end_3h' || closeMode === 'end_of_day';
  const timeFormat = ((settings as any)?.time_format === '24h' ? '24h' : '12h') as '12h' | '24h';
  const [nowTick, setNowTick] = useState(() => Date.now());
  useEffect(() => {
    if (!(openBeforeMin > 0 || timeBasedClose) || !open) return;
    const id = setInterval(() => setNowTick(Date.now()), 5_000);
    return () => clearInterval(id);
  }, [openBeforeMin, timeBasedClose, open]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [activeThreadId, setActiveThreadId] = useState<string | null>(null);
  const [activeTeamKey, setActiveTeamKey] = useState<string | null>(null);
  const [groupEditor, setGroupEditor] = useState<TeamGroup | 'new' | null>(null);
  // What is on screen, for the shared layer's chimes and read marks.
  useEffect(() => { setChatsView({ activeId, activeThreadId, activeTeamKey }); }, [activeId, activeThreadId, activeTeamKey]);
  const { data: waAccount, isSuccess: waKnown } = useQuery(waAccountQuery(tenantId));
  const waConnected = !waKnown || !!waAccount;

  // The shared layer polls this list every 10 s while the page is on screen.
  const { data: baseThreads = NO_THREADS, isSuccess: threadsLoaded, refetch: refetchThreads } = useQuery(supportThreadsQuery(tenantId));
  const { data: basePreview = NO_PREVIEWS, isFetched: previewsFetched, refetch: refetchPreviews } = useQuery({
    queryKey: ['support-previews', tenantId],
    queryFn: () => loadSupportPreviews(tenantId, qc),
    gcTime: Infinity,
    enabled: !!tenantId && open,
    refetchInterval: open ? 10_000 : false,
  });
  // Older chats, a page at a time as the list is scrolled to the bottom
  // (Messenger-style): the first load holds only the newest 200 WhatsApp /
  // website chats and the booking chats of the newest 500 booking messages.
  const [older, setOlder] = useState<OlderState>(NO_OLDER);
  const olderBusy = useRef(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const allThreads = useMemo(() => {
    if (!older.threads.length) return baseThreads;
    const have = new Set(baseThreads.map((t: any) => String(t.id)));
    return [...baseThreads, ...older.threads.filter((t: any) => !have.has(String(t.id)))];
  }, [baseThreads, older.threads]);
  const threadPreview = useMemo(
    () => (Object.keys(older.previews).length ? { ...older.previews, ...basePreview } : basePreview),
    [basePreview, older.previews],
  );
  const threads = useMemo(
    () => (waConnected ? allThreads : allThreads.filter(t => t.channel !== 'whatsapp')),
    [allThreads, waConnected],
  );
  const activeMissing = !!activeThreadId && !threads.some(t => t.id === activeThreadId);
  const { data: activeOne, isFetched: activeOneFetched } = useQuery({
    queryKey: ['support-thread-one', tenantId, activeThreadId],
    queryFn: async () => {
      const { data, error } = await supabase.from('support_threads')
        .select(SUPPORT_THREAD_COLS).eq('tenant_id', tenantId).eq('id', activeThreadId!).maybeSingle();
      if (error) throw error;
      return (data ?? null) as any;
    },
    enabled: !!tenantId && activeMissing,
    staleTime: 30_000,
  });
  const activeThread = threads.find(t => t.id === activeThreadId) ?? (activeOne?.id === activeThreadId ? activeOne : undefined);
  const activeThreadPending = activeMissing && !activeOneFetched;
  const activeListedRef = useRef<string | null>(null);
  useEffect(() => {
    if (!activeThreadId) { activeListedRef.current = null; return; }
    if (threads.some(t => t.id === activeThreadId)) { activeListedRef.current = activeThreadId; return; }
    if (activeListedRef.current === activeThreadId) setActiveThreadId(null);
  }, [threads, activeThreadId]);
  const supportUnreadIds = useSupportUnread();
  const supportUnreadSet = useMemo(() => new Set(supportUnreadIds), [supportUnreadIds]);
  const [hidden] = useState<Set<string>>(new Set());

  const { data: baseConvos, isFetched: convoFetched } = useQuery({
    queryKey: ['admin-inbox-convos', tenantId],
    queryFn: () => loadInboxConvos(tenantId),
    gcTime: Infinity,
    enabled: chatEnabled && open,
    staleTime: 10_000,
    refetchInterval: open ? 10_000 : false,
  });
  const convoData = useMemo(() => {
    if (!older.convos.ids.length) return baseConvos;
    const have = new Set(baseConvos?.ids ?? []);
    return {
      ids: [...(baseConvos?.ids ?? []), ...older.convos.ids.filter(id => !have.has(id))],
      last: { ...older.convos.last, ...(baseConvos?.last ?? {}) },
    };
  }, [baseConvos, older.convos]);
  const loadOlder = useCallback(async () => {
    if (olderBusy.current || !tenantId || !threadsLoaded) return;
    const ms = (v: unknown) => Date.parse(String(v ?? '')) || 0;
    const o = olderRef.current;
    // Where each kind's list ends now (the first load, then each page).
    const tBefore = o.tBefore ?? (baseThreads.length >= 200 ? baseThreads[baseThreads.length - 1]?.last_message_at ?? null : null);
    const tDone = o.tDone || !tBefore;
    let cBefore = o.cBefore;
    if (!cBefore && chatEnabled && baseConvos) {
      let min = 0;
      for (const v of Object.values(baseConvos.last)) { const t = ms(v.at); if (t && (!min || t < min)) min = t; }
      cBefore = min ? new Date(min).toISOString() : null;
    }
    const cDone = o.cDone || !chatEnabled || !cBefore;
    if (tDone && cDone) return;
    olderBusy.current = true;
    setLoadingOlder(true);
    try {
      const [tp, cp] = await Promise.all([
        tDone ? null : loadOlderThreads(tenantId, tBefore!),
        cDone ? null : loadOlderConvos(tenantId, cBefore!, new Set([...(baseConvos?.ids ?? []), ...o.convos.ids])),
      ]);
      setOlder(prev => ({
        threads: tp ? [...prev.threads, ...tp.threads] : prev.threads,
        previews: tp ? { ...prev.previews, ...tp.previews } : prev.previews,
        convos: cp ? { ids: [...prev.convos.ids, ...cp.ids], last: { ...prev.convos.last, ...cp.last } } : prev.convos,
        tBefore: tp ? tp.before : tBefore, tDone: tp ? tp.done : tDone,
        cBefore: cp ? cp.before : cBefore, cDone: cp ? cp.done : cDone,
      }));
    } catch { /* the next scroll to the bottom tries again */ } finally {
      olderBusy.current = false;
      setLoadingOlder(false);
    }
  }, [tenantId, threadsLoaded, baseThreads, baseConvos, chatEnabled]);
  const olderRef = useRef(older);
  olderRef.current = older;
  const olderLeft = !(older.tDone || (older.tBefore == null && baseThreads.length < 200)) || (chatEnabled && !older.cDone);
  type Last = { text: string; at: string; from: string; name: string };
  const pinged = useBookingPings();
  const { convoIds, convoLast } = useMemo(() => {
    const ids = convoData?.ids ?? NO_IDS;
    const fetched = convoData?.last ?? {};
    const ms = (s: string | undefined) => Date.parse(String(s ?? '')) || 0;
    const fresh = Object.keys(pinged).filter(id => !hidden.has(id) && ms(pinged[id].at) > ms(fetched[id]?.at));
    if (!fresh.length) return { convoIds: ids, convoLast: convoData?.last };
    const last: Record<string, Last> = { ...fetched };
    for (const id of fresh) last[id] = pinged[id];
    const all = [...new Set([...fresh, ...ids])].sort((a, b) => ms(last[b]?.at) - ms(last[a]?.at));
    return { convoIds: all, convoLast: last };
  }, [convoData, pinged, hidden]);

  const mode = (((settings as any)?.chat_mode ?? 'both') as ChatMode);
  const groupRows = (g: any) => ([
    ...g.team.map((a: any) => ({ job_status: a.job_status, role: 'cleaner' })),
    ...g.send.map((a: any) => ({ job_status: a.job_status, role: 'driver' })),
    ...g.pickup.map((a: any) => ({ job_status: a.job_status, role: 'driver' })),
  ]);
  const { data: asgTimes } = useQuery({
    queryKey: ['inbox-asg-times', tenantId, assignMap ? [...assignMap.keys()].sort().join(',') : ''],
    queryFn: async () => {
      const ids = assignMap ? [...assignMap.keys()] : [];
      if (!ids.length) return {} as Record<string, { booking_date: string; start_time: string; duration_min: number | null }>;
      const { data } = await supabase.from('bookings')
        .select('id, booking_date, start_time, duration_minutes, service_duration_minutes, duration_hrs').in('id', ids);
      const m: Record<string, { booking_date: string; start_time: string; duration_min: number | null }> = {};
      for (const b of (data ?? []) as any[]) {
        m[b.id] = { booking_date: b.booking_date, start_time: b.start_time, duration_min: durationMinOf(b) };
      }
      return m;
    },
    enabled: chatEnabled && open && (openBeforeMin > 0 || timeBasedClose) && !!assignMap,
    staleTime: 30_000,
    placeholderData: (prev: any) => prev,
  });
  const timingFor = (id: string) =>
    chatCloseTiming(asgTimes?.[id]?.booking_date, asgTimes?.[id]?.start_time, asgTimes?.[id]?.duration_min, openBeforeMin, closeMode, nowTick);
  const timeMode = openBeforeMin > 0;
  // Both sets in one pass over the assignments; each kept the same object
  // while it holds the same bookings (the 5 s clock mostly changes nothing).
  const liveSets = useMemo(() => {
    const opened = new Set<string>(), visible = new Set<string>();
    if (chatEnabled && assignMap) {
      const roles = rolesForMode(mode);
      for (const [apptId, g] of assignMap) {
        const rows = groupRows(g);
        const t = timingFor(apptId);
        const isOpen = computeChatOpen(mode, true, rows, t.timeOpen, timeMode, closeMode, t.pastClose);
        if (isOpen) opened.add(apptId);
        if (isOpen || rows.some(a => roles.includes(a.role) && VISIBLE_STATUS.has(a.job_status))) visible.add(apptId);
      }
    }
    return { open: opened, visible };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [assignMap, chatEnabled, mode, asgTimes, openBeforeMin, closeMode, nowTick]);
  const liveOpenSet = useStableSet(liveSets.open);
  const liveVisibleSet = useStableSet(liveSets.visible);
  const openIds = useMemo(() => {
    const seen = new Set<string>(); const ids: string[] = [];
    const push = (id: string | null) => { if (id && !seen.has(id) && !hidden.has(id)) { seen.add(id); ids.push(id); } };
    for (const id of convoIds) push(id);
    for (const id of unreadIds) push(id);
    const pending = [...liveOpenSet, ...liveVisibleSet]
      .filter(id => !seen.has(id) && !hidden.has(id))
      .sort();
    for (const id of pending) push(id);
    if (activeId) push(activeId);
    return ids;
  }, [unreadIds, liveOpenSet, liveVisibleSet, convoIds, activeId, hidden]);

  const openKey = openIds.slice().sort().join(',');
  // Loaded ahead by AdminChatGlobal (warmChatList): shown at once, then refreshed.
  const seed = qc.getQueryData<InboxBookingSeed>(inboxSeedKey(tenantId));
  const seedCovers = !!seed && openIds.every(id => seed.asked.includes(id));
  const { data: info, isFetched: infoFetched } = useQuery({
    queryKey: ['admin-inbox-bookings', tenantId, openKey],
    queryFn: () => loadInboxBookings(openIds),
    enabled: openIds.length > 0,
    staleTime: 30_000,
    placeholderData: (prev: any) => prev ?? (seedCovers ? seed!.byId : undefined),
  });
  const { data: custByPhone, isFetched: custFetched } = useCustByPhone(tenantId, !!tenantId && open);
  // The first time the list shows, wait for the last messages, booking names
  // and customers too: drawn without them it showed "WhatsApp chat",
  // "Customer" and no crowns for a moment, then every row changed (a flip).
  // Once shown, later refreshes never hide it again.
  const listReady = useRef(false);
  if (!listReady.current && threadsLoaded && (convoFetched || !chatEnabled) && previewsFetched && custFetched && (openIds.length === 0 || infoFetched || seedCovers)) listReady.current = true;
  const custFor = (phone?: string | null) => custByPhone?.[normPhone(phone)];
  const staffByPhone = useStaffByPhone(tenantId);

  // ── Search beyond what is on screen ──
  const [searchQ, setSearchQ] = useState('');
  const [debQ, setDebQ] = useState('');
  useEffect(() => { const h = setTimeout(() => setDebQ(searchQ.trim()), 350); return () => clearTimeout(h); }, [searchQ]);
  const { data: searchHits } = useQuery({
    queryKey: ['chat-search', tenantId, debQ],
    enabled: !!tenantId && open && debQ.length >= 2,
    staleTime: 30_000,
    queryFn: async () => {
      const needle = debQ.toLowerCase();
      const safe = debQ.replace(/[,()"'\\%_*]/g, ' ').trim();
      const digits = debQ.replace(/\D/g, '').replace(/^0+/, '');
      const tails = new Set<string>();
      for (const [k, v] of Object.entries(custByPhone ?? {})) if (v.name && v.name.toLowerCase().includes(needle)) tails.add(k);
      for (const [k, v] of Object.entries(staffByPhone)) if (v.name.toLowerCase().includes(needle)) tails.add(k);
      const ors = [
        ...(safe ? [`subject.ilike.%${safe}%`, `wa_username.ilike.%${safe}%`] : []),
        ...(digits.length >= 4 ? [`wa_phone.ilike.%${digits}%`] : []),
        ...[...tails].slice(0, 40).map(t => `wa_phone.ilike.%${t}`),
      ];
      const [th, ms] = await Promise.all([
        ors.length
          ? supabase.from('support_threads').select(SUPPORT_THREAD_COLS).eq('tenant_id', tenantId).or(ors.join(','))
              .order('last_message_at', { ascending: false, nullsFirst: false }).limit(60)
          : Promise.resolve({ data: [], error: null } as any),
        supabase.from('chat_messages').select('thread_id, appointment_id, body, created_at')
          .eq('tenant_id', tenantId).ilike('body', `%${debQ.replace(/[\\%_]/g, m => '\\' + m)}%`)
          .order('created_at', { ascending: false }).limit(150),
      ]);
      if (th.error) throw th.error;
      if (ms.error) throw ms.error;
      const snippet = (body: string) => {
        const i = body.toLowerCase().indexOf(needle);
        return i < 0 ? body.slice(0, 80) : (i > 25 ? '…' : '') + body.slice(Math.max(0, i - 25), i + needle.length + 55);
      };
      const msgThread: Record<string, string> = {};
      const msgBooking: Record<string, string> = {};
      for (const m of (ms.data ?? []) as any[]) {
        const text = snippet(String(m.body ?? ''));
        if (m.thread_id && !msgThread[m.thread_id]) msgThread[m.thread_id] = text;
        else if (m.appointment_id && !msgBooking[m.appointment_id]) msgBooking[m.appointment_id] = text;
      }
      const have = new Set([...(th.data ?? []).map((t: any) => t.id), ...allThreads.map((t: any) => t.id)]);
      const missing = Object.keys(msgThread).filter(id => !have.has(id)).slice(0, 60);
      let more: any[] = [];
      if (missing.length) {
        const { data, error } = await supabase.from('support_threads').select(SUPPORT_THREAD_COLS)
          .eq('tenant_id', tenantId).in('id', missing);
        if (error) throw error;
        more = data ?? [];
      }
      return { threads: [...(th.data ?? []), ...more] as any[], msgThread, msgBooking };
    },
  });
  const searching = searchQ.trim().length >= 2;
  const hits = searching && searchHits && debQ === searchQ.trim() ? searchHits : undefined;
  const listThreads = useMemo(() => {
    if (!hits?.threads.length) return threads;
    const seen = new Set(threads.map((t: any) => t.id));
    const extra = hits.threads.filter((t: any) => !seen.has(t.id) && (waConnected || t.channel !== 'whatsapp'));
    return extra.length ? [...threads, ...extra] : threads;
  }, [threads, hits, waConnected]);
  const searchMatches = useMemo(() => {
    if (!hits) return undefined;
    const ids = new Set<string>();
    for (const t of hits.threads) ids.add(`t:${t.id}`);
    for (const id of Object.keys(hits.msgThread)) ids.add(`t:${id}`);
    for (const id of Object.keys(hits.msgBooking)) ids.add(`b:${id}`);
    return ids;
  }, [hits]);
  const isMember = (id: string) =>
    !!info?.[id]?.member_at_booking || (custFor(info?.[id]?.customer_phone)?.member ?? false);
  const phoneDisplay = (id: string) => custFor(info?.[id]?.customer_phone)?.display || info?.[id]?.customer_phone || '';
  const waFor = (id: string) => {
    const digits = custFor(info?.[id]?.customer_phone)?.wa || String(info?.[id]?.customer_phone ?? '').replace(/\D/g, '');
    return digits.length >= 8 ? `https://wa.me/${digits}` : null;
  };

  const { data: crewMap } = useQuery({
    queryKey: ['admin-inbox-crew', tenantId, openKey],
    queryFn: async () => {
      if (!openIds.length) return {} as Record<string, { team: string[]; send: string[]; pickup: string[]; statuses: string[]; rows: { job_status: string; role: string }[] }>;
      const { data } = await supabase.from('booking_assignments')
        .select('appointment_id, kind, driver_leg, job_status, team_members!booking_assignments_team_member_id_fkey(full_name)')
        .eq('tenant_id', tenantId).in('appointment_id', openIds);
      const map: Record<string, { team: string[]; send: string[]; pickup: string[]; statuses: string[]; rows: { job_status: string; role: string }[] }> = {};
      for (const r of (data ?? []) as any[]) {
        const g = map[r.appointment_id] ?? { team: [], send: [], pickup: [], statuses: [], rows: [] };
        const name = r.team_members?.full_name ?? '';
        g.statuses.push(r.job_status);
        g.rows.push({ job_status: r.job_status, role: r.kind === 'team' ? 'cleaner' : 'driver' });
        if (r.kind === 'team') { if (name) g.team.push(name); }
        else if (r.driver_leg === 'send') { if (name) g.send.push(name); }
        else if (r.driver_leg === 'pickup') { if (name) g.pickup.push(name); }
        map[r.appointment_id] = g;
      }
      for (const k of Object.keys(map)) {
        map[k].team = [...new Set(map[k].team)];
        map[k].send = [...new Set(map[k].send)];
        map[k].pickup = [...new Set(map[k].pickup)];
      }
      return map;
    },
    enabled: openIds.length > 0,
    staleTime: 30_000,
    placeholderData: (prev: any) => prev,
  });

  useEffect(() => {
    if (activeId && !openIds.includes(activeId)) setActiveId(null);
  }, [openIds, activeId]);


  const unreadSet = useMemo(() => new Set(unreadIds), [unreadIds]);


  const openChat = (id: string) => { markAdminChatRead(id); setActiveThreadId(null); setActiveId(id); };

  // Opened from a notification (web: ?chat=<kind>:<id>, a bare id = booking).
  const consumedRef = useRef<string | null>(null);

  useEffect(() => {
    const token = `${openChatNonce ?? ''}|${initialChatId ?? ''}`;
    if (!initialChatId || consumedRef.current === token) return;
    consumedRef.current = token;
    const m = /^([btg]):(.+)$/.exec(initialChatId);
    const kind = m?.[1] ?? 'b', id = m?.[2] ?? initialChatId;
    if (kind === 'g') { setActiveTeamKey(id); setActiveId(null); setActiveThreadId(null); }
    else if (kind === 't') { setActiveTeamKey(null); setActiveId(null); setActiveThreadId(id); markSupportRead(id); }
    else { markAdminChatRead(id); setActiveTeamKey(null); setActiveThreadId(null); setActiveId(id); }
  }, [initialChatId, openChatNonce]);


  const openByIdRaw = useMemo(() => {
    const s = new Set<string>();
    if (chatEnabled && crewMap) {
      for (const [id, g] of Object.entries(crewMap)) {
        const t = chatCloseTiming((info as any)?.[id]?.booking_date, (info as any)?.[id]?.start_time, durationMinOf((info as any)?.[id]), openBeforeMin, closeMode, nowTick);
        if (computeChatOpen(mode, true, (g as any).rows ?? [], t.timeOpen, openBeforeMin > 0, closeMode, t.pastClose)) s.add(id);
      }
    }
    return s;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [crewMap, chatEnabled, mode, info, openBeforeMin, closeMode, nowTick]);
  const openById = useStableSet(openByIdRaw);
  const isClosed = (id: string) => crewMap ? !openById.has(id) : !liveOpenSet.has(id);

  const activeSeenRef = useRef<string | null>(null);
  const activeWasClosedRef = useRef(false);
  useEffect(() => {
    if (!activeId) { activeSeenRef.current = null; return; }
    const closedNow = isClosed(activeId);
    if (activeId !== activeSeenRef.current) {
      activeSeenRef.current = activeId;
      activeWasClosedRef.current = closedNow;
      return;
    }
    if (closedNow && !activeWasClosedRef.current) { setActiveId(null); return; }
    activeWasClosedRef.current = closedNow;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeId, openById, liveOpenSet, crewMap, nowTick]);

  const label = (id: string) => info?.[id]?.customer_name || info?.[id]?.customer_phone || 'Customer';
  const crewOf = (id: string) => {
    const g = crewMap?.[id];
    return { team: g?.team ?? [], send: g?.send ?? [], pickup: g?.pickup ?? [] };
  };

  // ── The one list ──
  const teamCaller = useMemo<TeamCaller>(() => ({ side: 'admin', tenantId, adminLabel: 'Office' }), [tenantId]);
  // Owned by the shared layer (its live topic and chime run on every page);
  // what's open here is passed to it through setChatsView.
  const team = useAdminTeamChat() ?? NO_TEAM;
  const teamNamesKey = `team-names:${tenantId}`;
  const savedTeamNames = useMemo<Record<string, [string, string, string | null]>>(() => {
    try { return JSON.parse(localStore.getItem(teamNamesKey) || '{}'); } catch { return {}; }
  }, [teamNamesKey]);
  useEffect(() => {
    const d = team.data;
    if (!d) return;
    const m: Record<string, [string, string, string | null]> = {
      [TEAM_GROUP_KEY]: [d.office_name ? `${d.office_name} Team` : 'Team group', '', null],
    };
    for (const g of d.groups ?? []) m[groupKey(g.id)] = [g.name, '', null];
    for (const mb of d.members) m[officeKey(mb.id)] = [mb.name, `${mb.role === 'driver' ? 'Driver' : 'Team'} · private chat`, (mb as { avatar?: string | null }).avatar ?? null];
    const s = JSON.stringify(m);
    if (s !== localStore.getItem(teamNamesKey)) localStore.setItem(teamNamesKey, s);
  }, [team.data, teamNamesKey]);
  useEffect(() => {
    if (activeTeamKey && !team.exists(activeTeamKey)) setActiveTeamKey(null);
  }, [activeTeamKey, team.exists]);
  const markedRaw = (settings as any)?.chat_marked_unread;
  const markedUnread = useMemo(() => new Set<string>(
    Array.isArray(markedRaw) ? markedRaw.map(String) : [],
  ), [markedRaw]);
  // The one list, worked out again only when something it is made from
  // changes (not on every redraw of the page).
  const wsConversations: WsConversation[] = useMemo(() => {
    const out: WsConversation[] = [];
    if (chatEnabled) {
      for (const id of openIds) {
        const b = info?.[id];
        const last = convoLast?.[id];
        const when = b?.booking_date
          ? `${dayMonth(b.booking_date)}${b.start_time ? `, ${fmtDateTime(undefined, b.start_time, timeFormat)}` : ''}`
          : '';
        const who = !last ? '' : last.from === 'admin' ? 'You: ' : last.from === 'staff' && last.name ? `${last.name.split(' ')[0]}: ` : '';
        out.push({
          id: `b:${id}`,
          name: label(id),
          phone: phoneDisplay(id),
          channel: 'booking',
          preview: last ? `${who}${last.text}` : (b?.service_name ? `${b.service_name} · no messages yet` : 'No messages yet'),
          at: last?.at ?? '',
          unread: unreadSet.has(id),
          member: isMember(id),
          avatar: custFor(b?.customer_phone)?.avatar ?? null,
          closed: isClosed(id),
          tags: when ? [when] : undefined,
        });
      }
    }
    for (const t of listThreads as any[]) {
      const last = (threadPreview as any)[t.id];
      const isWa = t.channel === 'whatsapp';
      const mine = last?.from === 'admin';
      const subjName = String(t.subject ?? '').startsWith('WhatsApp · ') ? String(t.subject).slice(11).trim() : '';
      const staffHit = isWa && !t.customers?.name ? staffByPhone[normPhone(t.wa_phone)] : undefined;
      const waName = isWa
        ? (staffHit?.name || custFor(t.wa_phone)?.name || (subjName && !/^\+?\d[\d\s-]*$/.test(subjName) ? subjName : ''))
        : '';
      const tLast = Date.parse(t.last_message_at ?? '') || 0;
      const pLast = Date.parse(last?.at ?? '') || 0;
      out.push({
        id: `t:${t.id}`,
        name: t.customers?.name || waName || (isWa ? (prettyPhone(t.wa_phone) || waIdent(t) || 'WhatsApp') : 'Customer'),
        phone: isWa ? waIdent(t) : (t.customers?.phone ?? ''),
        channel: isWa ? 'whatsapp' : 'web',
        avatar: t.customers?.avatar_url || (isWa ? custFor(t.wa_phone)?.avatar : null) || null,
        preview: last ? `${mine && !isWa ? 'You: ' : ''}${last.text}` : (isWa ? 'WhatsApp chat' : (t.subject ?? '')),
        previewMine: mine,
        previewStatus: mine ? ((last?.st as any) ?? null) : null,
        at: (pLast >= tLast ? last?.at : t.last_message_at) ?? t.created_at ?? '',
        unread: supportUnreadSet.has(t.id),
        member: !staffHit && !!((isWa ? custFor(t.wa_phone)?.member : false) || custFor(t.customers?.phone)?.member),
        closed: !isWa && t.status === 'closed',
        tags: staffHit ? [staffHit.active ? 'Team' : 'Former team']
          : !isWa && t.status === 'pending' ? ['Waiting'] : t.booking_id ? ['About a booking'] : undefined,
      });
    }
    if (team.data) {
      const teamConv = (key: string, name: string, tags?: string[], empty?: string, avatar?: string | null): WsConversation => {
        const t = team.byKey.get(key);
        const isGroup = key === TEAM_GROUP_KEY || key.startsWith('grp:');
        const mine = t?.last_sender_type === 'admin';
        const who = !t ? '' : mine ? 'You: ' : isGroup && t.last_sender_name ? `${t.last_sender_name.split(' ')[0]}: ` : '';
        return {
          id: `g:${key}`, name, channel: 'team',
          preview: t ? `${who}${t.last_preview ?? ''}` : (empty ?? 'No messages yet'),
          at: t?.last_message_at ?? '',
          unread: team.unread(key),
          idle: !t && !isGroup,
          tags,
          avatar: avatar ?? null,
        };
      };
      out.push(teamConv(TEAM_GROUP_KEY, team.data.office_name ? `${team.data.office_name} Team` : 'Team group', undefined, 'Team group'));
      for (const g of team.data.groups ?? []) {
        const maker = g.created_by_member ? team.data.members.find(m => m.id === g.created_by_member)?.name.split(' ')[0] : null;
        out.push(teamConv(groupKey(g.id), g.name, maker ? [`Made by ${maker}`] : undefined, `${g.member_ids.length} ${g.member_ids.length === 1 ? 'member' : 'members'} + ${team.data.office_name || 'office'}`));
      }
      for (const m of team.data.members) {
        out.push(teamConv(officeKey(m.id), m.name, [m.role === 'driver' ? 'Driver' : 'Team'], undefined, m.avatar));
      }
    }
    return markedUnread.size ? out.map(c => (markedUnread.has(c.id) ? { ...c, unread: true } : c)) : out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chatEnabled, openIds, info, convoLast, timeFormat, unreadSet, custByPhone, crewMap, openById, liveOpenSet,
    listThreads, threadPreview, staffByPhone, supportUnreadSet, team.data, team.byKey, team.unread, markedUnread]);
  const wsActive = activeTeamKey ? `g:${activeTeamKey}` : activeThreadId ? `t:${activeThreadId}` : activeId ? `b:${activeId}` : null;
  const saveMarkedUnread = (next: string[]) => saveSettings.mutate(
    { tenantId, updates: { chat_marked_unread: next } as any },
    { onError: (e: any) => void tell(`Could not save: ${e?.message ?? e}`) },
  );
  const wsSelect = (wid: string | null) => {
    if (!wid) { setActiveId(null); setActiveThreadId(null); setActiveTeamKey(null); return; }
    const id = wid.slice(2);
    if (markedUnread.has(wid)) saveMarkedUnread([...markedUnread].filter(x => x !== wid));
    if (wid.startsWith('g:')) { setActiveTeamKey(id); setActiveId(null); setActiveThreadId(null); return; }
    setActiveTeamKey(null);
    if (wid.startsWith('b:')) openChat(id);
    else { setActiveThreadId(id); setActiveId(null); markSupportRead(id); }
  };
  const wsMarkUnread = (wid: string, unread: boolean) => {
    const id = wid.slice(2);
    if (unread) {
      if (wid === wsActive) { setActiveId(null); setActiveThreadId(null); setActiveTeamKey(null); }
      if (!markedUnread.has(wid)) saveMarkedUnread([...markedUnread, wid]);
      return;
    }
    if (markedUnread.has(wid)) saveMarkedUnread([...markedUnread].filter(x => x !== wid));
    if (wid.startsWith('g:')) { team.markRead(id); return; }
    if (wid.startsWith('b:')) { markAdminChatRead(id); return; }
    markSupportRead(id);
    if (threads.find(t => t.id === id)?.channel === 'whatsapp') {
      void supabase.functions.invoke('whatsapp-send', { body: { thread_id: id, action: 'read' } }).catch(() => {});
    }
  };
  const pinnedRaw = (settings as any)?.chat_pinned;
  const pinned: string[] = useMemo(() => (Array.isArray(pinnedRaw) ? pinnedRaw.map(String) : []), [pinnedRaw]);
  const removeGroup = async (g: TeamGroup) => {
    if (!(await ask(`Delete "${g.name}"? The group and all its messages are removed for everyone.`, 'Delete group'))) return;
    try {
      await deleteTeamGroup(teamCaller, g.id);
      if (activeTeamKey === groupKey(g.id)) setActiveTeamKey(null);
      await team.refetch();
    } catch (e) {
      void tell(`Could not delete the group: ${(e as Error)?.message ?? e}`);
    }
  };

  const draftKeyFor = useCallback((id: string) => id.startsWith('b:') ? `admin:b:${id.slice(2)}`
    : id.startsWith('t:') ? `admin:t:${id.slice(2)}`
    : id.startsWith('g:') ? `team:a:${tenantId}:${id.slice(2)}` : null, [tenantId]);
  const listed = useMemo(() => (hits ? wsConversations.map(c => {
    const hit = c.id.startsWith('t:') ? hits.msgThread[c.id.slice(2)] : c.id.startsWith('b:') ? hits.msgBooking[c.id.slice(2)] : undefined;
    return hit ? { ...c, preview: hit, previewMine: false, previewStatus: null } : c;
  }) : wsConversations), [hits, wsConversations]);

  // Messenger-style: every chat near the top of the list that has something
  // newer than this phone holds is fetched in the background (and again
  // whenever the list moves on), so it opens already up to date instead of
  // showing what the phone saved last time and then catching up.
  const warmRef = useRef(new Map<string, number>());
  useEffect(() => {
    if (!tenantId || !open) return;
    const ms = (v: unknown) => Date.parse(String(v ?? '')) || 0;
    const newestOf = (list?: readonly any[] | null) => {
      let n = 0;
      for (const m of list ?? []) if (m && !m.pending && !m.failed && !String(m.id ?? '').startsWith('temp-')) n = Math.max(n, ms(m.created_at));
      return n;
    };
    const top = wsConversations.filter(c => ms(c.at)).sort((x, y) => ms(y.at) - ms(x.at)).slice(0, 8);
    for (const c of top) {
      const at = ms(c.at);
      if ((warmRef.current.get(c.id) ?? 0) >= at) continue;
      const id = c.id.slice(2);
      let job: (() => Promise<unknown>) | null = null;
      if (c.id.startsWith('g:') && team.data) {
        const key = teamMsgsKey(teamCaller, id);
        if (newestOf(qc.getQueryData<any[]>(key) ?? readSavedTeam(key.join(':'))) < at) {
          job = () => qc.prefetchQuery({ queryKey: key, queryFn: () => fetchTeamMsgs(qc, teamCaller, id), staleTime: 0 });
        }
      } else if (c.id.startsWith('b:')) {
        if (newestOf(qc.getQueryData<any[]>(['admin-chat', id])) < at) {
          job = () => qc.prefetchQuery({ queryKey: ['admin-chat', id], queryFn: () => fetchAdminChat(tenantId, id, qc), staleTime: 0 });
        }
      } else if (c.id.startsWith('t:') && id !== activeThreadId) {
        if (newestOf(qc.getQueryData<ThreadCache>(threadCacheKey(tenantId, id))?.messages) < at) {
          job = async () => {
            const { data, error } = await supabase.from('chat_messages')
              .select('id, sender_type, sender_id, sender_role, sender_name, body, image_url, file_url, file_name, file_mime, created_at, delivery_status, delivery_error, reply_to_id, ad_referral, wa_order, edited_at, deleted_at, pinned_at, pinned_until')
              .eq('tenant_id', tenantId).eq('thread_id', id)
              .order('created_at', { ascending: false }).order('id', { ascending: false }).limit(THREAD_CACHE_MAX);
            if (error) throw error;
            if (!data?.length) return;
            const rows = [...data].reverse();
            qc.setQueryData(threadCacheKey(tenantId, id), toThreadCache(rows, (rows[0] as any)?.created_at ?? null, rows.length >= THREAD_CACHE_MAX));
          };
        }
      }
      warmRef.current.set(c.id, at);
      if (job) void job().catch(() => { warmRef.current.delete(c.id); });
    }
  }, [wsConversations, tenantId, open, team.data, teamCaller, activeThreadId, qc]);

  // Phone: the open chat fills the screen under the status bar. Wide: the
  // header of each pane sits under the page's own top padding.
  const threadInset = 0;
  const showBack = !wide;
  const renderPane = (backUnread: number): ReactNode => {
    const conv = wsConversations.find(c => c.id === wsActive);
    if (activeTeamKey) {
      // Before the team list has loaded (opened cold from a notification):
      // the name, line under it and photo saved from the last run, so the
      // header doesn't show "Team group" and then flip to the person.
      const saved = savedTeamNames[activeTeamKey] as [string, string, string | null] | undefined;
      const member = team.data?.members.find(m => officeKey(m.id) === activeTeamKey);
      const grp = team.data?.groups?.find(g => groupKey(g.id) === activeTeamKey) ?? null;
      const names = (ids: string[]) => {
        const n = ids.map(id => team.data?.members.find(m => m.id === id)?.name.split(' ')[0]).filter(Boolean);
        return n.length > 4 ? `${n.slice(0, 4).join(', ')} +${n.length - 4}` : n.join(', ');
      };
      return (
        <TeamThread
          key={activeTeamKey}
          caller={teamCaller}
          threadKey={activeTeamKey}
          conv={conv ?? { id: `g:${activeTeamKey}`, name: grp?.name ?? member?.name ?? (!team.data ? saved?.[0] : undefined) ?? (team.data?.office_name ? `${team.data.office_name} Team` : 'Team group'), channel: 'team', avatar: !team.data ? saved?.[2] ?? null : null }}
          subtitle={activeTeamKey === TEAM_GROUP_KEY
            ? `${team.data?.team_group_members?.length ?? team.data?.members.length ?? 0} team members + ${team.data?.office_name || 'office'}`
            : grp ? `${names(grp.member_ids)} + ${team.data?.office_name || 'office'}`
            : member ? `${member.role === 'driver' ? 'Driver' : 'Team'} · private chat`
            : !team.data && saved ? (saved[1] || ' ') : undefined}
          right={grp || activeTeamKey === TEAM_GROUP_KEY ? (
            <Pressable accessibilityLabel="Edit group" hitSlop={4}
              onPress={() => setGroupEditor(grp ?? {
                id: TEAM_GROUP_KEY, created_at: '',
                name: team.data?.office_name ? `${team.data.office_name} Team` : 'Team group',
                member_ids: team.data?.team_group_members ?? team.data?.members.map(m => m.id) ?? [],
              } as TeamGroup)}
              style={{ width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' }}>
              <Settings2 size={18} color={cw.sub} strokeWidth={2} />
            </Pressable>
          ) : undefined}
          onBack={() => setActiveTeamKey(null)}
          timeFormat={timeFormat}
          markRead={team.markRead}
          officeName={team.data?.office_name}
          mention={teamMentionables(team.data, teamCaller, activeTeamKey)}
          backUnread={backUnread}
          showBack={showBack}
          topInset={threadInset}
        />
      );
    }
    if (activeThreadId) {
      return (
        <SupportThreadPane
          key={activeThreadId}
          tenantId={tenantId}
          thread={activeThread}
          loadingThread={activeThreadPending}
          adminLabel={String((settings as any)?.chat_admin_label || 'Support')}
          timeFormat={timeFormat}
          onBack={() => setActiveThreadId(null)}
          onChanged={() => { void refetchThreads(); void refetchPreviews(); }}
          wsConv={conv}
          backUnread={backUnread}
          showBack={showBack}
          topInset={threadInset}
        />
      );
    }
    if (activeId) {
      const wa = waFor(activeId);
      const b = info?.[activeId];
      return (
        <BookingChatPane
          key={activeId}
          tenantId={tenantId}
          appointmentId={activeId}
          conv={conv ?? { id: `b:${activeId}`, name: label(activeId), channel: 'booking', member: isMember(activeId) }}
          subtitle={[b?.service_name, fmtDateTime(b?.booking_date, b?.start_time, timeFormat)].filter(Boolean).join(' · ') || phoneDisplay(activeId)}
          crew={crewOf(activeId)}
          wa={wa}
          bookPhone={wa ? wa.replace(/\D/g, '') : info?.[activeId]?.customer_phone}
          bookName={label(activeId)}
          backUnread={backUnread}
          showBack={showBack}
          topInset={threadInset}
          onBack={() => setActiveId(null)}
        />
      );
    }
    return null;
  };

  return (
    <View style={{ flex: 1, backgroundColor: '#fff', paddingTop: menu.isMobile ? insets.top : 0 }}>
      <ChatWorkspace
        onEndReached={olderLeft ? () => { void loadOlder(); } : undefined}
        loadingMore={loadingOlder}
        draftKeyFor={draftKeyFor}
        conversations={listReady.current ? listed : NO_ROWS}
        onSearchChange={setSearchQ}
        searchMatches={searchMatches}
        activeId={wsActive}
        onSelect={wsSelect}
        timeFormat={timeFormat}
        theme={dark ? 'dark' : 'light'}
        onToggleTheme={() => setDark(!dark)}
        leading={menu.isMobile ? (
          <Pressable onPress={menu.openMenu} accessibilityLabel="Open menu">{menu.renderLogo(34)}</Pressable>
        ) : undefined}
        loading={!listReady.current}
        bottomInset={insets.bottom}
        pinned={pinned}
        onPinnedChange={next => saveSettings.mutate(
          { tenantId, updates: { chat_pinned: next } as any },
          { onError: (e: any) => void tell(`Could not save the pinned chats: ${e?.message ?? e}`) },
        )}
        onMarkUnread={wsMarkUnread}
        menuExtras={id => {
          if (!id.startsWith('g:grp:')) return [];
          const g = team.data?.groups?.find(x => groupKey(x.id) === id.slice(2));
          if (!g) return [];
          return [{
            label: 'Delete group', danger: true,
            icon: <Trash2 size={16} color={cw.danger} strokeWidth={2} />,
            onSelect: () => { void removeGroup(g); },
          }];
        }}
        headerActions={team.data ? (
          <Pressable onPress={() => setGroupEditor('new')} accessibilityLabel="New group" hitSlop={4}
            style={{ width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center', flexDirection: 'row' }}>
            <UsersRound size={18} color={cw.sub} strokeWidth={2} />
            <Plus size={10} color={cw.sub} strokeWidth={3.5} style={{ marginLeft: -4, marginTop: -12 }} />
          </Pressable>
        ) : undefined}
        overlay={groupEditor && team.data ? (
          <AdminGroupEditor
            members={team.data.members}
            group={groupEditor === 'new' ? null : groupEditor}
            fixedName={groupEditor !== 'new' && groupEditor.id === TEAM_GROUP_KEY}
            alwaysIn={`${team.data.office_name || 'the office'} is always in`}
            onClose={() => setGroupEditor(null)}
            onSave={async (name, ids) => {
              if (groupEditor !== 'new' && groupEditor.id === TEAM_GROUP_KEY) {
                await saveTeamGroupMembers(teamCaller, ids);
                await team.refetch();
                return;
              }
              const r = await saveTeamGroup(teamCaller, { id: groupEditor === 'new' ? null : groupEditor.id, name, member_ids: ids });
              await team.refetch();
              if (groupEditor === 'new' && (r as any).group?.id) { setActiveId(null); setActiveThreadId(null); setActiveTeamKey(groupKey((r as any).group.id)); }
            }}
            onDelete={groupEditor === 'new' || groupEditor.id === TEAM_GROUP_KEY ? undefined : async () => {
              await deleteTeamGroup(teamCaller, groupEditor.id);
              if (activeTeamKey === groupKey(groupEditor.id)) setActiveTeamKey(null);
              await team.refetch();
            }}
          />
        ) : null}
      >
        {renderPane}
      </ChatWorkspace>
    </View>
  );
}


/** In the dashboard's dark mode the Chats workspace uses its own dark palette
 *  (web ChatWorkspace theme={dark ? 'dark' : 'light'}). */
/** Nothing to list yet (the first view waits for its details: listReady). */
const NO_ROWS: WsConversation[] = [];

type OlderState = {
  threads: any[]; previews: ThreadPreviews; convos: InboxConvos
  tBefore: string | null; tDone: boolean; cBefore: string | null; cDone: boolean
};
const NO_OLDER: OlderState = { threads: [], previews: {}, convos: { ids: [], last: {} }, tBefore: null, tDone: false, cBefore: null, cDone: false };

export function ChatsPage(props: Parameters<typeof ChatsPageInner>[0]) {
  return <DarkChat><ChatsPageInner {...props} /></DarkChat>;
}
