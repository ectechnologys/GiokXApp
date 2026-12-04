// An App ad's details page (tap a Home ad card): the details photo on top at
// its own shape, a gold kicker (offer · until date), title, price line and the
// description, then a dark footer with the line again and a gold button that
// does the ad's action (book / reload / membership / link). With no action
// set there is no button. Close top right, or Back.
import { Image } from 'expo-image';
import { ArrowRight, X } from 'lucide-react-native';
import { useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { DarkFoot, GoldButton } from '@/components/bookflow/atoms';
import type { AppAd } from '@/lib/appAds';
import { fmtShortDate, useT } from '@/lib/i18n';
import { bf } from '@/lib/theme';

const ink = '#29292f';
const gold = '#f1d892';
const goldDeep = '#8f6a2a';

export function AdDetail({ ad, onClose, onAction }: { ad: AppAd | null; onClose: () => void; onAction: (ad: AppAd) => void }) {
  return (
    <Modal visible={!!ad} animationType="slide" statusBarTranslucent navigationBarTranslucent onRequestClose={onClose}>
      {ad && <Body ad={ad} onClose={onClose} onAction={onAction} />}
    </Modal>
  );
}

function Body({ ad, onClose, onAction }: { ad: AppAd; onClose: () => void; onAction: (ad: AppAd) => void }) {
  const { t } = useT();
  const insets = useSafeAreaInsets();
  // The photo keeps its own shape (a tall poster stays tall), within limits.
  const [ratio, setRatio] = useState(4 / 3);
  const label = ad.button_text || (ad.action === 'book' ? t('Book now') : ad.action === 'reload' ? t('Reload') : ad.action === 'membership' ? t('See membership') : t('Open'));
  const kicker = [ad.ribbon || t('Offer'), ad.ends_on ? t('Until {date}', { date: fmtShortDate(ad.ends_on) }) : ''].filter(Boolean).join(' · ');
  return (
    <View style={styles.root}>
      <ScrollView contentContainerStyle={{ paddingBottom: 24 }} bounces={false}>
        <View style={[styles.pic, { aspectRatio: ratio }]}>
          {/* No fade-in: started while the page slides up, it was cut off and
              left the photo stuck almost see-through. */}
          <Image source={{ uri: ad.detail_image_url }} style={StyleSheet.absoluteFill} contentFit="cover" cachePolicy="disk"
            onLoad={e => { const { width, height } = e.source; if (width && height) setRatio(Math.min(1.9, Math.max(0.6, width / height))); }} />
        </View>
        <View style={styles.body}>
          {!!kicker && <Text style={styles.kicker}>{kicker.toUpperCase()}</Text>}
          {!!ad.title && <Text style={styles.title}>{ad.title}</Text>}
          {!!ad.line && <Text style={styles.line}>{ad.line}</Text>}
          {!!ad.description && <Text style={styles.desc}>{ad.description}</Text>}
        </View>
      </ScrollView>
      <Pressable onPress={onClose} hitSlop={10} accessibilityRole="button" accessibilityLabel={t('Close')}
        style={[styles.close, { top: insets.top + 10 }]}>
        <X size={18} color="#f5f2ea" strokeWidth={2.4} />
      </Pressable>
      {ad.action !== 'none' && (
        <DarkFoot>
          <View style={{ flex: 1, minWidth: 0 }}>
            {!!ad.line && <Text style={styles.footLine} numberOfLines={1}>{ad.line}</Text>}
            {!!ad.title && <Text style={styles.footTitle} numberOfLines={1}>{ad.title}</Text>}
          </View>
          <GoldButton label={label} icon={<ArrowRight size={16} color={gold} strokeWidth={2.4} />} onPress={() => onAction(ad)} />
        </DarkFoot>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#f5f2ea' },
  pic: { width: '100%', backgroundColor: '#e9e3d6', maxHeight: 560 },
  close: { position: 'absolute', right: 14, width: 36, height: 36, borderRadius: 18, backgroundColor: 'rgba(29,29,34,0.6)', alignItems: 'center', justifyContent: 'center' },
  body: { paddingHorizontal: 20, paddingTop: 16, gap: 4 },
  kicker: { fontSize: 11.5, fontWeight: '800', letterSpacing: 0.8, color: goldDeep },
  title: { fontSize: 24, fontWeight: '800', color: ink, letterSpacing: -0.4, marginTop: 2 },
  line: { fontSize: 15, fontWeight: '700', color: goldDeep },
  desc: { fontSize: 15, lineHeight: 23, color: bf.ink, marginTop: 12 },
  footLine: { fontSize: 15, fontWeight: '800', color: gold },
  footTitle: { fontSize: 12, color: '#b9b3a3', marginTop: 1 },
});
