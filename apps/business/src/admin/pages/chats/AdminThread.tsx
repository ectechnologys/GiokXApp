// The admin Chats page's open conversation: a copy of the staff app's
// components/ChatThread.tsx (the web ChatWorkspace look: WsConvHeader +
// ChatPanel appearance="workspace"), with what the office's web pane has on
// top — a back arrow that returns to the list (not the app's router), buttons
// on the right of the header (Quick Book, WhatsApp, Open / End chat, group
// settings), the office's own messages on the right, and quick replies.
import * as Clipboard from 'expo-clipboard';
import { ChevronDown, ChevronLeft, Clock, Copy, Crown, CornerUpLeft, MapPin, MessageSquareText, Pencil, Pin, PinOff, Trash2, X, type LucideIcon } from 'lucide-react-native';
import * as DocumentPicker from 'expo-document-picker';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ActivityIndicator, Alert, Animated, BackHandler, Easing, FlatList, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, ToastAndroid, View } from 'react-native';
import { Image } from 'expo-image';
import { KeyboardController } from 'react-native-keyboard-controller';
import Reanimated, { useAnimatedProps, useAnimatedStyle, useSharedValue } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AlbumBubble, DayPill, MessageBubble, type BubbleRect } from './AdminBubble';
import { AdminComposer as Composer, liftOf, type ChatLift, type ComposerFill, type StagedPhoto } from './AdminComposer';
import { AdminLightbox } from './AdminLightbox';
import { FileViewer } from './FileViewer';
import { readDraft } from '../../web/chatDrafts';
import { flushOutbox, onOutbox, outboxFor, outboxHas, outboxSending, removeOutbox, retryOutbox } from '../../web/chatOutbox';
import type { Recording } from '@/components/chat/Voice';
import { albumable, dayKey, dayLabel, fmtMsgTime, nameSlots, quoteSnippet, senderName, whoKey, type Msg, type Row } from '@/components/chat/format';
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

