// The admin's dark mode — the web's admin-theme.css in native form.
//
// The web builds the dashboard with light Tailwind colours and, when the
// Dark mode switch is on, remaps those colours to a dark palette in one layer
// (`:root[data-theme="dark"] .bg-white { … }` and friends). The app does the
// same: every admin file's `react-native` import is pointed (metro.config.js)
// at ./rn.tsx, whose View / Text / TextInput / Pressable … pass their style
// through remapStyle() below while dark mode is on. The same colour tables as
// the web, split the same way: a colour used as a BACKGROUND, as TEXT or as a
// BORDER maps to different dark values (gray-300 is all three).
//
// <KeepLight> is the web's `.doc-sheet` (invoices stay on white paper) and,
// with `dim`, its `.cal-fullbody` (calendar cards keep their light fill,
// dimmed 10%).
import { createContext, startTransition, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { readCache } from '@/lib/cache';
import { readPref, writePref } from '@/lib/prefs';

/** Web THEME_KEY ('bys-admin-theme' in localStorage); here per phone. */
const THEME_KEY = 'bys-admin-theme';

const BG: Record<string, string> = {
  // Surfaces
  '#ffffff': '#161b22',
  '#f9fafb': '#0d1117',   // gray-50 — ground / recessed wells
  '#f3f4f6': '#202730',   // gray-100 — chips, buttons
  '#e5e7eb': '#2b323d',   // gray-200
  '#d1d5db': '#363d48',   // gray-300
  // Accent
  '#1f80ff': '#3d8bff',
  // Tints — blue / sky
  '#eff6ff': 'rgba(88,166,255,0.15)', '#dbeafe': 'rgba(88,166,255,0.15)',
  '#f0f9ff': 'rgba(88,166,255,0.15)', '#e0f2fe': 'rgba(88,166,255,0.15)',
  // emerald / green
  '#ecfdf5': 'rgba(63,185,80,0.15)', '#d1fae5': 'rgba(63,185,80,0.15)',
  '#f0fdf4': 'rgba(63,185,80,0.15)', '#dcfce7': 'rgba(63,185,80,0.15)',
  // red / rose
  '#fef2f2': 'rgba(248,81,73,0.15)', '#fee2e2': 'rgba(248,81,73,0.15)',
  '#fff1f2': 'rgba(248,81,73,0.15)', '#ffe4e6': 'rgba(248,81,73,0.15)',
  // orange
  '#fff7ed': 'rgba(219,109,40,0.17)', '#ffedd5': 'rgba(219,109,40,0.17)',
  // amber / yellow
  '#fffbeb': 'rgba(210,153,34,0.17)', '#fef3c7': 'rgba(210,153,34,0.17)',
  '#fefce8': 'rgba(210,153,34,0.17)', '#fef9c3': 'rgba(210,153,34,0.17)',
  // purple / violet / indigo
  '#faf5ff': 'rgba(163,113,247,0.16)', '#f3e8ff': 'rgba(163,113,247,0.16)',
  '#eef2ff': 'rgba(163,113,247,0.16)',   // indigo-50 (Settings hints, chosen days)
  '#f1f5f9': '#0d1117', '#f7f9ff': '#161b22',   // slate-100 as the web
  '#ede9fe': 'rgba(163,113,247,0.16)', '#e0e7ff': 'rgba(163,113,247,0.16)',
  // pink
  '#fdf2f8': 'rgba(247,110,150,0.16)', '#fce7f3': 'rgba(247,110,150,0.16)',
};

const TEXT: Record<string, string> = {
  '#111827': '#e6edf3', '#1f2937': '#d5dde5', '#374151': '#c2cbd6', '#4b5563': '#a7b1bd',
  '#6b7280': '#97a2ae', '#9ca3af': '#6e7681', '#d1d5db': '#565d68',
  '#1f80ff': '#58a6ff',
  '#2563eb': '#79b8ff', '#1d4ed8': '#79b8ff', '#1e40af': '#79b8ff', '#0369a1': '#79b8ff',
  '#059669': '#56d364', '#047857': '#56d364', '#065f46': '#56d364',
  '#16a34a': '#56d364', '#15803d': '#56d364', '#166534': '#56d364',
  '#ef4444': '#ff7b72', '#dc2626': '#ff7b72', '#b91c1c': '#ff7b72', '#991b1b': '#ff7b72',
  '#ea580c': '#f0883e', '#c2410c': '#f0883e', '#9a3412': '#f0883e',
  '#f59e0b': '#e3b341', '#d97706': '#e3b341', '#b45309': '#e3b341',
  '#eab308': '#e3b341', '#ca8a04': '#e3b341', '#a16207': '#e3b341', '#854d0e': '#e3b341',
  '#4f46e5': '#c297ff', '#475569': '#a7b1bd',   // indigo-600, slate-600 (web)
  '#9333ea': '#c297ff', '#7e22ce': '#c297ff', '#6b21a8': '#c297ff', '#6d28d9': '#c297ff', '#4338ca': '#c297ff',
  '#db2777': '#ff9bce', '#be185d': '#ff9bce',
};

const BORDER: Record<string, string> = {
  '#f9fafb': '#1c222b', '#f3f4f6': '#232a34', '#e5e7eb': '#2f3742', '#d1d5db': '#3a424d',
  '#ffffff': '#161b22', '#1f80ff': '#3d8bff',
  '#e0e7ff': 'rgba(163,113,247,0.28)', '#c7d2fe': 'rgba(163,113,247,0.35)',   // indigo-100 / -200 (web)
};

// The Chats workspace has its own palette (web chatWorkspace.css: .cw and
// .cw[data-cw-theme='dark']), which follows the dashboard's dark mode. Inside
// <DarkChat> these come first; anything else falls back to the tables above.
const CHAT_BG: Record<string, string> = {
  '#ffffff': '#111827',   // --cw-list / --cw-theirs / --cw-pill / --cw-pop
  '#e8edf5': '#232c40',   // --cw-line
  '#f1f4f9': '#1c2436',   // --cw-field
  '#eef2f8': '#1c2436',   // --cw-chip
  '#e6f0ff': '#1a2a48',   // --cw-accent-soft
  '#f5f8fc': '#182033',   // --cw-hover
  '#eaf2ff': '#1a2a48',   // --cw-sel
  '#eef3fa': '#0c121e',   // --cw-bg
  '#1f80ff': '#1f6fe0',   // --cw-mine
  '#f1f5fb': '#232c40',   // --cw-quote
  '#fff4d6': '#3a2f12',   // --cw-tag
  '#fff7e6': '#33280f',   // --cw-warn
  '#dbe9ff': '#1d3157', '#ffe3d6': '#3d2a22', '#dcf5e8': '#183a30',
  '#ece6ff': '#2b2552', '#fde7f1': '#3f1f30', '#e3f4fb': '#15344a',   // --cw-av1..6
};
const CHAT_TEXT: Record<string, string> = {
  '#0e1425': '#e8ecf6',   // --cw-text / --cw-theirs-text
  '#6b7488': '#8f99b0',   // --cw-sub
  '#98a1b3': '#6b7590',   // --cw-muted
  '#4a5468': '#aab3c8',   // --cw-chip-text
  '#1a9e4b': '#25c862',   // --cw-draft
  '#1f80ff': '#3b8cff',   // --cw-accent
  '#8a5a00': '#f3c969',   // --cw-tag-text / --cw-warn-text
  '#e5484d': '#ff6b6f',   // --cw-danger
  '#1557b0': '#9cc3ff', '#9a3d16': '#ffb38a', '#126b45': '#7fe0b8',
  '#5b3fc4': '#c3b5ff', '#a12a62': '#ff9ccb', '#0b6b8f': '#8fd8f7',   // --cw-av1..6-t
  '#0f9f7a': '#4fd1a8', '#c2410c': '#ffa166', '#7c3aed': '#b79cff', '#db2777': '#ff8cc0',
  '#2563eb': '#7fb0ff', '#0e7490': '#5fd3ec', '#4d7c0f': '#a6e05a', '#b91c1c': '#ff8a8a',
  '#a16207': '#f3c969',   // --cw-name-0..8 and the roles
};
const CHAT_BORDER: Record<string, string> = { '#e8edf5': '#232c40', '#ffffff': '#111827', '#1f80ff': '#3b8cff' };
export const CHAT_DARK_TEXT = '#e8ecf6';

// The team and driver screens' Dark mode (Profile tab) uses the tables above
// plus these: their own greys (lib/theme c) and the soft tints and tint
// borders their cards and banners use. Kept apart so the admin still matches
// the web's admin-theme.css exactly.
const STAFF_BG: Record<string, string> = {
  '#f6f6f8': '#0d1117', '#f1f1f4': '#202730', '#eeeef1': '#2b323d',
  '#fdf3e3': 'rgba(210,153,34,0.17)', '#e8f5ee': 'rgba(63,185,80,0.15)',
  '#e7f6ee': 'rgba(63,185,80,0.15)', '#ecfdf3': 'rgba(63,185,80,0.15)',
  '#e0edff': 'rgba(88,166,255,0.15)', '#e8f2ff': 'rgba(88,166,255,0.15)',
  '#eef4ff': 'rgba(88,166,255,0.15)', '#f5f9ff': 'rgba(88,166,255,0.10)',
};
const STAFF_TEXT: Record<string, string> = {
  '#111318': '#e6edf3', '#6b6f78': '#97a2ae', '#9a9ea7': '#6e7681',
  '#c26a00': '#e3b341', '#1f9d55': '#56d364', '#c0392b': '#ff7b72',
  '#92400e': '#e3b341',
};
const STAFF_BORDER: Record<string, string> = {
  '#eeeef1': '#232a34', '#dcdce1': '#3a424d',
  '#6ee7b7': 'rgba(63,185,80,0.45)', '#a7f3d0': 'rgba(63,185,80,0.35)',
  '#bae6fd': 'rgba(88,166,255,0.35)', '#bfdbfe': 'rgba(88,166,255,0.35)', '#cfe1ff': 'rgba(88,166,255,0.35)',
  '#fde68a': 'rgba(210,153,34,0.40)', '#fecaca': 'rgba(248,81,73,0.40)',
};

/** Default text colour (web `body { color: #e6edf3 }`) and placeholder. */
export const DARK_TEXT = '#e6edf3';
export const DARK_PLACEHOLDER = '#5b626d';
export const DARK_GROUND = '#0d1117';

const normCache = new Map<string, string>();
function norm(c: string): string {
  let n = normCache.get(c);
  if (n === undefined) { n = normRaw(c); if (normCache.size < 5000) normCache.set(c, n); }
  return n;
}
function normRaw(c: string): string {
  const s = c.trim().toLowerCase();
  if (s === 'white') return '#ffffff';
  if (/^#[0-9a-f]{3}$/.test(s)) return '#' + s[1] + s[1] + s[2] + s[2] + s[3] + s[3];
  const m = /^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)\s*(?:[,/]\s*([\d.]+)\s*)?\)$/.exec(s);
  if (m && (m[4] === undefined || Number(m[4]) === 1)) {
    return '#' + [m[1], m[2], m[3]].map(n => Number(n).toString(16).padStart(2, '0')).join('');
  }
  return s;
}

