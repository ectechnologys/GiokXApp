// The web Chats workspace (components/chat/ChatWorkspace.tsx): title, search,
// filter pills and one list of every conversation, newest first with pins on
// top; the open conversation beside it on a wide screen (a fold phone opened
// up) or in its place on a phone. Long-press a chat for its menu (web: right
// click / long press): Mark as unread / read, Pin / Unpin, Delete group.
// The header's Moon / Sun switch flips the admin's dark mode, as the web's.
import { useQueryClient } from '@tanstack/react-query';
import { Image } from 'expo-image';
import {
  CalendarDays, Check, CheckCheck, CircleAlert, Clock, Crown, Globe, MailOpen, MessageCircle, MessageSquareDot, Moon, Pin, PinOff, Search, Sun, User, Users, X,
} from 'lucide-react-native';
import { createContext, memo, useLayoutEffect, useMemo, useRef, useState, type ComponentRef, type ReactNode } from 'react';
import { Animated, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, useWindowDimensions, View, type GestureResponderEvent, type LayoutChangeEvent } from 'react-native';
import Svg, { Path, Rect } from 'react-native-svg';

import { cw } from '@/components/chatUi';
import { useDrafts, useDraftTimes } from '../../web/chatDrafts';
import { onOutbox, outboxFor } from '../../web/chatOutbox';
import { useEffect } from 'react';
import { useChatT, weekdayLong, type ChatLang } from './chatT';
import { useLatest, useStableList } from './stable';
import { usePageActive } from '../../pageActive';

const DRAFT = '#1a9e4b';
/** The long-press menu's width (web: 180). */
const MENU_W = 180;

export type WsChannel = 'whatsapp' | 'booking' | 'web' | 'team';
export type WsStatus = 'pending' | 'sent' | 'delivered' | 'read' | 'failed';

export interface WsConversation {
  id: string
  name: string
  phone?: string
  channel: WsChannel
  /** Last message, for the list. */
  preview: string
  previewMine?: boolean
  previewStatus?: WsStatus | null
  /** ISO time of the last message ('' when there is none yet). */
  at: string
  /** A count when known; `true` when we only know "something unread". */
  unread: number | boolean
  member?: boolean
  /** Customer's profile photo URL; null/absent shows initials. */
  avatar?: string | null
  closed?: boolean
  tags?: string[]
  /** A team member you haven't chatted with yet: listed under the Team pill
   *  (and in search) so you can start one, but kept out of All and Unread. */
  idle?: boolean
}

export type WsFilter = 'all' | 'unread' | 'whatsapp' | 'team' | 'booking' | 'web' | 'closed';
type Filter = WsFilter;
export interface WsMenuItem { label: string; icon: ReactNode; danger?: boolean; onSelect: () => void }
/** Most chats that can sit pinned at the top, like WhatsApp's three — five here. */
export const MAX_PINNED_CHATS = 5;

const FILTERS: [Filter, string][] = [
  ['all', 'All'], ['unread', 'Unread'], ['whatsapp', 'WhatsApp'], ['team', 'Team'], ['booking', 'Bookings'], ['web', 'Enquiries'], ['closed', 'Closed'],
];

/** Two panes (list + open chat) from this width; the web's md breakpoint. */
export const WIDE_CHATS = 700;
/** Android's AccelerateDecelerateInterpolator. */
const ACCEL_DECEL = (t: number) => 0.5 - Math.cos(Math.PI * t) / 2;
export const useWideChats = () => useWindowDimensions().width >= WIDE_CHATS;

// ── Time labels ────────────────────────────────────────────────────────────
function daysAgo(d: Date) {
  const a = new Date(d); a.setHours(0, 0, 0, 0);
  const b = new Date(); b.setHours(0, 0, 0, 0);
  return Math.round((b.getTime() - a.getTime()) / 86_400_000);
}
function listTime(iso: string, timeFormat: '12h' | '24h', t: (s: string) => string, lang: ChatLang) {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  const ago = daysAgo(d);
  const mm = String(d.getMinutes()).padStart(2, '0');
  if (ago <= 0) return timeFormat === '24h' ? `${String(d.getHours()).padStart(2, '0')}:${mm}` : `${d.getHours() % 12 || 12}:${mm} ${d.getHours() < 12 ? 'AM' : 'PM'}`;
  if (ago === 1) return t('Yesterday');
  if (ago < 7) return weekdayLong(d, lang);
  return `${d.getDate()}/${d.getMonth() + 1}/${String(d.getFullYear()).slice(2)}`;
}

// ── Small pieces ───────────────────────────────────────────────────────────
function initials(name: string) {
  const words = name.replace(/[^\p{L}\p{N} ]/gu, ' ').trim().split(/\s+/).filter(Boolean);
  if (!words.length) return '?';
  if (/^\d/.test(words[0])) return '#';
  return (words[0][0] + (words[1]?.[0] ?? '')).toUpperCase();
}
const AV = [
  ['#dbe9ff', '#1557b0'], ['#ffe3d6', '#9a3d16'], ['#dcf5e8', '#126b45'],
  ['#ece6ff', '#5b3fc4'], ['#fde7f1', '#a12a62'], ['#e3f4fb', '#0b6b8f'],
];
function avatarSlot(id: string) {
  let h = 0;
  for (const c of id) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return h % 6;
}

