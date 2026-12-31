// The web ChatPanel's "classic" look (appearance="classic"), used by the chat
// box inside the booking details window (web AdminChatSection, default look).
// Line by line from the classic branch of ChatPanel's message list:
//   • small rounded bubbles: mine in the accent blue (red when not sent) with
//     white text, theirs light grey; 80% wide at most, 8px apart;
//   • every incoming message is labelled "Name · Role" (the office: its own
//     label), 10px; a customer's label is faded, staff in their colour;
//   • photos 180×180, no albums; videos 220 wide; files in a small chip;
//   • the ad / cart cards and the link card in the classic colours;
//   • 13px text, 9px time with "Edited ·" and a small clock while sending,
//     no ticks; the failed / not delivered note under it;
//   • a plain grey day chip and the "on your phone only" note.
import { Clock, FileText, Paperclip } from 'lucide-react-native';
import { memo, useRef, type ComponentRef, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { LinkText } from '@/components/chat/LinkText';
import { isAudio, isAudioLabel, isPdf, isVideo, nameColour, quoteSnippet, senderName, type Msg } from '@/components/chat/format';
import { cw } from '@/components/chatUi';
import { ChatImage, ChatVideo, SaveBtn, openUrl, type BubbleRect } from './AdminBubble';
import { AdminVoicePlayer } from './AdminVoice';
import { AdReferralCard, LinkPreviewCard } from './LinkCards';
import { OrderCard } from './OrderCard';
import { isPdfFile } from './FileViewer';
import { firstUrl } from '../../web/chatLinkPreview';
import { useChatT } from './chatT';

/** Web ChatPanel's default accent (the classic look's blue). */
const ACCENT = '#1f80ff';
const FAILED = '#dc2626';
const IMG_NAME = /\.(jpe?g|png|gif|webp|heic|heif|avif)$/i;
const isMine = (m: Msg) => m.sender_type === 'admin';
const offlineFail = (m: Msg) => typeof m.failed === 'string' && /^no connection\b/i.test(m.failed);

/** The day chip (classic: grey, 12px, not sticky). */
export function ClassicDay({ label }: { label: string }) {
  return (
    <View style={s.dayRow} pointerEvents="none">
      <Text style={s.day}>{label}</Text>
    </View>
  );
}
/** The "on your phone only" note (classic: 11px on grey, 90% wide). */
export function ClassicNote({ label }: { label: string }) {
  return (
    <View style={s.dayRow} pointerEvents="none">
      <Text style={s.note}>{label}</Text>
    </View>
  );
}

export const ClassicBubble = memo(function ClassicBubble({ m, slots, byId, timeText, onOpenPhoto, onOpenFile, onRetry, onRemove, onSendNow, onMenu, onJump, onCartLookup, extra }: {
  m: Msg; slots: Map<string, number>; byId: Map<string, Msg>; timeText: string;
  onOpenPhoto: (urls: string[], index: number) => void;
  onOpenFile?: (m: Msg) => void;
  onRetry?: (m: Msg) => void;
  onRemove?: (m: Msg) => void;
  onSendNow?: (m: Msg) => void;
  onMenu?: (m: Msg, rect: BubbleRect) => void;
  onJump?: (id: string) => void;
  onCartLookup?: (m: Msg) => void;
  extra?: ReactNode;
}) {
  const { t } = useChatT();
  const mine = isMine(m);
  const hasImg = !!m.image_url;
  const hasFile = !!m.file_url;
  const audio = hasFile && isAudio(m);
  const video = hasFile && isVideo(m);
  const fileLabel = m.file_name || 'Attachment';
  const fileShown = m.file_name || t('Attachment');
  const order = (m as any).wa_order;
  const ad = (m as any).ad_referral;
  const showBody = !m.deleted_at && !!m.body && m.body !== fileLabel && !order
    && !(hasImg && IMG_NAME.test(m.body.trim())) && !(audio && isAudioLabel(m.body));
  const fg = mine ? '#fff' : '#1f2937';
  const box = useRef<ComponentRef<typeof View>>(null);
  const menu = onMenu && !m.pending
    ? () => box.current?.measureInWindow((x, y, w, h) => onMenu(m, { x, y, w, h })) : undefined;

  // Web displayLabel: the office by its label, everyone else "Name · Role".
  const label = m.sender_type === 'admin' ? (m.sender_name || t('Support'))
    : `${m.sender_name} · ${m.sender_type === 'customer' ? t('Customer') : m.sender_role === 'driver' ? t('Driver') : t('Team')}`;

  const q = m.reply_to_id ? byId.get(String(m.reply_to_id)) : undefined;
  const qWho = q ? (isMine(q) ? t('You') : senderName(q) || t('Customer')) : t('Earlier message');

  // The red note: "Not sent" (with retry) or WhatsApp's "Not delivered".
  const local = !!m.failed;
  const notDelivered = !local && mine && m.delivery_status === 'failed';
  const waiting = offlineFail(m);
  const reason = local ? (typeof m.failed === 'string' ? m.failed : '') : String((m as any).delivery_error ?? '');
  const note = local || notDelivered ? (
    <Text style={s.failNote}>
      {waiting ? `⚠ ${t("No connection — sends by itself when you're back online")}`
        : `⚠ ${local ? t('Not sent') : t('Not delivered')}${reason ? ` — ${t(reason)}` : ''}`}
      {local && (waiting ? (onSendNow || onRetry) : onRetry) ? (
        <Text style={s.retry} onPress={() => (waiting && onSendNow ? onSendNow(m) : onRetry?.(m))}>{'  '}{waiting ? t('Send now') : t('Tap to retry')}</Text>
      ) : null}
      {local && onRemove && !waiting ? <Text style={s.retry} onPress={() => onRemove(m)}>{'  '}{t('Remove')}</Text> : null}
    </Text>
  ) : null;

  return (
    <View style={[s.row, { justifyContent: mine ? 'flex-end' : 'flex-start' }]}>
      <Pressable ref={box} onLongPress={menu} delayLongPress={480}
        style={[s.bubble, hasImg ? { padding: 4 } : s.pad,
          { backgroundColor: mine ? (m.failed ? FAILED : ACCENT) : '#f3f4f6' },
          ad || order ? { width: 300, maxWidth: '80%' } : null]}>
        {!mine ? (
          <Text style={[s.label, hasImg && { paddingHorizontal: 8, paddingTop: 4 },
            m.sender_type === 'customer' ? { color: fg, opacity: 0.7 } : { color: nameColour(m, slots, ACCENT) }]} numberOfLines={1}>
            {label}
          </Text>
        ) : null}
        {m.reply_to_id ? (
          <View style={hasImg ? { paddingHorizontal: 4, paddingTop: 4 } : null}>
            <Pressable onPress={q && onJump ? () => onJump(String(q.id)) : undefined}
              style={[s.quote, { backgroundColor: mine ? 'rgba(255,255,255,0.18)' : 'rgba(0,0,0,0.06)', borderLeftColor: mine ? '#fff' : ACCENT }]}>
              <Text style={[s.quoteText, { color: fg, fontWeight: '600' }]} numberOfLines={1}>{qWho}</Text>
              <Text style={[s.quoteText, { color: fg, opacity: 0.85 }]} numberOfLines={1}>{q ? quoteSnippet(q) : t('Not loaded')}</Text>
            </Pressable>
          </View>
        ) : null}
        {hasImg ? (
          <Pressable onPress={() => onOpenPhoto([m.image_url!], 0)} onLongPress={menu} delayLongPress={480}
            accessibilityLabel={t('View photo')} style={{ alignSelf: 'center' }}>
            <View style={{ borderRadius: 12, overflow: 'hidden' }}><ChatImage src={m.image_url!} width={180} height={180} /></View>
          </Pressable>
        ) : null}
        {audio ? <View style={{ marginVertical: 4 }}><AdminVoicePlayer src={m.file_url!} mine={mine} meta={mine ? 'rgba(255,255,255,0.85)' : '#6b7280'} /></View> : null}
        {video ? <View style={{ width: 220, maxWidth: '100%' }}><ChatVideo src={m.file_url!} /></View> : null}
        {hasFile && !audio && !video ? (
          <View style={[s.file, { backgroundColor: mine ? 'rgba(255,255,255,0.18)' : '#e5e7eb' }]}>
            <Pressable onPress={() => (isPdfFile(m) && onOpenFile ? onOpenFile(m) : openUrl(m.file_url!))} onLongPress={menu} delayLongPress={480}
              style={{ flexShrink: 1, flexDirection: 'row', alignItems: 'center', gap: 8, paddingRight: 4 }}>
              {isPdf(m) ? <FileText size={14} color={fg} strokeWidth={2.2} /> : <Paperclip size={14} color={fg} strokeWidth={2.2} />}
              <Text style={[s.fileName, { color: fg }]}>{fileShown}</Text>
            </Pressable>
            {/* A PDF opens in the lightbox wherever the card is tapped, with Save
                in there: the download icon beside the name was too easy to hit
                and brought up the share sheet instead (2026-12-31). */}
            {isPdfFile(m) && onOpenFile ? null : <SaveBtn url={m.file_url!} name={m.file_name || undefined} mime={(m as any).file_mime} color={fg} />}
          </View>
        ) : null}
        {ad ? <AdReferralCard ad={ad} mine={mine} color={fg} look="classic" /> : null}
        {order && !m.deleted_at ? <OrderCard order={order} mine={mine} onLookup={onCartLookup ? () => onCartLookup(m) : undefined} /> : null}
        {!ad && !m.deleted_at && showBody && !hasImg && !hasFile && firstUrl(m.body) ? <LinkPreviewCard url={firstUrl(m.body)!} mine={mine} color={fg} look="classic" /> : null}
        {m.deleted_at ? (
          <Text style={[s.body, { color: fg, fontStyle: 'italic', opacity: 0.75 }]}>🚫 {mine ? t('You deleted this message') : t('This message was deleted')}</Text>
        ) : showBody ? (
          <Text style={[s.body, { color: fg }, hasImg && { paddingHorizontal: 8, paddingTop: 4 }]}>
            <LinkText text={m.body} mentionColor={mine ? undefined : ACCENT} />
          </Text>
        ) : null}
        <View style={[s.metaRow, hasImg && { paddingHorizontal: 8, paddingBottom: 4 }]}>
          <Text style={[s.meta, { color: m.failed ? '#fecaca' : mine ? 'rgba(255,255,255,0.7)' : '#9ca3af' }]}>
            {`${m.edited_at && !m.deleted_at && !m.pending ? `${t('Edited')} · ` : ''}${timeText}`}
          </Text>
          {m.pending ? <Clock size={10} color={mine ? 'rgba(255,255,255,0.7)' : '#9ca3af'} strokeWidth={2.4} style={{ marginLeft: 4 }} /> : null}
        </View>
        {note ? <View style={hasImg ? { paddingHorizontal: 4, paddingBottom: 4 } : null}>{note}</View> : null}
        {!m.deleted_at ? extra : null}
      </Pressable>
    </View>
  );
});

const s = StyleSheet.create({
  dayRow: { alignItems: 'center', paddingTop: 4, marginTop: 8, paddingHorizontal: 12 },
  day: { fontSize: 12, fontWeight: '600', color: '#4b5563', backgroundColor: '#f3f4f6', paddingHorizontal: 12, paddingVertical: 4, borderRadius: 8, overflow: 'hidden' },
  note: { fontSize: 11, textAlign: 'center', color: '#6b7280', backgroundColor: '#f3f4f6', paddingHorizontal: 12, paddingVertical: 4, borderRadius: 8, overflow: 'hidden', maxWidth: '90%' },
  row: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, marginTop: 8 },
  bubble: { maxWidth: '80%', borderRadius: 16 },
  pad: { paddingHorizontal: 12, paddingVertical: 6 },
  label: { fontSize: 10, fontWeight: '600', marginBottom: 2 },
  quote: { borderRadius: 6, paddingHorizontal: 8, paddingVertical: 4, marginBottom: 4, borderLeftWidth: 3 },
  quoteText: { fontSize: 11 },
  file: { flexDirection: 'row', alignItems: 'center', gap: 6, marginVertical: 4, paddingLeft: 8, paddingRight: 4, paddingVertical: 4, borderRadius: 12 },
  // The whole name, over as many lines as it takes (2026-12-31: cut to one).
  fileName: { fontSize: 12, fontWeight: '600', maxWidth: 180, flexShrink: 1 },
  body: { fontSize: 13, lineHeight: 17.5 },
  metaRow: { flexDirection: 'row', alignItems: 'center', marginTop: 2 },
  meta: { fontSize: 9 },
  failNote: { marginTop: 4, borderRadius: 6, overflow: 'hidden', paddingHorizontal: 8, paddingVertical: 4, fontSize: 11.5, lineHeight: 15, fontWeight: '500', backgroundColor: '#fff', color: FAILED },
  retry: { fontWeight: '700', textDecorationLine: 'underline' },
});