type Mode = 'off' | 'dark' | 'staff' | 'chat' | 'light' | 'dim';
/** Dark mode is on here (the dashboard's, or the Chats workspace's). */
export const isDarkMode = (m: Mode) => m === 'dark' || m === 'staff' || m === 'chat';
const map = (table: Record<string, string>, first?: Record<string, string>) => {
  const memo = new Map<string, string>();
  return (c: unknown): unknown => {
    if (typeof c !== 'string') return c;
    let r = memo.get(c);
    if (r === undefined) { const n = norm(c); r = first?.[n] ?? table[n] ?? c; if (memo.size < 5000) memo.set(c, r); }
    return r;
  };
};
// A see-through light tint (the web's bg-blue-50/70, bg-gray-50/50, a white
// card at 90 %) darkens like its solid colour, as the web's admin-theme.css
// does; without this it stayed light under light text (Fleet Map's chosen car).
// Faint white washes (under 40 %) sit on dark photo viewers and stay as they are.
const solidBg = map(BG);
const TINT = /^rgba\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)[\s,/]+([\d.]+)\s*\)$/;
const tintMemo = new Map<string, unknown>();
export const darkBg = (c: unknown): unknown => {
  const r = solidBg(c);
  if (r !== c || typeof c !== 'string') return r;
  let t = tintMemo.get(c);
  if (t === undefined) {
    t = c;
    const m = TINT.exec(c.trim().toLowerCase());
    if (m && Number(m[4]) >= 0.4 && Math.min(+m[1], +m[2], +m[3]) >= 200) {
      const hex = '#' + [m[1], m[2], m[3]].map(n => Number(n).toString(16).padStart(2, '0')).join('');
      const d = solidBg(hex);
      if (d !== hex) t = d;
    }
    if (tintMemo.size < 5000) tintMemo.set(c, t);
  }
  return t;
};
export const darkText = map(TEXT);
export const darkBorder = map(BORDER);
const chatBg = map(BG, CHAT_BG);
const chatText = map(TEXT, CHAT_TEXT);
const chatBorder = map(BORDER, CHAT_BORDER);
const staffSolid = map(BG, STAFF_BG);
const staffBg = (c: unknown): unknown => { const r = staffSolid(c); return r !== c ? r : darkBg(c); };
const staffText = map(TEXT, STAFF_TEXT);
const staffBorder = map(BORDER, STAFF_BORDER);
/** The colour tables for a mode ('dark', 'staff' or 'chat'). */
export const tablesFor = (m: Mode) => m === 'chat'
  ? { bg: chatBg, text: chatText, border: chatBorder, defaultText: CHAT_DARK_TEXT }
  : m === 'staff'
    ? { bg: staffBg, text: staffText, border: staffBorder, defaultText: DARK_TEXT }
    : { bg: darkBg, text: darkText, border: darkBorder, defaultText: DARK_TEXT };

