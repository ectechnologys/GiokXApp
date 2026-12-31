// The admin Chats page's message bubbles: a copy of the staff app's
// components/chat/Bubble.tsx (web ChatPanel "workspace" look) with what the
// office's web chat adds — the office's own messages count as "You" in a
// quote, a WhatsApp catalogue cart is drawn as a card (OrderCard), a line
// under the bubble for extras (the coverage badge), WhatsApp's "Not
// delivered" note, and the outbox's waiting / Send now / Remove note.
import { Image } from 'expo-image';
import { Check, CheckCheck, CircleAlert, Clock, CornerUpLeft, Download, FileText, Loader2, Paperclip } from 'lucide-react-native';
import { useVideoPlayer, VideoView } from 'expo-video';
import { memo, useEffect, useRef, useState, type ComponentRef, type ReactNode } from 'react';
import { Animated, Platform, Linking, PanResponder, Pressable, StyleSheet, Text, View } from 'react-native';

import { cw } from '@/components/chatUi';
import { LinkText } from '@/components/chat/LinkText';
import { isAudio, isAudioLabel, isImageName, isPdf, isVideo, nameColour, quoteSnippet, roleLabel, senderName, type Msg } from '@/components/chat/format';
import { shownPhoto } from '@/components/chat/preview';
import { AdminVoicePlayer as VoicePlayer } from './AdminVoice';
import { useT } from '@/lib/chatText';
import { accent } from '@/lib/chatTheme';
import { LinearGradient } from 'expo-linear-gradient';
import { OrderCard } from './OrderCard';
import { AdReferralCard, LinkPreviewCard } from './LinkCards';
import { isPdfFile } from './FileViewer';
import { firstUrl } from '../../web/chatLinkPreview';
import { saveFile } from '../../web/chatSave';
import { useChatT } from './chatT';

/** The office's own messages (the admin side of the web ChatPanel). */
const isMine = (m: Msg) => m.sender_type === 'admin';
/** A send that failed for want of a connection: it goes by itself. */
const offlineFail = (m: Msg) => typeof m.failed === 'string' && /no connection/i.test(m.failed);

const MINE_META = 'rgba(255,255,255,0.75)';
const FAILED = '#dc2626';
/** Corner radius of a bubble; the corner that points at the sender is tighter. */
const R = 18;
const R_TIGHT = 6;

/** My own bubbles: the GiokX blue, a touch deeper at the corner. */
function MineFill({ first }: { first: boolean }) {
  return (
    // A plain fill: it was a LinearGradient whose three stops were the same
    // blue, which Android draws far slower than a colour — dozens per chat
    // made scrolling stutter on the Galaxy A07 (2026-12-29).
    <View style={[StyleSheet.absoluteFill, styles.mineFill, { backgroundColor: '#1f80ff' }, first && { borderTopRightRadius: R_TIGHT }]} />
  );
}

/** Where a bubble is on the screen (for the menu that drops down under it). */
export type BubbleRect = { x: number; y: number; w: number; h: number };
const measure = (v: ComponentRef<typeof View> | null, done: (r: BubbleRect) => void) =>
  v?.measureInWindow((x, y, w, h) => done({ x, y, w, h }));


export const openUrl = (url: string) => { void Linking.openURL(url).catch(() => {}); };

export function DayPill({ label, floating, note }: { label: string; floating?: boolean; note?: boolean }) {
  return (
    <View style={floating ? styles.dayFloat : note ? styles.noteRow : styles.dayRow} pointerEvents="none">
      <View style={note ? styles.notePill : styles.dayPill}><Text style={note ? styles.noteText : styles.dayText}>{label}</Text></View>
    </View>
  );
}

function Ticks({ m }: { m: Msg }) {
  if (m.failed) return <CircleAlert size={14} color="#ffd6d7" strokeWidth={2.4} />;
  if (m.pending) return <Clock size={12} color={MINE_META} strokeWidth={2.2} />;
  if (m.delivery_status === 'failed') return <CircleAlert size={14} color="#ffd6d7" strokeWidth={2.4} />;
  if (m.delivery_status === 'read') return <CheckCheck size={15} color={cw.gold} strokeWidth={2.4} />;
  if (m.delivery_status === 'delivered') return <CheckCheck size={15} color={MINE_META} strokeWidth={2.4} />;
  return <Check size={15} color={MINE_META} strokeWidth={2.4} />;
}

