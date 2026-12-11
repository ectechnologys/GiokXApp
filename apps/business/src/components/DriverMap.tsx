// A driver's live van on a team card (web StaffApp driverLive / driverMap):
// the road distance and drive time pill, and under it the map — the web
// card's own map (the company site's /van-map page: same self-hosted street
// map, van, route and pulse), shown in a web view and kept current without
// reloading. Tap the map for the full-screen one you can move around.
import { Maximize2, MapPin, X } from 'lucide-react-native';
import { useEffect, useMemo, useRef, useState, type ComponentType, type Ref } from 'react';
import { Modal, Pressable, StatusBar, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { WebView as RNWebView, type WebViewProps } from 'react-native-webview';
import type { ShouldStartLoadRequest } from 'react-native-webview/lib/WebViewTypes';

import { fixFreshness, pulseFor, speedText, type FleetPosition } from '@/lib/fleet';

// The package's class types resolve to `never` props against this React's
// types; the component itself is fine.
type WebHandle = { injectJavaScript: (js: string) => void };
const WebView = RNWebView as unknown as ComponentType<WebViewProps & { ref?: Ref<WebHandle> }>;

type LatLng = { lat: number; lng: number };

const dist = (km: number) => (km < 1 ? `${Math.round(km * 1000)} m` : `${km.toFixed(1)} km`);
const mins = (m: number) => (m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`);

/** The pill: road km · minutes to THIS booking (or the van's plate until the
 *  route is in), and how fresh the fix is. Tapping it hides / shows the map. */
export function DriverPill({ p, bookingId, now, open, onToggle }: {
  p: FleetPosition; bookingId: string; now: number; open: boolean; onToggle: () => void;
}) {
  const fresh = fixFreshness(p.at, now);
  const route = p.eta && p.eta.booking_id === bookingId ? p.eta : null;
  const stale = !!fresh?.stale;
  return (
    <Pressable onPress={onToggle} hitSlop={6} accessibilityState={{ expanded: open }}
      style={({ pressed }) => [s.pill, stale ? s.pillStale : s.pillLive, pressed && { opacity: 0.7 }]}>
      <MapPin size={12} color={stale ? '#6b7280' : '#1d4ed8'} strokeWidth={2} />
      <Text style={[s.pillText, { color: stale ? '#6b7280' : '#1d4ed8' }]} numberOfLines={1}>
        {route ? `${dist(route.km)} · ${mins(route.min)}` : p.plate}
        {!!fresh && <Text style={s.pillFresh}> · {fresh.label}</Text>}
      </Text>
    </Pressable>
  );
}

function payload(p: FleetPosition, job: LatLng | null, bookingId: string, now: number) {
  const route = p.eta && p.eta.booking_id === bookingId ? (p.eta.route ?? null) : null;
  return JSON.stringify({ van: { lat: p.lat, lng: p.lng }, job, route, heading: p.course ?? null, live: pulseFor(p, now) });
}
// UTF-8 safe base64 for the page's first picture (it decodes the same way).
const b64 = (s: string) => {
  const bytes = encodeURIComponent(s).replace(/%([0-9A-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
  return encodeURIComponent(btoa(bytes));
};

/** The map in a web view. The first load carries the picture in the address;
 *  later positions go in with __van(), so the van glides instead of reloading. */
function MapWeb({ host, data, interactive, style }: { host: string; data: string; interactive: boolean; style: StyleProp<ViewStyle> }) {
  const web = useRef<WebHandle>(null);
  // The address is fixed for the life of the view (a new one would reload it).
  const [first] = useState(data);
  const uri = useMemo(() => `https://${host}/van-map${interactive ? '?i=1' : ''}#${b64(first)}`, [host, interactive, first]);
  useEffect(() => {
    if (data === first) return;
    web.current?.injectJavaScript(`window.__van && window.__van(${JSON.stringify(data)}); true;`);
  }, [data, first]);
  return (
    <View style={style} pointerEvents={interactive ? 'auto' : 'none'}>
    <WebView ref={web} source={{ uri }} style={s.fill} originWhitelist={['https://*']}
      scrollEnabled={false} overScrollMode="never" bounces={false} setSupportMultipleWindows={false}
      javaScriptEnabled domStorageEnabled cacheEnabled
      // Leaving the map page (a link in the attribution) stays out of the app.
      onShouldStartLoadWithRequest={(r: ShouldStartLoadRequest) => r.url.startsWith(`https://${host}/van-map`) || r.url === 'about:blank'}
      nestedScrollEnabled={interactive} />
    </View>
  );
}

/** The card map (a preview; tap for the full-screen one) and the plate · speed line. */
export function DriverMap({ host, p, job, bookingId, now }: {
  host: string; p: FleetPosition; job: LatLng | null; bookingId: string; now: number;
}) {
  const [big, setBig] = useState(false);
  const data = payload(p, job, bookingId, now);
  return (
    <View style={s.wrap}>
      <View style={s.frame}>
        <MapWeb host={host} data={data} interactive={false} style={s.web} />
        <Pressable onPress={() => setBig(true)} style={StyleSheet.absoluteFill} accessibilityLabel="Enlarge map">
          <View style={s.enlarge}><Maximize2 size={13} color="#374151" strokeWidth={2.25} /></View>
        </Pressable>
      </View>
      <Text style={s.plate}>{p.plate} · {speedText(p, now)}</Text>
      <Modal visible={big} animationType="fade" onRequestClose={() => setBig(false)} statusBarTranslucent>
        <StatusBar barStyle="light-content" />
        <SafeAreaView style={s.bigRoot} edges={['top', 'bottom']}>
          <View style={s.bigHead}>
            <Text style={s.bigTitle} numberOfLines={1}>{p.plate} · {speedText(p, now)}</Text>
            <Pressable onPress={() => setBig(false)} hitSlop={10} style={s.close} accessibilityLabel="Close map">
              <X size={20} color="#fff" strokeWidth={2.25} />
            </Pressable>
          </View>
          {big && <MapWeb host={host} data={data} interactive style={s.bigWeb} />}
        </SafeAreaView>
      </Modal>
    </View>
  );
}

const s = StyleSheet.create({
  pill: { flexDirection: 'row', alignItems: 'center', gap: 4, alignSelf: 'flex-start', borderWidth: 1, borderRadius: 12, paddingHorizontal: 8, paddingVertical: 2, marginTop: 4, maxWidth: '100%' },
  pillLive: { backgroundColor: '#eff6ff', borderColor: '#bfdbfe' },
  pillStale: { backgroundColor: '#f9fafb', borderColor: '#e5e7eb' },
  pillText: { fontSize: 12, fontWeight: '600', flexShrink: 1 },
  pillFresh: { color: '#9ca3af' },
  wrap: { marginTop: 6, gap: 4 },
  frame: { height: 190, borderRadius: 12, overflow: 'hidden', borderWidth: 1, borderColor: '#e5e7eb', backgroundColor: '#f3f4f6' },
  web: { flex: 1, backgroundColor: '#f3f4f6' },
  enlarge: { position: 'absolute', top: 8, right: 8, width: 28, height: 28, borderRadius: 14, backgroundColor: 'rgba(255,255,255,0.95)', alignItems: 'center', justifyContent: 'center', elevation: 2 },
  plate: { fontSize: 12, fontWeight: '600', color: '#9ca3af', paddingHorizontal: 2 },
  bigRoot: { flex: 1, backgroundColor: '#111827' },
  bigHead: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 10, gap: 12 },
  bigTitle: { flex: 1, color: '#fff', fontSize: 15, fontWeight: '600' },
  close: { width: 36, height: 36, borderRadius: 18, backgroundColor: 'rgba(255,255,255,0.15)', alignItems: 'center', justifyContent: 'center' },
  bigWeb: { flex: 1 },
  fill: { flex: 1, backgroundColor: 'transparent' },
});
