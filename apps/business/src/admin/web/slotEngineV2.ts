// Ported verbatim from the website's lib/slot-engine-v2.ts.
// Slot engine v2 — cleaner days worked out from the service list, not a table.
//
// DEMO STAGE: nothing imports this yet. It runs in the sandbox demo beside the
// live engine (src/lib/slot-engine.ts) until the owner signs it off.
//
// The live engine knows a crew's day only through a hand-written list of
// arrangements (Arr1..Arr18). v2 has no list. A crew's day is valid when
// every job sits inside that service's working window and each job starts at
// least BUFFER hours after the previous one ends. That rule produces every
// arrangement there is (dayPatterns), for any service list a tenant sets up.
//
// Crews. A 1-maid job is done by one cleaner; a 2-maid job by a PAIR that
// stays together all day. A cleaner works solo or in one pair for the whole
// day, never both (the live engine's rule too). Idle cleaners are
// interchangeable, so a new pair is any two of them.
//
// Hours. Each pax has its own window: 1-maid 9am–6pm, 2-maid 9am–9pm (the
// 7pm 2-hour job ends at 9pm).
//
// The day rule (Rules.noLoss, on by default): a crew takes a job only if its
// day can still end up FULL, every hour of its window either a job or the
// buffer between two jobs. For 1-maid this yields exactly the 9 one-maid rows
// of the live Arr table; for 2-maid, those 9 days plus the 7pm job after the
// 6pm buffer (live Arr6/7/8 are three of them). v2 derives them (fullDays),
// so a new service time brings its own full days with it. With noLoss off,
// any day that fits is allowed.
//
// Crew limits (Rules.crewLimit, optional): the most solo cleaners that may
// work 1-maid jobs in a day, and the most pairs that may work 2-maid jobs.
// A crew already working keeps taking jobs; only a NEW crew past the limit is
// refused. Keeps the day from being spread over more crews than the owner
// wants to run, whatever the time caps would allow. Unset = no limit.
//
// One timetable per day (Rules.dayLock; inferDayLock reads it off the caps).
// While every 1-maid 2 h and 3 h time is capped at 1 there is only one of each
// short job a day, so the owner runs them as ONE cleaner's timetable: the
// no-lost-hour days that contain a 2 h or 3 h job (from the 14 Chiam's times,
// seven "lines", e.g. 2h@9 → 3h@12 → 2h@4pm). Every 1-maid job on a time in
// those lines must then fit one line, all on one cleaner; the first booking
// picks the lines that hold it and every time outside them greys out. 4 h and
// 9 h jobs are outside the lock. Raise any 2 h / 3 h cap and the lock is off:
// each cleaner follows her own day.
//
// Finishing (2026-11-11). Under the no-lost-hours rule a booking is taken
// only if EVERY crew working that day can still finish a full day using the
// times that still have places left under their caps, all crews at once, so
// two crews never count on the same last place. A pair on 5h@9am needs the
// 3h@3pm: once short lines have used it up, 5h@9am greys out ("its 3h@3pm is
// fully booked"); and once 5h@9am is booked first, that 3h@3pm is held for
// the pair, and a short line that would need it greys out instead.
//
// Hours. A pair's full day is 9am–6pm (Hours.core); the 7pm job is an
// optional extra after it, limited only by its own cap.
//
// Three questions, three functions:
//   checkSlot   — may a customer book it now?   yes only if a crew can really
//                 take it on top of today's jobs (exact)
//   chooseCrew  — who should take it?           the crew that keeps the most
//                 of the rest of the day sellable
//   planDay     — where do unassigned jobs go?  exact search; jobs that already
//                 have a crew are never moved

export type Pax = 1 | 2
export interface Hours {
  open: number
  close: number
  buffer: number
  /** End of the full day. Jobs starting at or after it (the 7pm job) are
   *  optional extras: a day is full without them. Defaults to close. */
  core?: number
}
export const DEFAULT_HOURS: Record<Pax, Hours> = {
  1: { open: 9, close: 18, buffer: 1 },
  2: { open: 9, close: 21, buffer: 1, core: 18 },
}
const coreEnd = (h: Hours) => h.core ?? h.close

/** A service time: p cleaners, d hours, starting at hour t. */
export interface Slot { p: Pax; d: number; t: number }
/** A booked job. maidIds set (p of them) = assigned, never moved. */
export interface Booking extends Slot { id: string; maidIds?: string[] | null }
/** max_bookings for (p, d, t). */
export type GetCap = (p: Pax, d: number, t: number) => number

export const slotKey = (s: Slot) => `${s.p}M${s.d}@${s.t}`
export const sameSlot = (a: Slot, b: Slot) => a.p === b.p && a.d === b.d && a.t === b.t

