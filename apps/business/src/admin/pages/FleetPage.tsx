// Fleet Map — every van on one live map for the admin (web src/pages/FleetPage.tsx).
//
// Positions come from the tenant's ProTrack365 account through the gps-tracker
// edge function (`fleet`: all vans + the job each driver is on the way to;
// `trail`: the path one van has driven today). The road route to each job
// comes from the server (OSRM; a dashed straight pointer if unavailable).
//
// The web's Google Maps JavaScript map is a native map here (Google on
// Android, Apple on iPhone): same van markers, routes, job pins, trails,
// traffic layer, auto-framing and activity pins. Wide screens (a fold phone
// opened up) get the web's side-by-side list and map; a phone gets the map
// on top and the list under it, as the web does below its md breakpoint.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Ban, Crosshair, History, Maximize, Minimize, Navigation, RotateCcw, Route as RouteIcon, TrafficCone, Truck } from 'lucide-react-native';
import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ActivityIndicator, BackHandler, Platform, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View, type LayoutChangeEvent } from 'react-native';
import MapView, { Marker, Polyline, PROVIDER_GOOGLE, type Region } from 'react-native-maps';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useAdmin } from '../AdminData';
import { HAS_MAP } from '../places';
import { useMenu } from '../Shell';
import { supabase } from '../supabase';
import { gray } from '../ui';
import {
  ACTIVITY_DOT, ActivityPanel, COLORS, DEFAULT_CENTER, EngineCommandDialog, VanStatusPills, callGps, distanceLine, fmtTime, freshness,
  isMoving, shortStamp, type ActivityEntry, type FleetResponse, type Van,
} from './fleet/fleetParts';
import { DrawnMarker, GlidingMarker, TrailLine } from './fleet/mapPieces';
import { Dot, VanIcon, pulseFor, vanIconBox } from './fleet/vanGlyph';

// Google Maps on Android; Apple Maps on iPhone (no Google Maps SDK in the iOS build).
const MAP_PROVIDER = Platform.OS === 'android' ? PROVIDER_GOOGLE : undefined;

/** Google zoom level → the span a native map takes. */
const deltaFor = (zoom: number) => 360 / 2 ** zoom;
const zoomOf = (r: Region | null) => (r ? Math.log2(360 / Math.max(1e-9, r.longitudeDelta)) : 11);

