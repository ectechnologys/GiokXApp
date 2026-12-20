// The web's parseKmlZones (lib/coverage.ts) for the app, which has no
// DOMParser. A small XML reader builds the element tree, and a tiny
// querySelector (descendant tag names, optional [id]) answers the same
// questions the web asks — so the same file yields the same zones, names,
// colours and paths. The zone logic below is copied verbatim from the web.
import type { ParsedKmlZone } from './coverage';

type LatLng = { lat: number; lng: number };

interface XNode { tag: string; attrs: Record<string, string>; children: Array<XNode | string> }

const ENT: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
function decode(s: string): string {
  return s.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (m, e: string) => {
    if (e[0] === '#') {
      const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(n) ? String.fromCodePoint(n) : m;
    }
    return ENT[e] ?? m;
  });
}
const local = (name: string) => name.includes(':') ? name.slice(name.indexOf(':') + 1) : name;

/** Parse XML into a tree; throws on malformed markup (web: parsererror). */
function parseXml(text: string): XNode {
  const root: XNode = { tag: '#document', attrs: {}, children: [] };
  const stack: XNode[] = [root];
  let i = 0;
  const bad = () => { throw new Error('This file is not valid KML'); };
  while (i < text.length) {
    const lt = text.indexOf('<', i);
    if (lt < 0) { const t = text.slice(i); if (t.trim()) stack[stack.length - 1].children.push(decode(t)); break; }
    if (lt > i) stack[stack.length - 1].children.push(decode(text.slice(i, lt)));
    if (text.startsWith('<!--', lt)) { const e = text.indexOf('-->', lt + 4); if (e < 0) bad(); i = e + 3; continue; }
    if (text.startsWith('<![CDATA[', lt)) { const e = text.indexOf(']]>', lt + 9); if (e < 0) bad(); stack[stack.length - 1].children.push(text.slice(lt + 9, e)); i = e + 3; continue; }
    if (text.startsWith('<?', lt)) { const e = text.indexOf('?>', lt + 2); if (e < 0) bad(); i = e + 2; continue; }
    if (text.startsWith('<!', lt)) { const e = text.indexOf('>', lt + 2); if (e < 0) bad(); i = e + 1; continue; }
    // A tag: find its end, skipping quoted attribute values.
    let j = lt + 1; let q: string | null = null;
    for (; j < text.length; j++) {
      const ch = text[j];
      if (q) { if (ch === q) q = null; } else if (ch === '"' || ch === "'") q = ch; else if (ch === '>') break;
    }
    if (j >= text.length) bad();
    const body = text.slice(lt + 1, j);
    i = j + 1;
    if (body.startsWith('/')) {
      const name = local(body.slice(1).trim());
      const top = stack.pop();
      if (!top || top === root || top.tag !== name) bad();
      continue;
    }
    const selfClose = body.endsWith('/');
    const inner = selfClose ? body.slice(0, -1) : body;
    const m = /^\s*([^\s/>]+)/.exec(inner);
    if (!m) bad();
    const node: XNode = { tag: local(m![1]), attrs: {}, children: [] };
    const re = /([^\s=]+)\s*=\s*("([^"]*)"|'([^']*)')/g;
    let a: RegExpExecArray | null;
    const rest = inner.slice(m![0].length);
    while ((a = re.exec(rest))) node.attrs[local(a[1])] = decode(a[3] ?? a[4] ?? '');
    stack[stack.length - 1].children.push(node);
    if (!selfClose) stack.push(node);
  }
  if (stack.length !== 1) bad();
  if (!root.children.some(c => typeof c !== 'string')) bad();
  return root;
}

function textContent(n: XNode): string {
  return n.children.map(c => (typeof c === 'string' ? c : textContent(c))).join('');
}

type Step = { tag: string; needId: boolean };
const parseSel = (sel: string): Step[] => sel.trim().split(/\s+/).map(p => {
  const needId = p.endsWith('[id]');
  return { tag: needId ? p.slice(0, -4) : p, needId };
});
const matchStep = (n: XNode, s: Step) => n.tag === s.tag && (!s.needId || 'id' in n.attrs);

