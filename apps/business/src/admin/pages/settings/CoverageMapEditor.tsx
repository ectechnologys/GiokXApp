// Settings → Coverage Map editor, the native port of the web's
// components/CoverageMap.tsx CoverageMapEditor: draw zones point by point on a
// real map, reshape them, name / colour / stage each zone, pick which services
// it offers, and the "show on landing page" / "only accept bookings inside
// coverage" switches. Saves the same app_settings key (coverage_map =
// { zones, show_on_site, enforce_booking }).
//
// Phone adaptations: points are placed with taps and the drawing is finished
// with the Finish button (no double-click); the selected zone shows its corner
// points as handles — drag one to move it, drag a small mid-point handle to add
// a corner, tap a corner to remove it (web: right-click). KML import picks the
// file from Files (web/settingsKml parses it).
import * as DocumentPicker from 'expo-document-picker';
import { File } from 'expo-file-system';
import { Check, Eye, Pencil, ShieldCheck, Trash2, Undo2, Upload, X } from 'lucide-react-native';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, TextInput, useWindowDimensions, View } from 'react-native';
import MapView, { Marker, Polygon, Polyline, PROVIDER_GOOGLE, type LatLng as MapLatLng } from 'react-native-maps';
import { Select } from '../../form';
import { HAS_MAP } from '../../places';
import { blue, gray } from '../../ui';
import type { CoverageMapConfig, CoverageZone } from '../../web/coverage';
import { parseKmlZones } from '../../web/settingsKml';
import { useServices, useSettings, useUpdateSettings } from '../../web/data';
import { Checkbox, Toggle } from './common';

// Google Maps on Android; Apple Maps on iPhone (as the app's other maps).
const MAP_PROVIDER = Platform.OS === 'android' ? PROVIDER_GOOGLE : undefined;

// Google-My-Maps-ish palette — distinct at 25% fill over map tiles.
export const ZONE_COLORS = [
  '#9C27B0', '#3F51B5', '#009688', '#E53935', '#FB8C00',
  '#795548', '#C0CA33', '#00ACC1', '#F06292', '#607D8B',
];

const KL_CENTER = { lat: 3.1319, lng: 101.6841 };

const fillOpacityFor = (stage: CoverageZone['stage']) => (stage === 'active' ? 0.28 : 0.12);

