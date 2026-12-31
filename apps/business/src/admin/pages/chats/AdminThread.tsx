// The admin Chats page's open conversation: a copy of the staff app's
// components/ChatThread.tsx (the web ChatWorkspace look: WsConvHeader +
// ChatPanel appearance="workspace"), with what the office's web pane has on
// top — a back arrow that returns to the list (not the app's router), buttons
// on the right of the header (Quick Book, WhatsApp, Open / End chat, group
// settings), the office's own messages on the right, and quick replies.
import { usePageActive } from '@/admin/pageActive';
import * as Clipboard from 'expo-clipboard';
import { ChevronDown, ChevronLeft, Crown, Pin, X } from 'lucide-react-native';
import * as DocumentPicker from 'expo-document-picker';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ActivityIndicator, Animated, BackHandler, Easing, FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { Image } from 'expo-image';
import { KeyboardController } from 'react-native-keyboard-controller';
import Reanimated, { useAnimatedProps, useAnimatedStyle, useSharedValue } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AlbumBubble, DayPill, MessageBubble, type BubbleRect } from './AdminBubble';
import { AdminComposer as Composer, liftOf, type ChatLift, type ComposerFill, type StagedPhoto } from './AdminComposer';
import { AdminLightbox } from './AdminLightbox';
import { ClassicBubble, ClassicDay, ClassicNote } from './ClassicBubble';
import { FileViewer } from './FileViewer';
import { useLatest } from './stable';
import { ask, tell } from '../../dialogs';
import { readDraft } from '../../web/chatDrafts';
import { flushOutbox, onOutbox, outboxFor, outboxHas, outboxSending, removeOutbox, retryOutbox } from '../../web/chatOutbox';
import type { Recording } from '@/components/chat/Voice';
import { dayKey, dayLabel, fmtMsgTime, nameSlots, quoteSnippet, senderName, whoKey, type Msg, type Row as BaseRow } from '@/components/chat/format';
import { MentionContext } from '@/components/chat/LinkText';
import { pickPhotos, type PickedPhoto } from '@/components/chat/pickPhotos';
import { Wallpaper } from '@/components/chat/Wallpaper';
import { cw } from '@/components/chatUi';
import type { QuickReply } from '../../web/quickReplies';
import type { ChatMessage } from '@/lib/chat';
import { useT } from '@/lib/chatText';
import { mentionPattern, myFirstNames, withFirstNames, type Mentionable } from '@/lib/mentions';

// As WhatsApp (and the web): edit within 15 minutes, delete within 2 days.
const EDIT_WINDOW_MS = 15 * 60 * 1000;
const DELETE_WINDOW_MS = 2 * 24 * 60 * 60 * 1000;
const age = (m: Msg) => new Date().getTime() - new Date(m.created_at).getTime();
const isPinned = (m: Msg) => !!m.pinned_until && !m.deleted_at && new Date(m.pinned_until).getTime() > new Date().getTime();
/** A fresh number each call, to hand the box new text. */
const stamp = () => Date.now();
const sent = (m: Msg) => !m.pending && !m.failed;

