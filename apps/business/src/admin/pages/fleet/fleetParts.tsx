// The web FleetPage's data, helpers, status pills, Activity log and the
// Stop / Restore engine dialog — copied from src/pages/FleetPage.tsx, with
// Tailwind turned into the same colours and sizes.
import { useQuery } from '@tanstack/react-query';
import {
  ArrowLeft, Ban, ChevronLeft, ChevronRight, Gauge, OctagonAlert, Power, PowerOff, RotateCcw, Timer, WifiOff, X, type LucideIcon,
} from 'lucide-react-native';
import { useState, type ReactNode } from 'react';
import { ActivityIndicator, Modal, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { DateField } from '../../form';
import { supabase, SUPABASE_ANON_KEY, SUPABASE_URL } from '../../supabase';
import { gray } from '../../ui';

export type HeadingTo = {
  booking_id: string
  leg: 'send' | 'pickup' | string
  customer_name: string
  address: string
  start_time: string | null
  lat: number | null
  lng: number | null
  /** Road distance + driving time (OSRM, no live traffic); null if unavailable. */
  eta?: { km: number; min: number } | null
  /** Road route from the van to the job as [lat, lng] points (OSRM); null if unavailable. */
  route?: Array<[number, number]> | null
};

export type Van = {
  imei: string
  plate: string
  driver_id: string | null
  driver_name: string | null
  lat: number | null
  lng: number | null
  speed: number
  course: number
  engine: number
  at: string | null
  /** Engine on and not driving: when the van last moved (server-checked). */
  still_since?: string | null
  /** When the engine was switched to its current on/off state (from ProTrack). */
  engine_since?: string | null
  /** Still for longer than the server's look-back — shown as "4 h+". */
  still_capped?: boolean
  /** Latest remote engine command in the last 7 days (audit log). */
  last_engine_command?: { command: 'stop' | 'restore'; status: string; by: string | null; at: string } | null
  heading_to: HeadingTo | null
};

export type FleetResponse = { ok?: boolean; configured?: boolean; enabled?: boolean; remote_engine?: boolean; vans?: Van[]; error?: string };

export const COLORS = ['#2563eb', '#dc2626', '#16a34a', '#9333ea', '#ea580c', '#0891b2', '#db2777', '#65a30d'];
export const DEFAULT_CENTER = { lat: 3.139, lng: 101.6869 }; // Kuala Lumpur

export async function callGps<T>(payload: Record<string, unknown>): Promise<T> {
  const { data: { session } } = await supabase.auth.getSession();
  const res = await fetch(`${SUPABASE_URL}/functions/v1/gps-tracker`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      apikey: SUPABASE_ANON_KEY,
      Authorization: `Bearer ${session?.access_token ?? ''}`,
    },
    body: JSON.stringify(payload),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body?.error || `Request failed (${res.status})`);
  return body as T;
}

function haversineKm(aLat: number, aLng: number, bLat: number, bLng: number) {
  const R = 6371;
  const dLat = (bLat - aLat) * Math.PI / 180;
  const dLng = (bLng - aLng) * Math.PI / 180;
  const s = Math.sin(dLat / 2) ** 2
    + Math.cos(aLat * Math.PI / 180) * Math.cos(bLat * Math.PI / 180) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
}

const pad2 = (n: number) => String(n).padStart(2, '0');
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) — "09:05 AM". */
const hm = (d: Date) => `${pad2(d.getHours() % 12 || 12)}:${pad2(d.getMinutes())} ${d.getHours() < 12 ? 'AM' : 'PM'}`;

export function freshness(at: string | null): { label: string; stale: boolean } | null {
  if (!at) return null;
  const sec = Math.max(0, Math.round((Date.now() - new Date(at).getTime()) / 1000));
  if (sec < 120) return { label: `${sec}s ago`, stale: false };
  if (sec < 3600) return { label: `${Math.round(sec / 60)} min ago`, stale: sec >= 600 };
  const d = new Date(at);
  const sameDay = d.toDateString() === new Date().toDateString();
  return {
    label: sameDay ? hm(d) : `${d.getDate()} ${MON[d.getMonth()]} ${hm(d)}`,
    stale: true,
  };
}