/** '#rrggbb' + alpha → rgba() (map fills take a colour with alpha). */
function rgba(hex: string, a: number) {
  const h = hex.replace('#', '');
  const n = parseInt(h.length === 3 ? h.split('').map(x => x + x).join('') : h.slice(0, 6), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

// Unsaved edits, kept across unmounts: the admin can leave Settings › Coverage
// Map and come back to the zones they were drawing. Only a DIRTY draft is
// reused; once saved, the next mount seeds from the saved settings again.
type EditorDraft = { zones: CoverageZone[]; showOnSite: boolean; enforceBooking: boolean; selectedId: string | null };
const editorDrafts = new Map<string, EditorDraft>();
// A half-drawn outline (points placed, not yet finished).
const editorOutlines = new Map<string, Array<{ lat: number; lng: number }>>();

function zoneId() {
  return Math.random().toString(36).slice(2, 10);
}

const toMap = (p: { lat: number; lng: number }): MapLatLng => ({ latitude: p.lat, longitude: p.lng });

export function CoverageMapEditor({ tenantId }: { tenantId: string }) {
  const { data: settings, isLoading } = useSettings(tenantId);
  const update = useUpdateSettings();
  const { height: winH, width: winW } = useWindowDimensions();
  // Active services for the per-zone availability picker.
  const { data: allServices = [] } = useServices(tenantId);
  const svcOptions = useMemo(
    () => (allServices as any[]).filter(s => s.is_active !== false).map(s => ({ id: s.id as string, name: s.name as string })),
    [allServices]);

  // null = not yet seeded from settings.
  const [zones, setZones] = useState<CoverageZone[] | null>(null);
  const [showOnSite, setShowOnSite] = useState(false);
  const [enforceBooking, setEnforceBooking] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [editingNameId, setEditingNameId] = useState<string | null>(null);
  // Drawing: the outline being placed (null = not drawing).
  const [draft, setDraft] = useState<Array<{ lat: number; lng: number }> | null>(() => {
    const outline = editorOutlines.get(tenantId);
    if (outline?.length) { editorOutlines.delete(tenantId); return outline; }
    return null;
  });
  const drawing = draft !== null;
  const draftPoints = draft?.length ?? 0;

  // Seed once: from an unsaved draft left by an earlier visit, else from the
  // saved config.
  useEffect(() => {
    if (zones !== null) return;
    const d = editorDrafts.get(tenantId);
    if (d) {
      setZones(d.zones);
      setShowOnSite(d.showOnSite);
      setEnforceBooking(d.enforceBooking);
      setSelectedId(d.selectedId);
      setDirty(true);
      return;
    }
    if (isLoading || !settings) return;
    const cfg = (settings as any).coverage_map as CoverageMapConfig | undefined;
    setZones(Array.isArray(cfg?.zones) ? cfg!.zones : []);
    setShowOnSite(cfg?.show_on_site === true);
    setEnforceBooking(cfg?.enforce_booking === true);
  }, [settings, isLoading, zones, tenantId]);

  // Mirror unsaved edits into the draft; drop it once everything is saved.
  useEffect(() => {
    if (zones === null) return;
    if (dirty) editorDrafts.set(tenantId, { zones, showOnSite, enforceBooking, selectedId });
    else editorDrafts.delete(tenantId);
  }, [zones, showOnSite, enforceBooking, selectedId, dirty, tenantId]);

  // Keep a half-drawn outline for the next visit.
  const draftRef = useRef(draft); draftRef.current = draft;
  useEffect(() => () => {
    const d = draftRef.current;
    if (d && d.length) editorOutlines.set(tenantId, d);
  }, [tenantId]);

  // ── Map ──
  const mapRef = useRef<MapView>(null);
  const [mapReady, setMapReady] = useState(false);
  const didFitRef = useRef(false);
  const zonesRef = useRef<CoverageZone[] | null>(zones);
  zonesRef.current = zones;

  const fit = (pts: Array<{ lat: number; lng: number }>, pad = 48) => {
    if (!mapRef.current || !pts.length) return;
    mapRef.current.fitToCoordinates(pts.map(toMap), { edgePadding: { top: pad, right: pad, bottom: pad, left: pad }, animated: true });
  };
  // First load with zones: frame them.
  useEffect(() => {
    if (!mapReady || didFitRef.current || zones === null) return;
    if (zones.length > 0) {
      didFitRef.current = true;
      fit(zones.flatMap(z => z.path));
    }
  }, [zones, mapReady]);

  // Import zones from a Google My Maps KML export. Colours come from the KML
  // styles when present, else the palette; everything imports as Active.
  const [kmlError, setKmlError] = useState<string | null>(null);
  const pickKml = async () => {
    const r = await DocumentPicker.getDocumentAsync({ type: ['application/vnd.google-earth.kml+xml', 'application/xml', 'text/xml', '*/*'], copyToCacheDirectory: true });
    if (r.canceled || !r.assets?.length) return;
    await importKml(r.assets[0].uri);
  };
  const importKml = async (uri: string) => {
    setKmlError(null);
    try {
      const text = await new File(uri).text();
      const parsed = parseKmlZones(text);
      if (!parsed.length) { setKmlError('No polygons found in that KML — export from Google My Maps with KMZ UNTICKED.'); return; }
      const existing = zonesRef.current ?? [];
      const added: CoverageZone[] = parsed.map((p, i) => ({
        id: zoneId(),
        name: p.name,
        color: p.color ?? ZONE_COLORS[(existing.length + i) % ZONE_COLORS.length],
        stage: 'active',
        path: p.path,
      }));
      setZones(prev => [...(prev ?? []), ...added]);
      setDirty(true);
      // Frame everything including the new zones.
      fit([...existing, ...added].flatMap(z => z.path));
    } catch (e: any) {
      setKmlError(e?.message ?? 'Could not read that file');
    }
  };

  // ── Drawing controls ──
  const startDraw = () => {
    if (drawing) return;
    setDraft([]);
    setSelectedId(null);
  };
  const undoDraftPoint = () => {
    if (!draft || draft.length === 0) return;
    setDraft(draft.slice(0, -1));
  };
  const clearDraftOverlays = () => setDraft(null);
  const finishDraw = () => {
    if (!draft) return;
    // Dedupe consecutive near-identical points.
    const pts: Array<{ lat: number; lng: number }> = [];
    for (const p of draft) {
      const last = pts[pts.length - 1];
      if (!last || Math.abs(last.lat - p.lat) > 1e-7 || Math.abs(last.lng - p.lng) > 1e-7) pts.push(p);
    }
    if (pts.length < 3) { clearDraftOverlays(); return; }
    const existing = zonesRef.current ?? [];
    const color = ZONE_COLORS[existing.length % ZONE_COLORS.length];
    const z: CoverageZone = { id: zoneId(), name: `Zone ${existing.length + 1}`, color, stage: 'active', path: pts };
    clearDraftOverlays();
    setZones(prev => [...(prev ?? []), z]);
    setSelectedId(z.id);
    setDirty(true);
  };

  const removeZone = (id: string) => {
    setZones(prev => prev?.filter(z => z.id !== id) ?? prev);
    if (selectedId === id) setSelectedId(null);
    setDirty(true);
  };
  const patchZone = (id: string, patch: Partial<CoverageZone>) => {
    setZones(prev => prev?.map(z => z.id === id ? { ...z, ...patch } : z) ?? prev);
    setDirty(true);
  };
  const zoomToZone = (z: CoverageZone) => {
    if (!z.path.length) return;
    fit(z.path, 64);
  };

  // Corner handles of the selected zone (web: editable polygon vertices).
  const setPath = (id: string, path: Array<{ lat: number; lng: number }>) => patchZone(id, { path });
  const moveVertex = (z: CoverageZone, i: number, c: MapLatLng) =>
    setPath(z.id, z.path.map((p, j) => j === i ? { lat: c.latitude, lng: c.longitude } : p));
  const insertVertex = (z: CoverageZone, after: number, c: MapLatLng) =>
    setPath(z.id, [...z.path.slice(0, after + 1), { lat: c.latitude, lng: c.longitude }, ...z.path.slice(after + 1)]);
  // Web: right-click a corner removes it straight away (no confirm).
  const removeVertex = (z: CoverageZone, i: number) => {
    if (z.path.length <= 3) return;
    setPath(z.id, z.path.filter((_, j) => j !== i));
  };

  const save = async () => {
    if (zones === null || saving) return;
    setSaving(true);
    try {
      await update.mutateAsync({ tenantId, updates: { coverage_map: { zones, show_on_site: showOnSite, enforce_booking: enforceBooking } } as any });
      setDirty(false);
    } catch {
      // As the web: no message (the mutation rolls back; Save stays enabled).
    } finally {
      setSaving(false);
    }
  };

  if (!HAS_MAP) {
    return (
      <View style={{ backgroundColor: gray[50], borderWidth: 1, borderColor: gray[200], borderRadius: 12, padding: 16 }}>
        <Text style={{ fontSize: 14, color: gray[500] }}>Google Maps API key not configured, so the coverage editor can't load.</Text>
      </View>
    );
  }

  const selected = (zones ?? []).find(z => z.id === selectedId) ?? null;
  const mapH = Math.max(300, Math.min(480, Math.round(winH * 0.55)));
  const side = winW >= 1024; // web lg: map and list side by side

  return (
    <View style={{ gap: 16 }}>
      <View style={{ flexDirection: side ? 'row' : 'column', gap: 16 }}>
        {/* ── Map ── */}
        <View style={{ flex: side ? 1 : undefined, minWidth: 0 }}>
          <View style={[m.mapBox, { height: mapH }]}>
            <MapView
              ref={mapRef}
              provider={MAP_PROVIDER}
              userInterfaceStyle="light"
              style={StyleSheet.absoluteFill}
              initialRegion={{ latitude: KL_CENTER.lat, longitude: KL_CENTER.lng, latitudeDelta: 0.5, longitudeDelta: 0.5 }}
              rotateEnabled={false}
              pitchEnabled={false}
              toolbarEnabled={false}
              moveOnMarkerPress={false}
              onMapReady={() => setMapReady(true)}
              onPress={e => {
                if (!drawing) return;
                const { latitude, longitude } = e.nativeEvent.coordinate;
                setDraft(d => [...(d ?? []), { lat: latitude, lng: longitude }]);
              }}
            >
              {(zones ?? []).map(z => z.path.length >= 3 && (
                <Polygon key={`${z.id}-${z.color}-${z.stage}-${selectedId === z.id}`}
                  coordinates={z.path.map(toMap)}
                  strokeColor={z.color}
                  strokeWidth={selectedId === z.id ? 3.5 : 2}
                  fillColor={rgba(z.color, fillOpacityFor(z.stage))}
                  zIndex={selectedId === z.id ? 10 : 1}
                  tappable={!drawing}
                  onPress={() => { if (!drawing) setSelectedId(z.id); }} />
              ))}
              {/* Selected zone: corner handles (drag to move, tap to remove) and
                  mid-point handles (drag to add a corner). */}
              {!drawing && selected && selected.path.map((p, i) => (
                <Marker key={`v-${selected.id}-${i}-${selected.path.length}`} coordinate={toMap(p)} anchor={{ x: 0.5, y: 0.5 }}
                  draggable tracksViewChanges={false} zIndex={20}
                  onDragEnd={e => moveVertex(selected, i, e.nativeEvent.coordinate)}
                  onPress={() => removeVertex(selected, i)}>
                  <View style={[m.vertex, { borderColor: selected.color }]} />
                </Marker>
              ))}
              {!drawing && selected && selected.path.map((p, i) => {
                const q = selected.path[(i + 1) % selected.path.length];
                return (
                  <Marker key={`mid-${selected.id}-${i}-${selected.path.length}`} coordinate={{ latitude: (p.lat + q.lat) / 2, longitude: (p.lng + q.lng) / 2 }}
                    anchor={{ x: 0.5, y: 0.5 }} draggable tracksViewChanges={false} zIndex={19}
                    onDragEnd={e => insertVertex(selected, i, e.nativeEvent.coordinate)}>
                    <View style={[m.mid, { borderColor: selected.color }]} />
                  </Marker>
                );
              })}
              {/* Drawing: the outline so far. */}
              {draft && draft.length > 1 && <Polyline coordinates={draft.map(toMap)} strokeColor={blue} strokeWidth={2.5} />}
              {draft && draft.map((p, i) => (
                <Marker key={`d-${i}`} coordinate={toMap(p)} anchor={{ x: 0.5, y: 0.5 }} tracksViewChanges={false}>
                  <View style={m.dot} />
                </Marker>
              ))}
            </MapView>
            {/* Drawing HUD */}
            <View style={m.hud} pointerEvents="box-none">
              {!drawing ? (
                <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
                <Pressable onPress={startDraw} style={m.hudBtn}>
                  <Pencil size={14} color={blue} strokeWidth={2} />
                  <Text style={{ fontSize: 14, fontWeight: '500', color: gray[700] }}>Draw zone</Text>
                </Pressable>
                <Pressable onPress={() => void pickKml()} style={m.hudBtn} accessibilityLabel="Import zones from a Google My Maps KML export">
                  <Upload size={14} color={blue} strokeWidth={2} />
                  <Text style={{ fontSize: 14, fontWeight: '500', color: gray[700] }}>Import KML</Text>
                </Pressable>
                </View>
              ) : (
                <>
                  <View style={m.hudNote}>
                    <Text style={{ color: '#fff', fontSize: 12 }}>Tap the map to outline the area · {draftPoints} point{draftPoints === 1 ? '' : 's'}</Text>
                  </View>
                  <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
                    <Pressable onPress={undoDraftPoint} disabled={draftPoints === 0} style={[m.hudSmall, draftPoints === 0 && { opacity: 0.5 }]} accessibilityLabel="Remove the last point">
                      <Undo2 size={14} color={gray[700]} strokeWidth={2.5} /><Text style={{ fontSize: 12, fontWeight: '500', color: gray[700] }}>Undo point</Text>
                    </Pressable>
                    <Pressable onPress={finishDraw} disabled={draftPoints < 3} style={[m.hudSmall, { backgroundColor: '#10b981', borderWidth: 0 }, draftPoints < 3 && { opacity: 0.5 }]}>
                      <Check size={14} color="#fff" strokeWidth={2.5} /><Text style={{ fontSize: 12, fontWeight: '600', color: '#fff' }}>Finish</Text>
                    </Pressable>
                    <Pressable onPress={clearDraftOverlays} style={m.hudSmall}>
                      <X size={14} color={gray[600]} strokeWidth={2.5} /><Text style={{ fontSize: 12, fontWeight: '500', color: gray[600] }}>Cancel</Text>
                    </Pressable>
                  </View>
                </>
              )}
            </View>
          </View>
          <Text style={{ fontSize: 11, color: gray[400], marginTop: 6, lineHeight: 15 }}>
            Tap a zone to select it, then drag a corner point to reshape it · drag a small mid-point to add a corner · tap a corner to remove it · tap Finish to end a drawing.
            Import KML: in Google My Maps use ⋮ → Export to KML/KMZ with "KMZ" unticked.
          </Text>
          {kmlError && (
            <Text style={{ fontSize: 11, color: '#ef4444', marginTop: 4, fontWeight: '500' }}>{kmlError}</Text>
          )}
        </View>

        {/* ── Zone list ── */}
        <View style={{ width: side ? 320 : '100%', gap: 8 }}>
          {(zones ?? []).length === 0 && (
            <View style={m.empty}>
              <Text style={{ fontSize: 14, color: gray[400], textAlign: 'center' }}>
                No zones yet. Tap <Text style={{ fontWeight: '500', color: gray[600] }}>Draw zone</Text> and outline your first coverage area on the map.
              </Text>
            </View>
          )}
          {(zones ?? []).map(z => (
            <Pressable key={z.id} onPress={() => { setSelectedId(z.id); zoomToZone(z); }}
              style={[m.zone, selectedId === z.id ? { borderColor: blue, backgroundColor: 'rgba(239,246,255,0.4)' } : null]}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <View style={[m.swatch, { backgroundColor: z.color }]} />
                {editingNameId === z.id ? (
                  <TextInput autoFocus value={z.name} placeholder="Zone name" placeholderTextColor={gray[400]}
                    onChangeText={t => patchZone(z.id, { name: t })}
                    onBlur={() => setEditingNameId(null)} onSubmitEditing={() => setEditingNameId(null)}
                    style={m.nameInput} />
                ) : (
                  <>
                    <Text style={{ flex: 1, minWidth: 0, fontSize: 14, fontWeight: '500', color: gray[800] }} numberOfLines={1}>{z.name}</Text>
                    <Pressable onPress={() => setEditingNameId(z.id)} hitSlop={6} style={{ padding: 4 }} accessibilityLabel="Rename zone">
                      <Pencil size={14} color={gray[300]} strokeWidth={2} />
                    </Pressable>
                  </>
                )}
                <Pressable onPress={() => removeZone(z.id)} hitSlop={6} style={{ padding: 4 }} accessibilityLabel="Delete zone">
                  <Trash2 size={14} color="#f87171" strokeWidth={2} />
                </Pressable>
              </View>
              <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                <Select compact value={z.stage} title="STAGE"
                  options={[{ value: 'active', label: 'Active' }, { value: 'coming_soon', label: 'Coming Soon' }]}
                  onChange={v => patchZone(z.id, { stage: v as CoverageZone['stage'] })} />
                <Text style={{ fontSize: 10, color: gray[400], flexShrink: 1 }}>
                  {z.path.length} points{z.service_ids?.length ? ` · ${z.service_ids.length}/${svcOptions.length} services` : ''}
                </Text>
              </View>
              {selectedId === z.id && (
                <>
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingTop: 4 }}>
                    {ZONE_COLORS.map(col => (
                      <Pressable key={col} onPress={() => patchZone(z.id, { color: col })} hitSlop={3}
                        style={[m.colorDot, { backgroundColor: col, borderColor: z.color === col ? gray[900] : '#fff' }]} accessibilityLabel={col} />
                    ))}
                  </View>
                  {/* Per-zone service availability. No list = every service. */}
                  {svcOptions.length > 0 && (
                    <View style={{ paddingTop: 8, borderTopWidth: 1, borderTopColor: gray[100], gap: 6 }}>
                      <Pressable onPress={() => patchZone(z.id, { service_ids: !(z.service_ids?.length) ? svcOptions.map(s => s.id) : null })}
                        style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                        <Checkbox size={16} checked={!(z.service_ids?.length)}
                          onChange={v => patchZone(z.id, { service_ids: v ? null : svcOptions.map(s => s.id) })} />
                        <Text style={{ fontSize: 12, fontWeight: '500', color: gray[600] }}>All services available</Text>
                      </Pressable>
                      {!!z.service_ids?.length && (
                        <View style={{ paddingLeft: 4, gap: 6 }}>
                          {svcOptions.map(s => {
                            const on = z.service_ids!.includes(s.id);
                            const lastOne = on && z.service_ids!.length === 1;
                            const toggle = (v: boolean) => {
                              const next = v ? [...z.service_ids!, s.id] : z.service_ids!.filter(id => id !== s.id);
                              patchZone(z.id, { service_ids: next });
                            };
                            return (
                              <Pressable key={s.id} disabled={lastOne} onPress={() => toggle(!on)}
                                accessibilityHint={lastOne ? 'At least one service must stay available — tick "All services" instead' : undefined}
                                style={{ flexDirection: 'row', alignItems: 'center', gap: 6, opacity: lastOne ? 0.6 : 1 }}>
                                <Checkbox size={16} checked={on} disabled={lastOne} onChange={toggle} />
                                <Text style={{ fontSize: 12, color: gray[600], flex: 1 }} numberOfLines={1}>{s.name}</Text>
                              </Pressable>
                            );
                          })}
                        </View>
                      )}
                    </View>
                  )}
                </>
              )}
            </Pressable>
          ))}
        </View>
      </View>

      {/* ── Publish controls ── */}
      <View style={m.publish}>
        <View style={m.pubRow}>
          <Eye size={16} color={gray[400]} strokeWidth={2} />
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={{ fontSize: 14, fontWeight: '500', color: gray[800] }}>Show coverage map on landing page</Text>
            <Text style={{ fontSize: 12, color: gray[400] }}>Visitors to your website see these zones with a legend + an address checker</Text>
          </View>
          <Toggle on={showOnSite} onChange={v => { setShowOnSite(v); setDirty(true); }} />
        </View>
        <View style={[m.pubRow, { borderTopWidth: 1, borderTopColor: gray[100] }]}>
          <ShieldCheck size={16} color={gray[400]} strokeWidth={2} />
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={{ fontSize: 14, fontWeight: '500', color: gray[800] }}>Only accept bookings inside coverage</Text>
            <Text style={{ fontSize: 12, color: gray[400] }}>The booking flow blocks addresses outside your Active zones (Coming Soon counts as not covered)</Text>
          </View>
          <Toggle on={enforceBooking} onChange={v => { setEnforceBooking(v); setDirty(true); }} />
        </View>
      </View>

      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <Pressable onPress={save} disabled={!dirty || saving || zones === null}
          style={[m.save, (!dirty || saving || zones === null) && { opacity: 0.5 }]}>
          <Text style={{ fontSize: 14, fontWeight: '600', color: '#fff' }}>{saving ? 'Saving…' : 'Save Coverage'}</Text>
        </Pressable>
        {dirty && <Text style={{ fontSize: 12, color: '#d97706', fontWeight: '500' }}>Unsaved changes</Text>}
        {!dirty && zones !== null && zones.length > 0 && <Text style={{ fontSize: 12, color: gray[400] }}>Saved</Text>}
      </View>
    </View>
  );
}

