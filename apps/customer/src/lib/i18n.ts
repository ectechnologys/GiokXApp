// EN | 中文 for the app — the web portal's custI18n with the same dictionaries
// (src/i18n/zh-*.ts are copied unchanged from the web), so every screen reads
// exactly like its web page in both languages.
import * as SecureStore from 'expo-secure-store';
import { useMemo, useSyncExternalStore } from 'react';

import { tenant } from '@/config/tenant';
import { callFunction } from '@/lib/api';
import { ZH_ACCOUNT } from '@/i18n/zh-account';
import { ZH_APP } from '@/i18n/zh-app';
import { ZH_BOOKING } from '@/i18n/zh-booking';
import { ZH_COMMON } from '@/i18n/zh-common';
import { ZH_LOGIN } from '@/i18n/zh-login';
import { ZH_POLICY } from '@/i18n/zh-policy';
import { ZH_SITE } from '@/i18n/zh-site';

export type Lang = 'en' | 'zh';
// The web's wording wins where both have a line.
const ALL: Record<string, string> = { ...ZH_APP, ...ZH_SITE, ...ZH_LOGIN, ...ZH_BOOKING, ...ZH_ACCOUNT, ...ZH_COMMON };

const KEY = `lang_${tenant.slug}`;
let chosen: Lang = 'en';
let allowed = false; // until the company says 中文 is on (no flash of the switch)
let current: Lang = 'en';
let known = false; // the company's answer has come in
const subs = new Set<() => void>();
const emit = () => subs.forEach(f => f());
const subscribe = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };

// The saved choice applies from launch: 中文 was only choosable while the
// company offered it. The company's setting is checked at startup too
// (loadLangConfig) and switches back to EN if 中文 has been turned off since.
SecureStore.getItemAsync(KEY).then(v => {
  if (v !== 'en' && v !== 'zh') return;
  chosen = v;
  if (v === 'zh' && !known) allowed = true;
  current = allowed ? v : 'en';
  emit();
}).catch(() => {});

let asked = false;
/** Whether the company offers 中文 (Settings → General), from the public booking config. */
export function loadLangConfig() {
  if (asked) return;
  asked = true;
  callFunction<{ chineseEnabled?: boolean }>('public-booking-config', {})
    .then(cfg => {
      if (typeof cfg?.chineseEnabled !== 'boolean') return;
      known = true;
      allowed = cfg.chineseEnabled;
      current = allowed ? chosen : 'en';
      emit();
    })
    .catch(() => { asked = false; });
}
loadLangConfig();

export const getLang = () => current;
export function setLang(l: Lang) {
  if (l === current || !allowed) return;
  chosen = l;
  current = l;
  SecureStore.setItemAsync(KEY, l).catch(() => {});
  emit();
}

/** Translate English UI text (the web's keys), filling {placeholders}. */
export function t(en: string, vars?: Record<string, string | number>): string {
  return tIn(current, en, vars);
}

function tIn(lang: Lang, en: string, vars?: Record<string, string | number>): string {
  const raw = lang === 'zh' ? (ALL[en] ?? en) : en;
  return vars ? raw.replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? `{${k}}`)) : raw;
}

// ── Company-typed text: service / add-on names, descriptions, policies ──────
// A Chinese version the company typed (name_zh, title_zh…) always wins. Without
// one: "2 Maid 3 Hour"-style names are read as crew + hours, other text is
// looked up line by line in the lists (zh-policy for the policies), and anything
// unknown stays as typed, so nothing goes blank or half-guessed.

/** English name → the company's Chinese name, from rows loaded with name_zh. */
const zhNames: Record<string, string> = {};
/** Bumped when the map changes, so screens already showing a name redraw. */
let namesVer = 0;
export function rememberZh(rows: { name?: string | null; name_zh?: string | null }[]) {
  let changed = false;
  for (const r of rows) {
    if (!r?.name) continue;
    const zh = r.name_zh?.trim();
    if (zh && zhNames[r.name] !== zh) { zhNames[r.name] = zh; changed = true; }
    else if (!zh && r.name in zhNames) { delete zhNames[r.name]; changed = true; }
  }
  if (changed) { namesVer++; emit(); }
}

const CREW_HOURS = /^\s*(\d+)\s*(?:maids?|cleaners?|pax|persons?|people)\s*[x×·,-]?\s*(\d+(?:\.\d+)?)\s*(?:hours?|hrs?|h)\s*$/i;

type PolicyText = { title?: string; body?: string; title_zh?: string; body_zh?: string };

function nameIn(lang: Lang, en: string | null | undefined, zh?: string | null): string {
  const s = en ?? '';
  if (lang !== 'zh' || !s) return s;
  const typed = zh?.trim() || zhNames[s];
  if (typed) return typed;
  const m = s.match(CREW_HOURS);
  if (m) return `${m[1]} 位清洁员 · ${m[2]} 小时`;
  return ALL[s.trim()] ?? s;
}

