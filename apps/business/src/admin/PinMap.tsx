// Admin booking windows' pin map (web: useSharedPinMap + the centre pin), the
// customer app's MapPinPicker with a slot under the coordinates for the web's
// "Lobby / guard notes" row.
// The web MapPinPicker: a Google map with the pin fixed in the centre —
// dragging the map moves the coordinates under it. "Drag map to adjust pin"
// hint, + / − zoom, and the 6-decimal coordinates line underneath. `locked`
// (a saved address in the booking flow) shows the pin but can't be moved.
// Gestures are the web's Google "cooperative" mode: one finger scrolls the
// page (with a "Use two fingers to move the map" cover), two fingers move
// and zoom the map while the page holds still (patches/react-native-maps).
import { MapPin, Minus, Move, Plus } from 'lucide-react-native';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Platform, Pressable, StyleSheet, Text, View, type GestureResponderEvent } from 'react-native';
import MapView, { PROVIDER_GOOGLE, type Region } from 'react-native-maps';
import Svg, { Circle, Path } from 'react-native-svg';

import { HAS_MAP } from './places';
import { gray } from './ui';

// Google Maps on Android; Apple Maps on iPhone (no Google Maps SDK in the iOS build).
const MAP_PROVIDER = Platform.OS === 'android' ? PROVIDER_GOOGLE : undefined;

interface Coords { lat: number; lng: number }

// Zoom 17 on the web ≈ this span on a phone-width map.
const DELTA = 0.0035;
// Zoom 12 (the web's no-pin-yet view) is 5 zoom levels out: 2^5 × the span.
const PLACEHOLDER_DELTA = DELTA * 32;
const same = (a: Coords, b: Coords) => Math.abs(a.lat - b.lat) < 1e-7 && Math.abs(a.lng - b.lng) < 1e-7;

function Pin() {
  return (
    <Svg width={30} height={40} viewBox="0 0 30 40">
      <Path d="M15 0C6.7 0 0 6.6 0 14.8 0 25.9 15 40 15 40s15-14.1 15-25.2C30 6.6 23.3 0 15 0z" fill="#ea4335" />
      <Path d="M15 0C6.7 0 0 6.6 0 14.8 0 25.9 15 40 15 40s15-14.1 15-25.2C30 6.6 23.3 0 15 0z" fill="none" stroke="#b31412" strokeWidth={1} />
      <Circle cx={15} cy={14.5} r={5.2} fill="#3a0806" />
    </Svg>
  );
}