/** A chat photo; one removed by the 12-month clean-up says so instead. */
export function ChatImage({ src, width, height }: { src: string; width: number; height: number }) {
  const { t } = useT();
  const [failed, setFailed] = useState(false);
  if (failed) {
    return (
      <View style={[styles.imgGone, { width, height }]}>
        <Text style={styles.imgGoneText}>{t('Photo no longer available')}</Text>
      </View>
    );
  }
  return <Image source={{ uri: shownPhoto(src) }} style={{ width, height, borderRadius: 8, backgroundColor: 'rgba(0,0,0,0.06)' }} contentFit="cover" transition={120} onError={() => setFailed(true)} />;
}

function Meta({ m, mine, timeText, overlay }: { m: Msg; mine: boolean; timeText: string; overlay?: boolean }) {
  const { t } = useT();
  return (
    <View style={[styles.meta, overlay && styles.metaOverlay]}>
      {m.edited_at && !m.deleted_at ? <Text style={[styles.metaText, { color: overlay ? '#fff' : mine ? MINE_META : cw.muted, marginRight: 2 }]}>{t('Edited')}</Text> : null}
      <Text style={[styles.metaText, { color: overlay ? '#fff' : mine ? MINE_META : cw.muted }]}>{timeText}</Text>
      {mine ? <Ticks m={m} /> : null}
    </View>
  );
}

function SenderName({ m, slots, padded }: { m: Msg; slots: Map<string, number>; padded?: boolean }) {
  const { t } = useT();
  const role = roleLabel(m);
  return (
    <Text style={[styles.name, padded && { paddingHorizontal: 6, paddingTop: 2 }, { color: nameColour(m, slots, accent) }]} numberOfLines={1}>
      {senderName(m)}
      {role ? <Text style={styles.role}> · {t(role)}</Text> : null}
    </Text>
  );
}

function Quote({ m, mine, byId, onJump }: { m: Msg; mine: boolean; byId: Map<string, Msg>; onJump?: (id: string) => void }) {
  const { t } = useT();
  const q = byId.get(String(m.reply_to_id));
  const who = !q ? t('Earlier message') : isMine(q) ? t('You') : senderName(q) || t('Customer');
  return (
    <Pressable onPress={q && onJump ? () => onJump(String(q.id)) : undefined}
      style={[styles.quote, { backgroundColor: mine ? 'rgba(255,255,255,0.16)' : cw.field, borderLeftColor: mine ? cw.gold : accent }]}>
      <Text style={[styles.quoteName, { color: mine ? '#fff' : cw.text }]} numberOfLines={1}>{who}</Text>
      <Text style={[styles.quoteText, { color: mine ? '#fff' : cw.text }]} numberOfLines={1}>{q ? quoteSnippet(q) : t('Not loaded')}</Text>
    </Pressable>
  );
}

/** A chat video, played where it is (web ChatVideo); one removed by the
 *  12-month clean-up says so instead of showing a dead player. */
export function ChatVideo({ src }: { src: string }) {
  const { t } = useChatT();
  const [failed, setFailed] = useState(false);
  const player = useVideoPlayer(src, p => { p.loop = false; });
  useEffect(() => {
    const sub = player.addListener('statusChange', ({ status }) => { if (status === 'error') setFailed(true); });
    return () => sub.remove();
  }, [player]);
  if (failed) {
    return (
      <View style={[styles.imgGone, { width: 240, height: 135, marginVertical: 4 }]}>
        <Text style={styles.imgGoneText}>{t('Video no longer available')}</Text>
      </View>
    );
  }
  return <VideoView player={player} nativeControls contentFit="contain" style={styles.video} />;
}