/** brightness(0.9): an opaque colour × 0.9 (web .cal-fullbody). */
function dim90(c: unknown): unknown {
  if (typeof c !== 'string') return c;
  const n = norm(c);
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/.exec(n);
  if (!m) return c;
  const [r, g, b] = [m[1], m[2], m[3]].map(h => Math.round(parseInt(h, 16) * 0.9));
  return `rgb(${r},${g},${b})`;
}

const BORDER_KEYS = ['borderColor', 'borderTopColor', 'borderBottomColor', 'borderLeftColor', 'borderRightColor',
  'borderStartColor', 'borderEndColor', 'borderBlockColor', 'borderBlockStartColor', 'borderBlockEndColor'] as const;

/** The style with its colours swapped for the current mode (the same object
 *  back when nothing changes). `text`: whether `color` is a text colour. */
// Same style in → same result out, so a redraw redoes no colour work (a busy
// screen has thousands of boxes and texts; a budget phone feels every one).
const byStyle = new WeakMap<object, Map<string, any>>();
const outByKey = new Map<string, any>();
export function remapStyle(style: any, mode: Mode, opts: { defaultText?: boolean } = {}): any {
  if (mode === 'off' || mode === 'light' || style == null && !opts.defaultText) return style;
  // A style list (usually written inline, so a new array every redraw) is
  // done piece by piece: the shared StyleSheet pieces then hit the cache
  // below instead of the whole list being flattened again each time. Later
  // pieces still win, exactly as when flattened; a text with no colour of its
  // own gets the default first, so any colour in the list overrides it.
  if (Array.isArray(style)) {
    let changed = false;
    const parts = style.map((p: any) => {
      if (!p) return p;
      const r = remapStyle(p, mode);
      if (r !== p) changed = true;
      return r;
    });
    const res = changed ? parts : style;
    if (!opts.defaultText || !isDarkMode(mode)) return res;
    return [defaultTextStyle(mode), res];
  }
  // Most boxes carry no colour at all (sizes, spacing, layout): nothing to
  // swap, so skip the merge and the cache (inline styles are new objects every
  // redraw and only filled the cache). In 'dim' only the fill ever changes.
  if (style != null && typeof style === 'object' && !hasColour(style, mode)) {
    return opts.defaultText && isDarkMode(mode) ? [defaultTextStyle(mode), style] : style;
  }
  const slot = mode + (opts.defaultText ? '+' : '');
  const keyed = style != null && typeof style === 'object';
  if (keyed) { const hit = byStyle.get(style)?.get(slot); if (hit !== undefined) return hit; }
  const res = remapStyleRaw(style, mode, opts);
  if (keyed) { let m = byStyle.get(style); if (!m) { m = new Map(); byStyle.set(style, m); } m.set(slot, res); }
  return res;
}
const COLOUR_KEYS = new Set<string>(['backgroundColor', 'color', 'textDecorationColor', ...BORDER_KEYS]);
function hasColour(o: any, mode: Mode): boolean {
  if (mode === 'dim') return o.backgroundColor != null;
  for (const k in o) if (o[k] != null && COLOUR_KEYS.has(k)) return true;
  return false;
}
const defaultTextStyles = new Map<Mode, { color: string }>();
function defaultTextStyle(mode: Mode) {
  let st = defaultTextStyles.get(mode);
  if (!st) { st = { color: tablesFor(mode).defaultText }; defaultTextStyles.set(mode, st); }
  return st;
}
function remapStyleRaw(style: any, mode: Mode, opts: { defaultText?: boolean }): any {
  const flat: any = StyleSheet.flatten(style) ?? {};
  const out: any = {};
  let changed = false;
  const set = (k: string, v: unknown) => { if (v !== flat[k]) { out[k] = v; changed = true; } };
  if (mode === 'dim') {
    if (flat.backgroundColor != null) set('backgroundColor', dim90(flat.backgroundColor));
  } else {
    const t = tablesFor(mode);
    if (flat.backgroundColor != null) set('backgroundColor', t.bg(flat.backgroundColor));
    if (flat.color != null) set('color', t.text(flat.color));
    else if (opts.defaultText) set('color', t.defaultText);
    if (flat.textDecorationColor != null) set('textDecorationColor', t.text(flat.textDecorationColor));
    for (const k of BORDER_KEYS) if (flat[k] != null) set(k, t.border(flat[k]));
  }
  if (!changed) return style;
  // One shared object per colour change, so equal styles stay equal.
  const key = JSON.stringify(out);
  let o = outByKey.get(key);
  if (!o) { o = out; if (outByKey.size < 5000) outByKey.set(key, o); }
  return [style, o];
}