/** "4.1 km away · 12 min drive" — road figures when known, else straight-line. */
export function distanceLine(v: Van): string | null {
  const h = v.heading_to;
  if (!h) return null;
  const fmtKm = (km: number) => km < 1 ? `${Math.round(km * 1000)} m` : `${km.toFixed(1)} km`;
  if (h.eta) {
    const min = h.eta.min >= 60 ? `${Math.floor(h.eta.min / 60)} h ${h.eta.min % 60} min` : `${h.eta.min} min`;
    return `${fmtKm(h.eta.km)} away · ETA ${min}`;
  }
  if (h.lat == null || h.lng == null || v.lat == null || v.lng == null) return null;
  return `${fmtKm(haversineKm(v.lat, v.lng, h.lat, h.lng))} away`;
}

// Below this a "moving" reading is GPS drift from a parked van, not driving.
const MOVING_KMH = 3;
// A tracker stops reporting once the ignition is off, so its LAST speed reading
// stays on the record indefinitely. Speed is only believed when the fix is recent.
const LIVE_FIX_SEC = 120;

/** Driving right now: engine not off, a real speed, and a fix recent enough that
 *  the speed is current rather than the last reading before the van parked. */
export function isMoving(v: Van): boolean {
  if (v.engine === 0 || v.speed < MOVING_KMH || !v.at) return false;
  return (Date.now() - new Date(v.at).getTime()) / 1000 <= LIVE_FIX_SEC;
}

// Engine on but still for this long before it counts as idling — traffic
// lights, drop-offs and short waits stay "Engine On".
const IDLE_AFTER_MIN = 10;

function isIdle(v: Van): boolean {
  if (v.engine !== 1 || isMoving(v) || !v.still_since) return false;
  return Date.now() - new Date(v.still_since).getTime() >= IDLE_AFTER_MIN * 60_000;
}

function idleFor(v: Van): string {
  if (v.still_capped) return '4 h+';
  return durationSince(v.still_since!);
}

/** Minute-by-minute running time since an ISO time: "12 min", "1 h 5 min", "2 d 4 h". */
function durationSince(iso: string): string {
  const min = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 60_000));
  if (min < 60) return `${min} min`;
  if (min < 24 * 60) return `${Math.floor(min / 60)} h ${min % 60} min`;
  const h = Math.floor(min / 60);
  return `${Math.floor(h / 24)} d ${h % 24} h`;
}

function Pill({ bg, fg, children }: { bg: string; fg: string; children: ReactNode }) {
  return <Text style={[f.pill, { backgroundColor: bg, color: fg }]} numberOfLines={1}>{children}</Text>;
}

/** Engine state + speed, shown right after the plate. */
export function VanStatusPills({ v }: { v: Van }) {
  if (v.lat == null) return <Pill bg={gray[100]} fg={gray[500]}>No position</Pill>;
  const moving = isMoving(v);
  const held = v.engine_since ? ` · ${durationSince(v.engine_since)}` : '';
  const engine = v.engine === 0
    ? <Pill bg={gray[100]} fg={gray[600]}>Engine Off{held}</Pill>
    : v.engine === 1
      ? isIdle(v)
        ? <Pill bg="#fffbeb" fg="#b45309">Engine Idle · {idleFor(v)}</Pill>
        : <Pill bg="#f0fdf4" fg="#15803d">Engine On{held}</Pill>
      : <Pill bg={gray[100]} fg={gray[600]}>{moving ? 'Moving' : 'Stopped'}</Pill>;
  return (
    <>
      {engine}
      {moving && <Pill bg="#eff6ff" fg="#1d4ed8">{Math.round(v.speed)} km/h</Pill>}
    </>
  );
}