/** The WhatsApp mark (lucide has no brand icon), as on the staff/customer cards. */
export function WhatsAppMark({ size = 12 }: { size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Rect x={1} y={1} width={22} height={22} rx={5.5} fill="#25D366" />
      <Path d="M12 5.2c-3.7 0-6.7 2.9-6.7 6.5 0 1.2.3 2.4.9 3.5l-1 3.4 3.5-.9c1 .5 2.1.8 3.3.8 3.7 0 6.7-2.9 6.7-6.5S15.7 5.2 12 5.2z" fill="#fff" />
      <Path d="M15.4 13.4c-.2-.1-1.1-.5-1.3-.6-.2-.1-.3-.1-.4.1-.1.2-.4.6-.5.7-.1.1-.2.1-.4 0-.2-.1-.8-.3-1.5-.9-.6-.5-1-1.2-1.1-1.4-.1-.2 0-.3.1-.4.1-.1.2-.2.3-.4.1-.1.1-.2.2-.3 0-.1 0-.2 0-.3 0-.1-.4-1-.6-1.4-.2-.4-.3-.3-.4-.3h-.4c-.1 0-.3 0-.5.2-.2.2-.7.7-.7 1.6 0 .9.7 1.9.8 2 .1.1 1.3 2 3.2 2.8 1.9.7 1.9.5 2.2.5.3 0 1-.4 1.2-.8.2-.4.2-.7.1-.8 0-.1-.2-.2-.3-.3z" fill="#25D366" />
    </Svg>
  );
}

// A customer who changes their photo gets a new file, and the old one is
// deleted: a list loaded before that still holds the old address, which no
// longer loads. Show the initials instead, and have the lists that carry
// customer photos fetched again — once per address, so a photo that is
// simply gone doesn't keep refetching (web ChatWorkspace).
const staleAvatars = new Set<string>();
const AVATAR_LISTS = [['admin-inbox-cust-phones'], ['support-threads'], ['staff-jobs'], ['team-chat-threads']];

export function WsAvatar({ c, size = 44 }: { c: Pick<WsConversation, 'id' | 'name' | 'channel' | 'avatar'>; size?: number }) {
  const [bg, fg] = AV[avatarSlot(c.id)];
  const qc = useQueryClient();
  const [broken, setBroken] = useState<string | null>(null);
  const photo = c.avatar && c.avatar !== broken ? c.avatar : null;
  const onBroken = () => {
    if (!c.avatar) return;
    setBroken(c.avatar);
    if (staleAvatars.has(c.avatar)) return;
    staleAvatars.add(c.avatar);
    for (const queryKey of AVATAR_LISTS) void qc.invalidateQueries({ queryKey });
  };
  const badge = c.channel === 'whatsapp'
    ? <WhatsAppMark size={12} />
    : c.channel === 'booking'
      ? <CalendarDays size={12} color={cw.accent} strokeWidth={2.4} />
      : c.channel === 'team'
        ? (c.id === 'g:group' || c.id.startsWith('g:grp:')
            ? <Users size={12} color="#7c3aed" strokeWidth={2.4} />
            : <User size={12} color="#7c3aed" strokeWidth={2.4} />)
        : <Globe size={12} color="#d97706" strokeWidth={2.4} />;
  return (
    <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: bg, alignItems: 'center', justifyContent: 'center' }}>
      {photo
        ? <Image source={{ uri: photo }} onError={onBroken} contentFit="cover" style={{ width: size, height: size, borderRadius: size / 2 }} />
        : <Text style={{ color: fg, fontSize: size * 0.34, fontWeight: '600' }}>{initials(c.name)}</Text>}
      <View style={s.badge}>{badge}</View>
    </View>
  );
}

function ListTicks({ status }: { status?: WsStatus | null }) {
  if (status === 'pending') return <Clock size={12} color={cw.muted} strokeWidth={2.2} />;
  if (status === 'failed') return <CircleAlert size={14} color={cw.danger} strokeWidth={2.4} />;
  if (status === 'read') return <CheckCheck size={15} color={cw.accent} strokeWidth={2.4} />;
  if (status === 'delivered') return <CheckCheck size={15} color={cw.muted} strokeWidth={2.4} />;
  return <Check size={15} color={cw.muted} strokeWidth={2.4} />;
}

/** Rows drawn at once when the list appears; then this many more per step.
 *  The first few screens follow straight after; the rest of a long list in
 *  steps with a pause between them, so the phone is free to answer taps in
 *  between (scrolling towards the last row drawn draws on at once). */
const FIRST_ROWS = 18;
const MORE_ROWS = 12;
const EAGER_ROWS = 48;
const MORE_ROWS_GAP_MS = 16;
const LATER_ROWS_GAP_MS = 200;