/** Can one crew NOT do both? Overlap counting the buffer after each. */
export function clash(a: { d: number; t: number }, b: { d: number; t: number }, buffer: number): boolean {
  return a.t < b.t + b.d + buffer && b.t < a.t + a.d + buffer
}
export function inHours(s: { d: number; t: number }, h: Hours): boolean {
  return s.t >= h.open && s.t + s.d <= h.close
}
export function fitsDay(day: Array<{ d: number; t: number }>, s: { d: number; t: number }, h: Hours): boolean {
  return inHours(s, h) && day.every(j => !clash(j, s, h.buffer))
}

/** What the engine plays by. */
export interface Rules {
  hours: Record<Pax, Hours>
  catalogue: Slot[]
  /** Only days that can still end with no idle hour (see header). */
  noLoss: boolean
  /** Most crews of each kind in a day: solo cleaners for 1, pairs for 2. */
  crewLimit: Partial<Record<Pax, number>>
  /** One 1-maid timetable for the whole day (see header). */
  dayLock: boolean
}
export function makeRules(catalogue: Slot[], opts: Partial<Omit<Rules, 'catalogue'>> = {}): Rules {
  return {
    hours: opts.hours ?? DEFAULT_HOURS, catalogue, noLoss: opts.noLoss ?? true,
    crewLimit: opts.crewLimit ?? {}, dayLock: opts.dayLock ?? false,
  }
}

/** The caps-inferred rule: lock the day while every 1-maid 2 h / 3 h time is capped at 1. */
export function inferDayLock(catalogue: Slot[], getCap: GetCap): boolean {
  const short = catalogue.filter(s => s.p === 1 && (s.d === 2 || s.d === 3))
  return short.length > 0 && short.every(s => getCap(1, s.d, s.t) <= 1)
}

/** How many more crews of p may start today (Infinity when unlimited). */
function roomFor(st: State, p: Pax, r: Rules): number {
  const limit = r.crewLimit[p]
  if (limit === undefined || limit === null || !Number.isFinite(limit)) return Infinity
  const keys = new Set<string>()
  for (const k of st.crew.values()) if (k !== BAD && k.split('+').length === p) keys.add(k)
  return Math.max(0, limit - keys.size)
}

/** Hours of the full day that are neither a job nor the buffer after one. */
export function lossHours(day: Array<{ d: number; t: number }>, h: Hours): number {
  const end = coreEnd(h)
  let n = 0
  for (let hr = h.open; hr < end; hr++) {
    if (!day.some(j => hr >= j.t && hr < Math.min(end, j.t + j.d + h.buffer))) n++
  }
  return n
}

// ─── Day patterns (the generated "arrangements") ────────────────────────────
/**
 * Every full day one crew can work from these service times (one pax): sets
 * of jobs that fit together, to which no further time can be added.
 */
export function dayPatterns(catalogue: Slot[], h: Hours): Slot[][] {
  const slots = catalogue.filter(s => inHours(s, h)).slice().sort((a, b) => a.t - b.t || a.d - b.d)
  const out: Slot[][] = []
  const walk = (day: Slot[], from: number) => {
    let extended = false
    for (let i = from; i < slots.length; i++) {
      if (!fitsDay(day, slots[i], h)) continue
      extended = true
      walk([...day, slots[i]], i + 1)
    }
    if (!extended && day.length && slots.every(s => day.some(j => sameSlot(j, s)) || !fitsDay(day, s, h))) out.push(day)
  }
  walk([], 0)
  return out
}

const fullCache = new WeakMap<Rules, Map<Pax, Slot[][]>>()
/** The days a crew of p may end up with under these rules. */
export function fullDays(r: Rules, p: Pax): Slot[][] {
  let m = fullCache.get(r)
  if (!m) { m = new Map(); fullCache.set(r, m) }
  let f = m.get(p)
  if (!f) {
    const all = dayPatterns(r.catalogue.filter(s => s.p === p), r.hours[p])
    f = r.noLoss ? all.filter(d => lossHours(d, r.hours[p]) === 0) : all
    m.set(p, f)
  }
  return f
}

/** May a crew whose day is `day` also take s, under the rules? */
export function canTake(day: Slot[], s: Slot, r: Rules): boolean {
  if (!fitsDay(day, s, r.hours[s.p])) return false
  if (!r.noLoss) return true
  return fullDays(r, s.p).some(d =>
    d.some(x => sameSlot(x, s)) && day.every(j => d.some(x => sameSlot(x, j))))
}

// ─── One timetable per day ──────────────────────────────────────────────────
const lineCache = new WeakMap<Rules, Slot[][]>()
/**
 * The timetables the lock chooses between: the no-lost-hour 1-maid days that
 * hold a 2 h or 3 h job. Always the no-loss days, whatever the day rule: the
 * lock exists to run one full, gap-free timetable.
 */