export function PinMap({ coords, onCoordsChange, height = 200, locked = false, placeholder = false, children }: {
  coords: Coords | null;
  onCoordsChange: (c: Coords) => void;
  height?: number;
  locked?: boolean;
  /** `coords` is only a stand-in (no pin yet): show it zoomed out (web zoom 12)
   *  with "No pin set" in place of the coordinates. Dragging still sets a pin. */
  placeholder?: boolean;
  children?: ReactNode;
}) {
  const t = (x: string) => x;
  const map = useRef<MapView>(null);
  const region = useRef<Region | null>(null);
  const fromDrag = useRef<Coords | null>(null);
  // Android can flag the map's own first positioning as a gesture, so only a
  // real finger drag on the map may move the pin.
  const touched = useRef(false);
  // One finger scrolls the page (and shows the two-finger cover); two
  // fingers pan/zoom the map — the native side (patches/react-native-maps)
  // turns panning on and holds the page still once a second finger lands.
  const two = useRef(false);
  const [tip, setTip] = useState(false);
  const tipTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (tipTimer.current) clearTimeout(tipTimer.current); }, []);

  const fingers = (e: GestureResponderEvent) => {
    if (e.nativeEvent.touches.length >= 2) { two.current = true; setTip(false); }
  };
  const oneFinger = () => {
    if (locked || two.current) return;
    setTip(true);
    if (tipTimer.current) clearTimeout(tipTimer.current);
    tipTimer.current = setTimeout(() => setTip(false), 1500);
  };
  const lifted = (e: GestureResponderEvent, cancelled: boolean) => {
    if (e.nativeEvent.touches.length > 0) return;
    // The page took a one-finger drag (cancel) → show the two-finger cover.
    if (cancelled) oneFinger();
    two.current = false;
  };

  // A pin set from outside (address search, geocode) recentres the map; going
  // between the stand-in and a real pin also resets the zoom (web: 12 ↔ 17).
  const wasPlaceholder = useRef(placeholder);
  useEffect(() => {
    if (!coords) return;
    const zoomChanged = wasPlaceholder.current !== placeholder;
    wasPlaceholder.current = placeholder;
    if (fromDrag.current && same(fromDrag.current, coords)) return;
    const d = zoomChanged ? (placeholder ? PLACEHOLDER_DELTA : DELTA) : undefined;
    const r = { latitude: coords.lat, longitude: coords.lng, latitudeDelta: d ?? region.current?.latitudeDelta ?? DELTA, longitudeDelta: d ?? region.current?.longitudeDelta ?? DELTA };
    map.current?.animateToRegion(r, 350);
  }, [coords, placeholder]);

  if (!HAS_MAP || !coords) return null;

  const zoom = (k: number) => {
    const r = region.current;
    if (!r) return;
    map.current?.animateToRegion({ ...r, latitudeDelta: r.latitudeDelta * k, longitudeDelta: r.longitudeDelta * k }, 200);
  };

  return (
    <View style={styles.box}>
      <View style={{ height }}>
        <View
          style={StyleSheet.absoluteFill}
          onTouchStart={fingers}
          onTouchMove={e => { if (e.nativeEvent.touches.length >= 2) fingers(e); else oneFinger(); }}
          onTouchEnd={e => lifted(e, false)}
          onTouchCancel={e => lifted(e, true)}
        >
        <MapView
          ref={map}
          provider={MAP_PROVIDER}
          // Light even when the phone is in dark mode (the app is light-only).
          userInterfaceStyle="light"
          style={StyleSheet.absoluteFill}
          initialRegion={{ latitude: coords.lat, longitude: coords.lng, latitudeDelta: placeholder ? PLACEHOLDER_DELTA : DELTA, longitudeDelta: placeholder ? PLACEHOLDER_DELTA : DELTA }}
          scrollEnabled={false}
          zoomEnabled={!locked}
          rotateEnabled={false}
          pitchEnabled={false}
          toolbarEnabled={false}
          moveOnMarkerPress={false}
          onPanDrag={() => { touched.current = true; }}
          onRegionChangeComplete={(r, details) => {
            region.current = r;
            if (locked || !details?.isGesture || !touched.current) return;
            touched.current = false;
            const c = { lat: Math.round(r.latitude * 1e6) / 1e6, lng: Math.round(r.longitude * 1e6) / 1e6 };
            fromDrag.current = c;
            onCoordsChange(c);
          }}
        />
        </View>
        <View pointerEvents="none" style={styles.pinWrap}>
          <View style={{ transform: [{ translateY: -20 }] }}><Pin /></View>
        </View>
        <View pointerEvents="none" style={styles.shadow} />
        {!locked && (
          <>
            <View pointerEvents="none" style={styles.hintWrap}>
              <View style={styles.hint}>
                <Move size={12} color={gray[600]} />
                <Text style={styles.hintText}>{t('Drag map to adjust pin')}</Text>
              </View>
            </View>
            <View style={styles.zoom}>
              <Pressable onPress={() => zoom(0.5)} style={styles.zoomBtn} accessibilityLabel="Zoom in"><Plus size={20} color={gray[600]} /></Pressable>
              <View style={styles.zoomLine} />
              <Pressable onPress={() => zoom(2)} style={styles.zoomBtn} accessibilityLabel="Zoom out"><Minus size={20} color={gray[600]} /></Pressable>
            </View>
          </>
        )}
        {tip && (
          <View pointerEvents="none" style={styles.coop}>
            <Text style={styles.coopText}>{t('Use two fingers to move the map')}</Text>
          </View>
        )}
      </View>
      <View style={styles.coords}>
        <MapPin size={12} color={gray[400]} />
        <Text style={styles.coordsText}>{placeholder ? t('No pin set') : `${coords.lat.toFixed(6)}, ${coords.lng.toFixed(6)}`}</Text>
      </View>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { borderRadius: 12, overflow: 'hidden', borderWidth: 1, borderColor: gray[200], backgroundColor: gray[100] },
  pinWrap: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, alignItems: 'center', justifyContent: 'center' },
  shadow: { position: 'absolute', top: '50%', left: '50%', width: 8, height: 4, marginLeft: -4, marginTop: -2, borderRadius: 4, backgroundColor: 'rgba(0,0,0,0.2)' },
  hintWrap: { position: 'absolute', top: 8, left: 0, right: 0, alignItems: 'center' },
  hint: {
    flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: 'rgba(255,255,255,0.92)', borderRadius: 999, paddingHorizontal: 12, paddingVertical: 4,
    shadowColor: '#000', shadowOpacity: 0.12, shadowRadius: 4, shadowOffset: { width: 0, height: 1 }, elevation: 2,
  },
  coop: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(0,0,0,0.45)', alignItems: 'center', justifyContent: 'center', paddingHorizontal: 24 },
  coopText: { alignSelf: 'stretch', color: '#fff', fontSize: 18, lineHeight: 24, textAlign: 'center' },
  hintText: { fontSize: 12, color: gray[600] },
  zoom: { position: 'absolute', right: 10, top: '50%', marginTop: -40, backgroundColor: '#fff', borderRadius: 2, elevation: 2, shadowColor: '#000', shadowOpacity: 0.2, shadowRadius: 2, shadowOffset: { width: 0, height: 1 } },
  zoomBtn: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  zoomLine: { height: 1, backgroundColor: gray[200], marginHorizontal: 8 },
  coords: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12, paddingVertical: 8, backgroundColor: gray[50], borderTopWidth: 1, borderTopColor: gray[200] },
  coordsText: { fontSize: 11, color: gray[400], fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace' },
});