export const fmtTime = (t: string | null) => {
  if (!t) return '';
  const [h, m] = t.split(':').map(Number);
  const ap = h < 12 ? 'AM' : 'PM';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(m).padStart(2, '0')} ${ap}`;
};

/** "19 Dec, 09:05 AM" (web toLocaleString day/month/hour/minute). */
export const shortStamp = (iso: string) => { const d = new Date(iso); return `${d.getDate()} ${MON[d.getMonth()]}, ${hm(d)}`; };

// ── Activity log ────────────────────────────────────────────────────────────
export type ActivityEntry = {
  kind: 'engine_on' | 'engine_off' | 'idle' | 'speeding' | 'offline' | 'remote_stop' | 'remote_restore'
  start: number
  end: number | null
  ongoing?: boolean
  lat: number | null
  lng: number | null
  speed?: number
  note?: string
  end_estimated?: boolean
};
type ActivityResponse = {
  entries?: ActivityEntry[]
  engine_source?: 'alarms' | 'estimated'
  speed_limit?: number
  error?: string
};

const localDate = (d = new Date()) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const shiftDate = (day: string, by: number) => {
  const [y, m, d] = day.split('-').map(Number);
  return localDate(new Date(y, m - 1, d + by));
};
const clock = (unix: number) => hm(new Date(unix * 1000));
const dayLabel = (unix: number) => { const d = new Date(unix * 1000); return `${d.getDate()} ${MON[d.getMonth()]} ${d.getFullYear()}`; };
const minutesText = (sec: number) => {
  const min = Math.max(1, Math.round(sec / 60));
  return min >= 60 ? `${Math.floor(min / 60)} h ${min % 60} min` : `${min} min`;
};

type Tone = { bg: string; fg: string; ring: string };
export const ACTIVITY_STYLE: Record<ActivityEntry['kind'], { label: string; icon: LucideIcon; tone: Tone }> = {
  engine_on: { label: 'Engine On', icon: Power, tone: { bg: '#f0fdf4', fg: '#15803d', ring: '#dcfce7' } },
  engine_off: { label: 'Engine Off', icon: PowerOff, tone: { bg: gray[100], fg: gray[600], ring: gray[200] } },
  idle: { label: 'Engine Idle', icon: Timer, tone: { bg: '#fffbeb', fg: '#b45309', ring: '#fef3c7' } },
  speeding: { label: 'Speeding', icon: Gauge, tone: { bg: '#fef2f2', fg: '#b91c1c', ring: '#fee2e2' } },
  offline: { label: 'Offline', icon: WifiOff, tone: { bg: '#faf5ff', fg: '#7e22ce', ring: '#f3e8ff' } },
  remote_stop: { label: 'Remote Stop Engine', icon: Ban, tone: { bg: '#fef2f2', fg: '#b91c1c', ring: '#fee2e2' } },
  remote_restore: { label: 'Remote Restore Engine', icon: RotateCcw, tone: { bg: '#eff6ff', fg: '#1d4ed8', ring: '#dbeafe' } },
};
export const ACTIVITY_DOT: Record<ActivityEntry['kind'], string> = {
  engine_on: '#16a34a', engine_off: '#6b7280', idle: '#d97706', speeding: '#dc2626', offline: '#9333ea', remote_stop: '#dc2626', remote_restore: '#2563eb',
};

// ── Remote engine control ───────────────────────────────────────────────────
/** Stop / Restore Engine confirmation. Every safety rule is also enforced by the
 *  server; this dialog is the warning and the plate check a person reads. */
export function EngineCommandDialog({ van, command, onClose, onDone }: {
  van: Van
  command: 'stop' | 'restore'
  onClose: () => void
  onDone: () => void
}) {
  const [plate, setPlate] = useState('');
  const [phase, setPhase] = useState<'confirm' | 'sending' | 'done'>('confirm');
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const isStop = command === 'stop';
  const plateOk = plate.toUpperCase().replace(/[^A-Z0-9]/g, '') === van.plate.toUpperCase().replace(/[^A-Z0-9]/g, '');

  const send = async () => {
    setPhase('sending');
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const res = await fetch(`${SUPABASE_URL}/functions/v1/gps-tracker`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${session?.access_token ?? ''}` },
        body: JSON.stringify({ action: 'engine_command', imei: van.imei, command, confirm_plate: plate }),
      });
      const body = await res.json().catch(() => ({}));
      if (body?.error) setResult({ ok: false, text: body.error });
      else if (body?.status === 'confirmed') setResult({ ok: true, text: `Tracker confirmed${body.response && body.response !== 'Tracker confirmed' ? `: ${body.response}` : ''}.` });
      else setResult({ ok: false, text: body?.response || 'The command could not be completed.' });
    } catch (e: any) {
      setResult({ ok: false, text: e?.message || 'Request failed' });
    } finally {
      setPhase('done');
      onDone();
    }
  };

  const close = () => { if (phase !== 'sending') onClose(); };
  return (
    <Modal transparent animationType="fade" visible onRequestClose={close} statusBarTranslucent>
      <Pressable style={f.dim} onPress={close}>
        <Pressable style={f.dialog} onPress={() => {}} accessibilityRole="none">
          <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 12 }}>
            <View style={[f.dIcon, { backgroundColor: isStop ? '#fef2f2' : '#eff6ff' }]}>
              {isStop ? <OctagonAlert size={20} color="#dc2626" strokeWidth={2} /> : <RotateCcw size={20} color="#2563eb" strokeWidth={2} />}
            </View>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={f.dTitle}>{isStop ? 'Stop engine' : 'Restore engine'} · {van.plate}</Text>
              <Text style={{ fontSize: 12, color: gray[500] }}>{van.driver_name || 'No driver linked'}</Text>
            </View>
            {phase !== 'sending' && (
              <Pressable onPress={onClose} hitSlop={8} accessibilityLabel="Close"><X size={20} color={gray[400]} /></Pressable>
            )}
          </View>

          {phase === 'confirm' && (
            <>
              {isStop ? (
                <View style={f.warnBox}>
                  <Text style={f.warnText}><Text style={{ fontWeight: '700' }}>Warning:</Text> this cuts the car's engine through its GPS tracker. The car will not
                    run or restart until someone uses Restore Engine.</Text>
                  {isMoving(van) ? (
                    <Text style={[f.warnText, { fontWeight: '700' }]}>
                      This car is MOVING at {Math.round(van.speed)} km/h right now. Cutting the engine in traffic is
                      dangerous — the driver can lose power and steering assistance. Only do this if you are certain.
                    </Text>
                  ) : (
                    <Text style={f.warnText}>Make sure nobody is about to drive it and that it is parked somewhere safe.</Text>
                  )}
                  <Text style={f.warnText}>What the car was doing is recorded in its Activity log with your name.</Text>
                </View>
              ) : (
                <Text style={{ marginTop: 16, fontSize: 12, color: gray[600] }}>Sends Restore Engine to this car's tracker so the engine can run again.</Text>
              )}
              {isStop && (
                <View style={{ marginTop: 16 }}>
                  <Text style={{ fontSize: 12, fontWeight: '500', color: gray[700] }}>Type <Text style={{ fontWeight: '700' }}>{van.plate}</Text> to confirm</Text>
                  <TextInput value={plate} onChangeText={setPlate} autoFocus autoComplete="off" autoCorrect={false} autoCapitalize="characters"
                    style={f.plateInput} />
                </View>
              )}
              <View style={f.dFoot}>
                <Pressable onPress={onClose} style={f.btnPlain}><Text style={f.btnPlainText}>Cancel</Text></Pressable>
                <Pressable onPress={send} disabled={isStop && !plateOk}
                  style={[f.btnSolid, { backgroundColor: isStop ? '#dc2626' : '#2563eb' }, isStop && !plateOk && { opacity: 0.4 }]}>
                  <Text style={f.btnSolidText}>{isStop ? 'Stop engine' : 'Restore engine'}</Text>
                </Pressable>
              </View>
            </>
          )}

          {phase === 'sending' && (
            <View style={{ marginTop: 20, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
              <ActivityIndicator size="small" color="#2563eb" />
              <Text style={{ flex: 1, fontSize: 14, color: gray[600] }}>Sending to the tracker… waiting up to 30 seconds for its reply.</Text>
            </View>
          )}

          {phase === 'done' && result && (
            <>
              <Text style={[f.result, result.ok
                ? { backgroundColor: '#f0fdf4', color: '#166534', borderColor: '#dcfce7' }
                : { backgroundColor: '#fffbeb', color: '#92400e', borderColor: '#fef3c7' }]}>
                {result.text}
              </Text>
              <View style={[f.dFoot, { marginTop: 16 }]}>
                <Pressable onPress={onClose} style={f.btnPlain}><Text style={f.btnPlainText}>Close</Text></Pressable>
              </View>
            </>
          )}
        </Pressable>
      </Pressable>
    </Modal>
  );
}