export function lockLines(r: Rules): Slot[][] {
  let l = lineCache.get(r)
  if (!l) {
    const strict = r.noLoss ? r : { ...r, noLoss: true, crewLimit: {} }
    l = fullDays(strict as Rules, 1).filter(d => d.some(s => s.d === 2 || s.d === 3))
    lineCache.set(r, l)
  }
  return l
}
/** Is this a time the lock governs? */
export function inLock(s: Slot, r: Rules): boolean {
  return r.dayLock && s.p === 1 && lockLines(r).some(d => d.some(x => sameSlot(x, s)))
}
/** The lines still possible given these bookings (all lines when none are locked yet). */
export function linesLeft(bookings: Slot[], r: Rules): Slot[][] {
  const held = bookings.filter(b => inLock(b, r))
  return lockLines(r).filter(d => held.every(j => d.some(x => sameSlot(x, j))))
}

// ─── Roster state ───────────────────────────────────────────────────────────
// Per cleaner: her jobs, and the crew she is in today ('A' solo, 'A+B' pair,
// '!' when the assignments on file put her in two crews or mix solo and pair
// work — she is then left alone, never given more).
const BAD = '!'
interface State { maids: string[]; jobs: Map<string, Booking[]>; crew: Map<string, string> }

const keyOf = (ids: string[]) => [...ids].sort().join('+')

function emptyState(maids: string[]): State {
  return { maids, jobs: new Map(maids.map(m => [m, []])), crew: new Map() }
}
function place(st: State, b: Booking, ids: string[]) {
  const k = keyOf(ids)
  for (const m of ids) {
    st.jobs.get(m)!.push(b)
    const was = st.crew.get(m)
    st.crew.set(m, was === undefined || was === k ? k : BAD)
  }
}

/** A crew able to take a job: who, and whether it would be a brand-new crew. */
export interface Option { maidIds: string[]; fresh: boolean }

/** Every crew that could take s right now. Idle cleaners are interchangeable,
 *  and so are working crews with exactly the same day, so `distinct` offers
 *  one of each kind only: the same answers for a search, far fewer branches. */
function options(st: State, s: Slot, r: Rules, distinct: boolean): Option[] {
  // One timetable per day: the locked jobs plus this one must fit one line,
  // and they all go to the cleaner already running it.
  let onlyCrews: Set<string> | null = null
  if (inLock(s, r)) {
    const held: Booking[] = []
    const holders = new Set<string>()
    for (const m of st.maids) for (const j of st.jobs.get(m)!) {
      if (j.p === 1 && inLock(j, r) && !held.includes(j)) { held.push(j); holders.add(st.crew.get(m)!) }
    }
    if (!lockLines(r).some(d => [...held, s].every(j => d.some(x => sameSlot(x, j))))) return []
    if (held.length) onlyCrews = holders
  }
  const out: Option[] = []
  const idle = st.maids.filter(m => !st.crew.has(m))
  const fresh = canTake([], s, r)
  const seen = new Set<string>()
  const sameDay = new Set<string>()
  for (const m of st.maids) {
    const k = st.crew.get(m)
    if (k === undefined || k === BAD || seen.has(k)) continue
    seen.add(k)
    const ids = k.split('+')
    if (ids.length !== s.p || !ids.every(x => st.crew.get(x) === k)) continue
    if (onlyCrews && !onlyCrews.has(k)) continue
    // Jobs of a crew are the first member's (a pair's are identical by construction).
    const day = st.jobs.get(ids[0])!
    if (distinct) {
      const sig = day.map(j => j.t * 100 + j.d).sort((a, b) => a - b).join(',')
      if (sameDay.has(sig)) continue
      sameDay.add(sig)
    }
    if (canTake(day, s, r)) out.push({ maidIds: ids, fresh: false })
  }
  // A new crew only while the day is under its limit for this kind.
  const room = roomFor(st, s.p, r)
  if (fresh && room > 0 && !onlyCrews) {
    if (s.p === 1) {
      for (const m of distinct ? idle.slice(0, 1) : idle.slice(0, room)) out.push({ maidIds: [m], fresh: true })
    } else if (idle.length >= 2) {
      out.push({ maidIds: [idle[0], idle[1]], fresh: true })   // any two idle cleaners are as good
    }
  }
  return out
}

/** Exact search: seat every item on a crew. Budget out = "does not fit". */
function seat(st: State, items: Booking[], r: Rules, budget = { n: 60000 }): Map<string, string[]> | null {
  const order = items.slice().sort((a, b) => a.t - b.t || b.p - a.p || b.d - a.d)
  const out = new Map<string, string[]>()
  const rec = (i: number): boolean => {
    if (i === order.length) return true
    if (--budget.n < 0) return false
    const it = order[i]
    for (const o of options(st, it, r, true)) {
      const before = o.maidIds.map(m => st.crew.get(m))
      place(st, it, o.maidIds); out.set(it.id, o.maidIds)
      if (rec(i + 1)) return true
      o.maidIds.forEach((m, k) => { st.jobs.get(m)!.pop(); if (before[k] === undefined) st.crew.delete(m); else st.crew.set(m, before[k]!) })
      out.delete(it.id)
    }
    return false
  }
  return rec(0) ? out : null
}

