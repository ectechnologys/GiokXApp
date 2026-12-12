// Job steps, labels and times — the same rules as the staff web page.
import type { StaffJob } from './api';

export interface Step { status: string; label: string; button: string }

// Cleaners: pending → arrived → in_progress → done (the driver brings them).
const TEAM: Step[] = [
  { status: 'arrived', label: 'Arrived', button: 'Arrived' },
  { status: 'in_progress', label: 'Started', button: 'Start Job' },
  { status: 'done', label: 'Completed', button: 'Complete' },
];
// Drivers: pending → in_progress ("On the way") → done ("Arrived").
const DRIVER: Step[] = [
  { status: 'in_progress', label: 'On the way', button: 'On The Way' },
  { status: 'done', label: 'Arrived', button: 'Arrived' },
];

export const stepsFor = (j: StaffJob) => (j.kind === 'driver' ? DRIVER : TEAM);

/** How many steps are done. */
export function stepIndex(j: StaffJob): number {
  const order = ['pending', ...stepsFor(j).map((s) => s.status)];
  return Math.max(0, order.indexOf(j.job_status));
}

export const nextStep = (j: StaffJob): Step | null => stepsFor(j)[stepIndex(j)] ?? null;

/** Label and colour role for the status line on the collapsed card. */
export function statusOf(j: StaffJob): { text: string; tone: 'idle' | 'busy' | 'done' } {
  const i = stepIndex(j);
  const steps = stepsFor(j);
  if (i >= steps.length) return { text: steps[steps.length - 1].label, tone: 'done' };
  if (i === 0) return { text: 'Scheduled', tone: 'idle' };
  return { text: steps[i - 1].label, tone: 'busy' };
}

/** Server times come as "YYYY-MM-DD HH:MM:SS"; read them as the web page does. */
export function parseTime(v?: string | null): Date | null {
  if (!v) return null;
  const t = Date.parse(String(v).replace(' ', 'T'));
  return Number.isFinite(t) ? new Date(t) : null;
}

export function clock(d: Date, h24 = false): string {
  const h = d.getHours();
  const m = String(d.getMinutes()).padStart(2, '0');
  if (h24) return `${String(h).padStart(2, '0')}:${m}`;
  return `${h % 12 || 12}:${m} ${h < 12 ? 'AM' : 'PM'}`;
}

// A driver's drop-off shows 30 min before the booking (the cleaners must be
// there on time); a pick-up shows when the cleaning ends. Same as the web page.
const SEND_EARLY_MINS = -30;

/** Minutes after midnight this job is due. */
export function legMinutes(j: StaffJob): number {
  const [h, m] = j.booking.start_time.split(':').map(Number);
  let mins = (h || 0) * 60 + (m || 0);
  if (j.kind === 'driver' && j.driver_leg === 'pickup' && j.booking.duration_hrs) {
    mins += Math.round(j.booking.duration_hrs * 60);
  }
  if (j.kind === 'driver' && j.driver_leg === 'send') mins += SEND_EARLY_MINS;
  return mins;
}

/** Due time as { time: "9:00", ap: "AM" }. */
export function startOf(j: StaffJob, h24 = false): { time: string; ap: string } {
  const t = ((legMinutes(j) % 1440) + 1440) % 1440;
  const hh = Math.floor(t / 60), mm = t % 60;
  if (h24) return { time: `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`, ap: '' };
  return { time: `${hh % 12 || 12}:${String(mm).padStart(2, '0')}`, ap: hh < 12 ? 'AM' : 'PM' };
}

/** When each done step happened, for the progress bar. */
export function stepTimes(j: StaffJob): (Date | null)[] {
  if (j.kind === 'driver') return [parseTime(j.started_at), parseTime(j.completed_at)];
  return [parseTime(j.arrived_at), parseTime(j.started_at), parseTime(j.completed_at)];
}

// A cleaning job can't be completed until a while after it was started (a
// mis-tap or a shortcut otherwise): Settings → Team → Complete button wait,
// which the server puts on each team card (complete_lock_min, 0 = off). An
// older reply without it keeps the hour. Team jobs only.
const COMPLETE_LOCK_MS = 60 * 60_000;
export function completeOpensAt(j: StaffJob): Date | null {
  if (j.kind === 'driver' || j.job_status !== 'in_progress') return null;
  const lock = typeof j.complete_lock_min === 'number' ? j.complete_lock_min * 60_000 : COMPLETE_LOCK_MS;
  if (lock <= 0) return null;
  const s = parseTime(j.started_at);
  return s ? new Date(s.getTime() + lock) : null;
}

export function addressOf(j: StaffJob): { line1: string; line2: string } {
  const b = j.booking;
  const line1 = [b.unit_number, b.address].filter(Boolean).join(', ');
  const line2 = [b.postcode, b.city].filter(Boolean).join(' ');
  return { line1: line1 || line2, line2: line1 ? line2 : '' };
}

export function paymentOf(j: StaffJob): { text: string; due: boolean } {
  const b = j.booking;
  if ((b.balance_due ?? 0) > 0.009) {
    return b.pay_by_card
      ? { text: `Card on file · RM ${b.balance_due!.toFixed(2)}`, due: false }
      : { text: `RM ${b.balance_due!.toFixed(2)} to collect`, due: true };
  }
  return { text: 'Paid', due: false };
}

export const ymd = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** How far back the jobs page looks for an unfinished job that blocks later days. */
export const LOOK_BACK_DAYS = 30;

/** The range the jobs page loads for the week (Mon–Sun) around a day. */
export function jobsWeek(day: Date) {
  const d = new Date(day.getFullYear(), day.getMonth(), day.getDate());
  const mon = new Date(d.getTime() - ((d.getDay() + 6) % 7) * 86_400_000);
  const sun = new Date(mon.getFullYear(), mon.getMonth(), mon.getDate() + 6);
  return { from: ymd(new Date(mon.getTime() - LOOK_BACK_DAYS * 86_400_000)), to: ymd(sun) };
}

/** The saved copy's name for that week (lib/cache). */
export function jobsCacheName(day: Date) {
  const { from, to } = jobsWeek(day);
  return `jobs-${from}-${to}`;
}