export function ActivityPanel({ van, color, active, onBack, onPick }: {
  van: Van
  color: string
  active: boolean
  onBack: () => void
  onPick: (e: ActivityEntry) => void
}) {
  const today = localDate();
  const [day, setDay] = useState(today);
  const [filter, setFilter] = useState<ActivityEntry['kind'] | null>(null);
  const isToday = day === today;
  const { data, isLoading, error, isFetching } = useQuery({
    queryKey: ['fleet-activity', van.imei, day],
    enabled: active,
    queryFn: () => callGps<ActivityResponse>({ action: 'activity', imei: van.imei, date: day }),
    // Today keeps filling in; a past day never changes.
    refetchInterval: isToday ? 60_000 : false,
    staleTime: isToday ? 50_000 : 5 * 60_000,
    retry: false,
  });
  const entries = data?.entries ?? [];
  const counts = entries.reduce((m, e) => { m[e.kind] = (m[e.kind] ?? 0) + 1; return m; }, {} as Record<string, number>);
  const shown = filter ? entries.filter(e => e.kind === filter) : entries;

  // Engine On / Off are moments; their duration is how long that state then
  // lasted — until the opposite engine event, or (today) until now if the engine
  // is still in that state.
  const engineUntil = (e: ActivityEntry): { end: number | null; ongoing: boolean } => {
    if (e.end != null || e.ongoing) return { end: e.end, ongoing: !!e.ongoing };
    const opposite = e.kind === 'engine_on' ? 'engine_off' : 'engine_on';
    let next: number | null = null;
    for (const x of entries) if (x.kind === opposite && x.start > e.start && (next == null || x.start < next)) next = x.start;
    if (next != null) return { end: next, ongoing: false };
    const stillSo = isToday && ((e.kind === 'engine_on' && van.engine === 1) || (e.kind === 'engine_off' && van.engine === 0));
    return { end: null, ongoing: stillSo };
  };

  return (
    <View>
      <View style={f.actHead}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Pressable onPress={onBack} accessibilityLabel="Back to vehicles" style={f.backBtn}>
            <ArrowLeft size={16} color={gray[600]} strokeWidth={2.25} />
          </Pressable>
          <View style={[f.colorDot, { backgroundColor: color }]} />
          <Text style={f.plate}>{van.plate}</Text>
          <Text style={{ fontSize: 12, color: gray[500] }} numberOfLines={1}>Activity</Text>
          {isFetching && !isLoading && <ActivityIndicator size="small" color={gray[400]} style={{ marginLeft: 'auto', transform: [{ scale: 0.6 }] }} />}
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <Pressable onPress={() => setDay(d => shiftDate(d, -1))} accessibilityLabel="Previous day" style={f.dayBtn}>
            <ChevronLeft size={16} color={gray[600]} strokeWidth={2} />
          </Pressable>
          <DateField value={day} max={today} onChange={(v) => { if (v) setDay(v > today ? today : v); }} />
          <Pressable onPress={() => setDay(d => (d >= today ? d : shiftDate(d, 1)))} disabled={isToday} accessibilityLabel="Next day"
            style={[f.dayBtn, isToday && { opacity: 0.4 }]}>
            <ChevronRight size={16} color={gray[600]} strokeWidth={2} />
          </Pressable>
        </View>
        {entries.length > 0 && (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 4 }}>
            {(Object.keys(ACTIVITY_STYLE) as Array<ActivityEntry['kind']>).filter(k => counts[k]).map(k => {
              const st = ACTIVITY_STYLE[k];
              const on = filter === k;
              return (
                <Pressable key={k} onPress={() => setFilter(on ? null : k)}
                  style={[f.chip, on ? { backgroundColor: st.tone.bg, borderColor: st.tone.ring } : { backgroundColor: '#fff', borderColor: gray[200] }]}>
                  <Text style={{ fontSize: 10, fontWeight: '500', color: on ? st.tone.fg : gray[600] }}>{st.label} {counts[k]}</Text>
                </Pressable>
              );
            })}
          </View>
        )}
      </View>

      {data?.engine_source === 'estimated' && entries.length > 0 && (
        <Text style={f.estimated}>
          This tracker isn't sending engine start/stop alerts to ProTrack, so Engine On/Off can't be listed and idle
          times are estimated. Turning on ACC alarms for this device in ProTrack gives exact times.
        </Text>
      )}

      {isLoading && <View style={{ alignItems: 'center', paddingVertical: 40 }}><ActivityIndicator size="small" color="#2563eb" /></View>}
      {!isLoading && (error || data?.error) && (
        <Text style={{ padding: 16, fontSize: 14, color: '#dc2626' }}>{data?.error || (error as Error)?.message || 'Could not load the activity log.'}</Text>
      )}
      {!isLoading && !error && !data?.error && entries.length === 0 && (
        <Text style={{ padding: 16, fontSize: 14, color: gray[500] }}>No activity recorded on this day.</Text>
      )}

      <View>
        {shown.map((e, i) => {
          const st = ACTIVITY_STYLE[e.kind];
          const Icon = st.icon;
          const range = e.kind === 'engine_on' || e.kind === 'engine_off' ? engineUntil(e) : { end: e.end, ongoing: !!e.ongoing };
          const span = `${dayLabel(e.start)} · ${clock(e.start)}`;
          const dur = range.end != null && range.end > e.start
            ? `${e.end_estimated ? '~' : ''}${minutesText(range.end - e.start)}`
            : range.ongoing ? `${minutesText(Date.now() / 1000 - e.start)} so far` : null;
          const title = e.kind === 'speeding' && e.speed ? `${st.label} · ${e.speed} km/h` : st.label;
          return (
            <Pressable key={`${e.kind}-${e.start}-${i}`} onPress={() => onPick(e)} disabled={e.lat == null}
              style={({ pressed }) => [f.actRow, i > 0 && f.divider, pressed && e.lat != null && { backgroundColor: gray[50] }]}>
              <View style={[f.actIcon, { backgroundColor: st.tone.bg, borderColor: st.tone.ring }]}>
                <Icon size={14} color={st.tone.fg} strokeWidth={2.25} />
              </View>
              <View style={{ flex: 1, minWidth: 0 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <Text style={{ fontSize: 14, fontWeight: '600', color: gray[900] }}>{title}</Text>
                  {dur && <Text style={[f.pill, { backgroundColor: gray[100], color: gray[600] }]}>{dur}</Text>}
                </View>
                <Text style={{ fontSize: 12, color: gray[500] }}>{span}</Text>
                {!!e.note && <Text style={{ fontSize: 11, color: gray[400] }}>{e.note}</Text>}
              </View>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

export function useTrail(imei: string, enabled: boolean) {
  return useQuery({
    queryKey: ['fleet-trail', imei],
    enabled,
    queryFn: () => callGps<{ points: Array<[number, number]> }>({ action: 'trail', imei }),
    // The live dot moves every 10 s; the driven line only needs to catch up now and then.
    refetchInterval: 60_000,
    staleTime: 50_000,
    retry: false,
  });
}

export const f = StyleSheet.create({
  pill: { fontSize: 10, fontWeight: '500', borderRadius: 999, paddingHorizontal: 6, paddingVertical: 2, overflow: 'hidden' },
  dim: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', alignItems: 'center', justifyContent: 'center', padding: 16 },
  dialog: { width: '100%', maxWidth: 384, borderRadius: 16, backgroundColor: '#fff', padding: 20, elevation: 12, shadowColor: '#000', shadowOpacity: 0.2, shadowRadius: 20 },
  dIcon: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  dTitle: { fontSize: 16, fontWeight: '700', color: gray[900] },
  warnBox: { marginTop: 16, borderRadius: 8, paddingHorizontal: 12, paddingVertical: 10, backgroundColor: '#fef2f2', borderWidth: 1, borderColor: '#fee2e2', gap: 6 },
  warnText: { fontSize: 12, color: '#991b1b', lineHeight: 17 },
  plateInput: { marginTop: 4, borderWidth: 1, borderColor: gray[200], borderRadius: 8, paddingHorizontal: 12, paddingVertical: 8, fontSize: 14, fontFamily: 'monospace', color: gray[900] },
  dFoot: { marginTop: 20, flexDirection: 'row', justifyContent: 'flex-end', gap: 8 },
  btnPlain: { borderRadius: 8, paddingHorizontal: 12, paddingVertical: 8, borderWidth: 1, borderColor: gray[200] },
  btnPlainText: { fontSize: 14, fontWeight: '500', color: gray[700] },
  btnSolid: { borderRadius: 8, paddingHorizontal: 12, paddingVertical: 8 },
  btnSolidText: { fontSize: 14, fontWeight: '600', color: '#fff' },
  result: { marginTop: 16, fontSize: 14, borderRadius: 8, paddingHorizontal: 12, paddingVertical: 10, borderWidth: 1, overflow: 'hidden' },
  actHead: { paddingHorizontal: 16, paddingTop: 12, paddingBottom: 8, borderBottomWidth: 1, borderBottomColor: gray[100], gap: 8 },
  backBtn: { width: 28, height: 28, marginLeft: -4, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  colorDot: { width: 12, height: 12, borderRadius: 6, borderWidth: 2, borderColor: '#fff', elevation: 2, shadowColor: '#000', shadowOpacity: 0.2, shadowRadius: 2, shadowOffset: { width: 0, height: 1 } },
  plate: { fontSize: 14, fontWeight: '600', color: gray[900] },
  dayBtn: { width: 28, height: 28, borderRadius: 8, borderWidth: 1, borderColor: gray[200], alignItems: 'center', justifyContent: 'center' },
  chip: { borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2, borderWidth: 1 },
  estimated: { marginHorizontal: 16, marginTop: 12, fontSize: 11, borderRadius: 8, paddingHorizontal: 12, paddingVertical: 8, backgroundColor: '#fffbeb', color: '#92400e', borderWidth: 1, borderColor: '#fef3c7', overflow: 'hidden' },
  actRow: { paddingHorizontal: 16, paddingVertical: 10, flexDirection: 'row', gap: 12 },
  divider: { borderTopWidth: 1, borderTopColor: gray[100] },
  actIcon: { marginTop: 2, width: 28, height: 28, borderRadius: 14, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
});
