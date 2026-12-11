// @mentions in group chats (team groups and booking chats), 2026-11-23.
//
// A mention is plain text in the message — "@Siti Aminah" — so it reads the
// same everywhere, including old app versions and notification previews.
// Who was mentioned travels beside the message as ids ('staff:<id>',
// 'office', 'customer'), worked out at send time from the people that chat
// offers; the server checks them again and only uses them to choose who gets
// a "mentioned you" notification. Nothing about a mention is stored.

export interface Mentionable {
  /** 'staff:<team member id>' | 'office' | 'customer' */
  id: string
  /** What follows the @ — the name as the chat shows it. */
  name: string
  /** A small second line in the picker ("Driver", "Customer"). */
  sub?: string
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** The "@…" being typed right before the caret, if any: where its @ is and
 *  the words after it. The @ must start the box or follow a space, so an
 *  email address never opens the picker. Up to three words, because names
 *  have spaces in them. */
export function mentionQuery(text: string, caret: number): { start: number; query: string } | null {
  const before = text.slice(0, Math.max(0, caret))
  const m = /(^|\s)@([^\s@][^@\n]{0,40}|)$/.exec(before)
  if (!m) return null
  const query = m[2]
  if (query.split(' ').length > 3) return null
  return { start: before.length - query.length - 1, query }
}

/** The people whose name (or any word of it) starts with what was typed. */
export function matchMentionables(list: Mentionable[], query: string): Mentionable[] {
  const q = query.trim().toLowerCase()
  if (!q) return list
  return list.filter(p => {
    const n = p.name.toLowerCase()
    return n.startsWith(q) || n.split(/\s+/).some(w => w.startsWith(q))
  })
}

/** The same name however its emoji were typed: a phone keyboard may add or
 *  drop the invisible "show as emoji" mark (U+FE0F) after a symbol, so
 *  "3️⃣JYY3330" and "3⃣JYY3330" are one name. */
const bare = (s: string) => s.replace(/\uFE0F/g, '').trim().toLowerCase()
const namePattern = (n: string) => Array.from(n.replace(/\uFE0F/g, '')).map(escapeRe).join('\\uFE0F?') + '\\uFE0F?'

/** A pattern matching "@Name" for any of these names, longest first so
 *  "@Ali Bakar" wins over "@Ali". Not followed by a letter or digit, so
 *  "@Alice" is not a mention of Ali. */
export function mentionPattern(names: string[]): RegExp | null {
  const uniq = [...new Set(names.map(n => n.trim()).filter(Boolean))].sort((a, b) => b.length - a.length)
  if (!uniq.length) return null
  const alt = uniq.map(namePattern).join('|')
  // Hermes builds without Unicode property escapes fall back to a plain
  // "not a letter or digit" check (Latin + everything above U+00BF).
  try { return new RegExp(`@(${alt})(?![\\p{L}\\p{N}])`, 'giu') }
  catch { return new RegExp(`@(${alt})(?![A-Za-z0-9\\u00C0-\\uFFFF])`, 'gi') }
}

const firstWord = (n: string) => n.trim().split(/\s+/)[0] ?? ''

/** Each person once more under their first name ("@Devi" for Devi Nair),
 *  when nobody else in the chat — `me` included — shares that first word
 *  or is called just that. A name typed by hand instead of picked from the
 *  list still counts. The extra entries keep the person's id. */
export function withFirstNames(list: Mentionable[], me: string[] = []): Mentionable[] {
  const all = [...list.map(p => p.name), ...me]
  const count = new Map<string, number>()
  for (const n of all) { const w = bare(firstWord(n)); count.set(w, (count.get(w) ?? 0) + 1) }
  const full = new Set(all.map(bare))
  const out = [...list]
  for (const p of list) {
    const w = firstWord(p.name)
    if (p.id === 'everyone' || w.length < 2 || bare(w) === bare(p.name)) continue
    if (count.get(bare(w)) === 1 && !full.has(bare(w))) out.push({ ...p, name: w })
  }
  return out
}

/** My own first name, on the same terms as withFirstNames. */
export function myFirstNames(list: Mentionable[], me: string[]): string[] {
  const others = new Set([...list.map(p => bare(firstWord(p.name))), ...list.map(p => bare(p.name))])
  return me.map(firstWord).filter(w => w.length >= 2 && !others.has(bare(w)) && !me.some(n => bare(n) === bare(w)))
}

/** The ids of everyone this text mentions. */
export function mentionsIn(text: string, list: Mentionable[] | undefined): string[] {
  if (!list?.length || !text.includes('@')) return []
  // One pass with every name, longest first, so "@Ali Bakar" is Ali Bakar
  // only — not also a mention of an "Ali".
  const re = mentionPattern(list.map(p => p.name))
  if (!re) return []
  const out: string[] = []
  for (const m of text.matchAll(re)) {
    const said = bare(m[1])
    for (const p of list) if (bare(p.name) === said && !out.includes(p.id)) out.push(p.id)
  }
  return out
}
