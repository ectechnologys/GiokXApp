// "Check coverage" from a chat message — the web's
// components/chat/CoverageCheck.tsx.
//   • CoverageCheckDialog — opened from a message's menu. Looks the words up
//     on Google (or takes the shared pin), shows the pin over the coverage
//     zones with the verdict, lets the pin be corrected (another suggestion,
//     a new search, or a drag), and offers replies that FILL the message box
//     — nothing is ever sent from here.
//   • CoverageBadge — on a shared-location bubble: the verdict with no tap.
// Same verdict as every address form (judgeCoverage in admin/web/coverage).
// The map is the phone's own (react-native-maps) instead of Google's JS map.
import { MapPin, Search, X } from 'lucide-react-native';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import MapView, { Marker, Polygon, PROVIDER_GOOGLE } from 'react-native-maps';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { HAS_MAP, autocomplete, newSessionToken, placeDetails, type PlaceSuggestion } from '../../places';
import { judgeCoverage, kmToNearestZone, placeQueriesIn, useCoverageConfig, type CoverageVerdict, type LatLng } from '../../web/coverage';
import { useServices } from '../../web/data';
import type { QuickReply } from '../../web/quickReplies';

type Pin = LatLng & { label: string; address: string };
const KL_CENTER = { lat: 3.1319, lng: 101.6841 };
const MAP_PROVIDER = Platform.OS === 'android' ? PROVIDER_GOOGLE : undefined;

const tone = (v: CoverageVerdict | null) =>
  !v ? { bg: '#f9fafb', fg: '#4b5563', bd: '#e5e7eb' }
  : v.kind === 'covered' ? { bg: '#ecfdf5', fg: '#047857', bd: '#a7f3d0' }
  : v.kind === 'coming_soon' || v.kind === 'service' ? { bg: '#fffbeb', fg: '#b45309', bd: '#fde68a' }
  : { bg: '#fef2f2', fg: '#b91c1c', bd: '#fecaca' };

/** The verdict on a shared-location bubble. Tapping it opens the full check. */
export function CoverageBadge({ tenantId, pin, onOpen }: { tenantId: string; pin: LatLng; onOpen?: () => void }) {
  const { data: cfg } = useCoverageConfig(tenantId);
  const v = judgeCoverage(cfg, pin);
  if (!v) return null;
  const label = v.kind === 'covered' ? `✓ Inside coverage · ${v.zoneName}`
    : v.kind === 'coming_soon' ? `🔜 Coming soon · ${v.zoneName}`
    : v.kind === 'service' ? `Inside ${v.zoneName} (some services)`
    : '✕ Outside coverage';
  const c = tone(v);
  return (
    <Pressable onPress={onOpen} style={{ alignSelf: 'flex-start', marginTop: 6, borderRadius: 999, borderWidth: 1, paddingHorizontal: 10, paddingVertical: 2, backgroundColor: c.bg, borderColor: c.bd }}>
      <Text style={{ fontSize: 12, fontWeight: '600', color: c.fg }}>{label}</Text>
    </Pressable>
  );
}

type Hit = PlaceSuggestion;