const pinnedOk = (b: Booking, maids: string[]) =>
  !!b.maidIds && b.maidIds.length === b.p && b.maidIds.every(m => maids.includes(m)) && new Set(b.maidIds).size === b.p

function pinnedState(bookings: Booking[], maids: string[]): { st: State; loose: Booking[] } {
  const st = emptyState(maids)
  const loose: Booking[] = []
  for (const b of bookings) {
    if (pinnedOk(b, maids)) place(st, b, b.maidIds!)
    else loose.push(b)
  }
  return { st, loose }
}

// ─── Planning the day ───────────────────────────────────────────────────────
export interface CrewDay { maidIds: string[]; p: Pax; jobs: Booking[]; conflict?: boolean }
export interface DayPlan {
  crews: CrewDay[]
  idle: string[]
  /** Where each job ended up. */
  assigned: Map<string, string[]>
  /** Jobs no crew could take (an over-booked day). */
  unplaced: Booking[]
  /** internal: the seated state */
  state: State
}

export function planDay(bookings: Booking[], maids: string[], r: Rules): DayPlan {
  const { st, loose } = pinnedState(bookings, maids)
  const assigned = new Map<string, string[]>()
  for (const b of bookings) if (pinnedOk(b, maids)) assigned.set(b.id, b.maidIds!)
  const unplaced: Booking[] = []
  if (loose.length) {
    const sol = seat(st, loose, r)
    if (sol) for (const [id, ids] of sol) assigned.set(id, ids)
    else {
      for (const b of loose.slice().sort((a, c) => a.t - c.t || c.p - a.p || c.d - a.d)) {
        const o = options(st, b, r, true)[0]
        if (o) { place(st, b, o.maidIds); assigned.set(b.id, o.maidIds) } else unplaced.push(b)
      }
    }
  }
  const crews: CrewDay[] = []
  const seen = new Set<string>()
  for (const m of maids) {
    const k = st.crew.get(m)
    if (k === undefined) continue
    if (k === BAD) { crews.push({ maidIds: [m], p: 1, jobs: st.jobs.get(m)!.slice().sort((a, b) => a.t - b.t), conflict: true }); continue }
    if (seen.has(k)) continue
    seen.add(k)
    const ids = k.split('+')
    crews.push({ maidIds: ids, p: ids.length as Pax, jobs: st.jobs.get(ids[0])!.slice().sort((a, b) => a.t - b.t) })
  }
  return { crews, idle: maids.filter(m => !st.crew.has(m)), assigned, unplaced, state: st }
}

/** Would everything fit if EVERY job could move (an admin re-plan)? */
export function replanFits(jobs: Slot[], maids: string[], r: Rules): boolean {
  if (jobs.some(j => !inHours(j, r.hours[j.p]))) return false
  // Headcount first: at no hour may the jobs running (buffer included) need
  // more cleaners than are on duty. Cheap, and it settles most "no" answers
  // before the search has to prove them.
  for (let hr = 0; hr < 24; hr++) {
    let need = 0
    for (const j of jobs) if (hr >= j.t && hr < j.t + j.d + r.hours[j.p].buffer) need += j.p
    if (need > maids.length) return false
  }
  return !!seat(emptyState(maids), jobs.map((j, i) => ({ ...j, id: `j${i}` })), r)
}

// ─── Every crew can still finish ────────────────────────────────────────────
const finishCache = new WeakMap<Rules, Map<Pax, Slot[][]>>()
/** The full days a crew can finish on, optional evening jobs left out. */
export function finishDays(r: Rules, p: Pax): Slot[][] {
  let m = finishCache.get(r)
  if (!m) { m = new Map(); finishCache.set(r, m) }
  let f = m.get(p)
  if (!f) {
    const end = coreEnd(r.hours[p])
    const seen = new Set<string>()
    f = []
    for (const d of fullDays(r, p)) {
      const core = d.filter(x => x.t < end)
      const k = core.map(slotKey).sort().join(',')
      if (!seen.has(k)) { seen.add(k); f.push(core) }
    }
    m.set(p, f)
  }
  return f
}

/** Places left per time: cap minus bookings. */
type Left = Map<string, number>
function placesLeft(bookings: Slot[], getCap: GetCap, r: Rules): Left {
  const left: Left = new Map()
  for (const s of r.catalogue) left.set(slotKey(s), getCap(s.p, s.d, s.t))
  for (const b of bookings) { const k = slotKey(b); if (left.has(k)) left.set(k, left.get(k)! - 1) }
  return left
}

