import type { Service } from './types'

type SvcLike = Pick<Service, 'duration_minutes' | 'service_time_slots'>

const hourOf = (t: string | null | undefined) => parseInt(String(t ?? '').slice(0, 2), 10)

/**
 * Duration of a service for the slot that starts at `time` ("HH:MM[:SS]").
 *
 * The admin Services form stores a duration per time-slot row; the flat
 * `services.duration_minutes` is only a mirror of that (and on services saved
 * before 2026-11-05 it was never written at all, so it sits at the DB default).
 * Order: the slot row for this start hour → the duration most slot rows share
 * → the flat column → undefined.
 */
export function serviceSlotMinutes(svc: SvcLike | null | undefined, time?: string | null): number | undefined {
  if (!svc) return undefined
  const slots = (svc.service_time_slots ?? []).filter(s => Number(s.duration_minutes) > 0)
  const h = hourOf(time)
  if (!Number.isNaN(h)) {
    const row = slots.find(s => hourOf(s.available_time) === h)
    if (row) return Number(row.duration_minutes)
  }
  if (slots.length > 0) {
    const tally = new Map<number, number>()
    for (const s of slots) tally.set(Number(s.duration_minutes), (tally.get(Number(s.duration_minutes)) ?? 0) + 1)
    return [...tally.entries()].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0][0]
  }
  return svc.duration_minutes > 0 ? svc.duration_minutes : undefined
}
