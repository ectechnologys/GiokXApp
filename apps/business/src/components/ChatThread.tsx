// One conversation in the web ChatWorkspace look (WsConvHeader + ChatPanel
// appearance="workspace"): white header with back, avatar, name and subtitle;
// the doodle wallpaper with day pills, tailed bubbles and photo albums; the
// composer, or a warm note in its place when the chat is read-only.
import { router } from 'expo-router';
import * as Clipboard from 'expo-clipboard';
import { ChevronDown, ChevronLeft, Clock, Copy, Crown, CornerUpLeft, Pencil, Pin, PinOff, Trash2, X, type LucideIcon } from 'lucide-react-native';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ActivityIndicator, Alert, Animated, BackHandler, Easing, FlatList, Platform, Pressable, StyleSheet, Text, ToastAndroid, View } from 'react-native';
import { useMsgJump } from '@/components/useMsgJump';
import { KeyboardController } from 'react-native-keyboard-controller';
import Reanimated, { useAnimatedProps, useAnimatedStyle, useSharedValue } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AlbumBubble, DayPill, MessageBubble, type BubbleRect } from '@/components/chat/Bubble';
import { Composer, liftOf, type ChatLift } from '@/components/chat/Composer';
import type { Recording } from '@/components/chat/Voice';
import { buildRows, fmtMsgTime, isMine, nameSlots, quoteSnippet, senderName, type Msg, type Row } from '@/components/chat/format';
import { MentionContext } from '@/components/chat/LinkText';
import { Lightbox } from '@/components/chat/Lightbox';
import { pickPhotos, type PickedPhoto } from '@/components/chat/pickPhotos';
import { Wallpaper } from '@/components/chat/Wallpaper';
import { ChatAvatar, cw } from '@/components/chatUi';
import type { ChatMessage } from '@/lib/chat';
import { useT } from '@/lib/chatText';
import { mentionPattern, myFirstNames, withFirstNames, type Mentionable } from '@/lib/mentions';
import { FileViewer } from '@/admin/pages/chats/FileViewer';

/** Holds the bubbles on screen still while rows off screen are built. */
const KEEP_IN_VIEW = { minIndexForVisible: 0 };

// As WhatsApp (and the web): edit within 15 minutes, delete within 2 days.
const EDIT_WINDOW_MS = 15 * 60 * 1000;
const DELETE_WINDOW_MS = 2 * 24 * 60 * 60 * 1000;
const age = (m: Msg) => new Date().getTime() - new Date(m.created_at).getTime();
const isPinned = (m: Msg) => !!m.pinned_until && !m.deleted_at && new Date(m.pinned_until).getTime() > new Date().getTime();
/** A fresh number each call, to hand the box new text. */
const stamp = () => Date.now();
const sent = (m: Msg) => !m.pending && !m.failed;

