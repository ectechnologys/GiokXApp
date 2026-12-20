// Ported verbatim from the website's lib/day-setup.ts.
// Smart day setup — checks a tenant's service times and working hours against
// what the v2 slot engine needs, and plans the one-click "Set up my day".
//
// The engine packs each team's bookings into a FULL DAY: from the first start
// time to the end of the longest job starting then, every hour is a job or the
// 1-hour buffer after one. A time that belongs to no full day "doesn't fit":
// while a tenant sells one, the engine turns the no-lost-hours packing off for
// that day (rulesFor in slot-engine-v2.ts), so the tenant should move it. This module says which times are which, why,
// and what to change. Pure functions: the Settings card, the Services page and
// the sandbox all read the same answers.
import { rulesFor, makeRules, fullDays, sameSlot, slotKey, type Slot, type Pax, type Rules } from './slotEngineV2'
import type { Service, ServiceTimeSlot, WorkingHours } from './types'

/** The standard 9-hour day: for each duration, its start times as hours after
 *  the day's start. These make exactly the nine full days (9, 6+2, 2+6, 5+3,
 *  3+5, 4+4, 2-2-3, 2-3-2, 3-2-2). */
export const GRID: Record<number, number[]> = { 2: [0, 3, 4, 7], 3: [0, 3, 6], 4: [0, 5], 5: [0, 4], 6: [0, 3], 9: [0] }
export const DAY_LENGTH = 9
export const BUFFER = 1
/** The nine standard full days, as [duration, hours after the start]. */
export const STANDARD_DAYS: Array<Array<[number, number]>> = [
  [[9, 0]], [[6, 0], [2, 7]], [[2, 0], [6, 3]], [[5, 0], [3, 6]], [[3, 0], [5, 4]], [[4, 0], [4, 5]],
  [[2, 0], [2, 3], [3, 6]], [[2, 0], [3, 3], [2, 7]], [[3, 0], [2, 4], [2, 7]],
]

export const hourLabel = (h: number) => {
  const hh = ((h % 24) + 24) % 24
  return `${hh % 12 || 12}${hh < 12 ? 'am' : 'pm'}`
}
export const slotLabel = (s: { p: number; d: number; t: number }) => `${s.p} maid ${s.d}hr at ${hourLabel(s.t)}`
const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
export const daysLabel = (days: number[]) => {
  const d = [...days].sort((a, b) => a - b)
  if (d.length === 7) return 'every day'
  // Runs of consecutive days read as Mon–Fri.
  const out: string[] = []
  for (let i = 0; i < d.length;) {
    let j = i
    while (j + 1 < d.length && d[j + 1] === d[j] + 1) j++
    out.push(j - i >= 2 ? `${DAY_NAMES[d[i]]}–${DAY_NAMES[d[j]]}` : d.slice(i, j + 1).map(x => DAY_NAMES[x]).join(', '))
    i = j + 1
  }
  return out.join(', ')
}

const hourOf = (time: string) => parseInt((time ?? '').slice(0, 2), 10)
const minuteOf = (time: string) => parseInt((time ?? '').slice(3, 5), 10) || 0

// ─── Reading the tenant's setup ─────────────────────────────────────────────
export interface SetupSlot extends Slot { cap: number }
export interface Window { open: number; close: number; days: number[] }

/** The engine's view of the services: one entry per pax/duration/start hour,
 *  exactly as the booking functions build it. Notes list what it leaves out. */
export function readServices(services: Service[]): { slots: SetupSlot[]; notes: string[] } {
  const map = new Map<string, SetupSlot>()
  const notes: string[] = []
  for (const svc of services) {
    if (svc.is_active === false) continue
    const rows = svc.service_time_slots ?? []
    if (!rows.length) continue
    if (svc.pax !== 1 && svc.pax !== 2) {
      notes.push(`${svc.name}: ${svc.pax}-person services are booked outside the smart arrangement.`)
      continue
    }
    for (const row of rows) {
      const t = hourOf(row.available_time)
      const mins = (row.duration_minutes ?? svc.duration_minutes) ?? 0
      const d = Math.round(mins / 60)
      if (isNaN(t) || d <= 0) continue
      if (minuteOf(row.available_time) !== 0) notes.push(`${svc.name}: ${row.available_time.slice(0, 5)} is treated as ${hourLabel(t)} (times run on whole hours).`)
      if (mins % 60 !== 0) notes.push(`${svc.name}: ${mins} min is treated as ${d} hr (durations run on whole hours).`)
      map.set(`${svc.pax}|${d}|${t}`, { p: svc.pax as Pax, d, t, cap: Number(row.max_bookings ?? 1) })
    }
  }
  const slots = [...map.values()].sort((a, b) => a.p - b.p || a.d - b.d || a.t - b.t)
  return { slots, notes: [...new Set(notes)] }
}

