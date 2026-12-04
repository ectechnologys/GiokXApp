// Home's photo ad cards under Credits and Membership (see lib/appAds): the
// photo on top with a dark "Ad" pill and a dark-gold ribbon, then a white
// strip with the title, a short line and the action. One ad takes half the
// row, like the tiles above it.
import { Image } from 'expo-image';
import { ChevronRight } from 'lucide-react-native';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import type { AppAd } from '@/lib/appAds';
import { useT } from '@/lib/i18n';
import { bf } from '@/lib/theme';

const ink = '#29292f';
const gold = '#f1d892';
const goldDeep = '#8f6a2a';

const actionLabel = (a: AppAd, t: (k: string) => string) =>
  a.action === 'book' ? t('Book') : a.action === 'reload' ? t('Reload') : a.action === 'membership' ? t('See more') : a.action === 'link' ? t('Open') : a.action === 'photo' ? t('View') : '';

export function AdCards({ ads, onPress }: { ads: AppAd[]; onPress: (ad: AppAd) => void }) {
  const { t } = useT();
  if (!ads.length) return null;
  return (
    <View style={styles.pair}>
      {ads.map(ad => (
        <Pressable key={ad.id} onPress={() => onPress(ad)} disabled={ad.action === 'none'}
          accessibilityRole={ad.action === 'none' ? undefined : 'button'} accessibilityLabel={[ad.ribbon, ad.title, ad.line].filter(Boolean).join('. ')}
          style={({ pressed }) => [styles.card, pressed && { opacity: 0.88 }]}>
          <View style={styles.pic}>
            <Image source={{ uri: ad.image_url }} style={StyleSheet.absoluteFill} contentFit="cover" transition={200} cachePolicy="disk" />
            {ad.show_ad_tag && <View style={styles.tag}><Text style={styles.tagText}>{t('Ad')}</Text></View>}
            {!!ad.ribbon && <View style={styles.ribbon}><Text style={styles.ribbonText} numberOfLines={1}>{ad.ribbon}</Text></View>}
          </View>
          <View style={styles.foot}>
            {!!ad.title && <Text style={styles.title} numberOfLines={2}>{ad.title}</Text>}
            <View style={styles.lineRow}>
              <Text style={styles.line} numberOfLines={1}>{ad.line}</Text>
              {ad.action !== 'none' && (
                <View style={styles.act}><Text style={styles.actText}>{actionLabel(ad, t)}</Text><ChevronRight size={13} color={goldDeep} strokeWidth={2.4} /></View>
              )}
            </View>
          </View>
        </Pressable>
      ))}
      {ads.length === 1 && <View style={{ flex: 1 }} />}
    </View>
  );
}

const styles = StyleSheet.create({
  pair: { flexDirection: 'row', gap: 10 },
  card: { flex: 1, backgroundColor: '#fff', borderWidth: 1, borderColor: bf.line, borderRadius: 18, overflow: 'hidden' },
  pic: { aspectRatio: 16 / 11, backgroundColor: '#e9e3d6' },
  tag: { position: 'absolute', top: 8, left: 8, backgroundColor: 'rgba(29,29,34,0.78)', borderRadius: 999, paddingHorizontal: 9, paddingVertical: 3 },
  tagText: { color: '#f5f2ea', fontSize: 11.5, fontWeight: '700' },
  ribbon: { position: 'absolute', left: 0, bottom: 0, maxWidth: '88%', backgroundColor: ink, borderTopRightRadius: 12, paddingLeft: 10, paddingRight: 12, paddingVertical: 5 },
  ribbonText: { color: gold, fontSize: 12, fontWeight: '800' },
  foot: { paddingHorizontal: 11, paddingTop: 8, paddingBottom: 10, gap: 3 },
  title: { fontSize: 14, fontWeight: '800', color: bf.ink, lineHeight: 18 },
  lineRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  line: { flex: 1, fontSize: 12, color: bf.muted },
  act: { flexDirection: 'row', alignItems: 'center' },
  actText: { fontSize: 12, fontWeight: '700', color: goldDeep },
});