/**
 * What a crew still needs to finish: one list per full day it could end on.
 * An empty list = already finished. null = no full day holds its jobs at all
 * (only possible from assignments made outside the engine); such a crew is
 * not this booking's doing and does not block it.
 */
function needsOf(jobs: Slot[], p: Pax, r: Rules): Slot[][] | null {
  const end = coreEnd(r.hours[p])
  const core = jobs.filter(j => j.t < end)
  const days = finishDays(r, p).filter(d => core.every(j => d.some(x => sameSlot(x, j))))
  if (!days.length) return null
  return days.map(d => d.filter(x => !core.some(j => sameSlot(j, x))))
}

/** Can every crew pick a way to finish without two of them sharing a place? */
function allFinish(needs: Slot[][][], left: Left): boolean {
  const lists = needs.filter(l => !l.some(n => n.length === 0)).sort((a, b) => a.length - b.length)
  const use = new Map<string, number>()
  const dead = new Set<string>()
  const rec = (i: number): boolean => {
    if (i === lists.length) return true
    const key = i + '|' + [...use.entries()].filter(([, v]) => v > 0).map(([k, v]) => k + ':' + v).sort().join(',')
    if (dead.has(key)) return false
    for (const need of lists[i]) {
      if (need.some(x => (use.get(slotKey(x)) ?? 0) + 1 > (left.get(slotKey(x)) ?? 0))) continue
      for (const x of need) use.set(slotKey(x), (use.get(slotKey(x)) ?? 0) + 1)
      if (rec(i + 1)) return true
      for (const x of need) use.set(slotKey(x), use.get(slotKey(x))! - 1)
    }
    dead.add(key)
    return false
  }
  return rec(0)
}

/** The crews working in a state, one entry each. */
function crewsIn(st: State): Array<{ ids: string[]; p: Pax; jobs: Slot[] }> {
  const out: Array<{ ids: string[]; p: Pax; jobs: Slot[] }> = []
  const seen = new Set<string>()
  for (const m of st.maids) {
    const k = st.crew.get(m)
    if (k === undefined || k === BAD || seen.has(k)) continue
    seen.add(k)
    const ids = k.split('+')
    out.push({ ids, p: ids.length as Pax, jobs: st.jobs.get(ids[0])! })
  }
  return out
}

/** Why a booking would stop a crew finishing: the time, and whose it is. */
export interface Blocked { time: Slot; heldFor?: string[] }

/**
 * Would giving s to crew o still let every crew finish? Tried on the state in
 * place and undone. Off with the no-lost-hours rule off: then any day is
 * acceptable as it stands.
 */
function finishCheck(st: State, s: Slot, o: Option, left: Left, r: Rules): { ok: boolean; blocked?: Blocked } {
  if (!r.noLoss) return { ok: true }
  const probe: Booking = { ...s, id: '__finish__' }
  const before = o.maidIds.map(m => st.crew.get(m))
  place(st, probe, o.maidIds)
  try {
    const after = new Map(left)
    after.set(slotKey(s), (after.get(slotKey(s)) ?? 0) - 1)
    const crews = crewsIn(st).map(c => ({ ...c, needs: needsOf(c.jobs, c.p, r) }))
    if (allFinish(crews.filter(c => c.needs).map(c => c.needs!), after)) return { ok: true }
    // Explain it. Its own day first: every way to finish needs a time that is full.
    const mine = crews.find(c => c.ids.includes(o.maidIds[0]))
    const full = (x: Slot) => (after.get(slotKey(x)) ?? 0) <= 0
    if (mine?.needs && mine.needs.length && mine.needs.every(n => n.some(full))) {
      const x = mine.needs.map(n => n.find(full)!).find(Boolean)!
      return { ok: false, blocked: { time: x } }
    }
    // Otherwise a time another crew cannot finish without.
    for (const c of crews) {
      if (!c.needs || c === mine || c.needs.some(n => n.length === 0)) continue
      const must = c.needs[0].filter(x => c.needs!.every(n => n.some(y => sameSlot(x, y))))
      const x = must.find(m => sameSlot(m, s) || (mine?.needs ?? []).every(n => n.some(y => sameSlot(y, m))))
      if (x) return { ok: false, blocked: { time: x, heldFor: c.ids } }
    }
    return { ok: false }
  } finally {
    o.maidIds.forEach((m, k) => { st.jobs.get(m)!.pop(); if (before[k] === undefined) st.crew.delete(m); else st.crew.set(m, before[k]!) })
  }
}