/** Enabled weekdays grouped by identical hours, most days first. */
export function readWindows(hours: WorkingHours[]): Window[] {
  const by = new Map<string, Window>()
  for (const h of hours) {
    if (!h.is_active) continue
    const open = hourOf(h.start_time), close = hourOf(h.end_time)
    if (isNaN(open) || isNaN(close)) continue
    const k = `${open}-${close}`
    if (!by.has(k)) by.set(k, { open, close, days: [] })
    by.get(k)!.days.push(h.day_of_week)
  }
  return [...by.values()].sort((a, b) => b.days.length - a.days.length || a.open - b.open)
}

// ─── The check ──────────────────────────────────────────────────────────────
export type TimeStatus = 'fits' | 'evening' | 'odd' | 'outside'
export interface TimeCheck {
  slot: SetupSlot
  status: TimeStatus
  /** Why, in plain words (odd / outside). */
  why?: string
  /** What to change (odd). */
  fix?: string
  /** Weekdays it is hidden on (outside), when that is not every working day. */
  days?: number[]
}
export interface DayShape { start: number; fullEnd: number; eveningFrom: number; lastEnd: number }
export interface SetupReport {
  /** The usual working day the check is made against (most weekdays). */
  window: Window | null
  shape: Partial<Record<Pax, DayShape>>
  times: TimeCheck[]
  /** Other weekdays with different hours, and what that changes. */
  dayNotes: string[]
  notes: string[]
  /** All 1-maid 2hr/3hr maxes at 1: short solo jobs run as one fixed timetable. */
  lock: boolean
  problems: number
  /** The usual working hours don't cover the service times. */
  hoursIssues: string[]
}

/** The engine's rules for these times, judged with the no-lost-hours packing
 *  on, plus the times that fit no full day (which switch it off in the engine). */
function rulesOn(slots: SetupSlot[], w: Window | null): Rules & { odd: Set<string> } {
  const capOf = new Map(slots.map(s => [`${s.p}|${s.d}|${s.t}`, s.cap]))
  const getCap = (p: number, d: number, t: number) => capOf.get(`${p}|${d}|${t}`) ?? 1
  const r = rulesFor(slots.map(({ p, d, t }) => ({ p, d, t })), getCap, w ? { open: w.open, close: w.close } : {})
  const strict = makeRules(r.catalogue, { hours: r.hours, crewLimit: r.crewLimit, dayLock: r.dayLock, noLoss: true })
  const odd = new Set(strict.catalogue.filter(s => !fullDays(strict, s.p).some(d => d.some(x => sameSlot(x, s)))).map(slotKey))
  return { ...strict, odd }
}

const inside = (s: Slot, w: Window | null) => !w || (s.t >= w.open && s.t + s.d <= w.close)

/** The nearest start for a time that doesn't fit that would fit a full day, if any,
 *  and the later closing time it needs when it runs past today's hours. */
function nearestFit(s: SetupSlot, slots: SetupSlot[], w: Window | null): { t: number; close?: number } | null {
  const others = slots.filter(x => !sameSlot(x, s))
  const lo = w ? w.open : 6, hi = 23 - s.d
  const tries: number[] = []
  for (let t = lo; t <= hi; t++) if (t !== s.t) tries.push(t)
  // Nearest first; on a tie the later time (an evening slot after the day
  // rather than one squeezed into it).
  tries.sort((a, b) => Math.abs(a - s.t) - Math.abs(b - s.t) || b - a)
  for (const t of tries) {
    if (others.some(x => x.p === s.p && x.d === s.d && x.t === t)) continue
    const moved = { ...s, t }
    const ww = w && t + s.d > w.close ? { ...w, close: t + s.d } : w
    const r = rulesOn([...others, moved], ww)
    if (!r.odd?.has(`${s.p}M${s.d}@${t}`) && fullDays(r, s.p).some(d => d.some(x => sameSlot(x, moved)))) {
      return { t, close: ww !== w ? ww!.close : undefined }
    }
  }
  return null
}