export function ChatThread({ id, name, backUnread = 0, subtitle, channel, avatar, member, banner, messages, loading, error, canSend, closedNote, emptyHint, placeholder, onSendText, onSendPhotos, onSendVoice, onRetry, onError, timeFormat, onEdit, onDelete, onPin, mentionables, myMentionNames }: {
  id: string;
  name: string;
  /** Other chats with unread messages, shown on the back arrow. */
  backUnread?: number;
  subtitle?: string;
  channel: 'web' | 'booking' | 'group' | 'person';
  /** The customer's photo (booking chats). */
  avatar?: string | null;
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
  // While the chat slides in, only its first screenful is built: the list
  // used to go on building more bubbles mid-slide, and those batches were
  // the 35–57 ms hitches of opening a chat (trace, 2026-12-29). The rest is
  // built once it has arrived (the slide waits a frame or two, then 400 ms).
  const [arrived, setArrived] = useState(false);
  useEffect(() => { const tm = setTimeout(() => setArrived(true), 800); return () => clearTimeout(tm); }, []);
  const list = useRef<FlatList<Row>>(null);
  const [showJump, setShowJump] = useState(false);
  const [photo, setPhoto] = useState<{ urls: string[]; index: number } | null>(null);

  const msgs = messages as Msg[];
  const rows = useMemo(() => buildRows(msgs), [msgs]);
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
    const next = chipShown ? '' : label;
    // Just opened, the first answer can name the wrong day before every
    // message is measured: the first moment's answers wait (as AdminThread).
    const wait = 600 - (Date.now() - openedAt.current);
    if (wait > 0) {
      pinLater.current = next;
      if (!pinTimer.current) pinTimer.current = setTimeout(() => { pinTimer.current = null; setPinned(pinLater.current); }, wait);
      return;
    }
    setPinned(next);
  }, []);
  const openedAt = useRef(Date.now());
  const pinLater = useRef('');
  const pinTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (pinTimer.current) clearTimeout(pinTimer.current); }, []);
  // A PDF open in the chat's own lightbox (admin chats' FileViewer).
  const [fileView, setFileView] = useState<{ url: string; name: string } | null>(null);
  const openFile = useCallback((m: Msg) => { if (m.file_url) setFileView({ url: m.file_url, name: m.file_name || t('Attachment') }); }, [t]);
  const openPhoto = useCallback((urls: string[], index: number) => setPhoto({ urls, index }), []);
  const retry = useCallback((m: Msg) => onRetry?.(m), [onRetry]);

  // ── Reply, edit and the message menu (web ChatPanel) ──
  const [replyTo, setReplyTo] = useState<Msg | null>(null);
  const [editing, setEditing] = useState<Msg | null>(null);
  const [fill, setFill] = useState<{ text: string; at: number } | null>(null);
  // The held message, where its bubble is, and the row it was drawn in.
  const [menu, setMenu] = useState<{ m: Msg; rect: BubbleRect; row: Row; kb: number } | null>(null);
  const menuFor = menu?.m ?? null;
  const [frame, setFrame] = useState({ w: 0, h: 0 });
  const [pinStep, setPinStep] = useState(false);
  const [flashId, setFlashId] = useState<string | null>(null);

  const canReplyMsg = (m: Msg) => canSend && sent(m) && !m.deleted_at;
  const canCopyMsg = (m: Msg) => !m.deleted_at && !!m.body?.trim() && !m.file_url;
  const canEditMsg = (m: Msg) => !!onEdit && canSend && isMine(m) && sent(m) && !m.deleted_at
    && !m.image_url && !m.file_url && !!m.body?.trim() && age(m) < EDIT_WINDOW_MS;
  const canDeleteMsg = (m: Msg) => !!onDelete && isMine(m) && sent(m) && !m.deleted_at && age(m) < DELETE_WINDOW_MS;
  const canPinMsg = (m: Msg) => !!onPin && sent(m) && !m.deleted_at;
  const hasMenu = (m: Msg) => canReplyMsg(m) || canCopyMsg(m) || canEditMsg(m) || canDeleteMsg(m) || canPinMsg(m);
  const nameOf = (m: Msg) => (isMine(m) ? t('You') : senderName(m) || t('Customer'));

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
  useEffect(() => {
    if (!menuFor) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => { closeMenu(); return true; });
    return () => sub.remove();
  }, [menuFor, closeMenu]);
  const startReply = useCallback((m: Msg) => {
    setMenu(null);
    if (editing) { setEditing(null); setFill({ text: '', at: stamp() }); }
    setReplyTo(m);
  }, [editing]);
  const startEdit = (m: Msg) => {
    setMenu(null);
    setReplyTo(null);
    setEditing(m);
    setFill({ text: m.body ?? '', at: stamp() });
  };
  const cancelEdit = () => { setEditing(null); setFill({ text: '', at: stamp() }); };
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
  const sendText = (body: string, mentions: string[]) => {
    if (editing) {
      const m = editing;
      setEditing(null);
      if (body !== m.body) onEdit?.(m, body).catch((e) => fail(e, 'Could not edit the message.'));
      return;
    }
    onSendText(body, replyTo ? String(replyTo.id) : null, mentions);
    setReplyTo(null);
    setTimeout(() => toEnd(true), 50);
  };

  // Go to a message (a quote, the pin bar) and wash it blue for a moment.
  const msgJump = useMsgJump(list, setFlashId);
  // To the newest message: smoothly (the arrow, after sending) or at once.
  const toEnd = (animated: boolean) => (animated ? msgJump.toLatest() : list.current?.scrollToOffset({ offset: 0, animated: false }));
  const jumpTo = useCallback((mid: string) => {
    const index = shownRows.findIndex(r => (r.kind === 'msg' && String(r.m.id) === mid) || (r.kind === 'album' && r.items.some(a => String(a.id) === mid)));
    if (index >= 0) msgJump.jump(mid, index);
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

  const handleAttach = async (source: 'library' | 'camera') => {
    try {
      const files = await pickPhotos(source);
      if (files.length && onSendPhotos) {
        onSendPhotos(files, replyTo ? String(replyTo.id) : null);
        setReplyTo(null);
        setTimeout(() => toEnd(true), 50);
      }
    } catch (e) { onError?.(t((e as Error).message)); }
  };

  const topBar = editing ? (
    <ComposeStrip title={t('Edit message')} text={editing.body ?? ''} onClose={cancelEdit} closeLabel={t('Cancel edit')} />
  ) : replyTo ? (
    <ComposeStrip title={t('Replying to {name}', { name: nameOf(replyTo) })} text={quoteSnippet(replyTo)} onClose={() => setReplyTo(null)} closeLabel={t('Cancel reply')} />
  ) : null;

  return (
    <View style={{ flex: 1, backgroundColor: HEAD }} onLayout={e => setFrame({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })}>
      <View style={[styles.head, { paddingTop: insets.top + 8 }]}>
        <Pressable onPress={() => router.back()} style={[styles.back, backUnread > 0 && styles.backWide]} hitSlop={8}
          accessibilityLabel={backUnread > 0 ? `${t('Back to chats')}, ${backUnread} ${t('Unread').toLowerCase()}` : t('Back to chats')}>
          <ChevronLeft size={24} color={cw.sub} strokeWidth={2.2} />
          {backUnread > 0 && (
            <View style={styles.backBadge}><Text style={styles.backBadgeText}>{backUnread > 99 ? '99+' : backUnread}</Text></View>
          )}
        </Pressable>
        <ChatAvatar id={id} name={name} channel={channel} size={40} uri={avatar} />
        <View style={{ flex: 1, minWidth: 0 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
            {member && <Crown size={15} color="#fbbf24" strokeWidth={2.2} />}
            <Text style={[styles.name, { flexShrink: 1 }]} numberOfLines={1}>{name}</Text>
          </View>
          {subtitle ? <Text style={styles.sub} numberOfLines={1}>{subtitle}</Text> : null}
        </View>
      </View>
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
              ref={msgJump.setRef}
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
              maxToRenderPerBatch={msgJump.build?.maxToRenderPerBatch ?? 4}
              updateCellsBatchingPeriod={msgJump.build?.updateCellsBatchingPeriod ?? 40}
              // A jump to a message far up builds every row up to it first.
              windowSize={msgJump.build?.windowSize ?? (arrived ? 9 : 1)}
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
              onScrollToIndexFailed={msgJump.onFailed}
              onScrollBeginDrag={msgJump.cancel}
              // Scrolled up from the newest (after a jump, or reading back):
              // rows below the screen that get built or re-measured later, or a
              // new message arriving, no longer nudge the bubbles in view
              // (2026-12-31: after a jump to a pin they kept shifting for a
              // second while the rows between were built).
              // Not while a jump or the glide down builds and moves the list:
              // its nudges ended the glide half way.
              maintainVisibleContentPosition={showJump && !msgJump.build ? KEEP_IN_VIEW : undefined}
              // The far (oldest) end gets the lifted height, so the first
              // messages can still be scrolled clear of the header.
              ListFooterComponent={<Reanimated.View style={padStyle} />}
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
                      onRetry={onRetry ? retry : undefined} timeText={fmtMsgTime(r.m.created_at, timeFormat)}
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
            onFocus={() => { setTimeout(() => toEnd(true), 300); }}
            onSendText={sendText}
            topBar={topBar}
            fill={fill}
            editing={!!editing}
            mentionables={mentionables}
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
            <Animated.View pointerEvents="none" style={{ position: 'absolute', left: 0, right: 0, top: rect.y - rowGap, transform: [{ translateY: lift }] }}>
              <MentionContext.Provider value={mention}>
                {row.kind === 'msg' ? (
                  <MessageBubble m={row.m} mine={row.mine} first={row.first} slots={slots} byId={byId} onOpenPhoto={openPhoto} onOpenFile={openFile}
                    timeText={fmtMsgTime(row.m.created_at, timeFormat)} />
                ) : row.kind === 'album' ? (
                  <AlbumBubble items={row.items} mine={row.mine} first={row.first} slots={slots} onOpenPhoto={openPhoto}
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
      <Lightbox key={photo ? `${photo.index}:${photo.urls.join('|')}` : 'none'} urls={photo?.urls ?? null} index={photo?.index ?? 0} onClose={() => setPhoto(null)} />
      <FileViewer file={fileView} onClose={() => setFileView(null)} />
    </View>
  );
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
  crew: { paddingHorizontal: 16, paddingVertical: 7, backgroundColor: HEAD, borderBottomWidth: 1, borderBottomColor: cw.line },
});
