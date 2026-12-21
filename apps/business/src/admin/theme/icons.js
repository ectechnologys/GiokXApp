// `lucide-react-native` for the admin screens (metro.config.js): the real
// icons, but in dark mode their colour goes through the same text table as
// Text (on the web icons follow the text colour: currentColor).
//
// Speed: a Lucide icon draws an <Svg> plus one shape per stroke (a calendar is
// 11 pieces), and every one is its own React element and native view. Here an
// outline icon's shapes are joined, once per icon, into a single path, so it
// draws as <Svg><Path/></Svg> with the same strokes, caps and joins. Icons that
// carry their own fill, or are drawn filled or with options the join can't
// keep exact, still use Lucide's own drawing.
const React = require('react');
const { Svg, Path } = require('react-native-svg');
const real = require('lucide-react-native');
const { isDarkMode, tablesFor, useThemeMode } = require('./dark');

const n = (v) => Number(v);

// One Lucide shape → path data, or null when it can't be joined exactly.
function shapeToD(tag, a) {
  for (const k of Object.keys(a)) {
    if (k !== 'key' && !GEOMETRY[tag]?.includes(k)) return null;
  }
  switch (tag) {
    case 'path': {
      const d = String(a.d).trim();
      // A path's first "m" is absolute only at the very start; after another
      // shape it would be relative, so anchor it at the origin first.
      return d[0] === 'm' ? `M0 0${d}` : d;
    }
    case 'circle': {
      const cx = n(a.cx), cy = n(a.cy), r = n(a.r);
      return `M${cx - r} ${cy}A${r} ${r} 0 1 0 ${cx + r} ${cy}A${r} ${r} 0 1 0 ${cx - r} ${cy}Z`;
    }
    case 'ellipse': {
      const cx = n(a.cx), cy = n(a.cy), rx = n(a.rx), ry = n(a.ry);
      return `M${cx - rx} ${cy}A${rx} ${ry} 0 1 0 ${cx + rx} ${cy}A${rx} ${ry} 0 1 0 ${cx - rx} ${cy}Z`;
    }
    case 'line':
      return `M${n(a.x1)} ${n(a.y1)}L${n(a.x2)} ${n(a.y2)}`;
    case 'polyline':
    case 'polygon': {
      const p = String(a.points).trim().split(/[\s,]+/).map(n);
      let d = `M${p[0]} ${p[1]}`;
      for (let i = 2; i + 1 < p.length; i += 2) d += `L${p[i]} ${p[i + 1]}`;
      return tag === 'polygon' ? `${d}Z` : d;
    }
    case 'rect': {
      const x = n(a.x || 0), y = n(a.y || 0), w = n(a.width), h = n(a.height);
      let rx = a.rx != null ? n(a.rx) : a.ry != null ? n(a.ry) : 0;
      let ry = a.ry != null ? n(a.ry) : rx;
      rx = Math.min(rx, w / 2); ry = Math.min(ry, h / 2);
      if (!(rx > 0 && ry > 0)) return `M${x} ${y}H${x + w}V${y + h}H${x}Z`;
      const arc = (ex, ey) => `A${rx} ${ry} 0 0 1 ${ex} ${ey}`;
      return `M${x + rx} ${y}H${x + w - rx}${arc(x + w, y + ry)}V${y + h - ry}${arc(x + w - rx, y + h)}`
        + `H${x + rx}${arc(x, y + h - ry)}V${y + ry}${arc(x + rx, y)}Z`;
    }
    default:
      return null;
  }
}
const GEOMETRY = {
  path: ['d'],
  circle: ['cx', 'cy', 'r'],
  ellipse: ['cx', 'cy', 'rx', 'ry'],
  line: ['x1', 'y1', 'x2', 'y2'],
  polyline: ['points'],
  polygon: ['points'],
  rect: ['x', 'y', 'width', 'height', 'rx', 'ry'],
};

// The icon's data, read from the element its component returns (no hooks run).
function joinedPath(Icon) {
  try {
    const icon = Icon.render ? Icon.render({}, null)?.props?.icon : null;
    if (!icon || !Array.isArray(icon.node) || (icon.size ?? 24) !== 24) return null;
    let d = '';
    for (const [tag, attrs, children] of icon.node) {
      if (children) return null;
      const part = shapeToD(tag, attrs || {});
      if (part == null) return null;
      d += part;
    }
    return d || null;
  } catch {
    return null;
  }
}

function hasA11y(props) {
  for (const k in props) {
    if ((k.startsWith('aria-') || k === 'role' || k === 'title') && props[k] != null) return true;
  }
  return false;
}

// Same attributes Lucide's Icon gives its <Svg> and each shape.
function drawJoined(d, ref, props) {
  const {
    color, size = 24, width = size, height = size, strokeWidth = 2,
    absoluteStrokeWidth, nonScalingStroke, children, className, testID, ...rest
  } = props;
  const svg = {
    fill: 'none',
    stroke: color || 'currentColor',
    strokeWidth,
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
    width: width ?? 24,
    height: height ?? 24,
    viewBox: '0 0 24 24',
    ...(hasA11y(rest) ? {} : { 'aria-hidden': 'true' }),
    ...rest,
  };
  return React.createElement(
    Svg,
    { ref, ...svg, testID },
    React.createElement(Path, {
      d,
      fill: svg.fill,
      stroke: svg.stroke,
      strokeWidth: svg.strokeWidth,
      strokeLinecap: svg.strokeLinecap,
      strokeLinejoin: svg.strokeLinejoin,
    }),
  );
}

function canJoin(props) {
  return props.children == null && !props.absoluteStrokeWidth && !props.nonScalingStroke
    && (props.fill == null || props.fill === 'none');
}

const cache = new Map();
function wrapIcon(Icon, name) {
  let d; // undefined = not worked out yet, null = draw with Lucide
  const draw = (props, ref) => {
    if (d === undefined) d = joinedPath(Icon);
    return d && canJoin(props) ? drawJoined(d, ref, props) : React.createElement(Icon, { ...props, ref });
  };
  const W = React.forwardRef((props, ref) => {
    const mode = useThemeMode();
    if (!isDarkMode(mode)) return draw(props, ref);
    const t = tablesFor(mode);
    return draw({
      ...props,
      color: props.color == null ? t.defaultText : t.text(props.color),
      ...(props.fill != null && props.fill !== 'none' ? { fill: t.text(props.fill) } : {}),
    }, ref);
  });
  W.displayName = name;
  return W;
}

// The admin's own icons (Add-ons) are made with createLucideIcon: they get the
// same dark-mode colours as the built-in ones.
const createLucideIcon = (...args) => {
  const Icon = real.createLucideIcon(...args);
  return wrapIcon(Icon, Icon.displayName || 'Icon');
};

module.exports = new Proxy(real, {
  get(t, k) {
    if (k === 'createLucideIcon') return createLucideIcon;
    const v = t[k];
    if (typeof k !== 'string' || !/^[A-Z]/.test(k) || v == null || (typeof v !== 'function' && typeof v !== 'object')) return v;
    if (!cache.has(k)) cache.set(k, wrapIcon(v, k));
    return cache.get(k);
  },
});
