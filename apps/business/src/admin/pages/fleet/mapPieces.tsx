// Native map pieces for the Fleet Map: a marker that glides to each new fix
// (web: requestAnimationFrame on the Google marker, 1.5 s ease-in-out), a
// marker whose drawn picture refreshes when it changes, and the trail line.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Marker, Polyline } from 'react-native-maps';

import { useTrail } from './fleetParts';

type LL = { latitude: number; longitude: number };

/** A custom-drawn marker: Android snapshots the picture, so it is re-taken
 *  for a moment whenever `drawKey` changes, then left still (cheap). */
export function DrawnMarker({ coordinate, anchor, zIndex, drawKey, onPress, children, label }: {
  coordinate: LL; anchor: { x: number; y: number }; zIndex?: number; drawKey: string; onPress?: () => void; children: ReactNode; label?: string;
}) {
  const [track, setTrack] = useState(true);
  useEffect(() => {
    setTrack(true);
    const t = setTimeout(() => setTrack(false), 600);
    return () => clearTimeout(t);
  }, [drawKey]);
  return (
    <Marker coordinate={coordinate} anchor={anchor} zIndex={zIndex} tracksViewChanges={track} onPress={onPress}
      accessibilityLabel={label}>
      {children}
    </Marker>
  );
}

/** A van marker: created once, then glided to each new fix so the map never
 *  jumps (web: 1.5 s, ease-in-out quad). */
export function GlidingMarker({ target, ...rest }: Omit<Parameters<typeof DrawnMarker>[0], 'coordinate'> & { target: LL }) {
  const [pos, setPos] = useState<LL>(target);
  const posRef = useRef(pos);
  posRef.current = pos;
  useEffect(() => {
    const from = posRef.current;
    if (from.latitude === target.latitude && from.longitude === target.longitude) return;
    const start = Date.now();
    const DUR = 1500;
    let alive = true;
    let last = 0;
    const step = () => {
      if (!alive) return;
      const now = Date.now();
      const t = Math.min(1, (now - start) / DUR);
      // ~30 frames a second is smooth on a map and half the work.
      if (t >= 1 || now - last >= 33) {
        last = now;
        const k = t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2;
        setPos({ latitude: from.latitude + (target.latitude - from.latitude) * k, longitude: from.longitude + (target.longitude - from.longitude) * k });
      }
      if (t < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
    return () => { alive = false; };
  }, [target.latitude, target.longitude]);
  return <DrawnMarker coordinate={pos} {...rest} />;
}

const rgba = (hex: string, a: number) => {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
};
export { rgba };

/** One van's driven path today (web TrailLayer). */
export function TrailLine({ imei, color, selected, visible }: { imei: string; color: string; selected: boolean; visible: boolean }) {
  const { data } = useTrail(imei, visible);
  const pts = (data?.points ?? []).map(([lat, lng]) => ({ latitude: lat, longitude: lng }));
  if (!visible || pts.length < 2) return null;
  return (
    <Polyline coordinates={pts} strokeColor={rgba(color, selected ? 0.9 : 0.55)} strokeWidth={selected ? 6 : 4}
      zIndex={selected ? 3 : 1} tappable={false} />
  );
}