// ─── State ──────────────────────────────────────────────────────────────────
// Each part that sets its own mode (KeepLight, HoldTheme, DarkChat) gets a
// channel (context) of its own, which the parts inside it read, and the whole
// admin's dark / light switch reaches only the parts that read the top one.
// With one shared channel React still redrew every part inside a part that
// kept its colours (the calendar's kept weeks, every booking card's insides)
// on each switch, even though nothing there changed.
type Ctx = { dark: boolean; setDark: (v: boolean) => void };
const ThemeCtx = createContext<Ctx>({ dark: false, setDark: () => {} });
/** 'off' outside the admin / dark off; 'light' inside <KeepLight>; 'chat' in Chats. */
const RootMode = createContext<Mode>('off');
const RootDark = createContext(false);
/** Which channel the parts here read. */
const ModeSrc = createContext<React.Context<Mode>>(RootMode);
const DarkSrc = createContext<React.Context<boolean>>(RootDark);
function useOwnChannel<T>(): React.Context<T> {
  const [c] = useState(() => createContext<T>(undefined as unknown as T));
  return c;
}

/** Where an account's choice lives on the server, so it follows the account
 *  to every phone and browser (staff: staff-prefs; admin: auth user_metadata). */
export interface ThemeRemote {
  load: () => Promise<boolean | null>;
  save: (dark: boolean) => Promise<unknown>;
}