/** The file's download button (web saveBtn): Save to Files / Drive … */
export function SaveBtn({ url, name, mime, color }: { url: string; name?: string; mime?: string | null; color: string }) {
  const { t } = useChatT();
  const [saving, setSaving] = useState(false);
  return (
    <Pressable accessibilityLabel={t('Download')} hitSlop={4} style={styles.fileOpen}
      onPress={() => {
        if (saving) return;
        setSaving(true);
        saveFile(url, name, mime || undefined).catch(() => {}).finally(() => setSaving(false));
      }}>
      {saving ? <Loader2 size={15} color={color} strokeWidth={2.2} /> : <Download size={15} color={color} strokeWidth={2.2} />}
    </Pressable>
  );
}

export const MessageBubble = memo(function MessageBubble({ m, mine, first, group = true, slots, byId, timeText, onOpenPhoto, onOpenFile, onTap, onRetry, onMenu, onSwipeReply, onJump, flash, extra, onCartLookup, onRemove, onSendNow }: {
  /** Under the bubble's words (the coverage badge). */
  extra?: ReactNode;
  /** A cart never looked up: ask once for its names and pictures. */
  onCartLookup?: (m: Msg) => void;
  /** Only in the outbox: throw it away. */
  onRemove?: (m: Msg) => void;
  /** Waiting for the connection: try now. */
  onSendNow?: (m: Msg) => void;
  m: Msg; mine: boolean; first: boolean; slots: Map<string, number>; byId: Map<string, Msg>; timeText: string;
  /** Crew write here too: every sender is named (else not the customer). */
  group?: boolean;
  onOpenPhoto: (urls: string[], index: number) => void;
  /** A PDF tapped: the chat's own viewer (other files open in the phone's app). */
  onOpenFile?: (m: Msg) => void;
  /** A tap on the bubble itself (the menu's lit copy: closes the menu). */
  onTap?: () => void;
  onRetry?: (m: Msg) => void;
  /** Long-press: the message's menu (Reply, Copy, Edit, Pin, Delete), with
   *  where the bubble is, so the menu can drop down under it. */
  onMenu?: (m: Msg, rect: BubbleRect) => void;
  /** Swipe right to answer it. */
  onSwipeReply?: (m: Msg) => void;
  /** Tap a quote: go to the message it quotes. */
  onJump?: (id: string) => void;
  /** Just jumped to: a short blue wash over the row. */
  flash?: boolean;
}) {
  const { t } = useT();
  const hasImg = !!m.image_url && !m.deleted_at;
  const hasFile = !!m.file_url && !m.deleted_at;
  const audio = hasFile && isAudio(m);
  const video = hasFile && isVideo(m);
  const fileLabel = m.file_name || t('Attachment');
  const order = (m as any).wa_order && !m.deleted_at ? (m as any).wa_order : null;
  // The ad a WhatsApp chat was started from (web AdReferralCard).
  const ad = (m as any).ad_referral ?? null;
  const showBody = !m.deleted_at && !!m.body && m.body !== fileLabel && !order
    && !(hasImg && isImageName(m.body)) && !(audio && isAudioLabel(m.body));
  const waiting = offlineFail(m);
  const notDelivered = !m.failed && mine && m.delivery_status === 'failed';
  const bg = m.failed ? FAILED : mine ? cw.mine : cw.theirs;
  const fg = m.failed ? '#fff' : mine ? cw.mineText : cw.text;
  // As the web: anything on its way shows its time with a small clock (the
  // clock turns into a tick).
  const metaText = timeText;
  const failed = !!m.failed;
  const linkUrl = showBody ? firstUrl(m.body) : null;
  // Time + ticks float at the bottom right and the text wraps around them:
  // an invisible copy at the end of the text holds their place.
  const spacer = `   ${m.edited_at && !m.deleted_at ? `${t('Edited')} ` : ''}${metaText.replace(/ /g, ' ')}${mine ? '     ' : ''}`;

  const box = useRef<ComponentRef<typeof View>>(null);
  const menu = onMenu && !m.pending ? () => measure(box.current, r => onMenu(m, r)) : undefined;
  return (
    <SwipeRow onSwipe={onSwipeReply && !m.deleted_at && !m.pending && !failed ? () => onSwipeReply(m) : undefined} flash={flash}
      style={[styles.row, mine ? styles.rowMine : styles.rowTheirs, { marginTop: first ? 8 : 2 }]}>
      <Pressable ref={box} onPress={onTap} onLongPress={menu} delayLongPress={400} style={[styles.bubble, mine && !failed ? styles.bubbleMine : styles.bubbleTheirs, hasImg && styles.bubbleImg,
        { backgroundColor: mine && !failed ? 'transparent' : bg },
        // An ad card sizes the bubble to WhatsApp's width (web min(78%, 340px)).
        ad || order ? { width: 340, maxWidth: '78%' } : null,
        first && (mine ? { borderTopRightRadius: R_TIGHT } : { borderTopLeftRadius: R_TIGHT })]}>
        {mine && !failed ? <MineFill first={first} /> : null}
        {m.reply_to_id ? <View style={hasImg ? { paddingHorizontal: 2, paddingTop: 2 } : null}><Quote m={m} mine={mine} byId={byId} onJump={onJump} /></View> : null}
        {first && !mine && (group || m.sender_type !== 'customer') ? <SenderName m={m} slots={slots} padded={hasImg} /> : null}
        {hasImg ? (
          <Pressable onPress={() => onOpenPhoto([m.image_url!], 0)} onLongPress={menu} delayLongPress={400} accessibilityLabel={t('View photo')}>
            <ChatImage src={m.image_url!} width={240} height={240} />
          </Pressable>
        ) : null}
        {audio ? <VoicePlayer src={m.file_url!} mine={mine} meta={mine ? MINE_META : cw.muted} /> : null}
        {video ? <ChatVideo src={m.file_url!} /> : null}
        {hasFile && !audio && !video ? (
          <View style={[styles.file, { backgroundColor: mine ? 'rgba(245,242,234,0.1)' : cw.field }]}>
            <Pressable onPress={() => (isPdfFile(m) && onOpenFile ? onOpenFile(m) : openUrl(m.file_url!))} onLongPress={menu} delayLongPress={400}
              style={{ flexShrink: 1, flexDirection: 'row', alignItems: 'center', gap: 8, paddingRight: 4 }}>
              {isPdf(m) ? <FileText size={16} color={fg} strokeWidth={2.2} /> : <Paperclip size={16} color={fg} strokeWidth={2.2} />}
              <Text style={[styles.fileName, { color: fg }]}>{fileLabel}</Text>
            </Pressable>
            {/* A PDF opens in the lightbox wherever the card is tapped, with Save
                in there: the download icon beside the name was too easy to hit
                and brought up the share sheet instead (2026-12-31). */}
            {isPdfFile(m) && onOpenFile ? null : <SaveBtn url={m.file_url!} name={m.file_name || undefined} mime={(m as any).file_mime} color={fg} />}
          </View>
        ) : null}
        {ad ? <AdReferralCard ad={ad} mine={mine && !failed} color={fg} /> : null}
        {order ? <OrderCard order={order} mine={mine && !failed} onLookup={onCartLookup ? () => onCartLookup(m) : undefined} /> : null}
        {!ad && !m.deleted_at && showBody && !hasImg && !hasFile && linkUrl ? <LinkPreviewCard url={linkUrl} mine={mine && !failed} color={fg} /> : null}
        {m.deleted_at ? (
          <Text style={[styles.body, { color: fg, fontStyle: 'italic', opacity: 0.7 }]}>
            🚫 {mine ? t('You deleted this message') : t('This message was deleted')}
            <Text style={styles.spacer}>{spacer}</Text>
          </Text>
        ) : showBody ? (
          <Text style={[styles.body, { color: fg }, hasImg && { paddingHorizontal: 6, paddingTop: 4, paddingBottom: 3 }]}>
            <LinkText text={m.body} mentionColor={mine || failed ? undefined : accent} />
            {failed ? null : <Text style={styles.spacer}>{spacer}</Text>}
          </Text>
        ) : null}
        {failed ? (
          <View style={styles.metaFlow}><Meta m={m} mine={mine} timeText={metaText} /></View>
        ) : hasImg && !showBody ? (
          <Meta m={m} mine={mine} timeText={metaText} overlay />
        ) : showBody || m.deleted_at ? (
          <View style={[styles.metaAbs, hasImg && { right: 12, bottom: 7 }]}><Meta m={m} mine={mine} timeText={metaText} /></View>
        ) : (
          <View style={styles.metaFlow}><Meta m={m} mine={mine} timeText={metaText} /></View>
        )}
        {extra}
        {failed && waiting ? (
          <Text style={styles.failNote}>
            ⚠ {t("No connection — sends by itself when you're back online")}
            {onSendNow || onRetry ? <Text style={styles.retry} onPress={() => (onSendNow ? onSendNow(m) : onRetry?.(m))}>{'  '}{t('Send now')}</Text> : null}
          </Text>
        ) : failed ? (
          <Text style={styles.failNote}>
            ⚠ {t('Not sent')}{typeof m.failed === 'string' && m.failed ? ` — ${t(m.failed)}` : ''}
            {onRetry ? <Text style={styles.retry} onPress={() => onRetry(m)}>{'  '}{t('Tap to retry')}</Text> : null}
            {onRemove ? <Text style={styles.retry} onPress={() => onRemove(m)}>{'  '}{t('Remove')}</Text> : null}
          </Text>
        ) : notDelivered ? (
          <Text style={styles.failNote}>
            ⚠ {t('Not delivered')}{(m as any).delivery_error ? ` — ${t(String((m as any).delivery_error))}` : ''}
          </Text>
        ) : null}
      </Pressable>
    </SwipeRow>
  );
});

