// Stops the late-job alerts on every teammate's phone, even where the app is
// closed. When anyone on the team taps Start Job or Complete, the server sends
// each team member's phone a hidden update (web _shared/fcm.ts syncStaffApp,
// data `jobs`). Android wakes the app for it without showing anything; this
// reloads the jobs and re-sets the alerts (lib/jobAlarms), so a job a teammate
// started stops ringing here too. The jobs are saved for the jobs page too, so
// the card already shows the teammate's tap when the app is opened.
//
// Defined in the app's first module (index.js): Android loads the app without
// any screen to run it. Same pattern as the customer app's lib/backgroundSync.
import * as Notifications from 'expo-notifications';
import { AppState } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import * as TaskManager from 'expo-task-manager';

import { ApiError, staffAlertAck, staffJobs, staffLogin, type JobsReply } from '@/lib/api';
import { isStaffLang, staffText, type StaffLang } from '@/lib/i18n';
import { writeCacheNow } from '@/lib/cache';
import { dismissDriverAlarm, jobAlarmsSettled, pickupIdsDue, pickupRinging, ringJobAlarm, stopPickupAlarms, syncJobAlarms } from '@/lib/jobAlarms';
import { jobsCacheName, jobsWeek, ymd } from '@/lib/jobs';
import { SESSION_KEY, type Session } from '@/lib/session';

export const JOBS_TASK = 'giokx-business-jobs';
const DAY = 86_400_000;
/** An on-time alert that arrives later than this is dropped. */
const LATE_MS = 2 * 60_000;

/** The jobs page, if it is open (the app sent to the background, not closed):
 *  shows a teammate's tap at once instead of flipping when you come back. */
let refreshed: ((name: string, reply: JobsReply) => void) | null = null;
export function onJobsRefreshed(fn: typeof refreshed) { refreshed = fn; }

/** The message's own data: FCM gives it as fields, or as a JSON string. */
export function payload(data: unknown): Record<string, unknown> {
  const d = (data ?? {}) as Record<string, any>;
  const inner = (d.data ?? d) as Record<string, any>;
  if (typeof inner.dataString === 'string') {
    try { return JSON.parse(inner.dataString); } catch { return {}; }
  }
  return inner;
}

/** A call with the saved session; a run-out token (12 h) signs in again
 *  quietly with the saved PIN, as the app does. Null when signed out. */
async function withSession<T>(fn: (token: string) => Promise<T>): Promise<T | null> {
  const raw = await SecureStore.getItemAsync(SESSION_KEY);
  if (!raw) return null;
  let s = JSON.parse(raw) as Session;
  try {
    return await fn(s.token);
  } catch (e) {
    if (!(e instanceof ApiError) || e.status !== 401) throw e;
    const { token, staff } = await staffLogin(s.host, s.pin);
    s = { ...s, token, staff };
    await SecureStore.setItemAsync(SESSION_KEY, JSON.stringify(s));
    return fn(s.token);
  }
}

/** Pick-up driver opened or touched the app while "team finished" rang: the
 *  "Ready for pick-up" pop-up shows. Only its OK stops the alert (here and on
 *  the server); until then it rings again 5 minutes later. */
let acking = false;
/** The jobs screen's "Ready for pick-up" pop-up; seen ids wait here until it's up. */
let seenFn: ((ids: string[]) => void) | null = null;
let seenWaiting: string[] = [];
export function onPickupSeen(fn: typeof seenFn) {
  seenFn = fn;
  if (fn && seenWaiting.length) { fn(seenWaiting); seenWaiting = []; }
}
export function showPickupPopup() {
  if (!pickupRinging()) return;
  const ids = pickupIdsDue();
  if (seenFn) seenFn(ids); else seenWaiting = [...new Set([...seenWaiting, ...ids])];
}
/** OK on the pop-up: stops here, on the driver's other phones and on the server. */
export async function ackPickupAlerts() {
  if (acking) return;
  acking = true;
  stopPickupAlarms();
  try { await withSession((tk) => staffAlertAck(tk)); } catch { /* the next touch or load tries again */ } finally { acking = false; }
}

export async function refreshJobAlarms() {
  const now = Date.now();
  // This week as the jobs page loads it (saved, so the next launch shows the
  // new status straight away), stretched to two days ahead for the alerts.
  const week = jobsWeek(new Date(now));
  const ahead = ymd(new Date(now + 2 * DAY));
  const from = week.from, to = ahead > week.to ? ahead : week.to;
  const reply = await withSession((tk) => staffJobs(tk, from, to));
  if (!reply) return;
  const name = jobsCacheName(new Date(now));
  const saved: JobsReply = { ...reply, jobs: reply.jobs.filter((j) => j.booking.booking_date <= week.to) };
  writeCacheNow(name, saved);
  refreshed?.(name, saved);
  syncJobAlarms(reply.jobs, reply.job_alerts, from, to, await alarmTitles());
  await jobAlarmsSettled();
}

async function alarmTitles() {
  const saved = await SecureStore.getItemAsync('giokx.business.lang');
  const lang: StaffLang = isStaffLang(saved) ? saved : 'en';
  return { start: staffText(lang, 'remind.start'), finish: staffText(lang, 'remind.finish'), pickup: staffText(lang, 'remind.pickup'), driver: staffText(lang, 'remind.driver') };
}