/** Options that keep every crew able to finish. Identical crews share a result. */
function finishingOptions(st: State, s: Slot, r: Rules, left: Left, distinct: boolean): { ok: Option[]; blocked?: Blocked; anyCrew: boolean } {
  const all = options(st, s, r, distinct)
  if (!r.noLoss) return { ok: all, anyCrew: all.length > 0 }
  const memo = new Map<string, { ok: boolean; blocked?: Blocked }>()
  const ok: Option[] = []
  let blocked: Blocked | undefined
  for (const o of all) {
    const sig = o.fresh ? 'fresh' : st.jobs.get(o.maidIds[0])!.map(j => slotKey(j)).sort().join(',')
    let res = memo.get(sig)
    if (!res) { res = finishCheck(st, s, o, left, r); memo.set(sig, res) }
    if (res.ok) ok.push(o)
    else if (!blocked && res.blocked) blocked = res.blocked
  }
  return { ok, blocked, anyCrew: all.length > 0 }
}

// ─── Availability ───────────────────────────────────────────────────────────
export interface Verdict {
  status: 'available' | 'full' | 'hidden'
  reason: string
  booked: number
  cap: number
  /** Crews who could take it without moving anyone (a new crew = fresh). */
  free: Option[]
  /** Hidden, but it would fit if an admin re-planned the day. */
  replan?: boolean
  /** Hidden because a crew could no longer finish its day: which time, and
   *  (when it is another crew's) whose. */
  blocked?: Blocked
}

const label = (x: Slot) => `${x.d}h@${x.t > 12 ? x.t - 12 : x.t}${x.t >= 12 ? 'pm' : 'am'}`

export function checkSlot(s: Slot, bookings: Booking[], maids: string[], getCap: GetCap, r: Rules, plan?: DayPlan): Verdict {
  const cap = getCap(s.p, s.d, s.t)
  const booked = bookings.filter(b => sameSlot(b, s)).length
  const base = { booked, cap, free: [] as Option[] }
  if (!inHours(s, r.hours[s.p])) return { ...base, status: 'hidden', reason: 'Outside working hours' }
  if (booked >= cap) return { ...base, status: 'full', reason: `Full (${booked}/${cap})` }
  if (maids.length < s.p) return { ...base, status: 'hidden', reason: s.p === 2 ? 'Needs 2 cleaners on duty' : 'No cleaner on duty' }

  const p = plan ?? planDay(bookings, maids, r)
  const fo = finishingOptions(p.state, s, r, placesLeft(bookings, getCap, r), false)
  const free = fo.ok
  if (!free.length && fo.anyCrew) {
    // A crew could take it, but then some crew could not finish its day.
    const b = fo.blocked
    const reason = !b ? 'Would leave a crew unable to finish its day'
      : b.heldFor ? `${label(b.time)} is held for a crew finishing its day`
      : `Can't be finished: its ${label(b.time)} is fully booked`
    return { ...base, status: 'hidden', reason, blocked: b }
  }
  if (free.length) {
    const n = free.length
    return { ...base, free, status: 'available', reason: `${n} ${s.p === 2 ? 'pair' : 'cleaner'}${n > 1 ? 's' : ''} can take it` }
  }
  // Jobs nobody is assigned to yet may move to make room.
  const { st, loose } = pinnedState(bookings, maids)
  if (loose.length && seat(st, [...loose, { ...s, id: '__new__' }], r)) {
    return { ...base, status: 'available', reason: 'Fits once unassigned jobs are arranged' }
  }
  const replan = replanFits([...bookings, s], maids, r)
  if (inLock(s, r) && !linesLeft([...bookings, s], r).length) {
    const left = linesLeft(bookings, r)
    const fmt = (d: Slot[]) => d.map(x => `${x.d}h@${x.t > 12 ? x.t - 12 : x.t}${x.t >= 12 ? 'pm' : 'am'}`).join(' → ')
    const why = left.length === 1 ? `Today's timetable is ${fmt(left[0])}` : `Not in today's ${left.length} possible timetables`
    return { ...base, status: 'hidden', replan, reason: why }
  }
  const unlimited = { ...r, crewLimit: {} }
  const limitBlocks = roomFor(p.state, s.p, r) === 0 && options(p.state, s, unlimited, false).some(o => o.fresh)
  const loose2 = r.noLoss ? options(p.state, s, { ...r, noLoss: false }, false).length > 0 : false
  const why = limitBlocks ? (s.p === 2 ? `All ${r.crewLimit[2]} pairs allowed today are taken` : `All ${r.crewLimit[1]} solo cleaners allowed today are taken`)
    : loose2 ? 'Would leave a crew an idle hour'
    : s.p === 2 ? 'No pair free then' : 'Every cleaner is busy then'
  return { ...base, status: 'hidden', replan, reason: replan ? `${why}; fits if the day is re-planned` : why }
}