export function AdminThread({ noBody = false, draftKey, msgActions, bubbleExtra, fillText, onCartLookup, onSendDocument, hideHeader = false, canReply = true, classic = false, name, backUnread = 0, subtitle, subtitleWarn, member, banner, messages, loading, error, canSend, closedNote, emptyHint, placeholder, onSendText, onSendPhotos, onSendVoice, onRetry, onError, timeFormat, onEdit, onDelete, onPin, mentionables, myMentionNames, onBack, showBack = true, avatarNode, onOpenContact, right, topInset = 0, quickReplies, onSendPhotoUrl, onLoadEarlier, loadingEarlier }: {
  /** The conversation (web draftKey): its draft, and its messages waiting in
   *  the outbox (shown here even after the app was closed). */
  draftKey?: string | null;
  /** Extra actions in a message's menu ("Check coverage"). */
  msgActions?: (m: Msg) => { label: string; onPress: () => void }[];
  /** Under a bubble's words (the coverage badge). */
  bubbleExtra?: (m: Msg) => ReactNode;
  /** Put this text in the message box (never sent by itself). */
  fillText?: { text: string; at: number } | null;
  /** A WhatsApp cart never looked up: ask for its names and pictures. */
  onCartLookup?: (m: Msg) => void;
  /** Header only, nothing under it (web: a booking chat whose section
   *  renders nothing because customer chat is switched off). */
  noBody?: boolean;
  /** A document picked with "+" → Document. Omit to leave it out. */
  onSendDocument?: (file: { uri: string; name: string; type: string }, replyToId: string | null) => void;
  /** No header (the booking details window's compact chat). */
  hideHeader?: boolean;
  /** Reply to a message (swipe / menu) and the emoji button. Off in the
   *  booking details' chat box (web ChatPanel classic look: canReply false,
   *  no emoji picker, no voice notes). */
  canReply?: boolean;
  /** The web ChatPanel's classic look (the booking details' chat box):
   *  ClassicBubble, no albums, a plain white background. */
  classic?: boolean;
  onBack: () => void;
  /** Phones show the back arrow; the wide two-pane layout has the list beside it (web md:hidden). */
  showBack?: boolean;
  avatarNode: ReactNode;
  /** Tapping the picture or name opens the contact (Customer Details). */
  onOpenContact?: () => void;
  /** Buttons on the right of the header. */
  right?: ReactNode;
  /** Status-bar room above the header when the page is full screen. */
  topInset?: number;
  subtitleWarn?: boolean;
  /** The business's saved answers (web: "/" in the composer). */
  quickReplies?: QuickReply[];
  /** A quick reply's saved photo, sent by its stored address. */
  onSendPhotoUrl?: (url: string) => void;
  /** Older messages on request (web "Load earlier messages"). */
  onLoadEarlier?: () => void;
  loadingEarlier?: boolean;
  name: string;
  /** Other chats with unread messages, shown on the back arrow. */
  backUnread?: number;
  subtitle?: string;
  /** Active member: the crown before the name. */
  member?: boolean;
  /** Strip under the header (the booking's crew, a "request sent" note). */
  banner?: ReactNode;
  messages: ChatMessage[];
  loading?: boolean;
  error?: string | null;
  canSend: boolean;
  /** Shown in place of the composer when the chat is read-only. */
  closedNote?: string | null;
  /** The pill in an empty thread (default "No messages yet."). */
  emptyHint?: string;
  placeholder?: string;
  /** `replyToId`: the message it answers; `mentions`: who it @mentions. */
  onSendText: (body: string, replyToId: string | null, mentions: string[]) => void;
  /** Photos picked with "+", in order. Omit to hide "+". */
  onSendPhotos?: (files: PickedPhoto[], replyToId: string | null) => void;
  /** A finished voice recording. Omit to hide the mic. */
  onSendVoice?: (rec: Recording, replyToId: string | null) => void;
  /** Change the words of one of my own text messages (rejects with a message). */
  onEdit?: (m: Msg, text: string) => Promise<void>;
  /** Delete one of my own messages for everyone. */
  onDelete?: (m: Msg) => Promise<void>;
  /** Pin any message for 1, 7 or 30 days; null unpins. */
  onPin?: (m: Msg, days: 1 | 7 | 30 | null) => Promise<void>;
  /** Group chats: who can be @mentioned (never me), and the names meaning me. */
  mentionables?: Mentionable[];
  myMentionNames?: string[];
  /** "Tap to retry" on a message that did not get through. */
  onRetry?: (m: ChatMessage) => void;
  /** A picker problem (no permission). */
  onError?: (message: string) => void;
  timeFormat: '12h' | '24h';
}) {
  const { t } = useT();
  const insets = useSafeAreaInsets();
  // Room for the keyboard / emoji panel (Composer ChatLift): the body slides
  // up as one piece and is never resized.
  const room: ChatLift = {
    progress: useSharedValue(0), kbFull: useSharedValue(0), emojiOn: useSharedValue(0), panelFull: useSharedValue(0),
    searchOn: useSharedValue(0), navGap: useSharedValue(0), pad: useSharedValue(0), panel: useSharedValue(0),
  };
  // Taller than the screen by the panel, which waits under the bar.
  const reachStyle = useAnimatedStyle(() => ({ marginBottom: -room.panel.get() }));
  const slideStyle = useAnimatedStyle(() => ({ transform: [{ translateY: -liftOf(room) }] }));
  // While it slides, Android keeps the message list as one ready-drawn
  // picture and only moves it (2026-12-16: redrawing every bubble on each
  // frame of the slide dropped frames on slower phones). Off at rest, so
  // scrolling draws as usual.
  const layerProps = useAnimatedProps(() => {
    const p = room.progress.get(), e = room.emojiOn.get();
    return { renderToHardwareTextureAndroid: (p > 0.001 && p < 0.999) || (e > 0.001 && e < 0.999) };
  });
  const padStyle = useAnimatedStyle(() => ({ height: room.pad.get() }));
  const pinStyle = useAnimatedStyle(() => ({ transform: [{ translateY: liftOf(room) }] }));
  const list = useRef<FlatList<Row>>(null);
  const [showJump, setShowJump] = useState(false);
  const [photo, setPhoto] = useState<{ urls: string[]; index: number } | null>(null);

  // The outbox (web ChatPanel): this conversation's waiting messages even when
  // the chat's own list no longer has them, and what the outbox did with
  // this chat's own bubbles before the chat's next refresh catches up.
  const [, bumpBox] = useState(0);
  const [sentIds] = useState(() => new Set<string>());
  const [refusedIds] = useState(() => new Map<string, string>());
  useEffect(() => onOutbox(ev => {
    if (ev.type === 'sent') { sentIds.add(ev.id); refusedIds.delete(ev.id); }
    if (ev.type === 'refused') { refusedIds.set(ev.id, ev.reason); sentIds.delete(ev.id); }
    bumpBox(n => n + 1);
  }), [sentIds, refusedIds]);
  const queued = outboxFor(draftKey);
  const incomingIds = new Set((messages as Msg[]).map(m => String(m.id)));
  const offlineFail = (m: Msg) => typeof m.failed === 'string' && /no connection/i.test(m.failed);
  const shownIncoming = (messages as Msg[]).map(m => {
    const id = String(m.id);
    if (!m.pending && !m.failed) return m;
    if (sentIds.has(id)) return { ...m, pending: false, failed: null };
    if (refusedIds.has(id)) return { ...m, pending: false, failed: refusedIds.get(id)! };
    if (offlineFail(m)) return { ...m, pending: true, failed: null };
    return m;
  });
  const back: Msg[] = queued.filter(e => !incomingIds.has(e.id) && !sentIds.has(e.id)).map(e => {
    const isPhoto = !!e.photoUrl || (!!e.file && (e.file.type || '').startsWith('image/'));
    const photo = e.photoUrl || (isPhoto ? e.file?.uri : null) || null;
    const refused = e.state === 'refused' && !outboxSending(e.id);
    return {
      ...(e.display as Partial<Msg>),
      id: e.id,
      body: isPhoto ? (photo ? (e.body || '') : `📷 ${t('Photo')}`) : (String((e.display as { body?: unknown }).body ?? '') || e.body),
      image_url: isPhoto ? photo : null,
      reply_to_id: e.replyToId ?? null,
      pending: !refused,
      failed: refused ? (e.reason || 'not sent') : null,
    } as Msg;
  });
  const onlyInBox = (m: Msg) => outboxHas(String(m.id)) && !incomingIds.has(String(m.id));
  const retryAny = (m: Msg) => {
    if (onlyInBox(m)) { retryOutbox(String(m.id)); return; }
    if (offlineFail(m) && outboxHas(String(m.id))) { void flushOutbox(); return; }
    onRetry?.(m);
  };
  const shownKey = `${(messages as Msg[]).length}|${back.map(b => `${b.id}:${b.pending ? 1 : 0}`).join(',')}|${sentIds.size}|${refusedIds.size}`;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const msgs = useMemo(() => (back.length ? [...shownIncoming, ...back] : shownIncoming), [messages, shownKey]);
  const rows = useMemo(() => buildRowsAdmin(msgs, classic), [msgs, classic]);
  // A group chat (a booking, where crew write too) names every sender; a
  // one-to-one thread doesn't name the customer (web ChatPanel `group`).
  const group = useMemo(() => msgs.some(m => m.sender_type === 'staff'), [msgs]);
  const slots = useMemo(() => nameSlots(msgs), [msgs]);
  const byId = useMemo(() => new Map(msgs.map(m => [String(m.id), m])), [msgs]);

  // The list is drawn newest-first and flipped (inverted), so it starts at the
  // latest message with no scrolling on open; the bottom is offset 0.
  const shownRows = useMemo(() => [...rows].reverse(), [rows]);
  const PIN_SETTLE_MS = 600;
  // The pinned date (WhatsApp, web ChatPanel): the day of the top message on
  // screen, hidden while that day's own date chip is in view.
  const dayAt = useMemo(() => {
    const out: string[] = new Array(shownRows.length);
    let cur = '';
    for (let i = shownRows.length - 1; i >= 0; i--) {
      const r = shownRows[i];
      if (r.kind === 'day') cur = r.label;
      out[i] = cur;
    }
    return out;
  }, [shownRows]);
  const [pinned, setPinned] = useState('');
  const dayAtRef = useRef(dayAt);
  useEffect(() => { dayAtRef.current = dayAt; }, [dayAt]);
  // FlatList wants this one function for the list's whole life.
  const onViewable = useCallback(({ viewableItems }: { viewableItems: { index?: number | null; item: Row }[] }) => {
    const seen = viewableItems.filter((v) => v.index != null);
    if (!seen.length) return;
    const top = seen.reduce((a, b) => ((b.index ?? 0) > (a.index ?? 0) ? b : a));
    const label = dayAtRef.current[top.index ?? 0] ?? '';
    const chipShown = seen.some((v) => v.item.kind === 'day' && v.item.label === label);
    const next = chipShown ? '' : label;
    // Just opened, the first answer comes before every message is measured and
    // can name the wrong day ("Today" for a moment, then "Yesterday"): the
    // first moment's answers wait, and only the settled one shows.
    const wait = PIN_SETTLE_MS - (Date.now() - openedAt.current);
    if (wait > 0) {
      pinLater.current = next;
      if (!pinTimer.current) pinTimer.current = setTimeout(() => { pinTimer.current = null; setPinned(pinLater.current); }, wait);
      return;
    }
    setPinned(next);
  }, []);
  const openedAt = useRef(Date.now());
  // While the chat slides in, only its first screenful is built: the list
  // used to go on building more bubbles mid-slide, and those batches were
  // the 35–57 ms hitches of opening a chat (trace, 2026-12-29). The rest is
  // built once it has arrived (the slide waits a frame or two, then 400 ms).
  const [arrived, setArrived] = useState(false);
  useEffect(() => { const tm = setTimeout(() => setArrived(true), 800); return () => clearTimeout(tm); }, []);
  const pinLater = useRef('');
  const pinTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (pinTimer.current) clearTimeout(pinTimer.current); }, []);
  const toEnd = (animated: boolean) => list.current?.scrollToOffset({ offset: 0, animated });
  const openPhoto = useCallback((urls: string[], index: number) => setPhoto({ urls, index }), []);
  // The bubbles' handlers never change (each bubble is memoised) and always
  // run the latest code, so a redraw of the chat (a parent's refresh, the
  // pinned date, the jump button) doesn't redraw every bubble.
  const retry = useLatest((m: Msg) => retryAny(m));
  const removeQueued = useCallback((m: Msg) => removeOutbox(String(m.id)), []);

  // ── Reply, edit and the message menu (web ChatPanel) ──
  const [replyTo, setReplyTo] = useState<Msg | null>(null);
  const [editing, setEditing] = useState<Msg | null>(null);
  const [fill, setFill] = useState<ComposerFill | null>(null);
  // Photos picked with "+", handed to the box's tray (web addFiles).
  const [addPhotos, setAddPhotos] = useState<{ files: PickedPhoto[]; at: number } | null>(null);
  // A PDF open in the chat's own viewer (web pdfView).
  const [fileView, setFileView] = useState<{ url: string; name: string } | null>(null);
  const openFile = useCallback((m: Msg) => { if (m.file_url) setFileView({ url: m.file_url, name: m.file_name || t('Attachment') }); }, [t]);
  // The held message, where its bubble is, and the row it was drawn in.
  const [menu, setMenu] = useState<{ m: Msg; rect: BubbleRect; row: Row; kb: number } | null>(null);
  const menuFor = menu?.m ?? null;
  const [frame, setFrame] = useState({ w: 0, h: 0 });
  const [pinStep, setPinStep] = useState(false);
  const [flashId, setFlashId] = useState<string | null>(null);
  // Text handed in from outside (a coverage reply).
  const [fillSeen, setFillSeen] = useState<number | null>(null);
  if (fillText && fillText.at !== fillSeen) { setFillSeen(fillText.at); setFill({ text: fillText.text, at: fillText.at }); }

  const canReplyMsg = (m: Msg) => canReply && canSend && sent(m) && !m.deleted_at;
  const canCopyMsg = (m: Msg) => !m.deleted_at && !!m.body?.trim() && !m.file_url;
  const canEditMsg = (m: Msg) => !!onEdit && canSend && isMine(m) && sent(m) && !m.deleted_at
    && !m.image_url && !m.file_url && !!m.body?.trim() && age(m) < EDIT_WINDOW_MS;
  const canDeleteMsg = (m: Msg) => !!onDelete && isMine(m) && sent(m) && !m.deleted_at && age(m) < DELETE_WINDOW_MS;
  const canPinMsg = (m: Msg) => !!onPin && sent(m) && !m.deleted_at;
  const extraActions = (m: Msg) => (msgActions && !m.deleted_at ? msgActions(m) : []);
  const hasMenu = (m: Msg) => canReplyMsg(m) || canCopyMsg(m) || canEditMsg(m) || canDeleteMsg(m) || canPinMsg(m) || extraActions(m).length > 0;
  const nameOf = (m: Msg) => (isMine(m) ? t('You') : m.sender_type === 'admin' ? (m.sender_name || t('Office')) : senderName(m) || t('Customer'));

  // Drawn inside this screen, not as a pop-up window: a window taking the
  // focus made the keyboard hide and come back over and over (a flicker).
  // The keyboard stays as it is (nothing behind the menu moves) and the menu
  // sits on top of it, fading and sliding in, as WhatsApp.
  // The keyboard's height is read when the menu opens (it stays put while the
  // menu is up) — not watched, which redrew the whole chat every time the
  // keyboard started to open or close, and dropped frames on slower phones.
  const [menuAnim] = useState(() => new Animated.Value(0));
  const openMenu = useLatest((m: Msg, rect: BubbleRect) => {
    const mid = String(m.id);
    const row = shownRows.find(r => (r.kind === 'msg' && String(r.m.id) === mid) || (r.kind === 'album' && r.items.some(a => String(a.id) === mid)));
    if (!row) return;
    setPinStep(false);
    setMenu({ m, rect, row, kb: KeyboardController.isVisible() ? KeyboardController.state().height : 0 });
    menuAnim.setValue(0);
    Animated.timing(menuAnim, { toValue: 1, duration: 180, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start();
  });
  const closeMenu = useCallback(() => {
    Animated.timing(menuAnim, { toValue: 0, duration: 140, easing: Easing.in(Easing.cubic), useNativeDriver: true })
      .start(() => setMenu(null));
  }, [menuAnim]);
  // Android's back key on a phone goes back to the list, as the arrow does.
  const onBackRef = useRef(onBack);
  onBackRef.current = onBack;
  const pageActive = usePageActive();
  useEffect(() => {
    if (!showBack || !pageActive) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => { onBackRef.current(); return true; });
    return () => sub.remove();
  }, [showBack, pageActive]);
  useEffect(() => {
    if (!menuFor || !pageActive) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => { closeMenu(); return true; });
    return () => sub.remove();
  }, [menuFor, closeMenu, pageActive]);
  const startReply = useLatest((m: Msg) => {
    setMenu(null);
    if (editing) { setEditing(null); setFill({ text: readDraft(draftKey), at: stamp() }); }
    setReplyTo(m);
  });
  const startEdit = (m: Msg) => {
    setMenu(null);
    setReplyTo(null);
    setEditing(m);
    setFill({ text: m.body ?? '', at: stamp() });
  };
  const cancelEdit = () => { setEditing(null); setFill({ text: readDraft(draftKey), at: stamp() }); };
  // Web: alert(e?.message || t(fallback)).
  const fail = (e: unknown, fallback: string) => void tell((e as Error)?.message || t(fallback));
  const copyMsg = async (m: Msg) => {
    setMenu(null);
    try {
      await Clipboard.setStringAsync(m.body ?? '');
    } catch { /* nothing to do */ }
  };
  const deleteMsg = (m: Msg) => {
    setMenu(null);
    if (!onDelete) return;
    void (async () => {
      if (!(await ask(t('Delete this message for everyone?'), 'OK', t('Cancel')))) return;
      onDelete(m).catch((e) => fail(e, 'Could not delete the message.'));
    })();
  };
  const pinMsg = (m: Msg, days: 1 | 7 | 30 | null) => {
    setMenu(null);
    onPin?.(m, days).catch((e) => fail(e, 'Could not pin the message.'));
  };
  const sendText = (body: string, mentions: string[], photos: StagedPhoto[] = []) => {
    if (editing) {
      const m = editing;
      setEditing(null);
      if (body && body !== m.body) onEdit?.(m, body).catch((e) => fail(e, 'Could not edit the message.'));
      return;
    }
    // Photos first, in the tray's order, so they read above their caption
    // (web ChatPanel submit): a picked photo goes as a file, a quick reply's
    // (already stored) by its address. The caption carries the reply.
    for (const p of photos) {
      if (p.file) onSendPhotos?.([p.file], null);
      else onSendPhotoUrl?.(p.url);
    }
    const rid = replyTo ? String(replyTo.id) : null;
    if (body) {
      if (photos.length) void Promise.resolve().then(() => onSendText(body, rid, mentions));
      else onSendText(body, rid, mentions);
    }
    setReplyTo(null);
    setTimeout(() => toEnd(true), 50);
  };

  // Go to a message (a quote, the pin bar) and wash it blue for a moment.
  // A message that is far up isn't drawn yet, so the list can't go straight
  // to it: one smooth glide to where it should be (from the average bubble
  // height) draws it on the way, then a short glide puts it in the middle.
  // The blue wash waits until the message is there (2026-12-31: it used to
  // jump instantly to the guess, then scroll, and flash before arriving).
  const jumpTries = useRef(0);
  const flashTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flashSoon = (mid: string, ms: number) => {
    if (flashTimer.current) clearTimeout(flashTimer.current);
    setFlashId(null);
    flashTimer.current = setTimeout(() => { flashTimer.current = null; setFlashId(mid); }, ms);
  };
  useEffect(() => () => { if (flashTimer.current) clearTimeout(flashTimer.current); }, []);
  const jumpMid = useRef<string | null>(null);
  const jumpTo = useLatest((mid: string) => {
    const index = shownRows.findIndex(r => (r.kind === 'msg' && String(r.m.id) === mid) || (r.kind === 'album' && r.items.some(a => String(a.id) === mid)));
    if (index < 0) return;
    jumpTries.current = 0;
    jumpMid.current = mid;
    list.current?.scrollToIndex({ index, viewPosition: 0.5, animated: true });
    flashSoon(mid, 250);
  });
  const onJumpFailed = (info: { index: number; averageItemLength: number }) => {
    if (jumpTries.current++ > 3) return;
    list.current?.scrollToOffset({ offset: info.averageItemLength * info.index, animated: true });
    setTimeout(() => list.current?.scrollToIndex({ index: info.index, viewPosition: 0.5, animated: true }), 450);
    if (jumpMid.current) flashSoon(jumpMid.current, 750);
  };
  useEffect(() => {
    if (!flashId) return;
    const tm = setTimeout(() => setFlashId(null), 1400);
    return () => clearTimeout(tm);
  }, [flashId]);

  // Pinned messages, newest pin first; the bar shows one and steps through.
  const pins = useMemo(() => msgs.filter(isPinned)
    .sort((a, b) => new Date(b.pinned_at ?? 0).getTime() - new Date(a.pinned_at ?? 0).getTime()), [msgs]);
  const [pinIdx, setPinIdx] = useState(0);
  const pinAt = pins.length ? Math.min(pinIdx, pins.length - 1) : 0;
  const pinShown = pins[pinAt] ?? null;

  // @mentions drawn bold in every bubble (everyone mentionable, plus me).
  const mention = useMemo(() => {
    if (!mentionables?.length) return null;
    const mnList: Mentionable[] = [{ id: 'everyone', name: 'Everyone' }, ...mentionables];
    const me = myMentionNames ?? [];
    const names = [...withFirstNames(mnList, me).map(p => p.name), ...me, ...myFirstNames(mnList, me)];
    return { re: mentionPattern(names), me: mentionPattern(['everyone']) };
  }, [mentionables, myMentionNames]);

  const handleAttach = async (source: 'library' | 'camera' | 'document') => {
    try {
      if (source === 'document') {
        const r = await DocumentPicker.getDocumentAsync({ copyToCacheDirectory: true, multiple: false });
        const a = r.canceled ? null : r.assets?.[0];
        if (a && onSendDocument) {
          onSendDocument({ uri: a.uri, name: a.name || 'file', type: a.mimeType || 'application/octet-stream' }, replyTo ? String(replyTo.id) : null);
          setReplyTo(null);
          setTimeout(() => toEnd(true), 50);
        }
        return;
      }
      // Photos wait in the tray: pick more, take another, add a caption,
      // then one Send (web addFiles). Documents (above) go straight away.
      const files = await pickPhotos(source);
      if (files.length && onSendPhotos) setAddPhotos({ files, at: stamp() });
    } catch (e) { onError?.(t((e as Error).message)); }
  };

  const topBar = editing ? (
    <ComposeStrip title={t('Edit message')} text={editing.body ?? ''} onClose={cancelEdit} closeLabel={t('Cancel edit')} />
  ) : replyTo ? (
    <ComposeStrip title={t('Replying to {name}', { name: nameOf(replyTo) })} text={quoteSnippet(replyTo)} onClose={() => setReplyTo(null)} closeLabel={t('Cancel reply')} />
  ) : null;

  return (
    <View style={{ flex: 1, backgroundColor: HEAD }} onLayout={e => setFrame({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })}>
      {!hideHeader && <View style={[styles.head, { paddingTop: topInset + 8 }]}>
        {showBack && <Pressable onPress={onBack} style={[styles.back, backUnread > 0 && styles.backWide]} hitSlop={8}
          accessibilityLabel={backUnread > 0 ? `${t('Back to chats')}, ${backUnread} ${t('Unread').toLowerCase()}` : t('Back to chats')}>
          <ChevronLeft size={24} color={cw.sub} strokeWidth={2.2} />
          {backUnread > 0 && (
            <View style={styles.backBadge}><Text style={styles.backBadgeText}>{backUnread > 99 ? '99+' : backUnread}</Text></View>
          )}
        </Pressable>}
        {(() => {
          const who = (<>
            {avatarNode}
            <View style={{ flex: 1, minWidth: 0 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
                {member && <Crown size={15} color="#fbbf24" strokeWidth={2.2} />}
                <Text style={[styles.name, { flexShrink: 1 }]} numberOfLines={1}>{name}</Text>
              </View>
              {subtitle ? <Text style={[styles.sub, subtitleWarn && { color: cw.warnText }]} numberOfLines={1}>{subtitle}</Text> : null}
            </View>
          </>);
          // Same gap as the header row (styles.head), so nothing moves when it's tappable.
          return onOpenContact ? (
            <Pressable onPress={onOpenContact} accessibilityRole="button" accessibilityLabel={t('Customer details')}
              style={{ flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
              {who}
            </Pressable>
          ) : who;
        })()}
        {right}
      </View>}
      {banner}
      {pinShown && !noBody ? (
        <Pressable onPress={() => { jumpTo(String(pinShown.id)); setPinIdx((pinAt + 1) % pins.length); }} style={styles.pinBar}>
          {pins.length > 1 ? (
            <View style={styles.pinTicks}>
              {pins.slice(0, 3).map((p, i) => <View key={p.id} style={[styles.pinTick, { backgroundColor: i === pinAt ? cw.accent : 'rgba(0,0,0,0.15)' }]} />)}
            </View>
          ) : null}
          <Pin size={16} color={cw.sub} strokeWidth={2.2} style={{ transform: [{ rotate: '45deg' }] }} />
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={styles.pinTitle}>{pins.length > 1 ? t('Pinned message {n} of {m}', { n: pinAt + 1, m: pins.length }) : t('Pinned message')}</Text>
            <Text style={styles.pinText} numberOfLines={1}>{quoteSnippet(pinShown)}</Text>
          </View>
        </Pressable>
      ) : null}
      {/* Slides up for the keyboard or the emoji panel as one piece and is
          never resized (resizing the list stuttered on slower phones); the
          clip keeps the slid-up top from covering the header. The wallpaper
          stays put behind it. */}
      {noBody ? <View style={{ flex: 1, backgroundColor: cw.bg }} /> : <View style={styles.bodyClip}>
      {classic ? <View style={[StyleSheet.absoluteFill, { backgroundColor: '#fff' }]} /> : <Wallpaper />}
      <Reanimated.View style={[{ flex: 1 }, reachStyle]}>
      <Reanimated.View style={[{ flex: 1 }, slideStyle]}>
        <Reanimated.View style={{ flex: 1 }} animatedProps={layerProps}>
          {loading ? (
            <View style={styles.loading}>
              <ActivityIndicator size="small" color={cw.sub} />
              <Text style={styles.loadingText}>{t('Loading…')}</Text>
            </View>
          ) : (
            <MentionContext.Provider value={mention}>
            <FlatList
              ref={list}
              data={shownRows}
              inverted
              // No scroll bar (WhatsApp has none): it flashed down the right
              // edge whenever the list re-laid out, e.g. while typing.
              showsVerticalScrollIndicator={false}
              keyExtractor={r => r.key}
              // About a screen and a half first, then a little more at a time
              // (the default built many screens of bubbles as the chat opened).
              initialNumToRender={14}
              // A few bubbles per step while scrolling, spaced out, so a burst
              // of new rows never holds up one frame (2026-12-29: 8 at once
              // showed as 30–70 ms hitches on the Galaxy A07).
              maxToRenderPerBatch={4}
              updateCellsBatchingPeriod={40}
              windowSize={arrived ? 9 : 1}
              // Flipped: this top padding is the gap above the composer.
              contentContainerStyle={{ paddingTop: 12, flexGrow: 1 }}
              keyboardShouldPersistTaps="handled"
              keyboardDismissMode="interactive"
              onScroll={e => {
                const near = e.nativeEvent.contentOffset.y < 120;
                if (near === showJump) setShowJump(!near);
              }}
              scrollEventThrottle={100}
              onViewableItemsChanged={onViewable}
              onScrollToIndexFailed={onJumpFailed}
              // The far (oldest) end gets the lifted height, so the first
              // messages can still be scrolled clear of the header.
              ListFooterComponent={<>
                {onLoadEarlier ? (
                  <View style={styles.emptyRow}>
                    <Pressable onPress={onLoadEarlier} disabled={loadingEarlier} style={styles.emptyPill}>
                      <Text style={[styles.emptyText, { color: cw.accent, fontWeight: '600' }]}>{loadingEarlier ? t('Loading…') : t('Load earlier messages')}</Text>
                    </Pressable>
                  </View>
                ) : null}
                <Reanimated.View style={padStyle} />
              </>}
              ListEmptyComponent={(
                <View style={styles.emptyRow}>
                  <View style={styles.emptyPill}><Text style={styles.emptyText}>{emptyHint ?? t('No messages yet.')}</Text></View>
                </View>
              )}
              renderItem={({ item: r }) => (classic ? (r.kind === 'day'
                ? <ClassicDay label={r.label} />
                : r.kind === 'note'
                  ? <ClassicNote label={`${t(NEW_CONTACT_LABEL)} · ${fmtMsgTime(r.m.created_at, timeFormat)}`} />
                : r.kind === 'msg'
                  ? <ClassicBubble m={r.m} slots={slots} byId={byId} onOpenPhoto={openPhoto} onOpenFile={openFile}
                      onRetry={onRetry || onlyInBox(r.m) ? retry : undefined} timeText={fmtMsgTime(r.m.created_at, timeFormat)}
                      onRemove={onlyInBox(r.m) ? removeQueued : undefined}
                      extra={bubbleExtra?.(r.m)} onCartLookup={onCartLookup}
                      onMenu={hasMenu(r.m) ? openMenu : undefined} onJump={jumpTo} />
                  : null)
                : r.kind === 'day'
                ? <DayPill label={r.label} />
                : r.kind === 'note'
                  ? <DayPill label={`${t(NEW_CONTACT_LABEL)} · ${fmtMsgTime(r.m.created_at, timeFormat)}`} note />
                : r.kind === 'album'
                  ? <AlbumBubble items={r.items} mine={r.mine} first={r.first} group={group} slots={slots} onOpenPhoto={openPhoto} onMenu={openMenu}
                      timeText={fmtMsgTime(r.items[r.items.length - 1].created_at, timeFormat)} />
                  : <MessageBubble m={r.m} mine={r.mine} first={r.first} group={group} slots={slots} byId={byId} onOpenPhoto={openPhoto} onOpenFile={openFile}
                      onRetry={onRetry || onlyInBox(r.m) ? retry : undefined} timeText={fmtMsgTime(r.m.created_at, timeFormat)}
                      onRemove={onlyInBox(r.m) ? removeQueued : undefined}
                      extra={r.m.deleted_at ? null : bubbleExtra?.(r.m)} onCartLookup={onCartLookup}
                      onMenu={hasMenu(r.m) ? openMenu : undefined} onSwipeReply={canReplyMsg(r.m) ? startReply : undefined}
                      onJump={jumpTo} flash={flashId === String(r.m.id)} />)}
            />
            </MentionContext.Provider>
          )}
          {!loading && pinned && !classic ? (
            // Kept under the header while the chat is slid up.
            <Reanimated.View style={[styles.pinnedDay, pinStyle]} pointerEvents="none"><DayPill label={pinned} floating /></Reanimated.View>
          ) : null}
          {showJump && !loading ? (
            <Pressable onPress={() => toEnd(true)} style={styles.jump} accessibilityLabel={t('Jump to latest')}>
              <ChevronDown size={20} color={cw.sub} strokeWidth={2.2} />
            </Pressable>
          ) : null}
        </Reanimated.View>
        {error ? <Text style={styles.err}>{error}</Text> : null}
        {canSend ? (
          <Composer
            room={room}
            placeholder={placeholder}
            draftKey={draftKey}
            onFocus={() => { setTimeout(() => toEnd(true), 300); }}
            onSendText={sendText}
            topBar={topBar}
            fill={fill}
            editing={!!editing}
            mentionables={mentionables}
            workspaceLook={canReply}
            quickReplies={quickReplies}
            canSendPhotoUrl={!!onSendPhotoUrl}
            addPhotos={addPhotos}
            onAttach={onSendPhotos && !editing ? src => { void handleAttach(src); } : undefined}
            onSendVoice={onSendVoice ? r => { onSendVoice(r, replyTo ? String(replyTo.id) : null); setReplyTo(null); setTimeout(() => toEnd(true), 50); } : undefined}
            onError={onError}
          />
        ) : closedNote ? (
          <Text style={[styles.closed, { paddingBottom: 12 + insets.bottom }]}>{closedNote}</Text>
        ) : <View style={{ height: insets.bottom, backgroundColor: '#fff' }} />}
      </Reanimated.View>
      </Reanimated.View>
      </View>}
      {menu ? (() => {
        // Web ChatPanel: the screen dims and a sheet rises from the bottom
        // (a centred card on a wide screen) with the message's words on its
        // first line, then the actions as plain rows; "Pin" turns it into the
        // "how long" step. Drawn inside this screen, not as a pop-up window
        // (a window taking the focus made the keyboard hide and come back),
        // so it sits on top of an open keyboard.
        const { m } = menu;
        const items: { key: string; label: string; danger?: boolean; onPress: () => void }[] = pinStep
          ? ([[1, '24 hours'], [7, '7 days'], [30, '30 days']] as const).map(([d, label]) => ({ key: `p${d}`, label: t(label), onPress: () => pinMsg(m, d) }))
          : [
              ...(canReplyMsg(m) ? [{ key: 'reply', label: t('Reply'), onPress: () => startReply(m) }] : []),
              ...(canCopyMsg(m) ? [{ key: 'copy', label: t('Copy'), onPress: () => { void copyMsg(m); } }] : []),
              // Web order: Reply, Copy, the extra actions, Edit, Pin, Delete.
              ...extraActions(m).map((a, i) => ({ key: `x${i}`, label: a.label, onPress: () => { setMenu(null); a.onPress(); } })),
              ...(canEditMsg(m) ? [{ key: 'edit', label: t('Edit'), onPress: () => startEdit(m) }] : []),
              ...(canPinMsg(m) ? [isPinned(m)
                ? { key: 'unpin', label: t('Unpin'), onPress: () => pinMsg(m, null) }
                : { key: 'pin', label: t('Pin'), onPress: () => setPinStep(true) }] : []),
              ...(canDeleteMsg(m) ? [{ key: 'del', label: t('Delete for everyone'), danger: true, onPress: () => deleteMsg(m) }] : []),
            ];
        const card = frame.w >= 640;
        return (
          <View style={[styles.menuLayer, card && { justifyContent: 'center', alignItems: 'center' }]}>
            <Animated.View style={[styles.menuScrim, { opacity: menuAnim }]}>
              <Pressable style={{ flex: 1 }} onPress={closeMenu} />
            </Animated.View>
            <Animated.View style={[styles.sheet, card ? styles.sheetCard : { marginBottom: menu.kb, paddingBottom: menu.kb ? 0 : insets.bottom }, {
              opacity: menuAnim,
              transform: [{ translateY: menuAnim.interpolate({ inputRange: [0, 1], outputRange: [card ? 12 : 40, 0] }) }],
            }]}>
              <Text style={styles.sheetHead} numberOfLines={1}>{(m.body?.trim() ? m.body : quoteSnippet(m)).replace(/\s+/g, ' ')}</Text>
              {pinStep ? (
                <>
                  <Text style={styles.sheetTitle}>{t('Choose how long your pin lasts')}</Text>
                  <Text style={styles.sheetSub}>{t('You can unpin at any time.')}</Text>
                </>
              ) : null}
              {items.map(({ key, label, danger, onPress }) => (
                <Pressable key={key} onPress={onPress}
                  style={({ pressed }) => [styles.sheetItem, pressed && { backgroundColor: danger ? '#fef2f2' : '#f9fafb' }]}>
                  <Text style={[styles.sheetText, danger && { color: '#dc2626' }]}>{label}</Text>
                </Pressable>
              ))}
            </Animated.View>
          </View>
        );
      })() : null}
      <AdminLightbox key={photo ? `${photo.index}:${photo.urls.join('|')}` : 'none'} urls={photo?.urls ?? null} index={photo?.index ?? 0} onClose={() => setPhoto(null)} />
      <FileViewer file={fileView} onClose={() => setFileView(null)} />
    </View>
  );
}

/** A row of the thread: the shared kinds plus the web's "on your phone only"
 *  note (ChatPanel isNewContactNote), drawn as a small centred note. */
type Row = BaseRow | { kind: 'note'; key: string; m: Msg };
/** A WhatsApp message Meta delivered to the phone only (web NEW_CONTACT_RE). */
const NEW_CONTACT_RE = /^(👋 New contact —|⚠️ First message from a new contact|📱 Message on your phone only —)/;
const isNewContactNote = (m: Msg) => m.sender_type === 'customer' && !m.image_url && !m.file_url && NEW_CONTACT_RE.test(m.body ?? '');
const NEW_CONTACT_LABEL = "📱 Message on your phone only — WhatsApp didn't pass it to GiokX";
/** Photos sent together share one bubble (web ChatPanel albumable). */
const albumable = (m: Msg) => !!m.image_url && !m.reply_to_id && !m.failed && !(m as any).ad_referral && !m.deleted_at
  && (!m.body?.trim() || /\.(jpe?g|png|gif|webp|heic|heif|avif)$/i.test(m.body.trim()));

/** Day separators, runs from one sender (the tail sits on the first) and
 *  photo albums (components/chat/format buildRows), the office's own messages
 *  on the right. */
const isMine = (m: Msg) => m.sender_type === 'admin';
function buildRowsAdmin(messages: Msg[], classic = false): Row[] {
  const out: Row[] = [];
  let lastDay = '', lastSender = '';
  for (let i = 0; i < messages.length; i++) {
    const m = messages[i];
    const mine = isMine(m);
    const day = dayKey(m.created_at);
    if (day !== lastDay) {
      lastDay = day; lastSender = '';
      out.push({ kind: 'day', key: `d-${m.id}`, label: dayLabel(m.created_at) });
    }
    if (isNewContactNote(m)) {
      // Not a message anyone wrote: a small note, like the day chip.
      lastSender = '';
      out.push({ kind: 'note', key: m.id, m });
      continue;
    }
    const sender = mine ? 'me' : whoKey(m);
    const first = sender !== lastSender;
    lastSender = sender;
    if (!classic && albumable(m)) {
      const album = [m];
      while (i + album.length < messages.length) {
        const nx = messages[i + album.length], prev = album[album.length - 1];
        if (!albumable(nx) || whoKey(nx) !== whoKey(m) || dayKey(nx.created_at) !== day
          || Math.abs(new Date(nx.created_at).getTime() - new Date(prev.created_at).getTime()) > 60_000) break;
        album.push(nx);
      }
      if (album.length > 1) {
        i += album.length - 1;
        out.push({ kind: 'album', key: m.id, items: album, mine, first });
        continue;
      }
    }
    out.push({ kind: 'msg', key: m.id, m, mine, first });
  }
  return out;
}

/** "Replying to …" / "Edit message" above the message box. */
function ComposeStrip({ title, text, onClose, closeLabel }: { title: string; text: string; onClose: () => void; closeLabel: string }) {
  return (
    <View style={styles.strip}>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={styles.stripTitle} numberOfLines={1}>{title}</Text>
        <Text style={styles.stripText} numberOfLines={1}>{text}</Text>
      </View>
      <Pressable onPress={onClose} hitSlop={8} style={styles.stripX} accessibilityLabel={closeLabel}>
        <X size={16} color={cw.sub} strokeWidth={2.4} />
      </Pressable>
    </View>
  );
}

/** The thin strip under a booking chat's header: who is on the job. */
export function CrewStrip({ children }: { children: ReactNode }) {
  return <View style={styles.crew}>{children}</View>;
}


/** Header and crew strip: the app's cream, a shade lighter than the chat. */
const HEAD = '#ffffff';

const styles = StyleSheet.create({
  bodyClip: { flex: 1, overflow: 'hidden' },
  pinnedDay: { position: 'absolute', top: 0, left: 0, right: 0, height: 56, zIndex: 5 },
  head: {
    flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 12, paddingBottom: 8, minHeight: 60,
    borderBottomWidth: 1, borderBottomColor: cw.line, backgroundColor: HEAD,
  },
  back: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center', marginLeft: -4 },
  backWide: { width: undefined, flexDirection: 'row', gap: 2, paddingRight: 4 },
  backBadge: { marginLeft: -4, minWidth: 20, height: 20, paddingHorizontal: 6, borderRadius: 10, backgroundColor: cw.accent, alignItems: 'center', justifyContent: 'center' },
  backBadgeText: { fontSize: 12.5, fontWeight: '700', color: '#fff', fontVariant: ['tabular-nums'] },
  name: { fontSize: 17, fontWeight: '800', color: cw.text, letterSpacing: -0.2 },
  sub: { fontSize: 13.5, color: cw.sub },
  loading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingVertical: 40 },
  loadingText: { fontSize: 14.5, color: cw.sub },
  emptyRow: { alignItems: 'center', paddingTop: 40, paddingHorizontal: 24 },
  emptyPill: { backgroundColor: '#fff', paddingHorizontal: 12, paddingVertical: 6, borderRadius: 8, maxWidth: 420 },
  emptyText: { fontSize: 14, color: cw.sub, textAlign: 'center' },
  jump: {
    position: 'absolute', right: 16, bottom: 16, width: 40, height: 40, borderRadius: 20, backgroundColor: '#fff',
    borderWidth: 1, borderColor: cw.line, alignItems: 'center', justifyContent: 'center', boxShadow: '0 8px 28px rgba(15,23,42,0.14)',
  },
  err: { color: cw.danger, fontSize: 14, paddingHorizontal: 16, paddingVertical: 8, backgroundColor: '#fff' },
  closed: { textAlign: 'center', fontSize: 14.5, color: cw.warnText, backgroundColor: cw.warn, paddingHorizontal: 16, paddingTop: 12 },
  pinBar: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 12, paddingVertical: 8, backgroundColor: HEAD, borderBottomWidth: 1, borderBottomColor: cw.line },
  pinTicks: { alignSelf: 'stretch', gap: 2, paddingVertical: 2 },
  pinTick: { width: 3, flex: 1, borderRadius: 2 },
  pinTitle: { fontSize: 12.5, fontWeight: '600', color: cw.accent },
  pinText: { fontSize: 14, color: cw.sub },
  menuLayer: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, zIndex: 50, justifyContent: 'flex-end' },
  menuScrim: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(11,20,26,0.45)' },
  sheet: { width: '100%', backgroundColor: '#fff', borderTopLeftRadius: 16, borderTopRightRadius: 16, overflow: 'hidden', boxShadow: '0 10px 30px rgba(15,23,42,0.25)' },
  sheetCard: { width: 320, borderRadius: 16 },
  sheetHead: { paddingHorizontal: 20, paddingTop: 14, paddingBottom: 10, fontSize: 13, color: '#6b7280', borderBottomWidth: 1, borderBottomColor: '#f3f4f6' },
  sheetTitle: { paddingHorizontal: 20, paddingTop: 14, paddingBottom: 4, fontSize: 17, fontWeight: '600', color: '#1f2937' },
  sheetSub: { paddingHorizontal: 20, paddingBottom: 8, fontSize: 14.5, color: '#6b7280' },
  sheetItem: { paddingHorizontal: 20, paddingVertical: 14 },
  sheetText: { fontSize: 17, color: '#1f2937' },
  strip: { flexDirection: 'row', alignItems: 'center', gap: 8, borderRadius: 8, paddingLeft: 12, paddingRight: 4, paddingVertical: 6, backgroundColor: cw.field, borderLeftWidth: 3, borderLeftColor: cw.accent },
  stripTitle: { fontSize: 13.5, fontWeight: '600', color: cw.accent },
  stripText: { fontSize: 13.5, color: cw.sub },
  stripX: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  crew: { paddingHorizontal: 16, paddingVertical: 7, backgroundColor: HEAD, borderBottomWidth: 1, borderBottomColor: cw.line },
});