const norm = (s: string) => s.replace(/\s+/g, ' ').trim();
const POLICY: Record<string, string> = Object.fromEntries(Object.entries(ZH_POLICY).map(([k, v]) => [norm(k), v]));
const lookup = (s: string) => POLICY[norm(s)] ?? ALL[s.trim()];
/** One line: keep its bullet or number, translate the words (also when the
 *  whole line is wrapped in quotes). Unknown lines stay as typed. */
function lineZh(line: string): string {
  const m = line.match(/^(\s*(?:[•\-*]\s*|\d+\.\s+)?)(.*)$/);
  const rest = (m?.[2] ?? '').trim();
  if (!rest) return line;
  const zh = lookup(rest) ?? (/^["“].*["”]$/.test(rest) ? lookup(rest.slice(1, -1)) : undefined);
  return zh ? `${m![1]}${zh}` : line;
}
/** Longer company text (descriptions, policy bodies), line by line. */
const textZh = (en: string) => en.split('\n').map(lineZh).join('\n');

function descIn(lang: Lang, en: string | null | undefined, zh?: string | null): string | null {
  if (lang === 'zh' && zh?.trim()) return zh.trim();
  if (!en?.trim()) return null;
  return lang === 'zh' ? textZh(en) : en;
}

function policyIn(lang: Lang, p: PolicyText) {
  const title = (p.title ?? '').trim();
  const body = p.body ?? '';
  if (lang !== 'zh') return { title, body };
  return { title: p.title_zh?.trim() || lineZh(title), body: p.body_zh?.trim() || textZh(body) };
}

/** A service / add-on name in the current language (outside components). */
export const nameOf = (en: string | null | undefined, zh?: string | null) => nameIn(current, en, zh);

/** Re-render on a language change; returns t plus the switch. */
export function useT() {
  const lang = useSyncExternalStore(subscribe, () => current);
  const ok = useSyncExternalStore(subscribe, () => allowed);
  // A new t per language: the React Compiler caches t('fixed text') calls
  // while t stays the same function, so a component that doesn't read lang
  // itself would keep its old wording after switching EN / 中文.
  // (It must use lang itself, or the compiler drops the dependency.)
  const tl = useMemo(() => (en: string, vars?: Record<string, string | number>) => tIn(lang, en, vars), [lang]);
  // Same for company-typed text: service / add-on names, descriptions, policies.
  const ver = useSyncExternalStore(subscribe, () => namesVer);
  const co = useMemo(() => (void ver, {
    name: (en: string | null | undefined, zh?: string | null) => nameIn(lang, en, zh),
    desc: (en: string | null | undefined, zh?: string | null) => descIn(lang, en, zh),
    policy: (p: PolicyText) => policyIn(lang, p),
  }), [lang, ver]);
  return { t: tl, lang, setLang, allowed: ok, ...co };
}

/** "Mon, Oct 05, 2026" / "2026年10月5日 周一" (web fmtBookingDate). */
export function fmtBookingDate(iso: string): string {
  const d = new Date(`${iso.slice(0, 10)}T00:00:00`);
  if (isNaN(d.getTime())) return iso;
  if (current === 'zh') return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日 ${'周日 周一 周二 周三 周四 周五 周六'.split(' ')[d.getDay()]}`;
  // Web: "Sun, 29 Nov 2026" (day before month, as a Malaysian browser shows it).
  const M = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ');
  return `${'Sun Mon Tue Wed Thu Fri Sat'.split(' ')[d.getDay()]}, ${String(d.getDate()).padStart(2, '0')} ${M[d.getMonth()]} ${d.getFullYear()}`;
}

/** "Nov 27, 2026" / "2026年11月27日". */
export function fmtShortDate(iso: string): string {
  const d = new Date(iso.length <= 10 ? `${iso}T00:00:00` : iso);
  if (isNaN(d.getTime())) return iso;
  if (current === 'zh') return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`;
  return d.toLocaleDateString('en-US', { day: '2-digit', month: 'short', year: 'numeric' });
}

/** "November 2026" / "2026年11月". */
export function fmtMonth(y: number, m0: number): string {
  if (current === 'zh') return `${y}年${m0 + 1}月`;
  return new Date(y, m0, 1).toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
}

/** "9:00 AM" / "上午9点" / "09:00" (web fmtBookingTime). */
export function fmtBookingTime(time: string | null | undefined, format: '12h' | '24h' = '12h'): string {
  if (!time) return '—';
  const [h, m] = time.split(':').map(Number);
  if (format === '24h') return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  if (current === 'zh') {
    const part = h < 12 ? '上午' : h === 12 ? '中午' : h < 18 ? '下午' : '晚上';
    const hh = h % 12 || 12;
    return m ? `${part}${hh}:${String(m).padStart(2, '0')}` : `${part}${hh}点`;
  }
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}`;
}