export function CoverageCheckDialog({ tenantId, text, pin: givenPin, quickReplies, onReply, onClose }: {
  tenantId: string
  text: string
  pin?: LatLng | null
  quickReplies?: QuickReply[]
  onReply?: (text: string) => void
  onClose: () => void
}) {
  const insets = useSafeAreaInsets();
  const { data: cfg, isLoading: cfgLoading } = useCoverageConfig(tenantId);
  const zones = useMemo(() => (cfg?.zones ?? []).filter(z => (z.path?.length ?? 0) >= 3), [cfg]);
  const { data: services = [] } = useServices(tenantId);
  const svcName = useMemo(() => new Map((services as any[]).map(s => [s.id as string, s.name as string])), [services]);

  const queries = useMemo(() => placeQueriesIn(text), [text]);
  const [query, setQuery] = useState(queries[0] ?? '');
  const [pin, setPin] = useState<Pin | null>(() => givenPin
    ? { ...givenPin, label: queries[0] && !/^location$/i.test(queries[0]) ? queries[0] : '', address: '' } : null);
  const [hits, setHits] = useState<Hit[]>([]);
  const [phase, setPhase] = useState<'search' | 'done' | 'notfound' | 'error'>(givenPin ? 'done' : 'search');
  const session = useRef(newSessionToken());

  const locate = async (h: Hit): Promise<Pin | null> => {
    const p = await placeDetails(h, session.current);
    session.current = newSessionToken();
    return p ? { lat: p.lat, lng: p.lng, label: h.main, address: [h.main, h.secondary].filter(Boolean).join(', ') } : null;
  };

  const [found, setFound] = useState<{ q: string; hits: Hit[] }[]>([]);
  useEffect(() => {
    if (givenPin) return;
    let alive = true;
    (async () => {
      try {
        const tries = queries.slice(0, 6);
        const res = await Promise.all(tries.map(q => autocomplete(q, session.current).catch(() => [] as Hit[])));
        if (!alive) return;
        const seen = new Set<string>();
        const full = (h: Hit) => `${h.main}|${h.secondary}`;
        const ok = tries.map((q, i) => ({ q, hits: res[i] }))
          .filter(f => f.hits.length && !seen.has(full(f.hits[0])) && (seen.add(full(f.hits[0])), true));
        setFound(ok);
        if (!ok.length) { setPhase('notfound'); return; }
        setQuery(ok[0].q); setHits(ok[0].hits);
        const p = await locate(ok[0].hits[0]);
        if (!alive) return;
        if (p) { setPin(p); setPhase('done'); } else setPhase('notfound');
      } catch { if (alive) setPhase('error'); }
    })();
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const pickHit = async (h: Hit) => {
    setPhase('search');
    try {
      const p = await locate(h);
      if (p) { setPin(p); setPhase('done'); } else setPhase('notfound');
    } catch { setPhase('error'); }
  };
  const pickFound = (f: { q: string; hits: Hit[] }) => { setQuery(f.q); setHits(f.hits); void pickHit(f.hits[0]); };

  // A different search typed into the box: suggestions under it.
  const [typed, setTyped] = useState<string | null>(null);
  const [typedHits, setTypedHits] = useState<Hit[]>([]);
  useEffect(() => {
    if (typed == null || typed.trim().length < 3) { setTypedHits([]); return; }
    const h = setTimeout(() => { void autocomplete(typed, session.current).then(setTypedHits).catch(() => setTypedHits([])); }, 300);
    return () => clearTimeout(h);
  }, [typed]);
  const pickTyped = async (h: Hit) => {
    setTyped(null); setTypedHits([]); setHits([]); setQuery(h.main);
    await pickHit(h);
  };

  // ── The map ──
  const mapRef = useRef<MapView>(null);
  const [mapReady, setMapReady] = useState(false);
  useEffect(() => {
    const m = mapRef.current;
    if (!mapReady || !m) return;
    if (!pin) {
      const pts = zones.flatMap(z => z.path.map(p => ({ latitude: p.lat, longitude: p.lng })));
      if (pts.length) m.fitToCoordinates(pts, { edgePadding: { top: 24, right: 24, bottom: 24, left: 24 }, animated: false });
      return;
    }
    const near = kmToNearestZone(pin, zones);
    const pts = [{ latitude: pin.lat, longitude: pin.lng }];
    if (near && near.km > 0.3 && near.km < 40) near.zone.path.forEach(p => pts.push({ latitude: p.lat, longitude: p.lng }));
    if (pts.length === 1) m.animateToRegion({ latitude: pin.lat, longitude: pin.lng, latitudeDelta: 0.03, longitudeDelta: 0.03 }, 300);
    else m.fitToCoordinates(pts, { edgePadding: { top: 32, right: 32, bottom: 32, left: 32 }, animated: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mapReady, pin?.lat, pin?.lng, zones]);

  const verdict = pin ? judgeCoverage(cfg, pin) : null;
  const near = pin && verdict?.kind === 'outside' ? kmToNearestZone(pin, zones) : null;
  const zoneNow = pin && verdict && verdict.kind !== 'outside' ? zones.find(z => z.name === verdict.zoneName) : undefined;
  const svcsHere = zoneNow?.service_ids?.length
    ? zoneNow.service_ids.map(id => svcName.get(id)).filter(Boolean) as string[] : [];

  const place = pin?.label || (givenPin ? 'your location' : 'that area');
  const suggested = !verdict ? null
    : verdict.kind === 'covered' ? `Good news — ${place} is within our service area 😊 May I know your preferred date and time?`
    : verdict.kind === 'coming_soon' ? `Thank you for your interest 😊 ${place} is an area we will be covering soon — we'll let you know once we start there.`
    : verdict.kind === 'service' ? `${place} is within our service area 😊 Services available there: ${svcsHere.join(', ') || 'selected services'}.`
    : `So sorry, ${place} is currently outside our coverage area. Thank you for your interest 😊`;
  const savedReplies = (quickReplies ?? []).filter(r => r.text.trim()
    && /cover|area|zone|kawasan|liputan|覆盖|地区/i.test(`${r.shortcut} ${r.text}`)).slice(0, 4);
  const c = tone(verdict);

  const chip = (key: string, label: string, onPress: () => void, on = false) => (
    <Pressable key={key} onPress={onPress}
      style={[s.chip, on ? { borderColor: '#3b82f6', backgroundColor: '#eff6ff' } : null]}>
      <Text style={{ fontSize: 12, color: on ? '#1d4ed8' : '#374151', fontWeight: on ? '600' : '400' }} numberOfLines={1}>{label}</Text>
    </Pressable>
  );

  return (
    <Modal transparent visible animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <Pressable style={s.dim} onPress={onClose}>
        <Pressable style={[s.sheet, { paddingBottom: insets.bottom }]} onPress={() => {}}>
          <View style={s.head}>
            <MapPin size={16} color="#6b7280" strokeWidth={2.2} />
            <Text style={s.title}>Check coverage</Text>
            <Pressable onPress={onClose} accessibilityLabel="Close" hitSlop={8} style={s.close}><X size={16} color="#6b7280" strokeWidth={2.2} /></Pressable>
          </View>
          <ScrollView keyboardShouldPersistTaps="handled">
            <View style={{ paddingHorizontal: 16, paddingTop: 12 }}>
              <View style={s.search}>
                <Search size={16} color="#9ca3af" strokeWidth={2} />
                <TextInput value={typed ?? query} onChangeText={setTyped} placeholder="Search a place or address…" placeholderTextColor="#9ca3af"
                  style={{ flex: 1, fontSize: 14, color: '#1f2937', paddingVertical: 0 }} autoCorrect={false} />
              </View>
              {typedHits.length > 0 && (
                <View style={s.suggest}>
                  {typedHits.slice(0, 5).map(h => (
                    <Pressable key={h.placeId} onPress={() => void pickTyped(h)} style={({ pressed }) => [s.suggestRow, pressed && { backgroundColor: '#f9fafb' }]}>
                      <Text style={{ fontSize: 13.5, color: '#1f2937' }} numberOfLines={1}>{h.main}</Text>
                      {!!h.secondary && <Text style={{ fontSize: 12, color: '#9ca3af' }} numberOfLines={1}>{h.secondary}</Text>}
                    </Pressable>
                  ))}
                </View>
              )}
              {found.length > 1 && (
                <View style={s.chips}>
                  <Text style={s.chipsLabel}>Places in this message:</Text>
                  {found.map(f => chip(f.q, `📍 ${f.q}`, () => { if (f.q !== query) pickFound(f); }, f.q === query))}
                </View>
              )}
              {hits.length > 1 && (
                <View style={s.chips}>
                  <Text style={s.chipsLabel}>Not this place?</Text>
                  {hits.slice(1).map((h, i) => chip(`${i}`, h.secondary ? `${h.main} · ${h.secondary}` : h.main, () => void pickHit(h)))}
                </View>
              )}
            </View>

            <View style={{ paddingHorizontal: 16, paddingTop: 12 }}>
              <View style={s.map}>
                {HAS_MAP ? (
                  <MapView ref={mapRef} provider={MAP_PROVIDER} style={StyleSheet.absoluteFill}
                    initialRegion={{ latitude: KL_CENTER.lat, longitude: KL_CENTER.lng, latitudeDelta: 0.35, longitudeDelta: 0.35 }}
                    onMapReady={() => setMapReady(true)} toolbarEnabled={false}>
                    {zones.map(z => (
                      <Polygon key={z.id} coordinates={z.path.map(p => ({ latitude: p.lat, longitude: p.lng }))}
                        strokeColor={z.color} strokeWidth={2} fillColor={`${z.color}${z.stage === 'active' ? '47' : '1f'}`} />
                    ))}
                    {pin && (
                      <Marker draggable coordinate={{ latitude: pin.lat, longitude: pin.lng }}
                        onDragEnd={e => { const p = e.nativeEvent.coordinate; setPin(cur => ({ lat: p.latitude, lng: p.longitude, label: cur?.label ?? '', address: '' })); }} />
                    )}
                  </MapView>
                ) : (
                  <View style={[StyleSheet.absoluteFill, { alignItems: 'center', justifyContent: 'center' }]}>
                    <Text style={{ fontSize: 12, color: '#9ca3af' }}>Maps are not set up in this app build.</Text>
                  </View>
                )}
                {HAS_MAP && !mapReady && (
                  <View style={[StyleSheet.absoluteFill, { alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: 6 }]} pointerEvents="none">
                    <ActivityIndicator size="small" color="#9ca3af" /><Text style={{ fontSize: 12, color: '#9ca3af' }}>Loading map…</Text>
                  </View>
                )}
              </View>
              {pin && <Text style={{ fontSize: 11, color: '#9ca3af', marginTop: 4 }}>Hold and drag the pin if it isn’t the right spot.</Text>}
            </View>

            <View style={{ paddingHorizontal: 16, paddingTop: 12 }}>
              {cfgLoading ? null : !zones.length ? (
                <View style={[s.verdict, { backgroundColor: '#f9fafb', borderColor: '#e5e7eb' }]}>
                  <Text style={{ fontSize: 13.5, color: '#4b5563' }}>No coverage zones are set up yet — draw them in Settings → Coverage Map.</Text>
                </View>
              ) : phase === 'search' ? (
                <View style={[s.verdict, { backgroundColor: '#f9fafb', borderColor: '#e5e7eb', flexDirection: 'row', alignItems: 'center', gap: 8 }]}>
                  <ActivityIndicator size="small" color="#6b7280" />
                  <Text style={{ fontSize: 13.5, color: '#4b5563', flex: 1 }}>Looking up {query ? <Text style={{ fontWeight: '700' }}>“{query}”</Text> : 'the message'}…</Text>
                </View>
              ) : phase === 'notfound' || phase === 'error' ? (
                <View style={[s.verdict, { backgroundColor: '#f9fafb', borderColor: '#e5e7eb' }]}>
                  <Text style={{ fontSize: 13.5, color: '#4b5563' }}>
                    {phase === 'error' ? 'Google place search did not answer.'
                      : queries.length ? 'Google couldn’t find a place in this message.' : 'No place name in this message.'} Type the place above.
                  </Text>
                </View>
              ) : verdict && pin ? (
                <View style={[s.verdict, { backgroundColor: c.bg, borderColor: c.bd }]}>
                  <Text style={{ fontSize: 13.5, fontWeight: '600', color: c.fg }}>
                    {verdict.kind === 'covered' ? `✓ Inside coverage — ${verdict.zoneName}`
                      : verdict.kind === 'coming_soon' ? `🔜 Coming soon — ${verdict.zoneName}`
                      : verdict.kind === 'service' ? `Inside ${verdict.zoneName}`
                      : `✕ Outside coverage${near ? ` — about ${near.km < 1 ? near.km.toFixed(1) : Math.round(near.km)} km from ${near.zone.name}` : ''}`}
                  </Text>
                  <Text style={{ fontSize: 12.5, opacity: 0.9, marginTop: 2, color: c.fg }}>
                    {pin.label || 'Shared location'}{pin.address && pin.address !== pin.label ? ` · ${pin.address}` : ''}
                  </Text>
                  {svcsHere.length > 0 && <Text style={{ fontSize: 12.5, marginTop: 4, color: c.fg }}>Services here: <Text style={{ fontWeight: '700' }}>{svcsHere.join(', ')}</Text></Text>}
                </View>
              ) : null}
            </View>

            {onReply && verdict && phase === 'done' ? (
              <View style={{ paddingHorizontal: 16, paddingTop: 12, paddingBottom: 16 }}>
                <Text style={s.replyHead}>REPLY WITH</Text>
                <View style={{ gap: 6 }}>
                  {[...(suggested ? [{ key: 'auto', label: 'Suggested', text: suggested }] : []),
                    ...savedReplies.map(r => ({ key: r.id, label: `/${r.shortcut}`, text: r.text }))].map(o => (
                    <Pressable key={o.key} onPress={() => { onReply(o.text); onClose(); }} style={({ pressed }) => [s.reply, pressed && { backgroundColor: '#f9fafb' }]}>
                      <Text style={{ fontSize: 11, fontWeight: '600', color: '#9ca3af' }}>{o.label}</Text>
                      <Text style={{ fontSize: 13.5, color: '#1f2937' }} numberOfLines={2}>{o.text}</Text>
                    </Pressable>
                  ))}
                </View>
                <Text style={{ fontSize: 11, color: '#9ca3af', marginTop: 6 }}>Goes into the message box — you can edit it before sending.</Text>
              </View>
            ) : <View style={{ height: 16 }} />}
          </ScrollView>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const s = StyleSheet.create({
  dim: { flex: 1, backgroundColor: 'rgba(0,0,0,0.4)', justifyContent: 'flex-end', alignItems: 'center' },
  sheet: { width: '100%', maxWidth: 460, maxHeight: '92%', backgroundColor: '#fff', borderTopLeftRadius: 16, borderTopRightRadius: 16, overflow: 'hidden' },
  head: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 16, paddingTop: 12, paddingBottom: 8, borderBottomWidth: 1, borderBottomColor: '#f3f4f6' },
  title: { flex: 1, fontSize: 15, fontWeight: '600', color: '#1f2937' },
  close: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  search: { flexDirection: 'row', alignItems: 'center', gap: 8, borderRadius: 12, borderWidth: 1, borderColor: '#e5e7eb', paddingHorizontal: 12, height: 40 },
  suggest: { marginTop: 4, borderRadius: 12, borderWidth: 1, borderColor: '#e5e7eb', overflow: 'hidden' },
  suggestRow: { paddingHorizontal: 12, paddingVertical: 8 },
  chips: { marginTop: 8, flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'center' },
  chipsLabel: { fontSize: 11.5, color: '#6b7280' },
  chip: { maxWidth: '100%', borderRadius: 999, borderWidth: 1, borderColor: '#e5e7eb', backgroundColor: '#fff', paddingHorizontal: 10, paddingVertical: 4 },
  map: { height: 240, borderRadius: 12, overflow: 'hidden', backgroundColor: '#f3f4f6', borderWidth: 1, borderColor: '#e5e7eb' },
  verdict: { borderRadius: 12, borderWidth: 1, paddingHorizontal: 12, paddingVertical: 10 },
  replyHead: { fontSize: 11.5, fontWeight: '600', letterSpacing: 0.5, color: '#9ca3af', marginBottom: 6 },
  reply: { borderRadius: 12, borderWidth: 1, borderColor: '#e5e7eb', backgroundColor: '#fff', paddingHorizontal: 12, paddingVertical: 8 },
});