/** One row of the list, drawn again only when what it shows changes. */
const WsRow = memo(function WsRow({ c, sel, unread, isPinned, draft, timeFormat, t, lang, onRowLayout, onRowPress, onRowLongPress }: {
  c: WsConversation
  sel: boolean
  unread: boolean
  isPinned: boolean
  draft: string
  timeFormat: '12h' | '24h'
  t: (s: string) => string
  lang: ChatLang
  /** Today's date — only there so the time labels move on after midnight. */
  day: string
  onRowLayout: (id: string, e: LayoutChangeEvent) => void
  onRowPress: (id: string) => void
  onRowLongPress: (id: string, e: GestureResponderEvent) => void
}) {
  return (
    <Pressable onLayout={e => onRowLayout(c.id, e)} onPress={() => onRowPress(c.id)} onLongPress={e => onRowLongPress(c.id, e)} delayLongPress={450}
      style={({ pressed }) => [s.row, { backgroundColor: sel ? cw.sel : pressed ? 'rgba(0,0,0,0.03)' : 'transparent' }]}>
      <WsAvatar c={c} />
      <View style={{ flex: 1, minWidth: 0, paddingVertical: 2 }}>
        <View style={s.line}>
          {c.member && <Crown size={14} color="#fbbf24" strokeWidth={2.2} />}
          <Text style={[s.rowName, { fontWeight: unread ? '600' : '500' }]} numberOfLines={1}>{c.name}</Text>
          <Text style={[s.rowTime, { color: unread ? cw.accent : cw.muted, fontWeight: unread ? '600' : '400' }]}>{listTime(c.at, timeFormat, t, lang)}</Text>
        </View>
        <View style={[s.line, { marginTop: 2 }]}>
          <View style={{ flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 4 }}>
            {draft ? (
              <Text style={s.preview} numberOfLines={1}>
                <Text style={{ fontWeight: '600', color: DRAFT }}>{t('Draft')}: </Text>{draft}
              </Text>
            ) : (<>
              {c.previewMine && <ListTicks status={c.previewStatus} />}
              <Text style={s.preview} numberOfLines={1}>{c.preview}</Text>
            </>)}
          </View>
          {isPinned && <Pin size={14} color={cw.muted} strokeWidth={2.2} style={{ transform: [{ rotate: '45deg' }] }} />}
          {unread && (typeof c.unread === 'number'
            ? <View style={s.count}><Text style={s.countText}>{c.unread}</Text></View>
            : <View style={s.dot} />)}
        </View>
        {(c.tags?.length || c.closed) ? (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 4, marginTop: 4 }}>
            {c.closed && <Text style={[s.tag, { backgroundColor: cw.chip, color: cw.sub }]}>{t('Closed')}</Text>}
            {c.tags?.map(tag => <Text key={tag} style={s.tag}>{tag}</Text>)}
          </View>
        ) : null}
      </View>
    </Pressable>
  );
});

/** OTHER chats with unread messages, for the badge on the back arrow. */
export const BackUnreadContext = createContext(0);