/** A message row that can be swiped right (to reply), as WhatsApp. A reply
 *  arrow fades in behind it; past 56 px, letting go answers the message. */
function SwipeRow({ onSwipe, flash, style, children }: { onSwipe?: () => void; flash?: boolean; style: object; children: ReactNode }) {
  const [x] = useState(() => new Animated.Value(0));
  // The reply arrow is only built once a swipe starts: kept on every row it
  // was a drawn (SVG) icon per message, built for each bubble scrolled into
  // view — the main cost of the chat's 60 ms hitches (trace, 2026-12-29).
  const [armed, setArmed] = useState(false);
  const swipe = useRef(onSwipe);
  useEffect(() => { swipe.current = onSwipe; }, [onSwipe]);
  // eslint-disable-next-line react-hooks/refs -- the handlers read the ref only when a finger moves, never while drawing
  const [pan] = useState(() => PanResponder.create({
    onMoveShouldSetPanResponder: (_, g) => !!swipe.current && g.dx > 14 && Math.abs(g.dx) > Math.abs(g.dy) * 2,
    onPanResponderGrant: () => setArmed(true),
    onPanResponderMove: (_, g) => x.setValue(Math.max(0, Math.min(80, g.dx))),
    onPanResponderRelease: (_, g) => {
      if (g.dx > 56) swipe.current?.();
      Animated.spring(x, { toValue: 0, useNativeDriver: true, bounciness: 6 }).start();
    },
    onPanResponderTerminate: () => Animated.spring(x, { toValue: 0, useNativeDriver: true }).start(),
    onPanResponderTerminationRequest: () => false,
  }));
  return (
    // Without a swipe the row's empty sides let a tap through (the menu's lit
    // copy: a tap beside it reaches the dimmed screen and closes the menu).
    <View {...(onSwipe ? pan.panHandlers : {})} pointerEvents={onSwipe ? 'auto' : 'box-none'}>
      {flash ? <View pointerEvents="none" style={styles.flash} /> : null}
      {onSwipe && armed ? (
        <Animated.View pointerEvents="none" style={[styles.swipeIcon, { opacity: x.interpolate({ inputRange: [0, 56], outputRange: [0, 1], extrapolate: 'clamp' }) }]}>
          <CornerUpLeft size={16} color={cw.sub} strokeWidth={2.4} />
        </Animated.View>
      ) : null}
      <Animated.View pointerEvents={onSwipe ? 'auto' : 'box-none'} style={[style, { transform: [{ translateX: x }] }]}>{children}</Animated.View>
    </View>
  );
}

