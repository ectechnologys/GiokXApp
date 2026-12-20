// web PlaceMapLightbox ("Show on map" on a booking's address): a centred
// window on a dark backdrop with the address as its title, a "Google Maps"
// button and close (×), and a map you can move with the pin on the address.
import { ExternalLink, X } from 'lucide-react-native';
import { Linking, Modal, Platform, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import MapView, { Marker, PROVIDER_GOOGLE } from 'react-native-maps';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

export function PlaceMap({ place, title, externalUrl, onClose }: {
  place: { lat: number; lng: number };
  title: string;
  externalUrl?: string | null;
  onClose: () => void;
}) {
  const { height: vh } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const mapHeight = Math.max(Math.min(vh - 80 - insets.top - insets.bottom, 400), 240);
  return (
    <Modal transparent animationType="fade" statusBarTranslucent navigationBarTranslucent onRequestClose={onClose}>
      <Pressable onPress={onClose} style={[s.dim, { paddingTop: Math.max(insets.top, 12), paddingBottom: Math.max(insets.bottom, 12) }]}>
        <Pressable onPress={() => {}} style={s.win} accessibilityLabel="Address map">
          <View style={s.head}>
            <Text style={s.title} numberOfLines={1}>{title}</Text>
            {!!externalUrl && (
              <Pressable onPress={() => Linking.openURL(externalUrl)} style={s.gm}>
                <ExternalLink size={14} color="#fff" strokeWidth={2.25} />
                <Text style={{ color: '#fff', fontSize: 12, fontWeight: '600' }}>Google Maps</Text>
              </Pressable>
            )}
            <Pressable onPress={onClose} accessibilityLabel="Close map" style={s.x}><X size={20} color="#fff" strokeWidth={2.25} /></Pressable>
          </View>
          <View style={{ height: mapHeight, borderRadius: 12, overflow: 'hidden' }}>
            <MapView
              provider={Platform.OS === 'android' ? PROVIDER_GOOGLE : undefined}
              userInterfaceStyle="light"
              style={StyleSheet.absoluteFill}
              initialRegion={{ latitude: place.lat, longitude: place.lng, latitudeDelta: 0.006, longitudeDelta: 0.006 }}
              rotateEnabled={false} pitchEnabled={false} toolbarEnabled={false}
            >
              <Marker coordinate={{ latitude: place.lat, longitude: place.lng }} />
            </MapView>
          </View>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const s = StyleSheet.create({
  dim: { flex: 1, backgroundColor: 'rgba(0,0,0,0.6)', alignItems: 'center', justifyContent: 'center', paddingHorizontal: 12 },
  win: { width: '100%', maxWidth: 560 },
  head: { height: 44, flexDirection: 'row', alignItems: 'center', gap: 8 },
  title: { flex: 1, color: '#fff', fontSize: 14, fontWeight: '600' },
  gm: { flexDirection: 'row', alignItems: 'center', gap: 6, height: 36, paddingHorizontal: 12, borderRadius: 999, backgroundColor: 'rgba(255,255,255,0.15)' },
  x: { width: 36, height: 36, marginRight: -4, borderRadius: 18, backgroundColor: 'rgba(255,255,255,0.15)', alignItems: 'center', justifyContent: 'center' },
});