/** "Your driver has arrived" pop-ups waiting for the jobs screen (team
 *  assignment id + when the driver arrived). Kept on the phone, so one that
 *  rang while the app was closed still shows when it's opened. */
export type DriverPop = { id: string; at: number };
const POP_KEY = 'giokx.business.driverPop';
const POP_MS = 15 * 60_000;
let popFn: ((pops: DriverPop[]) => void) | null = null;
async function readPops(): Promise<DriverPop[]> {
  try {
    const list = JSON.parse((await SecureStore.getItemAsync(POP_KEY)) ?? '[]') as DriverPop[];
    return list.filter((p) => p && typeof p.id === 'string' && Date.now() - p.at < POP_MS);
  } catch { return []; }
}
async function addDriverPop(id: string, at: number) {
  const list = [...(await readPops()).filter((p) => p.id !== id), { id, at }];
  await SecureStore.setItemAsync(POP_KEY, JSON.stringify(list)).catch(() => {});
  popFn?.(list);
}
export function onDriverArrived(fn: typeof popFn) {
  popFn = fn;
  if (fn) void readPops().then((l) => { if (l.length) fn(l); });
}
/** These pop-ups were seen (OK here, or a teammate's): gone, alert and all. */
export async function dropDriverPops(ids: string[]) {
  for (const id of ids) dismissDriverAlarm(id);
  const left = (await readPops()).filter((p) => !ids.includes(p.id));
  await SecureStore.setItemAsync(POP_KEY, JSON.stringify(left)).catch(() => {});
}
/** OK on the pop-up: the whole team on those jobs stops (no 5-minute alert). */
export async function ackDriverArrived(ids: string[], appointmentIds: string[]) {
  await dropDriverPops(ids);
  for (const appointmentId of appointmentIds) {
    try { await withSession((tk) => staffAlertAck(tk, { kind: 'driver', appointmentId })); } catch { /* a later alert may still come */ }
  }
}
AppState.addEventListener('change', (st) => {
  if (st === 'active' && popFn) void readPops().then((l) => { if (l.length) popFn?.(l); });
});

const RUNG_KEY = 'giokx.business.rung';
const rungNow = new Set<string>();
/** True if this alert already rang on this phone (kept for the last 60).
 *  An alert is its id AND its run: the id alone (`…:pickup:1`) comes back when
 *  the same job's team taps Complete again (redone, or a team member reset),
 *  and that new run must ring. A run is told by its start (`at` less 5 minutes
 *  per alert before it); the server's two copies of one alert (the instant one
 *  from staff-update-status and the sweep's) start within a few seconds of
 *  each other, so anything within LATE_MS is the same run. */
async function alreadyRung(id: string, at: number) {
  const nth = Number(id.slice(id.lastIndexOf(':') + 1)) || 1;
  const run = at - (nth - 1) * 5 * 60_000;
  const same = (e: string) => {
    const i = e.lastIndexOf('@');
    return i > 0 && e.slice(0, i) === id && Math.abs(Number(e.slice(i + 1)) - run) <= LATE_MS;
  };
  if ([...rungNow].some(same)) return true;
  const key = `${id}@${run}`;
  rungNow.add(key);
  let list: string[] = [];
  try { list = JSON.parse((await SecureStore.getItemAsync(RUNG_KEY)) ?? '[]'); } catch { list = []; }
  if (list.some(same)) return true;
  await SecureStore.setItemAsync(RUNG_KEY, JSON.stringify([...list, key].slice(-60))).catch(() => {});
  return false;
}

/** A late-job alert sent on the minute by the server (web
 *  functions/staff-app-alerts): rings at once, open, in the background or closed. */
export async function ringFromPush(data: unknown) {
  const p = payload(data);
  if (p.ring !== '1' || typeof p.id !== 'string') return false;
  if (!(await SecureStore.getItemAsync(SESSION_KEY))) return true; // signed out: no alerts
  // Only on time: a phone whose push link was down gets the missed ones all at
  // once when it reconnects. One without `at` is from before that rule.
  const at = Number(p.at);
  if (!Number.isFinite(at) || Date.now() - at > LATE_MS) return true;
  // The server sends an alert's first ring twice (at once, and again from the
  // every-minute sweep in case the first was lost). Ring each alert once, even
  // if it was opened or swiped away in between.
  if (await alreadyRung(p.id, at)) return true;
  ringJobAlarm(p.id, p.kind === 'finish' || p.kind === 'pickup' || p.kind === 'driver' ? p.kind : 'start', String(p.date ?? ''), await alarmTitles(), at);
  // "Your driver has arrived": the jobs screen shows its pop-up now, or when
  // the app is next opened. The time is the driver's (each later alert is +5 min).
  // Open: "Ready for pick-up" shows its pop-up with the chime.
  if (p.kind === 'pickup' && AppState.currentState === 'active') showPickupPopup();
  if (p.kind === 'driver') {
    const nth = Number(p.id.slice(p.id.lastIndexOf(':') + 1)) || 1;
    await addDriverPop(p.id.split(':')[1], at - (nth - 1) * 5 * 60_000);
  }
  await jobAlarmsSettled();
  return true;
}

TaskManager.defineTask(JOBS_TASK, async ({ data }) => {
  if (await ringFromPush(data).catch(() => true)) return;
  if (payload(data).jobs !== '1') return;
  try { await refreshJobAlarms(); } catch { /* the app re-checks on opening anyway */ }
});

Notifications.registerTaskAsync(JOBS_TASK).catch(() => {});