export const AlbumBubble = memo(function AlbumBubble({ items, mine, first, group = true, slots, timeText, onOpenPhoto, onMenu }: {
  items: Msg[]; mine: boolean; first: boolean; group?: boolean; slots: Map<string, number>; timeText: string;
  onOpenPhoto: (urls: string[], index: number) => void;
  onMenu?: (m: Msg, rect: BubbleRect) => void;
}) {
  const { t } = useT();
  const box = useRef<ComponentRef<typeof View>>(null);
  const last = items[items.length - 1];
  const urls = items.map(a => a.image_url!);
  const shown = items.slice(0, 4);
  const bg = mine ? cw.mine : cw.theirs;
  return (
    <View pointerEvents="box-none" style={[styles.row, mine ? styles.rowMine : styles.rowTheirs, { marginTop: first ? 8 : 2 }]}>
      <View ref={box} style={[styles.bubble, mine ? styles.bubbleMine : styles.bubbleTheirs, styles.bubbleImg,
        { backgroundColor: mine ? 'transparent' : bg },
        first && (mine ? { borderTopRightRadius: R_TIGHT } : { borderTopLeftRadius: R_TIGHT })]}>
        {mine ? <MineFill first={first} /> : null}
        {first && !mine && (group || items[0].sender_type !== 'customer') ? <SenderName m={items[0]} slots={slots} padded /> : null}
        <View style={styles.grid}>
          {shown.map((a, i) => {
            const more = i === 3 && items.length > 4 ? items.length - 4 : 0;
            const wide = items.length === 3 && i === 0;
            return (
              <Pressable key={a.id} onPress={() => onOpenPhoto(urls, i)} onLongPress={onMenu && !a.pending ? () => measure(box.current, r => onMenu(a, r)) : undefined} delayLongPress={400} accessibilityLabel={more ? t('View {n} more photos', { n: more }) : t('View photo')}>
                <ChatImage src={a.image_url!} width={wide ? 244 : 120} height={wide ? 150 : 120} />
                {more > 0 ? (
                  <View style={styles.more}><Text style={styles.moreText}>+{more}</Text></View>
                ) : null}
              </Pressable>
            );
          })}
        </View>
        <Meta m={last} mine={mine} timeText={timeText} overlay />
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  dayRow: { alignItems: 'center', marginVertical: 12 },
  // The pinned date over the top of the chat while scrolling.
  dayFloat: { position: 'absolute', top: 8, left: 0, right: 0, alignItems: 'center', zIndex: 5 },
  // Like the web's WhatsApp-style date chip (2026-12-13).
  dayPill: { backgroundColor: '#fff', paddingHorizontal: 13, paddingVertical: 4, borderRadius: 8, ...Platform.select({ ios: { boxShadow: '0 1px 1.5px rgba(15,23,42,0.14)' }, default: { elevation: 2 } }) },
  dayText: { fontSize: 13.5, fontWeight: '600', color: '#0e1425' },
  // The "on your phone only" note (web: 12px, the pill colour, muted text).
  noteRow: { alignItems: 'center', marginVertical: 8, paddingHorizontal: '6%' },
  notePill: { backgroundColor: '#fff', paddingHorizontal: 12, paddingVertical: 6, borderRadius: 8, maxWidth: 420, ...Platform.select({ ios: { boxShadow: '0 1px 0.5px rgba(15,23,42,0.08)' }, default: { elevation: 1 } }) },
  noteText: { fontSize: 12, color: cw.sub, textAlign: 'center' },
  row: { flexDirection: 'row', paddingHorizontal: '6%' },
  rowMine: { justifyContent: 'flex-end' },
  rowTheirs: { justifyContent: 'flex-start' },
  bubble: { maxWidth: '78%', paddingTop: 8, paddingHorizontal: 12, paddingBottom: 8, borderRadius: R },
  // Soft blurred shadows on iPhone. On Android a blurred shadow is worked out
  // again on every frame of every move (opening a chat, the keyboard), which
  // made those stutter on slower phones: there the light bubble gets the
  // phone's own cheap shadow and the filled one needs none.
  bubbleMine: { borderWidth: 1, borderColor: 'rgba(214,180,122,0.45)', ...Platform.select({ ios: { boxShadow: '0 6px 14px -4px rgba(58,43,30,0.35)' }, default: {} }) },
  bubbleTheirs: { borderWidth: 1, borderColor: 'rgba(20,20,15,0.05)', ...Platform.select({ ios: { boxShadow: '0 3px 10px -4px rgba(20,20,15,0.14)' }, default: { elevation: 1, shadowColor: 'rgba(20,20,15,0.5)' } }) },
  mineFill: { borderRadius: R - 1 },
  bubbleImg: { padding: 4 },
  name: { fontSize: 14, fontWeight: '600', marginBottom: 2 },
  role: { fontWeight: '400', opacity: 0.8 },
  body: { fontSize: 16, lineHeight: 21.3 },
  // Android drops 'transparent' on nested text (it inherits the body colour), so use 1/255 alpha.
  spacer: { fontSize: 12.5, color: 'rgba(0,0,0,0.004)' },
  meta: { flexDirection: 'row', alignItems: 'center', gap: 3 },
  metaText: { fontSize: 11.5, lineHeight: 14 },
  metaAbs: { position: 'absolute', right: 12, bottom: 7 },
  metaFlow: { alignSelf: 'flex-end', marginTop: 2 },
  metaOverlay: { position: 'absolute', right: 10, bottom: 8, paddingHorizontal: 6, paddingVertical: 2, borderRadius: 999, backgroundColor: 'rgba(0,0,0,0.4)' },
  imgGone: { borderRadius: 8, backgroundColor: '#f3f4f6', alignItems: 'center', justifyContent: 'center', paddingHorizontal: 12 },
  imgGoneText: { fontSize: 14, color: '#6b7280', textAlign: 'center' },
  grid: { width: 244, flexDirection: 'row', flexWrap: 'wrap', gap: 4 },
  more: { ...StyleSheet.absoluteFill, borderRadius: 8, backgroundColor: 'rgba(0,0,0,0.5)', alignItems: 'center', justifyContent: 'center' },
  moreText: { color: '#fff', fontSize: 24, fontWeight: '600' },
  quote: { borderRadius: 10, paddingHorizontal: 8, paddingVertical: 4, marginBottom: 4, borderLeftWidth: 3 },
  quoteName: { fontSize: 14, fontWeight: '600' },
  quoteText: { fontSize: 14, opacity: 0.85 },
  file: { flexDirection: 'row', alignItems: 'center', gap: 8, marginVertical: 4, paddingLeft: 10, paddingRight: 6, paddingVertical: 6, borderRadius: 8 },
  // The whole name, over as many lines as it takes (2026-12-31: cut to one).
  fileName: { fontSize: 14.5, fontWeight: '600', maxWidth: 220, flexShrink: 1 },
  video: { width: 240, height: 180, borderRadius: 8, marginVertical: 4, backgroundColor: '#000' },
  fileOpen: { width: 32, height: 32, borderRadius: 16, backgroundColor: 'rgba(0,0,0,0.05)', alignItems: 'center', justifyContent: 'center' },
  failNote: { marginTop: 6, borderRadius: 6, overflow: 'hidden', paddingHorizontal: 8, paddingVertical: 4, fontSize: 13, lineHeight: 17, fontWeight: '500', backgroundColor: '#fff', color: FAILED },
  retry: { fontWeight: '700', textDecorationLine: 'underline' },
  flash: { ...StyleSheet.absoluteFill, backgroundColor: 'rgba(31,128,255,0.14)' },
  swipeIcon: {
    position: 'absolute', left: 14, top: '50%', marginTop: -16, width: 32, height: 32, borderRadius: 16,
    backgroundColor: 'rgba(255,255,255,0.9)', alignItems: 'center', justifyContent: 'center',
  },
});