/** Descendant-combinator selector, matched like the DOM: the last step on the
 *  element, earlier steps on ancestors inside `scope`. */
function querySelectorAll(scope: XNode, sel: string): XNode[] {
  const steps = parseSel(sel);
  const out: XNode[] = [];
  const walk = (n: XNode, ancestors: XNode[]) => {
    for (const c of n.children) {
      if (typeof c === 'string') continue;
      if (matchStep(c, steps[steps.length - 1])) {
        let k = steps.length - 2;
        for (let a = ancestors.length - 1; a >= 0 && k >= 0; a--) if (matchStep(ancestors[a], steps[k])) k--;
        if (k < 0) out.push(c);
      }
      walk(c, [...ancestors, c]);
    }
  };
  walk(scope, []);
  return out;
}
const querySelector = (scope: XNode, sel: string): XNode | null => querySelectorAll(scope, sel)[0] ?? null;

export function parseKmlZones(kmlText: string): ParsedKmlZone[] {
  const doc = parseXml(kmlText);

  // KML colour aabbggrr → #rrggbb
  const kmlColor = (c: string | null | undefined): string | null => {
    const s = (c ?? '').trim();
    if (s.length !== 8) return null;
    return `#${s.slice(6, 8)}${s.slice(4, 6)}${s.slice(2, 4)}`.toLowerCase();
  };
  const tc = (n: XNode | null | undefined) => (n ? textContent(n) : undefined);
  // Style id → colour, then StyleMap id → its 'normal' style's colour.
  const styleColor: Record<string, string> = {};
  querySelectorAll(doc, 'Style[id]').forEach(s => {
    const c = kmlColor(tc(querySelector(s, 'PolyStyle color')) ?? tc(querySelector(s, 'LineStyle color')));
    if (c) styleColor[`#${s.attrs.id}`] = c;
  });
  querySelectorAll(doc, 'StyleMap[id]').forEach(sm => {
    const pairs = querySelectorAll(sm, 'Pair');
    const normal = pairs.find(p => tc(querySelector(p, 'key'))?.trim() === 'normal') ?? pairs[0];
    const url = normal ? tc(querySelector(normal, 'styleUrl'))?.trim() : undefined;
    if (url && styleColor[url]) styleColor[`#${sm.attrs.id}`] = styleColor[url];
  });

  const out: ParsedKmlZone[] = [];
  querySelectorAll(doc, 'Placemark').forEach(pm => {
    const name = tc(querySelector(pm, 'name'))?.trim() || 'Imported zone';
    const styleUrl = tc(querySelector(pm, 'styleUrl'))?.trim();
    const inline = kmlColor(tc(querySelector(pm, 'Style PolyStyle color'))
      ?? tc(querySelector(pm, 'Style LineStyle color')));
    const color = inline ?? (styleUrl ? styleColor[styleUrl] ?? null : null);

    const polys = querySelectorAll(pm, 'Polygon');
    polys.forEach((poly, idx) => {
      const coordsText = tc(querySelector(poly, 'outerBoundaryIs coordinates')
        ?? querySelector(poly, 'coordinates')) ?? '';
      let path: LatLng[] = coordsText.trim().split(/\s+/).map(triplet => {
        const [lng, lat] = triplet.split(',').map(Number);
        return { lat, lng };
      }).filter(p => isFinite(p.lat) && isFinite(p.lng));
      // KML rings repeat the first point at the end — drop the duplicate.
      if (path.length >= 2) {
        const f = path[0], l = path[path.length - 1];
        if (Math.abs(f.lat - l.lat) < 1e-9 && Math.abs(f.lng - l.lng) < 1e-9) path = path.slice(0, -1);
      }
      // Very dense rings (traced roads) balloon the settings row — downsample
      // to ~200 vertices, which is visually identical at city scale.
      if (path.length > 400) {
        const step = Math.ceil(path.length / 200);
        path = path.filter((_, i) => i % step === 0);
      }
      if (path.length >= 3) {
        out.push({ name: polys.length > 1 ? `${name} ${idx + 1}` : name, color, path });
      }
    });
  });
  return out;
}