// ─── Choosing the crew ──────────────────────────────────────────────────────
/**
 * Cleaner-hours of the day still sellable: for every service time, as many
 * copies as its cap allows and as there are crews who could take one,
 * weighted by hours × cleaners. Idle cleaners count once each for 1-maid
 * times and once per two for 2-maid times.
 */
export function sellableHours(bookings: Booking[], maids: string[], getCap: GetCap, r: Rules, plan?: DayPlan): number {
  const p = plan ?? planDay(bookings, maids, r)
  const st = p.state
  const idle = st.maids.filter(m => !st.crew.has(m)).length
  const places = placesLeft(bookings, getCap, r)
  let total = 0
  for (const s of r.catalogue) {
    if (!inHours(s, r.hours[s.p])) continue
    const left = getCap(s.p, s.d, s.t) - bookings.filter(b => sameSlot(b, s)).length
    if (left <= 0) continue
    // A crew counts only if it could still finish a full day around s with
    // the places left (each crew on its own: a cheap estimate, not the joint
    // check, which the bookings themselves go through).
    const could = (jobs: Slot[]) => {
      if (!r.noLoss) return true
      const n = needsOf([...jobs, s], s.p, r)
      return !n || n.some(need => need.every(x => sameSlot(x, s) || (places.get(slotKey(x)) ?? 0) > 0))
    }
    // Every working crew counts here, twins included: this is a count of
    // capacity, not a search, so the `distinct` shortcut must not apply.
    const working = options(st, s, r, false).filter(o => !o.fresh && could(st.jobs.get(o.maidIds[0])!)).length
    const freshAllowed = options(st, s, r, true).some(o => o.fresh) && could([])
    const freshCrews = freshAllowed ? Math.min(roomFor(st, s.p, r), s.p === 1 ? idle : Math.floor(idle / 2)) : 0
    total += Math.min(left, working + freshCrews) * s.d * s.p
  }
  return total
}

/** Hours in a crew's window nothing can fill (see the 1-maid notes). */
export function deadHourList(day: Slot[], p: Pax, r: Rules): number[] {
  if (!day.length) return []
  const h = r.hours[p]
  const end = coreEnd(h)
  const covers = (j: { d: number; t: number }, hr: number) => hr >= j.t && hr < Math.min(end, j.t + j.d + h.buffer)
  const out: number[] = []
  for (let hr = h.open; hr < end; hr++) {
    if (day.some(j => covers(j, hr))) continue
    if (!r.catalogue.some(s => s.p === p && covers(s, hr) && canTake(day, s, r))) out.push(hr)
  }
  return out
}

export interface Ranked { maidIds: string[]; fresh: boolean; sellable: number; dead: number; priority: number }

/**
 * Who gets an optional extra job first: one that starts after the full day
 * (the 7pm 2-hour job for pairs). The owner's rule: crews on the full days
 * made of three or more jobs — 2-2-3, 2-3-2, 3-2-2, the days with the least
 * cleaning in them — take it before anyone else.
 *   2 = the crew's day already IS one of those lines
 *   1 = it can still become one
 *   0 = anyone else, and every crew for an ordinary job
 */
export function extraPriority(day: Slot[], s: Slot, r: Rules): number {
  const end = coreEnd(r.hours[s.p])
  if (s.t < end) return 0
  const core = day.filter(j => j.t < end)
  if (!core.length) return 0
  const holds = (d: Slot[]) => core.every(j => d.some(x => sameSlot(x, j)))
  const lines = finishDays(r, s.p).filter(d => d.length >= 3)
  if (lines.some(d => d.length === core.length && holds(d))) return 2
  return lines.some(holds) ? 1 : 0
}
export interface Choice {
  maidIds: string[] | null
  /** Every crew that could take it, best first. */
  ranked: Ranked[]
  /** Set when unassigned jobs had to move to make room. */
  moved?: Map<string, string[]>
}

/**
 * Who should take it? Each crew that can is tried in turn and the one that
 * leaves the most sellable cleaner-hours wins. Ties go to a crew already
 * working (keeps idle cleaners whole for long jobs and pairs), then to the
 * one left with fewer unusable idle hours, then to roster order. An
 * optional extra job (the 7pm one) goes first to crews on the three-job
 * lines, before any of that (see extraPriority).
 */
