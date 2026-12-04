// Full-screen photo (an App ad set to "Show a photo"): the whole picture on
// black, fitted to the screen, with a close button. Tap anywhere or Back closes.
import { Image } from 'expo-image';
import { X } from 'lucide-react-native';
import { Modal, Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useT } from '@/lib/i18n';

export function PhotoViewer({ uri, label, onClose }: { uri: string | null; label?: string; onClose: () => void }) {
  const { t } = useT();
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={!!uri} transparent animationType="fade" statusBarTranslucent navigationBarTranslucent onRequestClose={onClose}>
      <Pressable style={styles.back} onPress={onClose} accessibilityLabel={label}>
        {!!uri && <Image source={{ uri }} style={styles.img} contentFit="contain" transition={150} cachePolicy="disk" />}
      </Pressable>
      <View style={[styles.closeWrap, { top: insets.top + 10 }]} pointerEvents="box-none">
        <Pressable onPress={onClose} hitSlop={10} accessibilityRole="button" accessibilityLabel={t('Close')} style={styles.close}>
          <X size={20} color="#f5f2ea" strokeWidth={2.4} />
        </Pressable>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  back: { flex: 1, backgroundColor: 'rgba(12,12,14,0.96)', justifyContent: 'center' },
  img: { width: '100%', height: '100%' },
  closeWrap: { position: 'absolute', right: 14 },
  close: { width: 40, height: 40, borderRadius: 20, backgroundColor: 'rgba(245,242,234,0.16)', alignItems: 'center', justifyContent: 'center' },
});