export function AdminThemeProvider({ children, storageKey = THEME_KEY, on = true, darkMode = 'dark', account, remote }: {
  children: ReactNode; storageKey?: string; on?: boolean; darkMode?: Mode;
  /** Who is signed in: the choice is kept per account, in lib/prefs (which
   *  log out leaves alone — lib/cache, where it used to live, is emptied on
   *  log out, so every sign-in came back light). */
  account?: string | null;
  /** The account's choice on the server. The phone's copy draws at once; the
   *  server's answer then wins (a change made on another device), unless the
   *  switch was touched here meanwhile. A new object (fresh token) loads again. */
  remote?: ThemeRemote | null;
}) {
  const key = account ? `${storageKey}.${account}` : storageKey;
  const read = (k: string) => (readPref<string>(k) ?? readCache<string>(storageKey)) === 'dark';
  const [st, setSt] = useState(() => ({ key, saved: read(key) }));
  // Another account signed in on this phone: load that account's choice.
  if (st.key !== key) setSt({ key, saved: read(key) });
  const saved = st.key === key ? st.saved : read(key);
  const touched = useRef<string | null>(null);
  const remoteRef = useRef(remote);
  remoteRef.current = remote;
  useEffect(() => {
    if (!remote || !account) return;
    let live = true;
    remote.load().then((v) => {
      if (!live || typeof v !== 'boolean' || touched.current === key) return;
      setSt({ key, saved: v });
      writePref(key, v ? 'dark' : 'light');
    }).catch(() => { /* offline: the phone's copy stands */ });
    return () => { live = false; };
  }, [remote, account, key]);
  const setDarkState = useCallback((v: boolean) => {
    touched.current = key;
    setSt({ key, saved: v });
    writePref(key, v ? 'dark' : 'light');
    remoteRef.current?.save(v).catch(() => { /* saved on this phone; the next switch tries again */ });
  }, [key]);
  // `on` false (signed out): drawn light, the saved choice kept for later.
  const dark = saved && on;
  const value = useMemo(() => ({ dark, setDark: setDarkState }), [dark, setDarkState]);
  return (
    <ThemeCtx.Provider value={value}>
      <RootDark.Provider value={dark}>
        <RootMode.Provider value={dark ? darkMode : 'off'}>{children}</RootMode.Provider>
      </RootDark.Provider>
    </ThemeCtx.Provider>
  );
}