// ── Workspace ──────────────────────────────────────────────────────────────
export function ChatWorkspace({
  conversations: listed, draftKeyFor, activeId, onSelect, timeFormat = '12h', title, leading, loading, children, topInset = 0, bottomInset = 0,
  pinned = [], onPinnedChange, onMarkUnread, headerActions, overlay, menuExtras, onSearchChange, searchMatches, theme = 'light', onToggleTheme, onEndReached, loadingMore,
}: {
  /** The dashboard's light / dark mode (web ChatWorkspace theme). */
  theme?: 'light' | 'dark'
  /** The Moon / Sun switch beside "New group" (web onToggleTheme). */
  onToggleTheme?: () => void
  onSearchChange?: (q: string) => void
  searchMatches?: Set<string>
  /** The chat box's draft key for a conversation id (web draftKeyFor): a chat
   *  with unsent text says "Draft:", and one waiting in the outbox shows it. */
  draftKeyFor?: (id: string) => string | null
  conversations: WsConversation[]
  activeId: string | null
  onSelect: (id: string | null) => void
  timeFormat?: '12h' | '24h'
  title?: string
  leading?: ReactNode
  loading?: boolean
  /** The open conversation, drawn with the other unread count to hand. */
  children?: (backUnread: number) => ReactNode
  topInset?: number
  bottomInset?: number
  pinned?: string[]
  onPinnedChange?: (next: string[]) => void
  onMarkUnread?: (id: string, unread: boolean) => void
  headerActions?: ReactNode
  overlay?: ReactNode
  menuExtras?: (id: string) => WsMenuItem[]
  /** Scrolled near the bottom with every row drawn: load older chats
   *  (Messenger-style paging; the first load holds only the newest). */
  onEndReached?: () => void
  /** Older chats on their way: a line under the last row. */
  loadingMore?: boolean
}) {
  const wide = useWideChats();
  const { width, height } = useWindowDimensions();
  const { t, lang } = useChatT();
  // The list's last line, as WhatsApp shows it: a message still waiting in the
  // outbox is the latest thing in that chat, with a clock (⚠ if refused).
  const [boxN, bumpBox] = useState(0);
  useEffect(() => onOutbox(() => bumpBox(n => n + 1)), []);
  // Worked out again only when the list, the outbox or the language changes
  // (not on every redraw, e.g. each step of drawing the rows below).
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const overlaid = useMemo(() => listed.map(c => {
    const key = draftKeyFor?.(c.id);
    const box = key ? outboxFor(key) : [];
    const e = box[box.length - 1];
    if (!e) return c;
    const at = String((e.display as { created_at?: unknown }).created_at ?? new Date(e.at).toISOString());
    if ((Date.parse(at) || 0) < (Date.parse(c.at) || 0)) return c;
    const isPhoto = !!e.photoUrl || (!!e.file && (e.file.type || '').startsWith('image/'));
    const text = isPhoto ? `📷 ${e.body || t('Photo')}`
      : e.file ? String((e.display as { body?: unknown }).body || e.file.name || `📎 ${t('Attachment')}`)
      : e.body;
    return {
      ...c,
      preview: c.channel === 'whatsapp' ? text : `${t('You')}: ${text}`,
      previewMine: true,
      previewStatus: e.state === 'refused' ? 'failed' as const : 'pending' as const,
      at,
    };
  }), [listed, boxN, draftKeyFor, t]);
  // Unchanged conversations stay the same objects (and the list the same
  // list), so only the rows that changed are drawn again.
  const conversations = useStableList(overlaid);
  // Unsent text per chat, for the "Draft:" line — not for the chat that is open.
  const drafts = useDrafts();
  const draftOf = (id: string) => (draftKeyFor && id !== activeId
    ? drafts(draftKeyFor(id)).replace(/\s+/g, ' ').trim() : '');
  const draftTimes = useDraftTimes();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const openDraftAt = useMemo(() => (activeId && draftKeyFor ? draftTimes(draftKeyFor(activeId)) : 0), [activeId]);
  const hasMenu = !!onPinnedChange || !!onMarkUnread || !!menuExtras;
  const [filter, setFilter] = useState<Filter>('all');
  const [q, setQ] = useState('');
  const setQuery = (v: string) => { setQ(v); onSearchChange?.(v); };

  // ── Pins ──
  const present = useMemo(() => new Set(conversations.map(c => c.id)), [conversations]);
  const livePins = useMemo(() => pinned.filter(id => present.has(id)), [pinned, present]);
  const pinRank = useMemo(() => new Map(livePins.map((id, i) => [id, i])), [livePins]);
  const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const noticeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const showNotice = (text: string) => {
    setNotice(text);
    if (noticeTimer.current) clearTimeout(noticeTimer.current);
    noticeTimer.current = setTimeout(() => setNotice(null), 3500);
  };
  const togglePin = (id: string) => {
    setMenu(null);
    if (!onPinnedChange) return;
    if (pinRank.has(id)) { onPinnedChange(livePins.filter(x => x !== id)); return; }
    if (livePins.length >= MAX_PINNED_CHATS) {
      showNotice(t('You can pin up to {n} chats. Unpin one first.', { n: MAX_PINNED_CHATS }));
      return;
    }
    // Newest pin goes to the very top, as in WhatsApp.
    onPinnedChange([...livePins, id]);
  };
  const openMenu = (id: string, e: GestureResponderEvent) => {
    if (!hasMenu) return;
    // Keep the little menu on screen (web: both ways).
    const W = MENU_W, H = 8 + (onPinnedChange ? 44 : 0) + (onMarkUnread ? 44 : 0) + (menuExtras?.(id).length ?? 0) * 44;
    if (H === 8) return;
    const { pageX, pageY } = e.nativeEvent;
    setMenu({ id, x: Math.max(8, Math.min(pageX, width - W - 8)), y: Math.max(8, Math.min(pageY, height - H - 8)) });
  };
  const isUnread = (c: WsConversation) => c.unread === true || (typeof c.unread === 'number' && c.unread > 0);
  const unreadCount = useMemo(() => conversations.filter(isUnread).length, [conversations]);
  const backUnread = useMemo(() => conversations.filter(c => c.id !== activeId && isUnread(c)).length, [conversations, activeId]);
  const channels = useMemo(() => new Set(conversations.map(c => c.channel)), [conversations]);
  const pills = FILTERS.filter(([f]) => f !== 'team' || channels.has('team'));

  // A chat's place never moves BACK in time: highest time seen per chat wins.
  const seenAt = useRef(new Map<string, number>());
  const atOf = (c: WsConversation) => {
    const t = Date.parse(c.at) || 0;
    const hi = seenAt.current.get(c.id) ?? 0;
    if (t > hi) { seenAt.current.set(c.id, t); return t; }
    return hi;
  };
  const sortAt = (c: WsConversation) => Math.max(atOf(c),
    c.id === activeId ? openDraftAt : draftKeyFor ? draftTimes(draftKeyFor(c.id)) : 0);
  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const digits = needle.replace(/\D/g, '');
    // Each chat's time worked out once (not in every comparison of the sort).
    const atMemo = new Map<string, number>();
    const sortAtOnce = (c: WsConversation) => {
      let v = atMemo.get(c.id);
      if (v == null) { v = sortAt(c); atMemo.set(c.id, v); }
      return v;
    };
    return conversations
      .filter(c => {
        if (filter === 'closed') { if (!c.closed) return false; }
        else if (c.closed && filter !== 'all') return false;
        if (filter === 'unread' && !isUnread(c)) return false;
        if ((filter === 'whatsapp' || filter === 'booking' || filter === 'web' || filter === 'team') && c.channel !== filter) return false;
        if (c.idle && filter !== 'team' && !needle) return false;
        if (!needle) return true;
        if (searchMatches?.has(c.id)) return true;
        const hay = [c.name, c.preview, ...(c.tags ?? [])].join(' ').toLowerCase();
        return hay.includes(needle) || (digits.length >= 3 && (c.phone ?? '').replace(/\D/g, '').includes(digits));
      })
      // Pinned first (latest pin on top), then newest message first.
      .sort((a, b) => {
        const pa = pinRank.get(a.id), pb = pinRank.get(b.id);
        if (pa != null || pb != null) return (pb ?? -1) - (pa ?? -1);
        return (sortAtOnce(b) - sortAtOnce(a)) || a.id.localeCompare(b.id);
      });
  }, [conversations, filter, q, pinRank, searchMatches, draftTimes, activeId, openDraftAt]); // eslint-disable-line react-hooks/exhaustive-deps

  const hasActive = !!activeId;

  // ── Keep the list where you were looking (web ChatWorkspace) ──
  // Leaving a chat with a draft moves that chat to the top, and on a phone the
  // list is put away while a chat is open, so coming back started at the top
  // every time. The first row in view (and its distance from the top) is
  // remembered as you scroll and when a chat is opened, and put back whenever
  // the list comes back or re-sorts: the chat with the draft rises to the top,
  // the rest of the list stays where it was. Already at the very top: stay at
  // the top (that's where the draft chat now is).
  const listRef = useRef<ComponentRef<typeof ScrollView>>(null);
  const searchRef = useRef<ComponentRef<typeof TextInput>>(null);
  const scrollY = useRef(0);
  const rowAt = useRef(new Map<string, { y: number; h: number }>());
  const anchorRef = useRef<{ id: string; off: number } | null>(null);
  const restoreRef = useRef(false);
  const listShown = wide || !hasActive;
  // A chat sliding in or out over the list (phone).
  const [moving, setMoving] = useState(false);
  const listShownRef = useRef(listShown);
  listShownRef.current = listShown;
  const noteAnchor = (skip?: string | null) => {
    if (!listShown) return;                          // hidden (a chat is open)
    if (scrollY.current < 4) { anchorRef.current = null; return; }
    const rows = shown.map(c => ({ id: c.id, r: rowAt.current.get(c.id) })).filter(x => x.r) as { id: string; r: { y: number; h: number } }[];
    for (const { id, r } of rows) {
      if (r.y + r.h <= scrollY.current) continue;
      // Not the chat being opened: that one may jump to the top with a draft.
      if (id === skip) continue;
      anchorRef.current = { id, off: r.y - scrollY.current };
      return;
    }
  };
  const select = (id: string) => { noteAnchor(id); onSelect(id); };
  const order = shown.map(c => c.id).join(',');
  const restore = () => {
    const a = anchorRef.current;
    if (!a) {
      restoreRef.current = false;
      if (scrollY.current !== 0) listRef.current?.scrollTo({ y: 0, animated: false });
      return;
    }
    const r = rowAt.current.get(a.id);
    if (!r) return;                                  // not laid out yet
    restoreRef.current = false;
    const y = Math.max(0, r.y - a.off);
    if (Math.abs(y - scrollY.current) > 1) { scrollY.current = y; listRef.current?.scrollTo({ y, animated: false }); }
  };
  useEffect(() => {
    if (!listShown) return;
    // Put back once the rows are laid out in their new places (a row whose
    // place changed reports it through onRowLayout); a last try shortly after
    // for one whose place didn't change.
    restoreRef.current = true;
    if (!anchorRef.current) restore();
    const tm = setTimeout(() => { if (restoreRef.current) restore(); restoreRef.current = false; }, 150);
    return () => clearTimeout(tm);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [order, hasActive]);
  const onRowLayout = (id: string, e: LayoutChangeEvent) => {
    const { y, height: h } = e.nativeEvent.layout;
    rowAt.current.set(id, { y, h });
    if (restoreRef.current && (!anchorRef.current || anchorRef.current.id === id)) restore();
  };
  const menuConv = menu ? conversations.find(c => c.id === menu.id) : undefined;

  // The rows' handlers never change (each row is memoised), and always run
  // the latest code.
  const rowLayout = useLatest(onRowLayout);
  const rowPress = useLatest(select);
  const rowLongPress = useLatest(openMenu);
  // Today's date: a row's "10:30 AM" turns into "Yesterday" after midnight.
  const today = new Date().toDateString();

  // Drawn a screenful first, the rest after it in small batches (see
  // FIRST_ROWS), so opening the list never holds the phone up drawing
  // hundreds of rows at once. Always drawn at least down to the
  // row the list is put back to, so it is laid out for the restore above.
  // A new filter or search starts again from a screenful too.
  const drawKey = `${filter}|${q}`;
  const [drawUpTo, setDrawUpTo] = useState({ key: drawKey, n: FIRST_ROWS });
  const drawLimit = drawUpTo.key === drawKey ? drawUpTo.n : FIRST_ROWS;
  const anchorAt = anchorRef.current ? shown.findIndex(c => c.id === anchorRef.current!.id) : -1;
  const drawCount = Math.max(drawLimit, anchorAt + FIRST_ROWS);
  const drawn = drawCount >= shown.length ? shown : shown.slice(0, drawCount);
  // On a phone the list stays built (hidden) while a chat is open, so coming
  // back has nothing to draw: the steps only pause while it is hidden.
  // Nor while the Chats page is kept built behind another page.
  const pageActive = usePageActive();
  useEffect(() => {
    // Nor while a chat slides over it: a batch of new rows landing mid-slide
    // was a 60–80 ms hitch (trace, 2026-12-29, just after the app opened).
    if (!listShown || moving || !pageActive || drawCount >= shown.length) return;
    const tm = setTimeout(() => setDrawUpTo(d => (d.key === drawKey && d.n > drawCount ? d : { key: drawKey, n: drawCount + MORE_ROWS })),
      drawCount < EAGER_ROWS ? MORE_ROWS_GAP_MS : LATER_ROWS_GAP_MS);
    return () => clearTimeout(tm);
  }, [listShown, moving, pageActive, drawCount, shown.length, drawKey]);
  /** Scrolled close to the last row drawn: draw on straight away. */
  const drawAhead = (offsetY: number, viewH: number, contentH: number) => {
    if (drawCount >= shown.length || offsetY + viewH * 2 < contentH) return;
    const n = drawCount + MORE_ROWS * 2;
    setDrawUpTo(d => (d.key === drawKey && d.n >= n ? d : { key: drawKey, n }));
  };

  const list = (
    <View style={[s.aside, wide ? { width: width >= 1024 ? 370 : 320, borderRightWidth: 1, borderRightColor: cw.line } : { flex: 1 }]}>
      <View style={[s.headBlock, { paddingTop: topInset + 14 }]}>
        {leading}
        <Text style={s.title}>{title ?? t('Chats')}</Text>
        {headerActions}
        {onToggleTheme && (
          <Pressable onPress={onToggleTheme} hitSlop={4}
            accessibilityLabel={theme === 'dark' ? t('Switch to light mode') : t('Switch to dark mode')}
            style={{ width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' }}>
            {theme === 'dark' ? <Sun size={18} color={cw.sub} strokeWidth={2} /> : <Moon size={18} color={cw.sub} strokeWidth={2} />}
          </Pressable>
        )}
      </View>
      <View style={s.searchWrap}>
        <View style={s.search}>
          <Search size={16} color={cw.sub} strokeWidth={2} />
          <TextInput ref={searchRef} value={q} onChangeText={setQuery} placeholder={t('Search name, phone or message')} placeholderTextColor={cw.muted}
            style={s.searchInput} autoCorrect={false} />
          {!!q && (
            <Pressable onPress={() => setQuery('')} hitSlop={8} accessibilityLabel={t('Clear search')}>
              <X size={16} color={cw.sub} strokeWidth={2} />
            </Pressable>
          )}
        </View>
      </View>
      <View style={s.pillsWrap}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6, paddingHorizontal: 12 }}>
          {pills.map(([f, lbl]) => {
            const on = filter === f;
            return (
              <Pressable key={f} onPress={() => setFilter(f)}
                style={[s.pill, { backgroundColor: on ? cw.accentSoft : cw.chip, borderColor: on ? cw.accent : 'transparent' }]}>
                <Text style={{ fontSize: 12.5, fontWeight: '500', color: on ? cw.accent : cw.chipText }}>
                  {t(lbl)}{f === 'unread' && unreadCount > 0 ? ` ${unreadCount}` : ''}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
      </View>
      <ScrollView ref={listRef} style={{ flex: 1 }} contentContainerStyle={{ paddingBottom: bottomInset }} keyboardShouldPersistTaps="handled"
        scrollEventThrottle={64}
        onScroll={e => {
          const { contentOffset, layoutMeasurement, contentSize } = e.nativeEvent;
          scrollY.current = contentOffset.y;
          // (The list kept hidden under an open chat keeps the handler it was
          // last drawn with: it notes nothing while hidden.)
          if (!listShownRef.current) return;
          if (!restoreRef.current) noteAnchor(activeId);
          drawAhead(contentOffset.y, layoutMeasurement.height, contentSize.height);
          if (onEndReached && !q && drawCount >= shown.length && contentOffset.y + layoutMeasurement.height * 2 >= contentSize.height) onEndReached();
        }}>
        {shown.length === 0 ? (
          <Text style={s.empty}>
            {loading ? t('Loading chats…') : q ? `${t('No chats match')} "${q}".` : filter === 'unread' ? t("You're all caught up.") : t('No chats here yet.')}
          </Text>
        ) : drawn.map(c => {
          const draft = draftOf(c.id);
          return (
            <WsRow key={c.id} c={c} sel={c.id === activeId} unread={isUnread(c)} isPinned={pinRank.has(c.id)}
              draft={draft} timeFormat={timeFormat} t={t} lang={lang} day={today}
              onRowLayout={rowLayout} onRowPress={rowPress} onRowLongPress={rowLongPress} />
          );
        })}
        {loadingMore && shown.length > 0 && !q && <Text style={s.more}>{t('Loading older chats…')}</Text>}
      </ScrollView>
      {notice && <View style={s.notice}><Text style={{ fontSize: 13, color: cw.text }}>{notice}</Text></View>}
    </View>
  );

  // ── Phone: a chat slides in from the right and back out (as the staff
  // chats, which open as their own screen: Android's slide_from_right). The
  // list stays underneath while it moves, and the chat on its way out is
  // the last one drawn.
  const slide = useRef(new Animated.Value(hasActive ? 1 : 0)).current;
  // The open chat itself (not the box around it), kept for its slide out.
  const lastChat = useRef<ReactNode>(null);
  const wasActive = useRef(hasActive);
  useLayoutEffect(() => {
    if (wasActive.current === hasActive) return;
    wasActive.current = hasActive;
    if (wide) { slide.setValue(hasActive ? 1 : 0); return; }
    setMoving(true);
    slide.stopAnimation();
    // Opening: the chat takes a moment to build, and a slide started now ran
    // out while it was being drawn (it jumped in). It starts once the chat
    // has been laid out (onPaneLayout), a frame later.
    if (hasActive) {
      slideOpenPending.current = true;
      // Reopened while still sliding away (no new layout comes): go now.
      setTimeout(() => { if (slideOpenPending.current) { slideOpenPending.current = false; runSlide(1); } }, 250);
      return;
    }
    runSlide(0);
  }, [hasActive, wide, slide]);
  const slideOpenPending = useRef(false);
  const runSlide = (to: 0 | 1) => {
    Animated.timing(slide, {
      toValue: to,
      // Android's own slide_from_right (the customer app's and the staff
      // chats'): config_mediumAnimTime, accelerate-decelerate.
      duration: 400,
      easing: ACCEL_DECEL,
      useNativeDriver: true,
    }).start(({ finished }) => { if (finished) { setMoving(false); if (!to) lastChat.current = null; } });
  };
  const onPaneLayout = () => {
    if (!slideOpenPending.current) return;
    slideOpenPending.current = false;
    requestAnimationFrame(() => requestAnimationFrame(() => runSlide(1)));
  };
  // Also true for the very first drawing after Back, before the effect above
  // has set `moving`: without it that drawing had no chat on screen, so React
  // took the chat apart and built it again for the slide out — a whole chat
  // (wallpaper, bubbles) on every Back, the stutter at the start of the slide
  // (trace, 2026-12-29).
  // eslint-disable-next-line react-hooks/refs -- read to bridge the one drawing before the effect runs
  const leaving = !wide && !hasActive && (moving || wasActive.current);

  const open = hasActive && children ? <BackUnreadContext.Provider value={backUnread}>{children(backUnread)}</BackUnreadContext.Provider> : null;
  // The chat on its way out sits exactly where it sat while open, so React
  // keeps it as it is. It used to be the whole pane, one box deeper: React
  // took the chat apart and built a new one for the slide out, drawn for a
  // frame before it was laid out (the messages jumped up on every back
  // swipe), and the rebuild was a hitch of its own (video, 2026-12-29).
  // eslint-disable-next-line react-hooks/refs -- the chat on screen, kept for its slide out
  if (open && !wide) lastChat.current = open;
  const pane = (
    <View style={{ flex: 1, minWidth: 0, backgroundColor: cw.bg }}>
      {leaving ? lastChat.current : open ?? (
        <View style={s.emptyPane}>
          <View style={s.emptyIcon}><MessageCircle size={32} color={cw.accent} strokeWidth={1.8} /></View>
          <Text style={{ fontSize: 17, fontWeight: '600', color: cw.text, textAlign: 'center' }}>{t('Pick a chat to reply')}</Text>
          <Text style={{ fontSize: 13, marginTop: 6, color: cw.sub, textAlign: 'center', maxWidth: 320 }}>
            {t('WhatsApp messages, booking chats with your crew and website enquiries all land here.')}
          </Text>
        </View>
      )}
    </View>
  );

  // Phone: while a chat is open the list stays built underneath it, unseen,
  // untouchable and out of the screen reader's way, and isn't redrawn (the
  // same element is handed back, so React skips it) — "Back to chats" only
  // shows it again, and opening a chat doesn't take it apart. It keeps its
  // size, so its scroll position stays as it was (the restore above still
  // runs on the way back). Opened straight into a chat (a notification), the
  // list is first built on the way back, as before.
  const kept = useRef<ReactNode>(null);
  // eslint-disable-next-line react-hooks/refs -- only the last element drawn is kept; nothing is read from it while drawing
  if (listShown) kept.current = list;
  // Hidden once a chat has finished sliding over it (seen while it moves).
  const listHidden = !listShown && !moving;
  const listEl = listShown ? list : kept.current;
  // What taking the list apart used to do on the way into a chat: the search
  // box lets go of the keyboard, and a notice under the list goes.
  useEffect(() => {
    if (!listHidden) return;
    searchRef.current?.blur();
    setNotice(null);
  }, [listHidden]);

  return (
    <View style={{ flex: 1, flexDirection: 'row', backgroundColor: '#fff' }}>
      <Animated.View style={[listHidden ? s.listHidden : wide ? s.listWide : s.listPhone,
        !wide && { transform: [{ translateX: slide.interpolate({ inputRange: [0, 1], outputRange: [0, -width] }) }] }]}
        pointerEvents={listHidden || !listShown ? 'none' : 'auto'}
        importantForAccessibility={listHidden ? 'no-hide-descendants' : 'auto'} accessibilityElementsHidden={listHidden}>
        {listEl}
      </Animated.View>
      {wide ? pane : (hasActive || leaving) && (
        <Animated.View style={[StyleSheet.absoluteFill, { transform: [{ translateX: slide.interpolate({ inputRange: [0, 1], outputRange: [width, 0] }) }] }]}
          pointerEvents={hasActive ? 'auto' : 'none'} onLayout={onPaneLayout}>
          {pane}
        </Animated.View>
      )}
      {menu && (
        <Modal transparent visible animationType="fade" onRequestClose={() => setMenu(null)} statusBarTranslucent>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setMenu(null)}>
            <View style={[s.menu, { left: menu.x, top: menu.y }]}>
              {onMarkUnread && (() => {
                const un = !!menuConv?.unread;
                return (
                  <Pressable onPress={() => { const id = menu.id; setMenu(null); onMarkUnread(id, !un); }} style={({ pressed }) => [s.menuItem, pressed && { backgroundColor: cw.field }]}>
                    {un ? <MailOpen size={16} color={cw.sub} strokeWidth={2} /> : <MessageSquareDot size={16} color={cw.sub} strokeWidth={2} />}
                    <Text style={s.menuText}>{un ? t('Mark as read') : t('Mark as unread')}</Text>
                  </Pressable>
                );
              })()}
              {onPinnedChange && (
                <Pressable onPress={() => togglePin(menu.id)} style={({ pressed }) => [s.menuItem, pressed && { backgroundColor: cw.field }]}>
                  {pinRank.has(menu.id) ? <PinOff size={16} color={cw.sub} strokeWidth={2} /> : <Pin size={16} color={cw.sub} strokeWidth={2} />}
                  <Text style={s.menuText}>{pinRank.has(menu.id) ? t('Unpin chat') : t('Pin chat')}</Text>
                </Pressable>
              )}
              {menuExtras?.(menu.id).map(item => (
                <Pressable key={item.label} onPress={() => { setMenu(null); item.onSelect(); }} style={({ pressed }) => [s.menuItem, pressed && { backgroundColor: cw.field }]}>
                  {item.icon}
                  <Text style={[s.menuText, item.danger && { color: cw.danger }]}>{item.label}</Text>
                </Pressable>
              ))}
            </View>
          </Pressable>
        </Modal>
      )}
      {overlay}
    </View>
  );
}

const s = StyleSheet.create({
  // The list's holder: lays the list out exactly as when it sat in the row
  // itself (wide: its own width, full height; phone: the whole screen).
  listWide: { flexDirection: 'row' },
  listPhone: { flex: 1, flexDirection: 'row' },
  listHidden: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, flexDirection: 'row', opacity: 0 },
  badge: { position: 'absolute', right: -2, bottom: -2, width: 18, height: 18, borderRadius: 9, alignItems: 'center', justifyContent: 'center', backgroundColor: '#fff' },
  aside: { backgroundColor: '#fff', minHeight: 0 },
  headBlock: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16, paddingBottom: 8, backgroundColor: '#fff' },
  title: { flex: 1, fontSize: 20, fontWeight: '700', letterSpacing: -0.2, color: cw.text },
  searchWrap: { paddingHorizontal: 12, paddingBottom: 8, backgroundColor: '#fff' },
  search: { flexDirection: 'row', alignItems: 'center', gap: 8, borderRadius: 8, paddingHorizontal: 12, height: 36, backgroundColor: cw.field },
  searchInput: { flex: 1, minWidth: 0, fontSize: 14, color: cw.text, paddingVertical: 0 },
  pillsWrap: { paddingBottom: 10, backgroundColor: '#fff', borderBottomWidth: 1, borderBottomColor: cw.line },
  pill: { borderRadius: 999, paddingHorizontal: 12, height: 28, justifyContent: 'center', borderWidth: 1 },
  more: { textAlign: 'center', color: cw.sub, fontSize: 13, paddingVertical: 16 },
  empty: { paddingHorizontal: 24, paddingVertical: 56, textAlign: 'center', fontSize: 13, color: cw.sub },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 14, paddingVertical: 10 },
  line: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  rowName: { flex: 1, fontSize: 15.5, color: cw.text },
  rowTime: { fontSize: 12 },
  preview: { flexShrink: 1, fontSize: 14, color: cw.sub },
  count: { minWidth: 20, height: 20, paddingHorizontal: 6, borderRadius: 10, backgroundColor: cw.accent, alignItems: 'center', justifyContent: 'center' },
  countText: { fontSize: 11.5, fontWeight: '700', color: '#fff' },
  dot: { width: 12, height: 12, borderRadius: 6, backgroundColor: cw.accent },
  tag: { fontSize: 10.5, fontWeight: '600', paddingHorizontal: 6, paddingVertical: 1, borderRadius: 4, backgroundColor: cw.tag, color: cw.tagText, overflow: 'hidden' },
  notice: { position: 'absolute', left: 12, right: 12, bottom: 12, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 10, backgroundColor: '#fff', elevation: 6, shadowColor: '#000', shadowOpacity: 0.15, shadowRadius: 10 },
  emptyPane: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 32 },
  emptyIcon: { width: 64, height: 64, borderRadius: 16, alignItems: 'center', justifyContent: 'center', backgroundColor: cw.accentSoft, marginBottom: 16 },
  menu: { position: 'absolute', width: MENU_W, backgroundColor: '#fff', borderRadius: 12, paddingVertical: 4, elevation: 10, shadowColor: '#000', shadowOpacity: 0.2, shadowRadius: 14 },
  menuItem: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 14, height: 44 },
  menuText: { fontSize: 14, color: cw.text },
});