export function chooseCrew(s: Slot, bookings: Booking[], maids: string[], getCap: GetCap, r: Rules): Choice {
  // Roster position of a crew = its earliest member's.
  const first = (ids: string[]) => Math.min(...ids.map(m => maids.indexOf(m)))
  const plan = planDay(bookings, maids, r)
  const pinned = bookings.map(b => ({ ...b, maidIds: plan.assigned.get(b.id) ?? b.maidIds ?? null }))
  const ranked: Ranked[] = []
  // One candidate per kind of crew: identical days score identically, and
  // the first in roster order wins the tie among them anyway.
  const fo = finishingOptions(plan.state, s, r, placesLeft(bookings, getCap, r), true)
  for (const o of fo.ok) {
    const next = [...pinned, { ...s, id: '__new__', maidIds: o.maidIds }]
    const np = planDay(next, maids, r)
    const crewJobs = np.state.jobs.get(o.maidIds[0])!
    const before = o.fresh ? [] : plan.state.jobs.get(o.maidIds[0])!
    ranked.push({
      maidIds: o.maidIds, fresh: o.fresh,
      sellable: sellableHours(next, maids, getCap, r, np),
      dead: deadHourList(crewJobs, s.p, r).length,
      priority: extraPriority(before, s, r),
    })
  }
  ranked.sort((a, b) =>
    b.priority - a.priority ||
    b.sellable - a.sellable ||
    Number(a.fresh) - Number(b.fresh) ||
    a.dead - b.dead ||
    first(a.maidIds) - first(b.maidIds))
  if (ranked.length) return { maidIds: ranked[0].maidIds, ranked }

  if (fo.anyCrew) return { maidIds: null, ranked }   // refused to keep every crew finishable
  const { st, loose } = pinnedState(bookings, maids)
  if (loose.length) {
    const sol = seat(st, [...loose, { ...s, id: '__new__' }], r)
    if (sol) { const ids = sol.get('__new__')!; sol.delete('__new__'); return { maidIds: ids, ranked, moved: sol } }
  }
  return { maidIds: null, ranked }
}

// ─── A tenant's rules, from its configured times ────────────────────────────
/**
 * The rules for a tenant's own service times (and, when given, one date's
 * working hours: only times inside them take part). Per pax the window runs
 * from the earliest start to the latest end of its times; the FULL day ends
 * where the longest job starting first ends (9h@9am → 6pm), so a later job,
 * such as the 7pm 2-hour one, is an optional extra. The one-timetable lock
 * comes from the caps (inferDayLock).
 */
export function rulesFor(
  catalogue: Slot[], getCap: GetCap,
  opts: { crewLimit?: Partial<Record<Pax, number>>; open?: number; close?: number; noLoss?: boolean } = {},
): Rules {
  const open = opts.open ?? NaN, close = opts.close ?? NaN
  const cat = catalogue.filter(s =>
    (!Number.isFinite(open) || s.t >= open) && (!Number.isFinite(close) || s.t + s.d <= close))
  const hours = { ...DEFAULT_HOURS }
  for (const p of [1, 2] as const) {
    const mine = cat.filter(s => s.p === p)
    if (!mine.length) continue
    const first = Math.min(...mine.map(s => s.t))
    hours[p] = {
      open: first,
      close: Math.max(...mine.map(s => s.t + s.d)),
      buffer: 1,
      core: Math.max(...mine.filter(s => s.t === first).map(s => s.t + s.d)),
    }
  }
  const base = { hours, crewLimit: opts.crewLimit ?? {}, dayLock: inferDayLock(cat, getCap) }
  const strict = makeRules(cat, { ...base, noLoss: opts.noLoss ?? true })
  // Safety: a time that belongs to no gap-free day would be hidden for ever
  // under the no-lost-hours rule. Rather than lose a service the tenant sells,
  // their day allows lost hours (every time still bookable whenever a crew
  // is free) — the rule only applies where every time can fill a full day.
  if (strict.noLoss && cat.some(s => !fullDays(strict, s.p).some(d => d.some(x => sameSlot(x, s))))) {
    return makeRules(cat, { ...base, noLoss: false })
  }
  return strict
}

/**
 * The most full days the caps allow for crews of p, all at once: the
 * setup check behind "your maxes allow only N full solo days". With the
 * one-timetable lock on, at most one solo day can be a timetable line.
 */
export function maxFullDays(r: Rules, p: Pax, getCap: GetCap, stopAt = 50): number {
  const days = finishDays(r, p)
  const isLine = (d: Slot[]) => p === 1 && r.dayLock && lockLines(r).some(l => l.length === d.length && l.every(x => d.some(y => sameSlot(x, y))))
  const use = new Map<string, number>()
  let best = 0
  const rec = (i: number, n: number, lines: number) => {
    if (n > best) best = n
    if (best >= stopAt) return
    for (let k = i; k < days.length; k++) {
      const line = isLine(days[k])
      if (line && lines >= 1) continue
      if (days[k].some(x => (use.get(slotKey(x)) ?? 0) + 1 > getCap(x.p, x.d, x.t))) continue
      for (const x of days[k]) use.set(slotKey(x), (use.get(slotKey(x)) ?? 0) + 1)
      rec(k, n + 1, lines + (line ? 1 : 0))
      for (const x of days[k]) use.set(slotKey(x), use.get(slotKey(x))! - 1)
    }
  }
  rec(0, 0, 0)
  return best
}