/**
 * What to change about a time that doesn't fit, most useful first:
 *   on a standard time → add the partner times a standard day needs
 *   after the full day → move it to the first evening start
 *   off the standard times → move it to the nearest standard time
 *   otherwise → the nearest start the engine would accept
 */
function fixFor(s: SetupSlot, slots: SetupSlot[], w: Window | null, sh: DayShape | undefined): string {
  const has = (p: number, d: number, t: number) => slots.some(x => x.p === p && x.d === d && x.t === t)
  const label = (d: number, t: number) => `${s.p} maid ${d}hr at ${hourLabel(t)}`
  const closeFor = (end: number) => (w && end > w.close ? `, and set working hours to end at ${hourLabel(end)}` : '')
  if (sh && GRID[s.d]) {
    const off = s.t - sh.start
    if (GRID[s.d].includes(off)) {
      // Standard days it belongs to: what each still lacks, fewest first,
      // then the one using more of the tenant's own times.
      const inHours = (d: number, t: number) => !w || (t >= w.open && t + d <= w.close)
      const days = STANDARD_DAYS
        .filter(day => day.some(([d, o]) => d === s.d && o === off))
        .map(day => ({
          day,
          absent: day.filter(([d, o]) => !has(s.p, d, sh.start + o)),
          hidden: day.filter(([d, o]) => has(s.p, d, sh.start + o) && !inHours(d, sh.start + o)),
        }))
        .filter(x => x.absent.length || x.hidden.length)
        .sort((a, b) => a.absent.length - b.absent.length || (b.day.length - b.absent.length) - (a.day.length - a.absent.length))
      const best = days[0]
      if (best && !best.absent.length) {
        const end = Math.max(...best.hidden.map(([d, o]) => sh.start + o + d))
        return `It needs ${best.hidden.map(([d, o]) => label(d, sh.start + o)).join(' and ')}, which your working hours hide. Set working hours to end at ${hourLabel(end)}.`
      }
      if (best) {
        const end = Math.max(...best.absent.map(([d, o]) => sh.start + o + d))
        return `Add ${best.absent.map(([d, o]) => label(d, sh.start + o)).join(' and ')} so it can make a full day${closeFor(end)}, or remove it.`
      }
    }
    if (s.t >= sh.fullEnd) {
      if (has(s.p, s.d, sh.eveningFrom)) return `Remove it: ${label(s.d, sh.eveningFrom)} already runs as the evening job.`
      return `Move it to ${hourLabel(sh.eveningFrom)}, the first evening start after the 1hr buffer${closeFor(sh.eveningFrom + s.d)}.`
    }
    const grid = GRID[s.d].map(o => sh.start + o).sort((a, b) => Math.abs(a - s.t) - Math.abs(b - s.t) || a - b)
    const free = grid.find(t => !has(s.p, s.d, t))
    if (free !== undefined) return `Move it to ${hourLabel(free)}${closeFor(free + s.d)}.`
    return `Remove it: ${s.d}hr already runs at every standard time.`
  }
  const to = nearestFit(s, slots, w)
  return !to ? 'Remove it, or add times that lead into it.'
    : to.close ? `Move it to ${hourLabel(to.t)}, and set working hours to end at ${hourLabel(to.close)}.`
    : `Move it to ${hourLabel(to.t)}.`
}

