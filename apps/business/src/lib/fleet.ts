// Live van positions (web staffFleet → gps-tracker "positions"), matched to
// drivers by number plate on the server. Asked only while a driver on one of
// today's jobs is On The Way — the trackers report all day, but the job list
// is not a screen for watching staff — every 5 s then (the web card map's beat).
import { useEffect, useState } from 'react';
import { AppState } from 'react-native';

import { call } from '@/lib/api';

export interface FleetPosition {
  driver_id: string;
  plate: string;
  lat: number;
  lng: number;
  speed: number;
  /** Degrees clockwise from north (0 while parked). */
  course?: number;
  /** 1 engine on, 0 off, -1 unknown. */
  engine?: number;
  /** The tracker's own fix time. */
  at: string | null;
  /** Road route to the job this driver is on the way to: [lat, lng] points. */
  eta?: { booking_id: string; km: number; min: number; route?: [number, number][] | null } | null;
}

export interface Fleet { byDriver: Map<string, FleetPosition>; at: number }
const stamp = () => Date.now();

export function useFleet(token: string | undefined, on: boolean): Fleet {
  const [fleet, setFleet] = useState<Fleet>(() => ({ byDriver: new Map(), at: 0 }));
  useEffect(() => {
    if (!token || !on) return;
    let alive = true;
    const load = () => {
      if (AppState.currentState !== 'active') return;
      call<{ positions?: FleetPosition[] }>('gps-tracker', { action: 'positions' }, token)
        .then((r) => {
          if (!alive) return;
          const m = new Map<string, FleetPosition>();
          for (const p of r.positions ?? []) if (p.driver_id) m.set(p.driver_id, p);
          setFleet({ byDriver: m, at: stamp() });
        })
        .catch(() => { /* keep the last positions */ });
    };
    load();
    const id = setInterval(load, 5_000);
    const sub = AppState.addEventListener('change', (st) => { if (st === 'active') load(); });
    return () => { alive = false; clearInterval(id); sub.remove(); };
  }, [token, on]);
  return fleet;
}

/** "14s ago" while fresh (under 2 min); greyed after that (web fixFreshness). */
export function fixFreshness(at: string | null | undefined, now: number): { label: string; stale: boolean } | null {
  if (!at) return null;
  const ms = Date.parse(String(at).replace(' ', 'T'));
  if (!Number.isFinite(ms)) return null;
  const age = Math.max(0, now - ms);
  if (age < 120_000) return { label: `${Math.max(1, Math.round(age / 1000))}s ago`, stale: false };
  if (age < 600_000) return { label: `${Math.round(age / 60_000)} min ago`, stale: true };
  const d = new Date(ms);
  return { label: `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`, stale: true };
}

/** Engine on, or moving on a recent fix: the radar pulse round the car (web pulseFor). */
export function pulseFor(p: FleetPosition, now: number): boolean {
  if (p.engine === 1) return true;
  if (p.engine === 0) return false;
  if (!p.at || !p.speed || p.speed < 3) return false;
  return now - new Date(p.at).getTime() <= 120_000;
}

/** Moving only on a recent fix: a parked tracker keeps its last speed. */
export const speedText = (p: FleetPosition, now: number) =>
  p.speed >= 3 && p.at && now - new Date(p.at).getTime() <= 120_000 ? `${Math.round(p.speed)} km/h` : 'stopped';
