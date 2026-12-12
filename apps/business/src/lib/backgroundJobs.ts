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
import * as SecureStore from 'expo-secure-store';
import * as TaskManager from 'expo-task-manager';

import { ApiError, staffJobs, staffLogin, type JobsReply } from '@/lib/api';
import { staffText, type StaffLang } from '@/lib/i18n';
import { writeCacheNow } from '@/lib/cache';
import { jobAlarmsSettled, ringJobAlarm, syncJobAlarms } from '@/lib/jobAlarms';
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

export async function refreshJobAlarms() {
  const raw = await SecureStore.getItemAsync(SESSION_KEY);
  if (!raw) return;
  let s = JSON.parse(raw) as Session;
  const now = Date.now();
  // This week as the jobs page loads it (saved, so the next launch shows the
  // new status straight away), stretched to two days ahead for the alerts.
  const week = jobsWeek(new Date(now));
  const ahead = ymd(new Date(now + 2 * DAY));
  const from = week.from, to = ahead > week.to ? ahead : week.to;
  let reply;
  try {
    reply = await staffJobs(s.token, from, to);
  } catch (e) {
    if (!(e instanceof ApiError) || e.status !== 401) throw e;
    // Token ran out (12 h): sign in again quietly with the saved PIN, as the app does.
    const { token, staff } = await staffLogin(s.host, s.pin);
    s = { ...s, token, staff };
    await SecureStore.setItemAsync(SESSION_KEY, JSON.stringify(s));
    reply = await staffJobs(s.token, from, to);
  }
  const name = jobsCacheName(new Date(now));
  const saved: JobsReply = { ...reply, jobs: reply.jobs.filter((j) => j.booking.booking_date <= week.to) };
  writeCacheNow(name, saved);
  refreshed?.(name, saved);
  syncJobAlarms(reply.jobs, reply.job_alerts, from, to, await alarmTitles());
  await jobAlarmsSettled();
}

async function alarmTitles() {
  const lang = ((await SecureStore.getItemAsync('giokx.business.lang')) === 'ms' ? 'ms' : 'en') as StaffLang;
  return { start: staffText(lang, 'remind.start'), finish: staffText(lang, 'remind.finish') };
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
  ringJobAlarm(p.id, p.kind === 'finish' ? 'finish' : 'start', String(p.date ?? ''), await alarmTitles());
  await jobAlarmsSettled();
  return true;
}

TaskManager.defineTask(JOBS_TASK, async ({ data }) => {
  if (await ringFromPush(data).catch(() => true)) return;
  if (payload(data).jobs !== '1') return;
  try { await refreshJobAlarms(); } catch { /* the app re-checks on opening anyway */ }
});

Notifications.registerTaskAsync(JOBS_TASK).catch(() => {});