function whyOdd(s: SetupSlot, slots: SetupSlot[], shape: DayShape | undefined): string {
  if (!shape) return 'It fits no full day.'
  if (s.t < shape.fullEnd && s.t + s.d > shape.fullEnd) {
    return `It runs past the end of the full day (${hourLabel(shape.fullEnd)}), so the team can't finish a day around it.`
  }
  if (s.t >= shape.fullEnd && s.t < shape.eveningFrom) {
    return `It starts before the 1hr buffer after the full day is over (evening jobs start from ${hourLabel(shape.eveningFrom)}).`
  }
  if (s.t > shape.start && !slots.some(x => x.p === s.p && x.t + x.d + BUFFER === s.t)) {
    return `No ${s.p}-maid job ends at ${hourLabel(s.t - BUFFER)} to lead into it (each job needs the 1hr buffer after it).`
  }
  return 'It leaves an empty hour in the team\'s day whatever goes with it.'
}

export function checkSetup(services: Service[], hours: WorkingHours[]): SetupReport {
  const { slots, notes } = readServices(services)
  const windows = readWindows(hours)
  const w = windows[0] ?? null
  // Which times are odd is the engine's answer on the usual working day. The
  // day's SHAPE is the tenant's design, from all their times: hours that cut
  // it short are a problem to show, not a new day to describe.
  const r = rulesOn(slots, w)
  const design = rulesOn(slots, null)
  const shape: Partial<Record<Pax, DayShape>> = {}
  for (const p of [1, 2] as const) {
    if (!slots.some(s => s.p === p)) continue
    const h = design.hours[p]
    const fullEnd = h.core ?? h.close
    shape[p] = { start: h.open, fullEnd, eveningFrom: fullEnd + BUFFER, lastEnd: h.close }
  }
  const times: TimeCheck[] = []
  for (const s of slots) {
    if (!inside(s, w)) {
      times.push({ slot: s, status: 'outside', why: w ? `Your working hours are ${hourLabel(w.open)}–${hourLabel(w.close)}, and it runs ${s.t < w.open ? 'before them' : `to ${hourLabel(s.t + s.d)}`}.` : undefined })
      continue
    }
    const sh = shape[s.p]
    if (r.odd?.has(`${s.p}M${s.d}@${s.t}`)) {
      times.push({ slot: s, status: 'odd', why: whyOdd(s, slots, sh), fix: fixFor(s, slots, w, sh) })
      continue
    }
    times.push({ slot: s, status: sh && s.t >= sh.fullEnd ? 'evening' : 'fits' })
  }
  // Other weekdays: what their hours hide, and whether the full day shrinks.
  const dayNotes: string[] = []
  for (const o of windows.slice(1)) {
    const hidden = slots.filter(s => inside(s, w) && !inside(s, o))
    for (const t of times) if (hidden.some(h => sameSlot(h, t.slot)) && t.status !== 'outside') {
      t.days = [...(t.days ?? []), ...o.days]
    }
    if (!hidden.length) continue
    const ro = rulesOn(slots, o)
    const odd = slots.filter(s => inside(s, o) && ro.odd?.has(`${s.p}M${s.d}@${s.t}`))
    const short = ([1, 2] as const).filter(p => shape[p] && ro.hours[p] && (ro.hours[p].core ?? ro.hours[p].close) < shape[p]!.fullEnd)
    let line = `${daysLabel(o.days)} (${hourLabel(o.open)}–${hourLabel(o.close)}): ${hidden.length} time${hidden.length === 1 ? '' : 's'} hidden`
    if (short.length) line += `, so the full day is shorter (ends ${hourLabel(Math.max(...short.map(p => ro.hours[p].core ?? ro.hours[p].close)))})`
    if (odd.length) line += `; ${odd.map(slotLabel).join(', ')} then fit${odd.length === 1 ? 's' : ''} no full day, so smart packing is off on those days`
    dayNotes.push(line + '.')
  }
  const lock = r.dayLock
  const hoursIssues: string[] = []
  if (w) {
    const start = Math.min(...([1, 2] as const).filter(p => shape[p]).map(p => shape[p]!.start))
    const end = Math.max(...([1, 2] as const).filter(p => shape[p]).map(p => shape[p]!.lastEnd))
    if (Number.isFinite(start) && (w.open > start || w.close < end)) {
      hoursIssues.push(`Your working hours (${hourLabel(w.open)}–${hourLabel(w.close)}) don't cover your service times (${hourLabel(start)}–${hourLabel(end)}). Set them to ${hourLabel(Math.min(start, w.open))}–${hourLabel(Math.max(end, w.close))} so every time can be booked.`)
    }
  }
  const problems = times.filter(t => t.status === 'odd' || t.status === 'outside').length
  return { window: w, shape, times, dayNotes, notes, lock, problems, hoursIssues }
}