export function FleetPage({ active = true }: { active?: boolean } = {}) {
  const { tenantId } = useAdmin();
  const menu = useMenu();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const wide = width >= 600;


  const { data, isLoading, error } = useQuery({
    queryKey: ['fleet', tenantId],
    enabled: active,
    queryFn: () => callGps<FleetResponse>({ action: 'fleet' }),
    // Every 5 s; an open staff job-card map polls at the same beat.
    refetchInterval: 5_000,
    refetchIntervalInBackground: false,
    staleTime: 4_000,
    retry: false,
  });

  // Instant status changes. staff-update-status broadcasts every tap (On The
  // Way, Arrived…) on the tenant's `-assignments` topic, and admin reassignments
  // go out on the same topic.
  const qc = useQueryClient();
  useEffect(() => {
    if (!tenantId) return;
    const ch = supabase
      .channel(`tenant-${tenantId}-assignments`)
      .on('broadcast', { event: 'changed' }, async (msg: any) => {
        const p = msg?.payload ?? {};
        const key = ['fleet', tenantId];
        if (p.kind === 'driver' && p.member_id && p.job_status) {
          // A poll already in flight was answered BEFORE this tap; letting it land
          // after the patch below would flip the van straight back.
          await qc.cancelQueries({ queryKey: key });
          if (p.job_status === 'in_progress') {
            // On The Way: the van's position is already on screen, and the job's
            // address is one quick read away — enough to show its route map now.
            const { data: b } = await supabase.from('bookings')
              .select('id, customer_name, unit_number, address, address_lat, address_lng, start_time')
              .eq('id', p.appointmentId).maybeSingle();
            if (b) {
              qc.setQueryData<FleetResponse>(key, old => old?.vans
                ? { ...old, vans: old.vans.map(v => v.driver_id === p.member_id
                    ? { ...v, heading_to: {
                        booking_id: (b as any).id,
                        leg: p.driver_leg ?? 'send',
                        customer_name: (b as any).customer_name ?? '',
                        address: [(b as any).unit_number, (b as any).address].filter(Boolean).join(', '),
                        start_time: (b as any).start_time ?? null,
                        lat: typeof (b as any).address_lat === 'number' ? (b as any).address_lat : null,
                        lng: typeof (b as any).address_lng === 'number' ? (b as any).address_lng : null,
                        eta: null,
                      } }
                    : v) }
                : old);
            }
          } else {
            // Arrived / reset: nothing to look up — the route goes at once.
            qc.setQueryData<FleetResponse>(key, old => old?.vans
              ? { ...old, vans: old.vans.map(v => v.driver_id === p.member_id && v.heading_to?.booking_id === p.appointmentId
                  ? { ...v, heading_to: null } : v) }
              : old);
          }
        }
        qc.invalidateQueries({ queryKey: key });
      })
      .subscribe();
    return () => { supabase.removeChannel(ch); };
  }, [tenantId, qc]);

  const vans = useMemo(() => data?.vans ?? [], [data]);
  const colorByImei = useMemo(() => {
    const m = new Map<string, string>();
    [...vans].sort((a, b) => a.plate.localeCompare(b.plate)).forEach((v, i) => m.set(v.imei, COLORS[i % COLORS.length]));
    return m;
  }, [vans.map(v => v.imei).join(',')]); // eslint-disable-line react-hooks/exhaustive-deps

  const [selected, setSelected] = useState<string | null>(null);
  // Off by default: each van's driven path is a separate trip-history fetch,
  // only made once the admin turns this on.
  const [showTrails, setShowTrails] = useState(false);
  const [showTraffic, setShowTraffic] = useState(false);
  const [, tick] = useState(0);
  // Re-render every 5 s so "12s ago" keeps counting.
  useEffect(() => {
    if (!active) return;
    const id = setInterval(() => tick(n => n + 1), 5_000);
    return () => clearInterval(id);
  }, [active]);

  // ── Map ────────────────────────────────────────────────────────────────────
  // The web map's fullscreen control (Google's corner button): the map fills
  // the page; the same button, or the phone's Back, returns.
  const [full, setFull] = useState(false);
  useEffect(() => {
    if (!full) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => { setFull(false); return true; });
    return () => sub.remove();
  }, [full]);
  useEffect(() => { if (!active) setFull(false); }, [active]);
  const mapRef = useRef<MapView>(null);
  const [mapReady, setMapReady] = useState(false);
  const regionRef = useRef<Region | null>(null);
  const sizeRef = useRef({ w: 0, h: 0 });
  // Auto-frame: keep every van on screen until the admin drags or zooms the map
  // themselves; the All button switches it back on. Our own moves also report
  // a region change, so a short window after each one is ignored.
  const autoFitRef = useRef(true);
  const ourMoveUntilRef = useRef(Date.now() + 3000);
  const vansRef = useRef(vans);
  vansRef.current = vans;

  const onRegionChange = (_r: Region, details?: { isGesture?: boolean }) => {
    if (details?.isGesture === true) autoFitRef.current = false;
    else if (details?.isGesture === undefined && Date.now() > ourMoveUntilRef.current) autoFitRef.current = false;
  };

  // Every van position plus every destination it is heading to.
  const vanPoints = () => {
    const pts: Array<{ latitude: number; longitude: number }> = [];
    for (const v of vansRef.current) {
      if (v.lat != null && v.lng != null) pts.push({ latitude: v.lat, longitude: v.lng });
      const h = v.heading_to;
      if (h?.lat != null && h?.lng != null) pts.push({ latitude: h.lat, longitude: h.lng });
    }
    return pts;
  };
  // Frame every point. False when there is nothing to frame yet, or the map
  // has not been measured (framing against zero size zooms out to a continent).
  const frameAll = (): boolean => {
    const m = mapRef.current;
    if (!m || !mapReady || sizeRef.current.w < 80 || sizeRef.current.h < 80) return false;
    const pts = vanPoints();
    if (!pts.length) return false;
    ourMoveUntilRef.current = Date.now() + 2000;
    if (pts.length === 1) {
      m.animateToRegion({ ...pts[0], latitudeDelta: deltaFor(14), longitudeDelta: deltaFor(14) }, 400);
    } else {
      m.fitToCoordinates(pts, { edgePadding: { top: 60, right: 60, bottom: 60, left: 60 }, animated: true });
    }
    return true;
  };
  const fitAll = () => { autoFitRef.current = true; frameAll(); };
  const allInView = () => {
    const r = regionRef.current;
    if (!r) return false;
    return vanPoints().every(p => Math.abs(p.latitude - r.latitude) <= r.latitudeDelta / 2 && Math.abs(p.longitude - r.longitude) <= r.longitudeDelta / 2);
  };
  // After the first load, re-frame on each poll only when a van (or a new van)
  // is outside the current view, so a van driving around inside the view does
  // not nudge the map every 5 s.
  const framedCountRef = useRef(0);
  useEffect(() => {
    if (!mapReady || !active || !autoFitRef.current) return;
    const n = vanPoints().length;
    if (!n) return;
    if (n === framedCountRef.current && allInView()) return;
    const id = setTimeout(() => { if (frameAll()) framedCountRef.current = n; }, 50);
    return () => clearTimeout(id);
  }, [mapReady, active, vans]); // eslint-disable-line react-hooks/exhaustive-deps
  // The map's box changing (a fold phone opened, a turn on its side): re-frame.
  const onMapLayout = (e: LayoutChangeEvent) => {
    const { width: w, height: h } = e.nativeEvent.layout;
    const changed = Math.round(w) !== Math.round(sizeRef.current.w) || Math.round(h) !== Math.round(sizeRef.current.h);
    sizeRef.current = { w, h };
    if (changed && autoFitRef.current && frameAll()) framedCountRef.current = vanPoints().length;
  };

  // Remote engine control dialog (only offered when the tenant switched it on).
  const [engineDialog, setEngineDialog] = useState<{ imei: string; command: 'stop' | 'restore' } | null>(null);

  // Activity log: which van's log is open, and a marker for the entry tapped.
  const [activityImei, setActivityImei] = useState<string | null>(null);
  const [activityPin, setActivityPin] = useState<ActivityEntry | null>(null);
  const clearActivityMarker = () => setActivityPin(null);
  const panTo = (lat: number, lng: number, minZoom: number, zoom: number) => {
    const cur = regionRef.current;
    const z = zoomOf(cur) < minZoom ? zoom : zoomOf(cur);
    autoFitRef.current = false;
    ourMoveUntilRef.current = Date.now() + 2000;
    mapRef.current?.animateToRegion({ latitude: lat, longitude: lng, latitudeDelta: deltaFor(z), longitudeDelta: deltaFor(z) }, 400);
  };
  const pickActivity = (e: ActivityEntry) => {
    if (e.lat == null || e.lng == null) return;
    setActivityPin(e);
    panTo(e.lat, e.lng, 15, 16);
  };

  const focusVan = (v: Van) => {
    setSelected(v.imei);
    if (v.lat != null && v.lng != null) panTo(v.lat, v.lng, 14, 15);
  };

  const sorted = useMemo(() => [...vans].sort((a, b) => {
    // On the way first, then moving, then the rest by plate.
    const rank = (v: Van) => v.heading_to ? 0 : isMoving(v) ? 1 : 2;
    return rank(a) - rank(b) || a.plate.localeCompare(b.plate);
  }), [vans]);

  const notReady = !isLoading && (error || data?.error || data?.configured === false || data?.enabled === false);
  const showLabels = width >= 640;

  const toggle = (on: boolean, onPress: () => void, Icon: typeof RouteIcon, label: string, a11y?: string) => (
    <Pressable onPress={onPress} accessibilityLabel={a11y ?? label}
      style={[s.tBtn, on ? { backgroundColor: '#eff6ff', borderColor: '#bfdbfe' } : { backgroundColor: '#fff', borderColor: gray[200] }]}>
      <Icon size={14} color={on ? '#1d4ed8' : gray[600]} strokeWidth={2} />
      {showLabels && <Text style={[s.tText, { color: on ? '#1d4ed8' : gray[600] }]}>{label}</Text>}
    </Pressable>
  );

  const list = (
    <ScrollView style={wide ? s.asideWide : s.asideNarrow} contentContainerStyle={{ paddingBottom: wide ? insets.bottom : 0 }}>
      {isLoading && <View style={{ alignItems: 'center', paddingVertical: 40 }}><ActivityIndicator size="large" color="#2563eb" /></View>}
      {notReady && (
        <View style={{ padding: 16, flexDirection: 'row', alignItems: 'flex-start', gap: 8 }}>
          <AlertTriangle size={16} color="#f59e0b" strokeWidth={2} style={{ marginTop: 2 }} />
          <Text style={{ flex: 1, fontSize: 14, color: gray[600] }}>
            {data?.configured === false
              ? 'GPS tracking is not set up yet. Connect your tracker account under Settings → GPS Tracker.'
              : data?.enabled === false
                ? 'Vehicle tracking is switched off. Turn it on under Settings → GPS Tracker.'
                : (data?.error || (error as Error)?.message || 'Could not load vehicles.')}
          </Text>
        </View>
      )}
      {(() => {
        const v = activityImei ? vans.find(x => x.imei === activityImei) : null;
        return v ? (
          <ActivityPanel key={v.imei} van={v} color={colorByImei.get(v.imei) ?? COLORS[0]} active={active}
            onBack={() => { setActivityImei(null); clearActivityMarker(); }}
            onPick={pickActivity} />
        ) : null;
      })()}
      {!activityImei && !isLoading && !notReady && sorted.length === 0 && (
        <Text style={{ padding: 16, fontSize: 14, color: gray[500] }}>No vehicles on this tracker account.</Text>
      )}
      {!activityImei && sorted.map((v, i) => {
        const color = colorByImei.get(v.imei) ?? COLORS[0];
        const fresh = freshness(v.at);
        const h = v.heading_to;
        const isSel = selected === v.imei;
        const dist = distanceLine(v);
        return (
          <View key={v.imei} style={[i > 0 && s.divider, isSel && { backgroundColor: 'rgba(239,246,255,0.7)' }]}>
            <Pressable onPress={() => focusVan(v)} style={({ pressed }) => [s.vanRow, !isSel && pressed && { backgroundColor: gray[50] }]}>
              <View style={[s.colorDot, { backgroundColor: color }]} />
              <View style={{ flex: 1, minWidth: 0 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                  <Text style={s.plate}>{v.plate || 'Unnamed vehicle'}</Text>
                  <VanStatusPills v={v} />
                </View>
                <Text style={{ fontSize: 12, color: gray[500] }} numberOfLines={1}>{v.driver_name || 'No driver linked'}</Text>
                {v.last_engine_command?.command === 'stop' && (
                  <View style={s.stopPill}>
                    <Ban size={12} color="#b91c1c" strokeWidth={2.25} />
                    <Text style={{ fontSize: 10, fontWeight: '500', color: '#b91c1c', flexShrink: 1 }}>
                      Engine stopped remotely · {shortStamp(v.last_engine_command.at)}
                      {v.last_engine_command.status !== 'confirmed' ? ' (not confirmed)' : ''}
                    </Text>
                  </View>
                )}
                {h && (
                  <View style={{ marginTop: 4, flexDirection: 'row', alignItems: 'flex-start', gap: 4 }}>
                    <Navigation size={12} color="#1d4ed8" strokeWidth={2.25} style={{ marginTop: 2 }} />
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text style={{ fontSize: 12, color: '#1d4ed8' }}>
                        <Text style={{ fontWeight: '500' }}>On the way ({h.leg === 'pickup' ? 'Pickup' : 'Send'})</Text>
                        {' → '}{h.customer_name}{h.start_time ? ` · ${fmtTime(h.start_time)}` : ''}
                      </Text>
                      {!!dist && <Text style={{ fontSize: 12, color: gray[700] }}>{dist}</Text>}
                      {!!h.address && <Text style={{ fontSize: 12, color: gray[500] }} numberOfLines={1}>{h.address}</Text>}
                    </View>
                  </View>
                )}
                {fresh && <Text style={{ fontSize: 10, marginTop: 2, color: fresh.stale ? '#d97706' : gray[400] }}>Updated {fresh.label}</Text>}
              </View>
            </Pressable>
            {isSel && (
              <View style={{ paddingHorizontal: 16, paddingBottom: 12, marginTop: -4, paddingLeft: 40, flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                <Pressable onPress={() => { setActivityImei(v.imei); focusVan(v); }} style={[s.actBtn, { borderColor: gray[200] }]}>
                  <History size={14} color={gray[700]} strokeWidth={2} />
                  <Text style={[s.tText, { color: gray[700] }]}>Activity log</Text>
                </Pressable>
                {/* One engine button: Restore while the car's latest remote command
                    is a Stop (confirmed, or sent without a reply yet); otherwise Stop. */}
                {data?.remote_engine && (v.last_engine_command?.command === 'stop' ? (
                  <Pressable onPress={() => setEngineDialog({ imei: v.imei, command: 'restore' })} style={[s.actBtn, { borderColor: '#bfdbfe' }]}>
                    <RotateCcw size={14} color="#1d4ed8" strokeWidth={2} />
                    <Text style={[s.tText, { color: '#1d4ed8' }]}>Restore engine</Text>
                  </Pressable>
                ) : (
                  <Pressable onPress={() => setEngineDialog({ imei: v.imei, command: 'stop' })} accessibilityLabel="Stop this car's engine" style={[s.actBtn, { borderColor: '#fecaca' }]}>
                    <Ban size={14} color="#b91c1c" strokeWidth={2} />
                    <Text style={[s.tText, { color: '#b91c1c' }]}>Stop engine</Text>
                  </Pressable>
                ))}
              </View>
            )}
          </View>
        );
      })}
    </ScrollView>
  );

  const map = (
    <View style={[s.mapBox, !wide && { minHeight: 240 }]} onLayout={onMapLayout}>
      {HAS_MAP ? (
        <MapView
          ref={mapRef}
          provider={MAP_PROVIDER}
          style={StyleSheet.absoluteFill}
          initialRegion={{ latitude: DEFAULT_CENTER.lat, longitude: DEFAULT_CENTER.lng, latitudeDelta: deltaFor(11), longitudeDelta: deltaFor(11) }}
          showsTraffic={showTraffic}
          toolbarEnabled={false}
          moveOnMarkerPress={false}
          onMapReady={() => setMapReady(true)}
          onRegionChange={onRegionChange}
          onPanDrag={() => { autoFitRef.current = false; }}
          onRegionChangeComplete={(r) => { regionRef.current = r; }}
        >
          {/* Today's driven paths */}
          {vans.map(v => (
            <TrailLine key={`trail-${v.imei}`} imei={v.imei} color={colorByImei.get(v.imei) ?? COLORS[0]}
              selected={selected === v.imei} visible={showTrails && active} />
          ))}
          {/* Route to the job for every van on the way: the ROAD route in the van's
              colour over a white casing, trimmed to start at the van; no road route
              falls back to a dashed straight pointer. */}
          {vans.map(v => {
            const h = v.heading_to;
            if (v.lat == null || v.lng == null || !h || h.lat == null || h.lng == null) return null;
            const color = colorByImei.get(v.imei) ?? COLORS[0];
            const isSel = selected === v.imei;
            const route = h.route ?? [];
            let line: ReactNode;
            if (route.length >= 2) {
              let best = 0, bestD = Infinity;
              for (let i = 0; i < route.length; i++) {
                const d = (route[i][0] - v.lat) ** 2 + (route[i][1] - v.lng) ** 2;
                if (d < bestD) { bestD = d; best = i; }
              }
              const path = [{ latitude: v.lat, longitude: v.lng }, ...route.slice(Math.min(best + 1, route.length - 1)).map(([lat, lng]) => ({ latitude: lat, longitude: lng }))];
              line = (
                <>
                  <Polyline coordinates={path} strokeColor="rgba(255,255,255,0.95)" strokeWidth={isSel ? 11 : 8} zIndex={isSel ? 6 : 4} />
                  <Polyline coordinates={path} strokeColor={color} strokeWidth={isSel ? 7 : 5} zIndex={isSel ? 7 : 5}
                    tappable onPress={() => setSelected(v.imei)} />
                </>
              );
            } else {
              line = (
                <Polyline coordinates={[{ latitude: v.lat, longitude: v.lng }, { latitude: h.lat, longitude: h.lng }]}
                  strokeColor={color} strokeWidth={3} lineDashPattern={[6, 8]} zIndex={2} />
              );
            }
            return (
              <Fragment key={`job-${v.imei}`}>
                {line}
                <DrawnMarker coordinate={{ latitude: h.lat, longitude: h.lng }} anchor={{ x: 0.5, y: 0.5 }} zIndex={50}
                  drawKey={color} onPress={() => setSelected(v.imei)} label={`${h.customer_name}${h.address ? ` — ${h.address}` : ''}`}>
                  <Dot r={8} fill="#fff" stroke={color} strokeWidth={4} />
                </DrawnMarker>
              </Fragment>
            );
          })}
          {/* Van markers */}
          {vans.map(v => {
            if (v.lat == null || v.lng == null) return null;
            const color = colorByImei.get(v.imei) ?? COLORS[0];
            const isSel = selected === v.imei;
            const pulse = pulseFor(v.engine, v.speed, v.at);
            const b = vanIconBox(v.plate, isSel);
            return (
              <GlidingMarker key={v.imei} target={{ latitude: v.lat, longitude: v.lng }}
                anchor={{ x: b.cx / b.w, y: b.cy / b.totalH }} zIndex={isSel ? 1000 : 100}
                drawKey={`${v.plate}|${color}|${isSel}|${Math.round(v.course || 0)}|${pulse}`}
                onPress={() => setSelected(sel => (sel === v.imei ? null : v.imei))}
                label={v.driver_name ? `${v.plate} · ${v.driver_name}` : v.plate}>
                <VanIcon plate={v.plate} color={color} selected={isSel} course={v.course} pulse={pulse} />
              </GlidingMarker>
            );
          })}
          {activityPin && activityPin.lat != null && activityPin.lng != null && (
            <Marker coordinate={{ latitude: activityPin.lat, longitude: activityPin.lng }} anchor={{ x: 0.5, y: 0.5 }} zIndex={2000}
              tracksViewChanges={false} key={`act-${activityPin.kind}-${activityPin.start}`}>
              <Dot r={9} fill={ACTIVITY_DOT[activityPin.kind]} stroke="#fff" strokeWidth={3} />
            </Marker>
          )}
        </MapView>
      ) : (
        <View style={s.mapMsg}>
          <Truck size={32} color={gray[300]} strokeWidth={1.75} />
          <Text style={{ marginTop: 8, fontSize: 14, color: gray[600], textAlign: 'center', maxWidth: 384 }}>
            Google Maps is not set up in this app build.
          </Text>
        </View>
      )}
      {HAS_MAP && (
        <Pressable onPress={() => setFull(f => !f)} accessibilityLabel="Toggle fullscreen view"
          style={[s.fullBtn, full && { top: 10 + insets.top }]}>
          {full ? <Minimize size={20} color={gray[600]} strokeWidth={2} /> : <Maximize size={20} color={gray[600]} strokeWidth={2} />}
        </Pressable>
      )}
      {HAS_MAP && !mapReady && (
        <View style={[StyleSheet.absoluteFill, { alignItems: 'center', justifyContent: 'center' }]} pointerEvents="none">
          <ActivityIndicator size="large" color="#2563eb" />
        </View>
      )}
    </View>
  );

  return (
    <View style={{ flex: 1, backgroundColor: '#fff', paddingTop: menu.isMobile && !full ? insets.top : 0 }}>
      {!full && <View style={[s.head, { paddingHorizontal: wide ? 24 : 16 }]}>
        {menu.isMobile && (
          <Pressable onPress={menu.openMenu} accessibilityLabel="Open menu" style={{ justifyContent: 'center' }}>
            {menu.renderLogo(42)}
          </Pressable>
        )}
        <View style={{ flexShrink: 1, minWidth: 0 }}>
          <Text style={s.title}>Fleet Map</Text>
          <Text style={{ fontSize: 12, color: gray[500] }} numberOfLines={1}>
            {vans.length ? `${vans.length} vehicle${vans.length === 1 ? '' : 's'} · ${vans.filter(v => v.heading_to).length} on the way` : 'Live vehicle positions'}
          </Text>
        </View>
        <View style={s.headBtns}>
          {toggle(showTrails, () => setShowTrails(x => !x), RouteIcon, "Today's routes")}
          {toggle(showTraffic, () => setShowTraffic(x => !x), TrafficCone, 'Traffic')}
          {toggle(false, fitAll, Crosshair, 'All', 'Show all vehicles')}
        </View>
      </View>}

      {wide ? (
        <View style={{ flex: 1, flexDirection: 'row' }}>
          {!full && list}
          {map}
        </View>
      ) : (
        <View style={{ flex: 1 }}>
          {map}
          {!full && list}
        </View>
      )}

      {engineDialog && (() => {
        const v = vans.find(x => x.imei === engineDialog.imei);
        return v ? (
          <EngineCommandDialog van={v} command={engineDialog.command}
            onClose={() => setEngineDialog(null)}
            onDone={() => {
              qc.invalidateQueries({ queryKey: ['fleet', tenantId] });
              qc.invalidateQueries({ queryKey: ['fleet-activity', v.imei] });
            }} />
        ) : null;
      })()}
    </View>
  );
}

const s = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: gray[100], backgroundColor: '#fff' },
  title: { fontSize: 18, fontWeight: '700', color: gray[900], lineHeight: 22 },
  headBtns: { marginLeft: 'auto', flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap', justifyContent: 'flex-end' },
  tBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 6, borderWidth: 1 },
  tText: { fontSize: 12, fontWeight: '500' },
  asideWide: { width: 320, flexGrow: 0, borderRightWidth: 1, borderRightColor: gray[100], backgroundColor: '#fff' },
  asideNarrow: { maxHeight: '42%', flexGrow: 0, borderTopWidth: 1, borderTopColor: gray[100], backgroundColor: '#fff' },
  mapBox: { flex: 1, backgroundColor: gray[100] },
  fullBtn: { position: 'absolute', top: 10, right: 10, width: 40, height: 40, borderRadius: 2, backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center', elevation: 2, shadowColor: '#000', shadowOpacity: 0.3, shadowRadius: 2, shadowOffset: { width: 0, height: 1 } },
  mapMsg: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, alignItems: 'center', justifyContent: 'center', padding: 24, backgroundColor: gray[50] },
  divider: { borderTopWidth: 1, borderTopColor: gray[100] },
  vanRow: { paddingHorizontal: 16, paddingVertical: 12, flexDirection: 'row', gap: 12 },
  colorDot: { marginTop: 4, width: 12, height: 12, borderRadius: 6, borderWidth: 2, borderColor: '#fff', elevation: 2, shadowColor: '#000', shadowOpacity: 0.2, shadowRadius: 2, shadowOffset: { width: 0, height: 1 } },
  plate: { fontSize: 14, fontWeight: '600', color: gray[900], marginRight: 2 },
  stopPill: { marginTop: 2, alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 4, borderRadius: 999, paddingHorizontal: 6, paddingVertical: 2, backgroundColor: '#fef2f2' },
  actBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 6, borderWidth: 1, backgroundColor: '#fff' },
});
