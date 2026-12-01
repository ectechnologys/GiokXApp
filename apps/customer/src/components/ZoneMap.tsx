// The company's coverage zones drawn from their outlines (no map tiles, so it
// needs no Google key): gold where we clean, dashed where it's coming soon,
// and an optional pin. Used by Home → Coverage and the sign-in area check.
import { useMemo } from 'react';
import { View } from 'react-native';
import Svg, { Circle, Path, Polygon } from 'react-native-svg';

import type { CoverageZone, LatLng } from '@/lib/settings';
import { accent, accentSoft, bf, rgba } from '@/lib/theme';

const W = 340;

export function ZoneMap({ zones, pin, height = 260, highlight }: {
  zones: CoverageZone[];
  pin?: (LatLng & { tone: 'good' | 'soon' | 'out' }) | null;
  height?: number;
  /** A zone to draw stronger (the one the pin is in). */
  highlight?: string | null;
}) {
  const H = height; const pad = 16;
  const view = useMemo(() => {
    const zonePts = zones.flatMap(z => z.path ?? []);
    if (!zonePts.length) return null;
    // Frame the zones; a pin joins the frame only when it's close by (a far
    // address would shrink the zones to a dot).
    const zl = zonePts.map(p => p.lat); const zg = zonePts.map(p => p.lng);
    const spanLat = Math.max(...zl) - Math.min(...zl); const spanLng = Math.max(...zg) - Math.min(...zg);
    const near = pin && pin.lat > Math.min(...zl) - spanLat * 0.6 && pin.lat < Math.max(...zl) + spanLat * 0.6
      && pin.lng > Math.min(...zg) - spanLng * 0.6 && pin.lng < Math.max(...zg) + spanLng * 0.6;
    const pts = near ? [...zonePts, pin] : zonePts;
    const lats = pts.map(p => p.lat); const lngs = pts.map(p => p.lng);
    const minLat = Math.min(...lats); const maxLat = Math.max(...lats);
    const minLng = Math.min(...lngs); const maxLng = Math.max(...lngs);
    // Longitude shrinks with latitude; keep the shapes' true proportions.
    const kx = Math.cos(((minLat + maxLat) / 2) * Math.PI / 180);
    const spanX = (maxLng - minLng) * kx || 1e-6; const spanY = maxLat - minLat || 1e-6;
    // Extra room on top for the pin's head.
    const scale = Math.min((W - pad * 2) / spanX, (H - pad * 2 - 22) / spanY);
    const ox = (W - spanX * scale) / 2; const oy = (H - spanY * scale) / 2 + 11;
    const xy = (p: LatLng) => [ox + (p.lng - minLng) * kx * scale, oy + (maxLat - p.lat) * scale] as const;
    return {
      xy, near,
      shapes: zones.map(z => ({
        id: z.id, name: z.name, soon: z.stage === 'coming_soon',
        points: (z.path ?? []).map(p => xy(p).map(n => n.toFixed(1)).join(',')).join(' '),
      })),
    };
  }, [zones, pin, H]);
  if (!view) return null;
  const pinColor = pin?.tone === 'good' ? '#1f8a5b' : pin?.tone === 'soon' ? '#b7791f' : '#a4381f';
  const at = pin && view.near ? view.xy(pin) : null;
  return (
    <View style={{ backgroundColor: '#fff', borderRadius: 18, borderWidth: 1, borderColor: bf.line, padding: 6 }}>
      <Svg width="100%" height={H} viewBox={`0 0 ${W} ${H}`}>
        {view.shapes.map(s => {
          const strong = !!highlight && s.name.trim() === highlight;
          return (
            <Polygon key={s.id} points={s.points}
              fill={s.soon ? 'rgba(117,114,106,0.07)' : strong ? rgba(accent, 0.34) : accentSoft}
              stroke={s.soon ? bf.muted2 : accent} strokeWidth={strong ? 2.6 : 1.5}
              strokeDasharray={s.soon ? '5,4' : undefined} strokeLinejoin="round" />
          );
        })}
        {at && (
          <>
            <Circle cx={at[0]} cy={at[1]} r={15} fill={rgba(pinColor, 0.18)} />
            <Path d={`M${at[0]} ${at[1] - 26}c-6.6 0-12 5.2-12 11.7C${at[0] - 12} ${at[1] - 5.6} ${at[0]} ${at[1]} ${at[0]} ${at[1]}s12-5.6 12-14.3C${at[0] + 12} ${at[1] - 20.8} ${at[0] + 6.6} ${at[1] - 26} ${at[0]} ${at[1] - 26}z`} fill={pinColor} />
            <Circle cx={at[0]} cy={at[1] - 14.5} r={4} fill="#fff" />
          </>
        )}
      </Svg>
    </View>
  );
}