// ─── "Set up my day": the standard day from a chosen start time ─────────────
export interface SlotRowDraft {
  available_time: string
  duration_minutes: number
  price: number
  member_price?: number
  max_bookings: number
}
export interface ServicePlan {
  service: Service
  add: SlotRowDraft[]
  remove: ServiceTimeSlot[]
  keep: ServiceTimeSlot[]
  /** Durations outside the standard day, left exactly as they are. */
  untouched: ServiceTimeSlot[]
}
export interface StandardDayPlan {
  start: number
  services: ServicePlan[]
  /** New end of the working day, for every enabled weekday. */
  dayEnd: number
  changes: number
}

const hhmm = (h: number) => `${String(h).padStart(2, '0')}:00`

/** The standard times from `start` for the durations each service already
 *  sells. Prices and maxes are carried over from the time at the same place in
 *  the old day (the old 12pm → the new 11am when moving 9am → 8am); evening
 *  jobs stay evening jobs, moved later only if the new day would reach them. */
export function planStandardDay(services: Service[], start: number): StandardDayPlan {
  const { slots } = readServices(services)
  const oldStart = slots.length ? Math.min(...slots.map(s => s.t)) : start
  const plans: ServicePlan[] = []
  let dayEnd = start + DAY_LENGTH
  let changes = 0
  for (const svc of services) {
    if (svc.is_active === false || (svc.pax !== 1 && svc.pax !== 2)) continue
    const rows = svc.service_time_slots ?? []
    if (!rows.length) continue
    const plan: ServicePlan = { service: svc, add: [], remove: [], keep: [], untouched: [] }
    const byDur = new Map<number, ServiceTimeSlot[]>()
    for (const row of rows) {
      const mins = (row.duration_minutes ?? svc.duration_minutes) ?? 0
      const d = mins / 60
      if (!GRID[d]) { plan.untouched.push(row); continue }
      if (!byDur.has(d)) byDur.set(d, [])
      byDur.get(d)!.push(row)
    }
    for (const [d, list] of byDur) {
      const targets = GRID[d].map(o => start + o)
      const at = (h: number) => list.find(x => hourOf(x.available_time) === h && minuteOf(x.available_time) === 0)
      const evening = list.filter(x => hourOf(x.available_time) >= Math.max(oldStart, start) + DAY_LENGTH)
      for (const t of targets) {
        const have = at(t)
        // The time at the same place in the old day lends its price and max.
        // A row already at t stays only when that changes nothing about it.
        const from = at(oldStart + (t - start)) ?? list[0]
        const same = (x: ServiceTimeSlot) => x === from ||
          (x.price === from.price && (x.member_price ?? 0) === (from.member_price ?? 0) && x.max_bookings === from.max_bookings)
        if (have && !evening.includes(have) && same(have)) { plan.keep.push(have); continue }
        plan.add.push({ available_time: hhmm(t), duration_minutes: d * 60, price: from.price, member_price: from.member_price, max_bookings: from.max_bookings })
      }
      for (const x of list) {
        if (plan.keep.includes(x)) continue
        if (evening.includes(x)) {
          const t = hourOf(x.available_time)
          const want = Math.max(t, start + DAY_LENGTH + BUFFER)
          if (want === t && minuteOf(x.available_time) === 0) plan.keep.push(x)
          else {
            plan.remove.push(x)
            plan.add.push({ available_time: hhmm(want), duration_minutes: d * 60, price: x.price, member_price: x.member_price, max_bookings: x.max_bookings })
          }
          dayEnd = Math.max(dayEnd, want + d)
          continue
        }
        plan.remove.push(x)
      }
    }
    // A time added AND removed at the same hour is no change at all.
    plan.add = plan.add.filter(a => !plan.keep.some(k => hourOf(k.available_time) === hourOf(a.available_time) && (k.duration_minutes ?? 0) === a.duration_minutes))
    changes += plan.add.length + plan.remove.length
    plans.push(plan)
  }
  return { start, services: plans, dayEnd: Math.min(23, dayEnd), changes }
}
