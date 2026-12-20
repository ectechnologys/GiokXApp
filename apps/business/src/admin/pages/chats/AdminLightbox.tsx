// The admin Chats page's photo viewer: a copy of the staff chat's
// components/chat/Lightbox.tsx (left as it is for the staff chat) with what
// the web ChatPanel lightbox adds — "Save" at the top beside close (into the
// phone's gallery), and previous / next arrows with "2 / 4" for an album.
// Swiping between the photos still works. Give it a new key for each photo
// opened (it starts at `index`).
import { Image } from 'expo-image';
import { ChevronLeft, ChevronRight, Download, Loader2, X } from 'lucide-react-native';
import { useRef, useState } from 'react';
import { Alert, FlatList, Modal, Platform, Pressable, StyleSheet, Text, ToastAndroid, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { shownPhoto } from '@/components/chat/preview';
import { savePhoto } from '../../web/chatSave';
import { useChatT } from './chatT';

export function AdminLightbox({ urls, index, onClose }: { urls: string[] | null; index: number; onClose: () => void }) {
  const { t } = useChatT();
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const [at, setAt] = useState(index);
  const [saving, setSaving] = useState<string | null>(null);
  const list = useRef<FlatList<string>>(null);
  const open = !!urls?.length;
  const many = !!urls && urls.length > 1;
  const step = (d: number) => {
    if (!urls || !many) return;
    const next = (at + d + urls.length) % urls.length;
    setAt(next);
    list.current?.scrollToIndex({ index: next, animated: true });
  };
  const save = async () => {
    const url = urls?.[at];
    if (!url || saving) return;
    setSaving(url);
    try {
      const ok = await savePhoto(shownPhoto(url));
      if (ok && Platform.OS === 'android') ToastAndroid.show(t('Saved'), ToastAndroid.SHORT);
      else if (ok) Alert.alert(t('Saved'));
    } catch (e) {
      Alert.alert(t('Save photo'), (e as Error)?.message === 'photos'
        ? t('Allow this app to add photos in the phone’s Settings, then try again.')
        : t('Could not save the photo.'));
    } finally { setSaving(null); }
  };
  return (
    <Modal visible={open} transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <View style={styles.back}>
        {open ? (
          <FlatList
            ref={list}
            key={`${index}:${urls!.join('|')}`}
            data={urls}
            horizontal
            pagingEnabled
            initialScrollIndex={index}
            getItemLayout={(_, i) => ({ length: width, offset: width * i, index: i })}
            showsHorizontalScrollIndicator={false}
            keyExtractor={(u, i) => `${i}-${u}`}
            onMomentumScrollEnd={e => setAt(Math.round(e.nativeEvent.contentOffset.x / width))}
            renderItem={({ item }) => (
              <Pressable onPress={onClose} style={{ width, height, alignItems: 'center', justifyContent: 'center', padding: 16 }}>
                {/* Only the dark background closes it (web: the photo stops the click). */}
                <PhotoFit uri={shownPhoto(item)} maxW={width - 32} maxH={height - 32 - insets.top - insets.bottom} />
              </Pressable>
            )}
          />
        ) : null}
        <View style={[styles.top, { top: Math.max(16, insets.top + 8) }]}>
          <Pressable onPress={() => { void save(); }} style={styles.save} accessibilityLabel={t('Save photo')} hitSlop={6}>
            {saving ? <Loader2 size={16} color="#fff" strokeWidth={2.5} /> : <Download size={16} color="#fff" strokeWidth={2.5} />}
            <Text style={styles.saveText}>{t('Save')}</Text>
          </Pressable>
          <Pressable onPress={onClose} style={styles.close} accessibilityLabel={t('Close')} hitSlop={8}>
            <X size={20} color="#fff" strokeWidth={2.5} />
          </Pressable>
        </View>
        {many ? (<>
          <Pressable onPress={() => step(-1)} style={[styles.arrow, { left: 12 }]} accessibilityLabel={t('Previous photo')} hitSlop={6}>
            <ChevronLeft size={24} color="#fff" strokeWidth={2.5} />
          </Pressable>
          <Pressable onPress={() => step(1)} style={[styles.arrow, { right: 12 }]} accessibilityLabel={t('Next photo')} hitSlop={6}>
            <ChevronRight size={24} color="#fff" strokeWidth={2.5} />
          </Pressable>
          <Text style={[styles.count, { bottom: Math.max(16, insets.bottom + 8) }]}>{at + 1} / {urls!.length}</Text>
        </>) : null}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  back: { flex: 1, backgroundColor: 'rgba(0,0,0,0.8)' },
  top: { position: 'absolute', right: 16, flexDirection: 'row', alignItems: 'center', gap: 8 },
  save: { height: 36, paddingHorizontal: 14, borderRadius: 18, backgroundColor: 'rgba(255,255,255,0.1)', flexDirection: 'row', alignItems: 'center', gap: 6 },
  saveText: { color: '#fff', fontSize: 13, fontWeight: '600' },
  close: { width: 36, height: 36, borderRadius: 18, backgroundColor: 'rgba(255,255,255,0.1)', alignItems: 'center', justifyContent: 'center' },
  arrow: { position: 'absolute', top: '50%', marginTop: -20, width: 40, height: 40, borderRadius: 20, backgroundColor: 'rgba(255,255,255,0.1)', alignItems: 'center', justifyContent: 'center' },
  count: { position: 'absolute', alignSelf: 'center', color: 'rgba(255,255,255,0.8)', fontSize: 13, fontWeight: '500' },
});

/** The photo at its own shape, fitted inside the screen, so a tap beside it
 *  lands on the background (which closes) and a tap on it does nothing. */
function PhotoFit({ uri, maxW, maxH }: { uri: string; maxW: number; maxH: number }) {
  const [ratio, setRatio] = useState<number | null>(null);
  const r = ratio ?? maxW / maxH;
  const w = Math.min(maxW, maxH * r), h = w / r;
  return (
    <Pressable onPress={() => {}} style={{ width: w, height: h }}>
      <Image source={{ uri }} style={{ width: w, height: h, borderRadius: 8 }} contentFit="contain"
        onLoad={e => { const { width: iw, height: ih } = e.source; if (iw && ih) setRatio(iw / ih); }} />
    </Pressable>
  );
}
