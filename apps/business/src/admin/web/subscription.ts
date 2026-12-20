// Tenant subscription period, set by the super admin (Super Admin → Tenants →
// Edit). Stored on the tenants row — writable only by the super admin, so a
// tenant cannot extend their own access:
//   subscription_plan   'trial' | 'monthly' | 'yearly' | null   (trial = 60 days)
//   subscription_start  date (YYYY-MM-DD)
//   subscription_end    date (YYYY-MM-DD), the LAST day of access, inclusive
// No end date = no subscription limit (every tenant before this feature).
//
// Days are counted in Malaysia time, so access ends at midnight KL time after
// the end date, whatever timezone the admin's device is in.

export type SubPlan = 'trial' | 'monthly' | 'yearly'

/** Length of the free trial, in days (start day included). */
export const TRIAL_DAYS = 60

export interface SubFields {
  subscription_plan?: string | null
  subscription_start?: string | null
  subscription_end?: string | null
}

export interface SubState {
  state: 'none' | 'active' | 'soon' | 'expired'
  plan: SubPlan | null
  start: string | null
  end: string | null
  /** Whole days from today to the end date (0 = last day today). */
  daysLeft: number | null
}

/** Within this many days of the end, the sidebar marker turns amber. */
export const SUB_WARN_DAYS = 7

/** Today's date in Malaysia time, as YYYY-MM-DD. */
export function todayMY(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kuala_Lumpur' }).format(new Date())
}

const toUTC = (ymd: string) => {
  const [y, m, d] = ymd.split('-').map(Number)
  return Date.UTC(y, m - 1, d)
}
const fromUTC = (ms: number) => new Date(ms).toISOString().slice(0, 10)
const validDate = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)

export function subscriptionState(t: SubFields | null | undefined): SubState {
  const plan = t?.subscription_plan === 'trial' || t?.subscription_plan === 'monthly' || t?.subscription_plan === 'yearly' ? t.subscription_plan : null
  const start = validDate(t?.subscription_start) ? t!.subscription_start! : null
  const end = validDate(t?.subscription_end) ? t!.subscription_end! : null
  if (!end) return { state: 'none', plan, start, end: null, daysLeft: null }
  const daysLeft = Math.round((toUTC(end) - toUTC(todayMY())) / 86_400_000)
  const state = daysLeft < 0 ? 'expired' : daysLeft <= SUB_WARN_DAYS ? 'soon' : 'active'
  return { state, plan, start, end, daysLeft }
}

/** Last day of a period that starts on `start`: 13 Nov monthly → 12 Dec,
 *  yearly → 12 Nov next year. A start day the target month lacks runs to that
 *  month's end (31 Jan monthly → 28 Feb). A trial is TRIAL_DAYS days counting
 *  the start day: 13 Nov → 11 Jan. */
export function periodEnd(start: string, plan: SubPlan): string {
  if (plan === 'trial') return fromUTC(toUTC(start) + (TRIAL_DAYS - 1) * 86_400_000)
  const [y, m, d] = start.split('-').map(Number)
  const ty = plan === 'yearly' ? y + 1 : y
  const tm = plan === 'yearly' ? m - 1 : m           // 0-based target month
  const lastDay = new Date(Date.UTC(ty, tm + 1, 0)).getUTCDate()
  if (d > lastDay) return fromUTC(Date.UTC(ty, tm, lastDay))
  return fromUTC(Date.UTC(ty, tm, d) - 86_400_000)
}

/** The day after `ymd`. */
export function nextDay(ymd: string): string {
  return fromUTC(toUTC(ymd) + 86_400_000)
}

/** DD/MM/YYYY, the format used everywhere else in the dashboard. */
export function fmtSubDate(ymd: string | null): string {
  if (!ymd) return '—'
  const [y, m, d] = ymd.split('-')
  return `${d}/${m}/${y}`
}

export function planLabel(plan: SubPlan | null): string {
  return plan === 'yearly' ? 'Yearly' : plan === 'monthly' ? 'Monthly' : plan === 'trial' ? `${TRIAL_DAYS}-day trial` : 'Subscription'
}

/** "23 days left" / "Last day today" / "Expired 3 days ago". */
export function daysLeftLabel(s: SubState): string {
  if (s.daysLeft == null) return ''
  if (s.daysLeft < 0) {
    const n = -s.daysLeft
    return `Expired ${n} day${n === 1 ? '' : 's'} ago`
  }
  if (s.daysLeft === 0) return 'Last day today'
  return `${s.daysLeft} day${s.daysLeft === 1 ? '' : 's'} left`
}