/** Team and driver screens' own Dark mode (Profile tab switch), kept per
 *  phone apart from the admin's. Light while nobody is signed in. */
export function StaffThemeProvider({ children, on, account, remote }: { children: ReactNode; on: boolean; account?: string | null; remote?: ThemeRemote | null }) {
  return <AdminThemeProvider storageKey="giokx-staff-theme" on={on} darkMode="staff" account={account} remote={remote}>{children}</AdminThemeProvider>;
}

/** Web `dark` / `setDark` in SidebarLayout. */
export const useAdminTheme = () => useContext(ThemeCtx);
export const useAdminDark = () => useContext(useContext(DarkSrc));
export const useThemeMode = () => useContext(useContext(ModeSrc));

/** Parts inside read `mode` through a channel of their own. */
function OwnMode({ mode, children }: { mode: Mode; children: ReactNode }) {
  const C = useOwnChannel<Mode>();
  return <ModeSrc.Provider value={C}><C.Provider value={mode}>{children}</C.Provider></ModeSrc.Provider>;
}

/** A part that keeps its light colours in dark mode: invoices (web
 *  .doc-sheet). With `dim` (the calendar cards, web .cal-fullbody,
 *  brightness 0.9) the part is drawn exactly as in light mode and a
 *  <DimVeil/> inside it darkens it, so a dark / light switch changes only the
 *  veil, not every box and text in every card.
 *  The same shape in both modes: a wrapper that came and went made React
 *  throw away and rebuild everything inside on each switch. */
