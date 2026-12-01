// The coverage zones on a real Google map (web CoverageMap): gold where we
// clean, dashed grey where it's coming soon, a pin for the address being
// checked. Zoom and move it with your fingers or the buttons; tapping a spot
// can check it too (onPick). Without a Maps key it falls back to the drawn
// outline (ZoneMap).
import { Maximize2, Minus, Plus } from 'lucide-react-native';
import { useEffect, useRef } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import MapView, { Marker, Polygon, PROVIDER_GOOGLE, type Region } from 'react-native-maps';

import { ZoneMap } from '@/components/ZoneMap';
import { GMAPS_KEY } from '@/lib/places';
import type { CoverageZone, LatLng } from '@/lib/settings';
import { accent, accentDeep, bf, rgba } from '@/lib/theme';

export type PinTone = 'good' | 'soon' | 'out';
const PIN: Record<PinTone, string> = { good: '#1f8a5b', soon: '#b7791f', out: '#a4381f' };
const EDGE = { top: 36, right: 36, bottom: 36, left: 36 };

export function CoverageMap({ zones, pin, highlight, height = 260, onPick, onTouching }: {
  zones: CoverageZone[];
  pin?: (LatLng & { tone: PinTone }) | null;
  /** The zone the pin is in: drawn stronger. */
  highlight?: string | null;
  height?: number;
  /** A tap on the map: check that spot. */
  onPick?: (p: LatLng) => void;
  /** A finger is on the map (lets the page hold its scroll still). */
  onTouching?: (on: boolean) => void;
}) {
  const map = useRef<MapView>(null);
  const region = useRef<Region | null>(null);
  const all = zones.flatMap(z => z.path ?? []).map(p => ({ latitude: p.lat, longitude: p.lng }));

  const fitZones = (animated = true) => {
    if (all.length) map.current?.fitToCoordinates(all, { edgePadding: EDGE, animated });
  };

  // A new pin: fly to it (close enough to see the streets around it).
  useEffect(() => {
    if (!pin) return;
    map.current?.animateToRegion({ latitude: pin.lat, longitude: pin.lng, latitudeDelta: 0.06, longitudeDelta: 0.06 }, 450);
  }, [pin]);

  if (!GMAPS_KEY) return <ZoneMap zones={zones} pin={pin} highlight={highlight} height={height} />;

  const zoom = (k: number) => {
    const r = region.current;
    if (r) map.current?.animateToRegion({ ...r, latitudeDelta: r.latitudeDelta * k, longitudeDelta: r.longitudeDelta * k }, 220);
  };

  return (
    <View style={[styles.box, { height }]}
      onTouchStart={() => onTouching?.(true)} onTouchEnd={() => onTouching?.(false)} onTouchCancel={() => onTouching?.(false)}>
      <MapView
        ref={map}
        provider={PROVIDER_GOOGLE}
        style={StyleSheet.absoluteFill}
        initialRegion={{ latitude: 3.1, longitude: 101.65, latitudeDelta: 0.5, longitudeDelta: 0.5 }}
        onMapReady={() => (pin ? null : fitZones(false))}
        onRegionChangeComplete={r => { region.current = r; }}
        onPress={e => onPick?.({ lat: e.nativeEvent.coordinate.latitude, lng: e.nativeEvent.coordinate.longitude })}
        rotateEnabled={false}
        pitchEnabled={false}
        toolbarEnabled={false}
        moveOnMarkerPress={false}
      >
        {zones.map(z => {
          const soon = z.stage === 'coming_soon';
          const strong = !!highlight && z.name.trim() === highlight;
          return (
            <Polygon key={z.id}
              coordinates={(z.path ?? []).map(p => ({ latitude: p.lat, longitude: p.lng }))}
              fillColor={soon ? 'rgba(117,114,106,0.12)' : rgba(accent, strong ? 0.38 : 0.2)}
              strokeColor={soon ? bf.muted2 : strong ? accentDeep : accent}
              strokeWidth={strong ? 3 : 2}
              lineDashPattern={soon ? [8, 6] : undefined}
              tappable={false} />
          );
        })}
        {pin && <Marker coordinate={{ latitude: pin.lat, longitude: pin.lng }} pinColor={PIN[pin.tone]} />}
      </MapView>
      <View style={styles.tools}>
        <Pressable onPress={() => zoom(0.5)} style={styles.tool} accessibilityLabel="Zoom in"><Plus size={19} color={bf.ink3} /></Pressable>
        <View style={styles.toolLine} />
        <Pressable onPress={() => zoom(2)} style={styles.tool} accessibilityLabel="Zoom out"><Minus size={19} color={bf.ink3} /></Pressable>
        <View style={styles.toolLine} />
        <Pressable onPress={() => fitZones()} style={styles.tool} accessibilityLabel="Show all areas"><Maximize2 size={16} color={bf.ink3} /></Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  box: { borderRadius: 18, overflow: 'hidden', borderWidth: 1, borderColor: bf.line, backgroundColor: '#eee' },
  tools: { position: 'absolute', right: 10, top: 10, backgroundColor: '#fff', borderRadius: 10, boxShadow: '0 2px 8px rgba(0,0,0,0.18)' },
  tool: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  toolLine: { height: 1, backgroundColor: bf.line, marginHorizontal: 8 },
});