const m = StyleSheet.create({
  mapBox: { borderRadius: 12, overflow: 'hidden', borderWidth: 1, borderColor: gray[200], backgroundColor: gray[100] },
  hud: { position: 'absolute', top: 12, left: 12, right: 12, gap: 8, alignItems: 'flex-start' },
  hudBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: '#fff', borderRadius: 8, paddingHorizontal: 12, paddingVertical: 8, borderWidth: 1, borderColor: gray[200], elevation: 4, shadowColor: '#000', shadowOpacity: 0.15, shadowRadius: 4, shadowOffset: { width: 0, height: 2 } },
  hudNote: { backgroundColor: 'rgba(17,24,39,0.9)', borderRadius: 8, paddingHorizontal: 12, paddingVertical: 8 },
  hudSmall: { flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: '#fff', borderRadius: 8, paddingHorizontal: 12, paddingVertical: 8, borderWidth: 1, borderColor: gray[200], elevation: 4, shadowColor: '#000', shadowOpacity: 0.15, shadowRadius: 4, shadowOffset: { width: 0, height: 2 } },
  vertex: { width: 18, height: 18, borderRadius: 9, backgroundColor: '#fff', borderWidth: 3 },
  mid: { width: 12, height: 12, borderRadius: 6, backgroundColor: 'rgba(255,255,255,0.75)', borderWidth: 2 },
  dot: { width: 10, height: 10, borderRadius: 5, backgroundColor: blue, borderWidth: 1.5, borderColor: '#fff' },
  empty: { borderWidth: 1, borderStyle: 'dashed', borderColor: gray[200], borderRadius: 12, padding: 20 },
  zone: { borderWidth: 1, borderColor: gray[200], backgroundColor: '#fff', borderRadius: 12, padding: 12, gap: 8 },
  swatch: { width: 14, height: 14, borderRadius: 7, borderWidth: 2, borderColor: '#fff', elevation: 1, shadowColor: '#000', shadowOpacity: 0.2, shadowRadius: 1, shadowOffset: { width: 0, height: 1 } },
  nameInput: { flex: 1, minWidth: 0, fontSize: 14, fontWeight: '500', color: gray[800], backgroundColor: '#fff', borderRadius: 6, paddingHorizontal: 6, paddingVertical: 2, borderWidth: 1, borderColor: blue },
  colorDot: { width: 22, height: 22, borderRadius: 11, borderWidth: 2, elevation: 1, shadowColor: '#000', shadowOpacity: 0.2, shadowRadius: 1, shadowOffset: { width: 0, height: 1 } },
  publish: { borderWidth: 1, borderColor: gray[100], borderRadius: 12, backgroundColor: '#fff' },
  pubRow: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 16 },
  save: { paddingHorizontal: 16, paddingVertical: 9, borderRadius: 8, backgroundColor: blue },
});