export function KeepLight({ children, dim }: { children: ReactNode; dim?: boolean }) {
  const mode = useThemeMode();
  const inner: Mode = dim || mode === 'off' ? 'off' : 'light';
  return <OwnMode mode={inner}>{children}</OwnMode>;
}

/** The 10% darkening of a <KeepLight dim> part in dark mode (web filter:
 *  brightness(0.9) is the same as black at 10% over it). Put it last inside
 *  the part's box; it reaches over the box's border too. */
export function DimVeil({ radius = 0 }: { radius?: number }) {
  if (!useAdminDark()) return null;
  return <View pointerEvents="none" style={{ position: 'absolute', top: -2, left: -2, right: -2, bottom: -2, zIndex: 50, borderRadius: radius, backgroundColor: 'rgba(0,0,0,0.1)' }} />;
}

/** A part that is built but out of sight (the calendar's other weeks, the
 *  calendar or Fleet Map while another page is open) takes a dark / light
 *  switch `lag` ms later, as a background update that gives way to taps and
 *  swipes. The switch itself then redraws only what is on screen.
 *  lag 0: follows at once (the part is on screen). `queue`: run the update
 *  through the caller's own queue (the calendar's, which waits for fingers).
 *  `soon`: an ordinary update rather than a background one (which can wait
 *  far longer than `lag` when the phone is busy): for a part on screen. */
export function HoldTheme({ lag, queue, soon, children }: { lag: number; queue?: (fn: () => void) => () => void; soon?: boolean; children: ReactNode }) {
  'use no memo';
  const mode = useThemeMode();
  const dark = useAdminDark();
  const [shown, setShown] = useState({ mode, dark });
  const stale = shown.mode !== mode || shown.dark !== dark;
  useEffect(() => {
    if (!stale) return;
    if (!lag) { setShown({ mode, dark }); return; }
    const go = soon ? () => setShown({ mode, dark }) : () => startTransition(() => setShown({ mode, dark }));
    let stop = () => {};
    const id = setTimeout(() => { if (queue) stop = queue(go); else go(); }, lag);
    return () => { clearTimeout(id); stop(); };
  }, [stale, lag, mode, dark, queue, soon]);
  const v = lag ? shown : { mode, dark };
  const M = useOwnChannel<Mode>();
  const D = useOwnChannel<boolean>();
  return (
    <ModeSrc.Provider value={M}><DarkSrc.Provider value={D}>
      <M.Provider value={v.mode}><D.Provider value={v.dark}>{children}</D.Provider></M.Provider>
    </DarkSrc.Provider></ModeSrc.Provider>
  );
}

/** The Chats workspace (web ChatWorkspace theme={dark ? 'dark' : 'light'}):
 *  its own dark palette while the dashboard is dark. */
export function DarkChat({ children }: { children: ReactNode }) {
  const mode = useThemeMode();
  return <OwnMode mode={mode === 'dark' || mode === 'staff' ? 'chat' : mode}>{children}</OwnMode>;
}

/** Inside a <Text>: a nested Text without its own colour inherits the outer
 *  one, so only the outermost gets the default text colour. */
export const InTextCtx = createContext(false);
