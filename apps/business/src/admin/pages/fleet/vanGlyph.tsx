// The web's lib/vanGlyph.ts in react-native-svg: a dark top-down car with lit
// head and tail lights on a halo in the van's colour, and the Fleet Map's
// plate pill above it (web FleetPage vanIcon). The web's two pulse rings are
// SVG <animate>s; a native map marker is a still picture, so the rings are
// drawn once, part-way out, while the van is live.
import { View } from 'react-native';
import Svg, { Circle, Ellipse, G, Rect, Text as SvgText } from 'react-native-svg';

/** Half the square the pulse grows inside; markers are 2 × this wide. */
export const GLYPH_R = 36;

/** Whether the radar pulse shows: the engine is on. A tracker that does not
 *  report engine state (engine −1) pulses while the van is actually moving:
 *  a real speed on a fix recent enough to still be current. */
export function pulseFor(engine: number | null | undefined, speed?: number | null, at?: string | null) {
  if (engine === 1) return true;
  if (engine === 0) return false;
  if (!at || !speed || speed < 3) return false;
  return Date.now() - new Date(at).getTime() <= 120_000;
}

/** 0–360, clockwise from north; anything unusable becomes 0. */
export const normHeading = (h: unknown) => {
  const n = Number(h);
  return Number.isFinite(n) ? ((n % 360) + 360) % 360 : 0;
};

/** Halo + (still) pulse rings, centred on (0, 0). */
function Halo({ color, pulse }: { color: string; pulse: boolean }) {
  if (!pulse) return null;
  return (
    <G>
      <Circle r={22} fill={color} opacity={0.22} />
      <Circle r={22} fill="none" stroke={color} strokeWidth={1.5} opacity={0.6} />
      <Circle r={28} fill="none" stroke={color} strokeWidth={2} opacity={0.3} />
      <Circle r={33} fill="none" stroke={color} strokeWidth={2} opacity={0.12} />
    </G>
  );
}

/** The car, nose pointing up (north), centred on (0, 0). */
function Car() {
  return (
    <G>
      <Ellipse cx={0} cy={2} rx={12} ry={18} fill="#000" opacity={0.15} />
      <Rect x={-9} y={-16} width={18} height={32} rx={6} fill="#111827" stroke="#fff" strokeWidth={2} />
      <Rect x={-6.5} y={-10} width={13} height={6} rx={2} fill="#9cc9ff" fillOpacity={0.95} />
      <Rect x={-6.5} y={-3} width={13} height={8} rx={1.5} fill="#fff" fillOpacity={0.12} />
      <Rect x={-6} y={6.5} width={12} height={4} rx={1.5} fill="#9cc9ff" fillOpacity={0.8} />
      <Rect x={-8} y={-17.5} width={4} height={2.5} rx={1} fill="#fde68a" />
      <Rect x={4} y={-17.5} width={4} height={2.5} rx={1} fill="#fde68a" />
      <Rect x={-8} y={15} width={4} height={2.5} rx={1} fill="#f87171" />
      <Rect x={4} y={15} width={4} height={2.5} rx={1} fill="#f87171" />
    </G>
  );
}

/** Size of the marker picture, and where the car's centre sits in it (the anchor). */
export function vanIconBox(plate: string, selected: boolean) {
  const text = plate || 'Car';
  const scale = selected ? 1.15 : 1;
  const box = Math.ceil(GLYPH_R * 2 * scale);
  const pill = Math.max(44, Math.round(text.length * 7.4 + 18));
  const w = Math.max(pill, box);
  const h = 22;
  const totalH = h + box;
  return { w, h, totalH, pill, box, scale, cx: w / 2, cy: h + box / 2 };
}

/** Plate pill above the car glyph (web vanIcon). */
export function VanIcon({ plate, color, selected, course = 0, pulse = false }: {
  plate: string; color: string; selected: boolean; course?: number; pulse?: boolean;
}) {
  const text = plate || 'Car';
  const b = vanIconBox(plate, selected);
  const heading = normHeading(course);
  // The car is turned by a view rotation, not an SVG rotate: on Android the
  // map snapshots the marker at the size of everything inside it, and a turned
  // SVG group reports a wider box — the picture grew, the car slid off-centre
  // and sat beside its real spot (far off zoomed out, close zoomed in).
  return (
    <View style={{ width: b.w, height: b.totalH }}>
      <Svg width={b.w} height={b.totalH} viewBox={`0 0 ${b.w} ${b.totalH}`}>
        <Rect x={(b.w - b.pill) / 2 + 1} y={1} rx={11} ry={11} width={b.pill - 2} height={b.h - 2} fill={color} stroke="#fff" strokeWidth={selected ? 2.5 : 1.5} />
        <SvgText x={b.cx} y={b.h / 2 + 4} textAnchor="middle" fontSize={11.5} fontWeight="700" fill="#fff">{text}</SvgText>
        <G transform={`translate(${b.cx} ${b.cy}) scale(${b.scale})`}>
          <Halo color={color} pulse={pulse} />
        </G>
      </Svg>
      <View style={{ position: 'absolute', left: b.cx - b.box / 2, top: b.h, width: b.box, height: b.box, transform: [{ rotate: `${heading}deg` }] }}>
        <Svg width={b.box} height={b.box} viewBox={`0 0 ${b.box} ${b.box}`}>
          <G transform={`translate(${b.box / 2} ${b.box / 2}) scale(${b.scale})`}><Car /></G>
        </Svg>
      </View>
    </View>
  );
}

/** Google's SymbolPath.CIRCLE dot (job pin, activity entry): fill + stroke ring. */
export function Dot({ r, fill, stroke, strokeWidth }: { r: number; fill: string; stroke: string; strokeWidth: number }) {
  const s = (r + strokeWidth) * 2;
  return (
    <Svg width={s} height={s} viewBox={`0 0 ${s} ${s}`}>
      <Circle cx={s / 2} cy={s / 2} r={r} fill={fill} stroke={stroke} strokeWidth={strokeWidth} />
    </Svg>
  );
}
