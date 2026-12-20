// The cards drawn inside chat bubbles and above the chat box — the website's
// components/chat/LinkText.tsx (LinkPreviewCard, LinkPreviewStrip,
// AdReferralCard), workspace or classic look, with the browser's <a>/<img> swapped for
// the app's Pressable/Image. Tapping one opens the link in the phone's
// browser (web: a new tab).
import { Image } from 'expo-image';
import { Link2, X } from 'lucide-react-native';
import { useState } from 'react';
import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';

import { cw } from '@/components/chatUi';
import { hostOf, useLinkPreview } from '../../web/chatLinkPreview';
import { useChatT } from './chatT';

const open = (url?: string | null) => { if (url) void Linking.openURL(url).catch(() => {}); };

/**
 * The card WhatsApp shows for a link: picture, title, a line of description
 * and the site. Drawn above the message text; nothing at all when the page
 * has no preview (or is still loading — the bubble doesn't jump about).
 */
export function LinkPreviewCard({ url, mine, color, look = 'workspace' }: { url: string; mine: boolean; color: string; look?: 'workspace' | 'classic' }) {
  const { data } = useLinkPreview(url);
  const [imgOk, setImgOk] = useState(true);
  if (!data) return null;
  const bg = look === 'classic' ? (mine ? 'rgba(255,255,255,0.18)' : 'rgba(0,0,0,0.05)') : (mine ? 'rgba(0,0,0,0.14)' : 'rgba(0,0,0,0.05)');
  const showImg = !!data.image && imgOk;
  return (
    <Pressable onPress={() => open(data.url)} style={[s.card, { backgroundColor: bg }]}>
      {showImg && (
        <Image source={{ uri: data.image! }} onError={() => setImgOk(false)} contentFit="cover"
          style={{ width: 76, minHeight: 76, backgroundColor: 'rgba(0,0,0,0.08)' }} />
      )}
      <View style={s.cardText}>
        {!!data.title && <Text style={[s.title, { color }]} numberOfLines={2}>{data.title}</Text>}
        {!!data.description && <Text style={[s.desc, { color }]} numberOfLines={2}>{data.description}</Text>}
        <View style={s.siteRow}>
          <Link2 size={12} color={color} strokeWidth={2.4} style={{ opacity: 0.75 }} />
          <Text style={[s.site, { color }]} numberOfLines={1}>{hostOf(data.url) || data.site}</Text>
        </View>
      </View>
    </Pressable>
  );
}

/** The same card, above the composer, while a link is being typed. */
export function LinkPreviewStrip({ url, onClose }: { url: string; onClose: () => void }) {
  const { t } = useChatT();
  const { data } = useLinkPreview(url);
  const [imgOk, setImgOk] = useState(true);
  if (!data) return null;
  const img = !!data.image && imgOk;
  return (
    <View style={s.strip}>
      {img && <Image source={{ uri: data.image! }} onError={() => setImgOk(false)} contentFit="cover" style={{ width: 56, height: 56 }} />}
      <View style={{ flex: 1, minWidth: 0, paddingLeft: img ? 0 : 12, paddingVertical: 6 }}>
        <Text style={s.stripTitle} numberOfLines={1}>{data.title || data.site}</Text>
        <Text style={s.stripSite} numberOfLines={1}>{hostOf(data.url) || data.site}</Text>
      </View>
      <Pressable onPress={onClose} accessibilityLabel={t('Hide link preview')} hitSlop={6} style={s.stripClose}>
        <X size={16} color={cw.sub} strokeWidth={2.4} />
      </Pressable>
    </View>
  );
}

/** The ad a WhatsApp chat was started from (Meta's "referral"). */
export type AdReferral = {
  source_type?: string; source_url?: string; headline?: string; body?: string
  media_type?: string; image_url?: string | null; video_url?: string | null
};

/**
 * The Facebook / Instagram ad the customer tapped to start the chat, shown
 * above their first message the way WhatsApp shows it: the ad's picture, its
 * headline, a couple of lines of its text, and its link.
 */
export function AdReferralCard({ ad, mine, color, look = 'workspace' }: { ad: AdReferral; mine: boolean; color: string; look?: 'workspace' | 'classic' }) {
  const { t } = useChatT();
  const [imgOk, setImgOk] = useState(true);
  const bg = look === 'classic' ? (mine ? 'rgba(255,255,255,0.18)' : 'rgba(0,0,0,0.05)') : (mine ? 'rgba(0,0,0,0.14)' : 'rgba(0,0,0,0.05)');
  const href = ad.source_url || ad.video_url || undefined;
  const host = href ? hostOf(href) : '';
  const kind = ad.source_type === 'post' ? t('Post') : t('Ad');
  return (
    <Pressable onPress={href ? () => open(href) : undefined} disabled={!href} style={[s.ad, { backgroundColor: bg }]}>
      {!!ad.image_url && imgOk && (
        <Image source={{ uri: ad.image_url }} onError={() => setImgOk(false)} contentFit="cover"
          style={{ width: '100%', height: 160, backgroundColor: 'rgba(0,0,0,0.08)' }} />
      )}
      <View style={{ paddingHorizontal: 10, paddingVertical: 8 }}>
        {!!ad.headline && <Text style={[s.title, { color }]} numberOfLines={1}>{ad.headline}</Text>}
        {!!ad.body && <Text style={[s.desc, { color, marginTop: 2 }]} numberOfLines={2}>{ad.body}</Text>}
        <View style={[s.siteRow, { marginTop: 2 }]}>
          <Text style={[s.site, { color, fontWeight: '600', flexShrink: 0 }]}>{kind}</Text>
          {!!host && <>
            <Text style={[s.site, { color, flexShrink: 0 }]}>·</Text>
            <Link2 size={12} color={color} strokeWidth={2.4} style={{ opacity: 0.75 }} />
            <Text style={[s.site, { color }]} numberOfLines={1}>{host}</Text>
          </>}
        </View>
      </View>
    </Pressable>
  );
}

const s = StyleSheet.create({
  card: { flexDirection: 'row', alignItems: 'stretch', borderRadius: 8, overflow: 'hidden', marginBottom: 4, width: 280, maxWidth: '100%' },
  cardText: { flex: 1, minWidth: 0, paddingHorizontal: 10, paddingVertical: 8, justifyContent: 'center', gap: 2 },
  title: { fontSize: 13, fontWeight: '600', lineHeight: 17 },
  desc: { fontSize: 12, lineHeight: 16, opacity: 0.8 },
  siteRow: { flexDirection: 'row', alignItems: 'center', gap: 4, minWidth: 0 },
  site: { fontSize: 11.5, opacity: 0.75, flexShrink: 1 },
  strip: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 8, borderRadius: 8, overflow: 'hidden', paddingRight: 4, backgroundColor: cw.field },
  stripTitle: { fontSize: 13, fontWeight: '600', color: cw.text },
  stripSite: { fontSize: 12, color: cw.sub },
  stripClose: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  ad: { width: '100%', borderRadius: 8, overflow: 'hidden', marginBottom: 4 },
});