export function AdminThread({ draftKey, msgActions, bubbleExtra, fillText, onCartLookup, onSendDocument, hideHeader = false, name, backUnread = 0, subtitle, subtitleWarn, member, banner, messages, loading, error, canSend, closedNote, emptyHint, placeholder, onSendText, onSendPhotos, onSendVoice, onRetry, onError, timeFormat, onEdit, onDelete, onPin, mentionables, myMentionNames, onBack, showBack = true, avatarNode, right, topInset = 0, quickReplies, onSendPhotoUrl, onLoadEarlier, loadingEarlier }: {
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
  /** A document picked with "+" → Document. Omit to leave it out. */
  onSendDocument?: (file: { uri: string; name: string; type: string }, replyToId: string | null) => void;
  /** No header (the booking details window's compact chat). */
  hideHeader?: boolean;
  onBack: () => void;
  /** Phones show the back arrow; the wide two-pane layout has the list beside it (web md:hidden). */
  showBack?: boolean;
  avatarNode: ReactNode;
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
  const rows = useMemo(() => buildRowsAdmin(msgs), [msgs]);
  const slots = useMemo(() => nameSlots(msgs), [msgs]);
  const byId = useMemo(() => new Map(msgs.map(m => [String(m.id), m])), [msgs]);

  // The list is drawn newest-first and flipped (inverted), so it starts at the
  // latest message with no scrolling on open; the bottom is offset 0.
  const shownRows = useMemo(() => [...rows].reverse(), [rows]);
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
    setPinned(chipShown ? '' : label);
  }, []);
  const toEnd = (animated: boolean) => list.current?.scrollToOffset({ offset: 0, animated });
  const openPhoto = useCallback((urls: string[], index: number) => setPhoto({ urls, index }), []);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const retry = useCallback((m: Msg) => retryAny(m), [onRetry, shownKey]);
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
  // Quick replies: the text goes into the box, its photos go out as they are.
  const [qrOpen, setQrOpen] = useState(false);
  // Text handed in from outside (a coverage reply).
  const [fillSeen, setFillSeen] = useState<number | null>(null);
  if (fillText && fillText.at !== fillSeen) { setFillSeen(fillText.at); setFill({ text: fillText.text, at: fillText.at }); }
  // Picked from the header's list: the wording goes into the box and the
  // photos are staged beside it, to go out together on Send (web qrPick).
  const pickQuick = (r: QuickReply) => {
    setQrOpen(false);
    setFill({ text: r.text, at: stamp(), quick: r });
  };

  const canReplyMsg = (m: Msg) => canSend && sent(m) && !m.deleted_at;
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
  const openMenu = useCallback((m: Msg, rect: BubbleRect) => {
    const mid = String(m.id);
    const row = shownRows.find(r => (r.kind === 'msg' && String(r.m.id) === mid) || (r.kind === 'album' && r.items.some(a => String(a.id) === mid)));
    if (!row) return;
    setPinStep(false);
    setMenu({ m, rect, row, kb: KeyboardController.isVisible() ? KeyboardController.state().height : 0 });
    menuAnim.setValue(0);
    Animated.timing(menuAnim, { toValue: 1, duration: 180, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start();
  }, [menuAnim, shownRows]);
  const closeMenu = useCallback(() => {
    Animated.timing(menuAnim, { toValue: 0, duration: 140, easing: Easing.in(Easing.cubic), useNativeDriver: true })
      .start(() => setMenu(null));
  }, [menuAnim]);
  // Android's back key on a phone goes back to the list, as the arrow does.
  const onBackRef = useRef(onBack);
  onBackRef.current = onBack;
  useEffect(() => {
    if (!showBack) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => { onBackRef.current(); return true; });
    return () => sub.remove();
  }, [showBack]);
  useEffect(() => {
    if (!menuFor) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => { closeMenu(); return true; });
    return () => sub.remove();
  }, [menuFor, closeMenu]);
  const startReply = useCallback((m: Msg) => {
    setMenu(null);
    if (editing) { setEditing(null); setFill({ text: readDraft(draftKey), at: stamp() }); }
    setReplyTo(m);
  }, [editing]);
  const startEdit = (m: Msg) => {
    setMenu(null);
    setReplyTo(null);
    setEditing(m);
    setFill({ text: m.body ?? '', at: stamp() });
  };
  const cancelEdit = () => { setEditing(null); setFill({ text: readDraft(draftKey), at: stamp() }); };
  const fail = (e: unknown, fallback: string) => Alert.alert(t(fallback), t((e as Error)?.message || fallback));
  const copyMsg = async (m: Msg) => {
    setMenu(null);
    try {
      await Clipboard.setStringAsync(m.body ?? '');
      if (Platform.OS === 'android') ToastAndroid.show(t('Copied'), ToastAndroid.SHORT);
    } catch { /* nothing to do */ }
  };
  const deleteMsg = (m: Msg) => {
    setMenu(null);
    Alert.alert(t('Delete this message for everyone?'), undefined, [
      { text: t('Cancel'), style: 'cancel' },
      { text: t('Delete'), style: 'destructive', onPress: () => { onDelete?.(m).catch((e) => fail(e, 'Could not delete the message.')); } },
    ]);
  };
  const pinMsg = (m: Msg, days: 1 | 7 | 30 | null) => {
    setMenu(null);
    onPin?.(m, days).catch((e) => fail(e, days ? 'Could not pin the message.' : 'Could not unpin the message.'));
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
  const jumpTo = useCallback((mid: string) => {
    const index = shownRows.findIndex(r => (r.kind === 'msg' && String(r.m.id) === mid) || (r.kind === 'album' && r.items.some(a => String(a.id) === mid)));
    if (index < 0) return;
    list.current?.scrollToIndex({ index, viewPosition: 0.5, animated: true });
    setFlashId(mid);
  }, [shownRows]);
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
        {avatarNode}
        <View style={{ flex: 1, minWidth: 0 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
            {member && <Crown size={15} color="#fbbf24" strokeWidth={2.2} />}
            <Text style={[styles.name, { flexShrink: 1 }]} numberOfLines={1}>{name}</Text>
          </View>
          {subtitle ? <Text style={[styles.sub, subtitleWarn && { color: cw.warnText }]} numberOfLines={1}>{subtitle}</Text> : null}
        </View>
        {canSend && !!quickReplies?.length && (
          <Pressable onPress={() => setQrOpen(true)} hitSlop={6} style={styles.qrBtn} accessibilityLabel={t('Quick replies')}>
            <MessageSquareText size={19} color={cw.sub} strokeWidth={2} />
          </Pressable>
        )}
        {right}
      </View>}
      {banner}
      {pinShown ? (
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
      <View style={styles.bodyClip}>
      <Wallpaper />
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
              maxToRenderPerBatch={8}
              windowSize={9}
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
              onScrollToIndexFailed={info => {
                list.current?.scrollToOffset({ offset: info.averageItemLength * info.index, animated: false });
                setTimeout(() => list.current?.scrollToIndex({ index: info.index, viewPosition: 0.5, animated: true }), 120);
              }}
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
              renderItem={({ item: r }) => (r.kind === 'day'
                ? <DayPill label={r.label} />
                : r.kind === 'album'
                  ? <AlbumBubble items={r.items} mine={r.mine} first={r.first} slots={slots} onOpenPhoto={openPhoto} onMenu={openMenu}
                      timeText={fmtMsgTime(r.items[r.items.length - 1].created_at, timeFormat)} />
                  : <MessageBubble m={r.m} mine={r.mine} first={r.first} slots={slots} byId={byId} onOpenPhoto={openPhoto} onOpenFile={openFile}
                      onRetry={onRetry || onlyInBox(r.m) ? retry : undefined} timeText={fmtMsgTime(r.m.created_at, timeFormat)}
                      onRemove={onlyInBox(r.m) ? removeQueued : undefined}
                      extra={bubbleExtra?.(r.m)} onCartLookup={onCartLookup}
                      onMenu={hasMenu(r.m) ? openMenu : undefined} onSwipeReply={canReplyMsg(r.m) ? startReply : undefined}
                      onJump={jumpTo} flash={flashId === String(r.m.id)} />)}
            />
            </MentionContext.Provider>
          )}
          {!loading && pinned ? (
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
      </View>
      {menu ? (() => {
        // WhatsApp: the screen dims, the held bubble stays lit where it was
        // (lifted just enough when it sits low) and a small menu drops down
        // under it, on the bubble's side.
        const { m, rect, row } = menu;
        const items: { key: string; label: string; Icon: LucideIcon; danger?: boolean; onPress: () => void }[] = pinStep
          ? ([[1, '24 hours'], [7, '7 days'], [30, '30 days']] as const).map(([d, label]) => ({ key: `p${d}`, label: t(label), Icon: Clock, onPress: () => pinMsg(m, d) }))
          : [
              ...(canReplyMsg(m) ? [{ key: 'reply', label: t('Reply'), Icon: CornerUpLeft, onPress: () => startReply(m) }] : []),
              ...(canCopyMsg(m) ? [{ key: 'copy', label: t('Copy'), Icon: Copy, onPress: () => { void copyMsg(m); } }] : []),
              ...(canEditMsg(m) ? [{ key: 'edit', label: t('Edit'), Icon: Pencil, onPress: () => startEdit(m) }] : []),
              ...(canPinMsg(m) ? [isPinned(m)
                ? { key: 'unpin', label: t('Unpin'), Icon: PinOff, onPress: () => pinMsg(m, null) }
                : { key: 'pin', label: t('Pin'), Icon: Pin, onPress: () => setPinStep(true) }] : []),
              ...extraActions(m).map((a, i) => ({ key: `x${i}`, label: a.label, Icon: MapPin, onPress: () => { setMenu(null); a.onPress(); } })),
              ...(canDeleteMsg(m) ? [{ key: 'del', label: t('Delete'), Icon: Trash2, danger: true, onPress: () => deleteMsg(m) }] : []),
            ];
        const menuH = items.length * ITEM_H + (pinStep ? PIN_HEAD_H : 0) + 8;
        const topLimit = insets.top + 8;
        const bottomLimit = frame.h - (menu.kb || insets.bottom) - 8;
        const shift = Math.max(0, Math.min(rect.y + rect.h + 8 + menuH - bottomLimit, rect.y - topLimit));
        const menuTop = Math.max(topLimit, Math.min(rect.y - shift + rect.h + 8, bottomLimit - menuH));
        const mine = row.kind !== 'day' && row.mine;
        const side = mine ? { right: Math.max(8, frame.w - (rect.x + rect.w)) } : { left: Math.max(8, rect.x) };
        const lift = menuAnim.interpolate({ inputRange: [0, 1], outputRange: [0, -shift] });
        const rowGap = row.kind !== 'day' && row.first ? 8 : 2;
        return (
          <View style={styles.menuLayer}>
            <Animated.View style={[styles.menuScrim, { opacity: menuAnim }]}>
              <Pressable style={{ flex: 1 }} onPress={closeMenu} />
            </Animated.View>
            {/* The lit copy only answers a file tap (a PDF opens in the viewer). */}
            <Animated.View pointerEvents="box-none" style={{ position: 'absolute', left: 0, right: 0, top: rect.y - rowGap, transform: [{ translateY: lift }] }}>
              <MentionContext.Provider value={mention}>
                {row.kind === 'msg' ? (
                  <MessageBubble m={row.m} mine={row.mine} first={row.first} slots={slots} byId={byId} onOpenPhoto={closeMenu} onTap={closeMenu}
                    onOpenFile={fm => { setMenu(null); openFile(fm); }}
                    timeText={fmtMsgTime(row.m.created_at, timeFormat)} />
                ) : row.kind === 'album' ? (
                  <AlbumBubble items={row.items} mine={row.mine} first={row.first} slots={slots} onOpenPhoto={closeMenu}
                    timeText={fmtMsgTime(row.items[row.items.length - 1].created_at, timeFormat)} />
                ) : null}
              </MentionContext.Provider>
            </Animated.View>
            <Animated.View style={[styles.drop, side, { top: menuTop }, {
              opacity: menuAnim,
              transform: [
                { translateY: menuAnim.interpolate({ inputRange: [0, 1], outputRange: [-12 - shift, 0] }) },
                { scale: menuAnim.interpolate({ inputRange: [0, 1], outputRange: [0.86, 1] }) },
              ],
            }]}>
              {pinStep ? <Text style={styles.dropHead}>{t('Choose how long your pin lasts')}</Text> : null}
              {items.map(({ key, label, Icon, danger, onPress }, i) => (
                <Pressable key={key} onPress={onPress}
                  style={({ pressed }) => [styles.dropItem, i > 0 && styles.dropLine, pressed && { backgroundColor: cw.field }]}>
                  <Text style={[styles.dropText, danger && { color: cw.danger }]}>{label}</Text>
                  <Icon size={19} color={danger ? cw.danger : cw.text} strokeWidth={2} />
                </Pressable>
              ))}
            </Animated.View>
          </View>
        );
      })() : null}
      <AdminLightbox key={photo ? `${photo.index}:${photo.urls.join('|')}` : 'none'} urls={photo?.urls ?? null} index={photo?.index ?? 0} onClose={() => setPhoto(null)} />
      <FileViewer file={fileView} onClose={() => setFileView(null)} />
      {qrOpen && (
        <Modal transparent animationType="fade" visible onRequestClose={() => setQrOpen(false)} statusBarTranslucent>
          <Pressable style={styles.qrDim} onPress={() => setQrOpen(false)}>
            <Pressable style={[styles.qrSheet, { paddingBottom: 8 + insets.bottom }]} onPress={() => {}}>
              <Text style={styles.qrTitle}>{t('Quick replies')}</Text>
              <ScrollView style={{ maxHeight: 420 }}>
                {(quickReplies ?? []).map(r => (
                  <Pressable key={r.id} onPress={() => pickQuick(r)} style={({ pressed }) => [styles.qrRow, pressed && { backgroundColor: cw.field }]}>
                    <Text style={styles.qrShortcut}>/{r.shortcut}</Text>
                    <View style={{ flex: 1, minWidth: 0 }}>
                      {!!r.text && <Text style={styles.qrText} numberOfLines={2}>{r.text}</Text>}
                      {r.images.length > 0 && (
                        <View style={{ flexDirection: 'row', gap: 4, marginTop: 4 }}>
                          {r.images.slice(0, 4).map(u => <Image key={u} source={{ uri: u }} style={styles.qrThumb} contentFit="cover" />)}
                          {r.images.length > 4 && <Text style={styles.qrMore}>+{r.images.length - 4}</Text>}
                        </View>
                      )}
                    </View>
                  </Pressable>
                ))}
              </ScrollView>
            </Pressable>
          </Pressable>
        </Modal>
      )}
    </View>
  );
}

/** Day separators, runs from one sender (the tail sits on the first) and
 *  photo albums (components/chat/format buildRows), the office's own messages
 *  on the right. */
const isMine = (m: Msg) => m.sender_type === 'admin';
function buildRowsAdmin(messages: Msg[]): Row[] {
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
    const sender = mine ? 'me' : whoKey(m);
    const first = sender !== lastSender;
    lastSender = sender;
    if (albumable(m)) {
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

const ITEM_H = 46;
const PIN_HEAD_H = 36;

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
  drop: { position: 'absolute', width: 232, backgroundColor: '#fff', borderRadius: 14, paddingVertical: 4, overflow: 'hidden', boxShadow: '0 10px 30px rgba(15,23,42,0.25)' },
  dropHead: { height: PIN_HEAD_H, paddingHorizontal: 16, paddingTop: 10, fontSize: 13, color: cw.sub },
  dropItem: { height: ITEM_H, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16 },
  dropLine: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: '#e5e7eb' },
  dropText: { fontSize: 17, color: cw.text },
  strip: { flexDirection: 'row', alignItems: 'center', gap: 8, borderRadius: 8, paddingLeft: 12, paddingRight: 4, paddingVertical: 6, backgroundColor: cw.field, borderLeftWidth: 3, borderLeftColor: cw.accent },
  stripTitle: { fontSize: 13.5, fontWeight: '600', color: cw.accent },
  stripText: { fontSize: 13.5, color: cw.sub },
  stripX: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  qrBtn: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  qrDim: { flex: 1, backgroundColor: 'rgba(0,0,0,0.4)', justifyContent: 'flex-end' },
  qrSheet: { backgroundColor: '#fff', borderTopLeftRadius: 16, borderTopRightRadius: 16, paddingTop: 8, maxWidth: 560, width: '100%', alignSelf: 'center' },
  qrTitle: { fontSize: 15, fontWeight: '600', color: cw.text, paddingHorizontal: 16, paddingVertical: 10 },
  qrRow: { flexDirection: 'row', gap: 10, paddingHorizontal: 16, paddingVertical: 10, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: cw.line },
  qrShortcut: { fontSize: 13.5, fontWeight: '700', color: cw.accent, minWidth: 56 },
  qrText: { fontSize: 14, color: cw.text },
  qrThumb: { width: 36, height: 36, borderRadius: 6, backgroundColor: cw.field },
  qrMore: { fontSize: 12, color: cw.sub, alignSelf: 'center' },
  crew: { paddingHorizontal: 16, paddingVertical: 7, backgroundColor: HEAD, borderBottomWidth: 1, borderBottomColor: cw.line },
});
