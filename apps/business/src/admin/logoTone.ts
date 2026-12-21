// Whether the company logo is plain dark artwork on a see-through background
// (a black wordmark): such a logo is drawn white in dark mode and as it is in
// light mode, with no tile. Anything else — colour, its own white box, a JPEG
// — keeps the white tile in dark mode. The website makes the same call
// (src/lib/logoTone.ts there) from the same numbers.
import { useEffect, useState } from 'react';
import { unzlibSync } from 'fflate';

const cache = new Map<string, boolean>();

/** Share of see-through pixels, and of the visible ones: colour, near-white, dark. */
export function monoFromStats(s: { transparent: number; colour: number; white: number; dark: number }) {
  return s.transparent >= 0.15 && s.colour <= 0.02 && s.white <= 0.05 && s.dark >= 0.6;
}

function bytesOf(uri: string): Promise<Uint8Array> {
  const m = /^data:[^;,]*;base64,(.*)$/.exec(uri);
  if (m) {
    const bin = atob(m[1]);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return Promise.resolve(out);
  }
  return fetch(uri).then(r => r.arrayBuffer()).then(b => new Uint8Array(b));
}

/** 8-bit PNG → stats, or null when it isn't one we read (then: tile). */
function pngStats(b: Uint8Array) {
  if (b.length < 33 || b[0] !== 0x89 || b[1] !== 0x50 || b[2] !== 0x4e || b[3] !== 0x47) return null;
  const u32 = (o: number) => ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;
  let w = 0, h = 0, depth = 0, type = 0, interlace = 0;
  let pal: Uint8Array | null = null, trns: Uint8Array | null = null;
  const idat: Uint8Array[] = [];
  for (let o = 8; o + 8 <= b.length;) {
    const len = u32(o), t = String.fromCharCode(b[o + 4], b[o + 5], b[o + 6], b[o + 7]);
    const d = b.subarray(o + 8, o + 8 + len);
    if (t === 'IHDR') { w = u32(o + 8); h = u32(o + 12); depth = d[8]; type = d[9]; interlace = d[12]; }
    else if (t === 'PLTE') pal = d;
    else if (t === 'tRNS') trns = d;
    else if (t === 'IDAT') idat.push(d);
    else if (t === 'IEND') break;
    o += 12 + len;
  }
  if (depth !== 8 || interlace !== 0 || !w || !h) return null;
  const ch = ({ 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 } as Record<number, number>)[type];
  if (!ch) return null;
  let total = 0; for (const c of idat) total += c.length;
  const z = new Uint8Array(total); let p = 0; for (const c of idat) { z.set(c, p); p += c.length; }
  const raw = unzlibSync(z);
  const stride = w * ch;
  if (raw.length < h * (stride + 1)) return null;
  // Undo the per-row filters.
  const px = new Uint8Array(h * stride);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)], src = y * (stride + 1) + 1, dst = y * stride;
    for (let x = 0; x < stride; x++) {
      const a = x >= ch ? px[dst + x - ch] : 0;
      const up = y ? px[dst - stride + x] : 0;
      const c = y && x >= ch ? px[dst - stride + x - ch] : 0;
      let v = raw[src + x];
      if (f === 1) v += a;
      else if (f === 2) v += up;
      else if (f === 3) v += (a + up) >> 1;
      else if (f === 4) { const q = a + up - c, pa = Math.abs(q - a), pb = Math.abs(q - up), pc = Math.abs(q - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? up : c; }
      px[dst + x] = v & 255;
    }
  }
  let n = 0, clear = 0, colour = 0, white = 0, dark = 0;
  const step = Math.max(1, Math.floor((w * h) / 40000));
  for (let i = 0; i < w * h; i += step) {
    const o = i * ch;
    let r: number, g: number, bl: number, al = 255;
    if (type === 6) { r = px[o]; g = px[o + 1]; bl = px[o + 2]; al = px[o + 3]; }
    else if (type === 4) { r = g = bl = px[o]; al = px[o + 1]; }
    else if (type === 2) { r = px[o]; g = px[o + 1]; bl = px[o + 2]; }
    else if (type === 0) { r = g = bl = px[o]; }
    else { const k = px[o]; if (!pal) return null; r = pal[k * 3]; g = pal[k * 3 + 1]; bl = pal[k * 3 + 2]; al = trns && k < trns.length ? trns[k] : 255; }
    n++;
    if (al < 20) { clear++; continue; }
    if (r > 230 && g > 230 && bl > 230) white++;
    else if (r < 90 && g < 90 && bl < 90) dark++;
    else if (Math.max(r, g, bl) - Math.min(r, g, bl) > 40) colour++;
  }
  const seen = Math.max(1, n - clear);
  return { transparent: clear / n, colour: colour / seen, white: white / seen, dark: dark / seen };
}

/** true: draw the logo white in dark mode; false: keep the white tile; null: not known yet. */
export function useMonoLogo(uri: string): boolean | null {
  const [mono, setMono] = useState<boolean | null>(() => (uri ? cache.get(uri) ?? null : false));
  useEffect(() => {
    if (!uri) { setMono(false); return; }
    const hit = cache.get(uri);
    if (hit !== undefined) { setMono(hit); return; }
    let alive = true;
    bytesOf(uri).then(b => {
      let r = false;
      try { const s = pngStats(b); r = !!s && monoFromStats(s); } catch { r = false; }
      cache.set(uri, r);
      if (alive) setMono(r);
    }).catch(() => { if (alive) setMono(false); });
    return () => { alive = false; };
  }, [uri]);
  return mono;
}
