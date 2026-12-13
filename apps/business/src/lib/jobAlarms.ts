// Late-job alarms on the phone, as the staff web page (web repo:
// src/lib/staffReminders.ts + StaffApp's alarm loop), team jobs only:
//
//   start   Start Job not tapped (still pending or Arrived): from the booking's
//           start time.
//   finish  started but Complete not tapped: from when Start Job was tapped
//           plus the booking's service length (duration_hrs — buffer time is
//           not part of it), not the booking's end time.
//
// An alert then, and again every 5 minutes until the job's button is tapped
// (the web stops after three; Edward wants it to keep going). Each plays the
// sound twice (job_rising_x2.wav) and clears itself just before the next. Each
// follows Settings → Team → Late job alerts. They are ordinary notifications
// set on the phone itself, so they come with the app closed and the phone
// locked. Android may hand those out minutes late, so the server also sends
// each one on the minute (web functions/staff-app-alerts → ringJobAlarm);
// the phone's own copy is the backup for a phone without internet. Every time the jobs list changes (a load, a tap, a live
// update) the set is worked out again: a job that is started or completed
// loses its alarms at once, and one that is started gets its finish alarms.
import * as Notifications from 'expo-notifications';
import { AndroidImportance, AndroidNotificationVisibility } from 'expo-notifications';
import { Platform } from 'react-native';

import type { StaffJob } from '@/lib/api';
import { parseTime } from '@/lib/jobs';

/** Its own channel (so it can be muted apart from messages), with its own
 *  sound. A new sound needs a new channel id: Android keeps a channel's sound. */
const CHANNEL = { id: 'job_ring_v2', name: 'Late job alerts', description: 'When a job should have started or finished', sound: 'job_rising_x2.wav' };
const OLD_CHANNELS = ['job_chime_v1', 'job_ring_v1'];
const PREFIX = 'job-alarm:';
const REPEAT_MS = 5 * 60_000;
/** How far the server's clock may be ahead of the phone's. */
const SKEW_MS = 60_000;
/** Android lets one app keep about 500 waiting, so each job gets the next
 *  3 hours of chimes, for jobs due in the next 2 days; every load of the jobs
 *  (each open, and every 15 s while open) tops them up again. */
const RUN_MS = 3 * 3_600_000;
const SOON_MS = 48 * 3_600_000;
/** Never set one for a moment that has (all but) passed: it would ring at once. */
const LEAD_MS = 5_000;

export type JobAlerts = { start?: boolean; finish?: boolean; pickup?: boolean } | undefined;
export type AlarmTitles = { start: string; finish: string; pickup: string; driver: string };
/** driver: the pick-up driver arrived after the team finished (server only, rung twice). */
type Kind = 'start' | 'finish' | 'pickup' | 'driver';

/** 'YYYY-MM-DD' + 'HH:MM' → the phone's local time (the web's localMs). */
function localMs(date: string, time: string): number | null {
  const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(date ?? ''));
  const t = /^(\d{1,2}):(\d{2})/.exec(String(time ?? ''));
  if (!d || !t) return null;
  return new Date(+d[1], +d[2] - 1, +d[3], +t[1], +t[2], 0, 0).getTime();
}

type Planned = { id: string; at: number; kind: Kind; date: string };

/** Android mutes an app's second sound within about a second of its first
 *  ("Muting recently noisy") and delivers these alerts in batches, so two late
 *  jobs would ring as one. Only the first unfinished job rings — staff move
 *  jobs on in order anyway (and the web sounds one alarm at a time); when it is
 *  completed, the next one takes over. */

/** Every alarm still to come for these jobs. */
export function plan(jobs: StaffJob[], alerts: JobAlerts, now: number): Planned[] {
  const out: Planned[] = [];
  // As the web: today's and yesterday's jobs (an evening job runs past
  // midnight) and anything ahead — never an old job left unfinished.
  const y = new Date(now - 86_400_000);
  const yesterday = `${y.getFullYear()}-${String(y.getMonth() + 1).padStart(2, '0')}-${String(y.getDate()).padStart(2, '0')}`;
  const first = jobs
    // Late start only once the team has tapped Arrived; late complete only
    // once they've tapped Start. A job still Pending rings nothing.
    .filter((j) => j.kind === 'team' && (j.job_status === 'arrived' || j.job_status === 'in_progress') && j.booking.booking_date >= yesterday)
    .sort((a, b) => a.booking.booking_date.localeCompare(b.booking.booking_date)
      || (a.booking.start_time ?? '').localeCompare(b.booking.start_time ?? '') || a.assignment_id.localeCompare(b.assignment_id))[0];
  for (const j of first ? [first] : []) {
    const start = localMs(j.booking.booking_date, j.booking.start_time);
    if (start == null) continue;
    const hrs = Number(j.booking.duration_hrs);
    const length = Number.isFinite(hrs) && hrs > 0 ? Math.round(hrs * 60) * 60_000 : null;
    const started = j.job_status === 'in_progress';
    // From the actual Start tap; the booking's start if the tap has no time
    // yet (made offline, still waiting to be sent).
    const tapped = parseTime(j.started_at)?.getTime() ?? NaN;
    const end = length == null ? null : (Number.isFinite(tapped) ? tapped : start) + length;
    const kind = started ? 'finish' : 'start';
    if (kind === 'start' ? alerts?.start === false : alerts?.finish === false) continue;
    const due = started ? end : start;
    if (due == null) continue;
    if (due > now + SOON_MS) continue;
    // From the first, even ones already due: Android may deliver a chime a
    // few minutes late, and one still waiting must not be taken back.
    const until = Math.max(now, due) + RUN_MS;
    for (let n = 0; ; n++) {
      const at = due + n * REPEAT_MS;
      if (at > until) break;
      out.push({ id: `${PREFIX}${j.assignment_id}:${kind}:${n + 1}`, at, kind, date: j.booking.booking_date });
    }
  }
  // Pick-up drivers: once the whole team has tapped Complete, until the driver
  // opens or touches the app (acked) or taps On the way. A driver already On
  // the way or Arrived hears two (at once and 5 minutes later), as the server
  // (web staff-app-alerts) sends them. The one waiting longest.
  const twoOnly = (j: StaffJob) => j.job_status !== 'pending';
  const waiting = alerts?.pickup === false ? undefined : jobs
    .filter((j) => j.kind === 'driver' && j.driver_leg === 'pickup' && j.booking.booking_date >= yesterday)
    .map((j) => ({ j, done: parseTime(j.team_time?.completed_at)?.getTime() ?? NaN }))
    // Seen counts only after this finish: a team redone or changed since rings again.
    .filter((x) => Number.isFinite(x.done) && !seenSince(x.j.assignment_id, parseTime(x.j.alert_ack_at)?.getTime(), x.done))
    // Its two have gone (the second's 5 minutes are up).
    .filter((x) => !twoOnly(x.j) || now < x.done + 2 * REPEAT_MS)
    .sort((a, b) => a.done - b.done || a.j.assignment_id.localeCompare(b.j.assignment_id))[0];
  if (waiting) {
    const until = Math.max(now, waiting.done) + RUN_MS;
    for (let n = 0; n < (twoOnly(waiting.j) ? 2 : Infinity); n++) {
      const at = waiting.done + n * REPEAT_MS;
      if (at > until) break;
      out.push({ id: `${PREFIX}${waiting.j.assignment_id}:pickup:${n + 1}`, at, kind: 'pickup', date: waiting.j.booking.booking_date });
    }
  }
  return out;
}

/** Pick-ups this phone has marked seen, and when (until the server's answer says so too). */
const acked = new Map<string, number>();
function seenSince(id: string, serverSeen: number | undefined, done: number) {
  const seen = Math.max(serverSeen ?? 0, acked.get(id) ?? 0);
  return seen >= done;
}
/** Pick-up alerts due now, from the last update. */
let pickupsDue: string[] = [];
/** A pick-up alert is ringing (until OK on the "Ready for pick-up" pop-up). */
export function pickupRinging() { return pickupsDue.length > 0; }
/** A pick-up alert went off on its own while the app was open: it's ringing. */
export function notePickupRinging(id: string) {
  const asg = id.split(':')[1];
  if (id.startsWith(PREFIX) && id.includes(':pickup:') && asg && !pickupsDue.includes(asg)) pickupsDue = [...pickupsDue, asg];
}
/** The pick-ups whose alert is ringing now. */
export function pickupIdsDue() { return pickupsDue; }

/** "Your driver has arrived" was seen (here or by a teammate): its alert goes. */
export function dismissDriverAlarm(assignmentId: string) {
  chain = chain.then(async () => {
    for (const n of await Notifications.getPresentedNotificationsAsync()) {
      if (n.request.identifier.startsWith(`${PREFIX}${assignmentId}:driver:`)) await Notifications.dismissNotificationAsync(n.request.identifier);
    }
  }).catch(() => {});
}

/** OK on "Ready for pick-up": the pick-up alerts stop here. */
export function stopPickupAlarms(): string[] {
  const was = pickupsDue;
  for (const a of pickupsDue) acked.set(a, Date.now());
  pickupsDue = [];
  chain = chain.then(async () => {
    for (const n of await Notifications.getAllScheduledNotificationsAsync()) {
      if (n.identifier.startsWith(PREFIX) && n.identifier.includes(':pickup:')) await Notifications.cancelScheduledNotificationAsync(n.identifier);
    }
    for (const n of await Notifications.getPresentedNotificationsAsync()) {
      const i = n.request.identifier;
      if (i.startsWith(PREFIX) && i.includes(':pickup:')) await Notifications.dismissNotificationAsync(i);
    }
  }).catch(() => {});
  return was;
}

async function makeChannel() {
  if (Platform.OS !== 'android') return;
  for (const id of OLD_CHANNELS) await Notifications.deleteNotificationChannelAsync(id).catch(() => {}); // earlier sounds
  await Notifications.setNotificationChannelAsync(CHANNEL.id, {
    name: CHANNEL.name,
    description: CHANNEL.description,
    importance: AndroidImportance.HIGH,
    sound: CHANNEL.sound,
    vibrationPattern: [0, 200, 100, 200, 100, 200],
    lockscreenVisibility: AndroidNotificationVisibility.PUBLIC,
  });
}

/** One update at a time, so two quick changes can't set an alarm twice. */
let chain: Promise<unknown> = Promise.resolve();

/** Match the phone's alarms to the jobs on screen. `from`–`to`: the days the
 *  list covers — alarms for jobs outside them are left as they are. */
export function syncJobAlarms(jobs: StaffJob[], alerts: JobAlerts, from: string, to: string, titles: AlarmTitles) {
  // Which pick-ups ring now is known at once (coming into the app checks it
  // straight after this), before the queued alarm updates below.
  const now = Date.now();
  const want = plan(jobs, alerts, now);
  // The server's clock may be a little ahead of the phone's: an alert it just
  // rang counts as due here too (or this would clear it mid-chime).
  pickupsDue = [...new Set(want.filter((p) => p.kind === 'pickup' && p.at <= now + SKEW_MS).map((p) => p.id.split(':')[1]))];
  chain = chain.then(async () => {
    const wantIds = new Set(want.map((p) => p.id));
    const set = (await Notifications.getAllScheduledNotificationsAsync()).filter((n) => n.identifier.startsWith(PREFIX));
    // One set for an earlier sound (another channel) is set again on this one.
    const current = (n: { content: { data?: Record<string, unknown> | null } }) => n.content.data?.ch === CHANNEL.id && n.content.data?.v === '4';
    const have = new Map(set.filter(current).map((n) => [n.identifier, n]));
    for (const n of set) {
      const date = String(n.content.data?.date ?? '');
      const inRange = !date || (date >= from && date <= to);
      if ((inRange && !wantIds.has(n.identifier)) || !current(n)) await Notifications.cancelScheduledNotificationAsync(n.identifier);
    }
    // On screen: only the newest alert for each job keeps ringing, and a job
    // that was started or completed stops at once.
    const shown = (await Notifications.getPresentedNotificationsAsync()).filter((n) => n.request.identifier.startsWith(PREFIX));
    const jobOf = (id: string) => id.split(':').slice(0, 3).join(':');
    const due = new Set(want.filter((p) => p.at <= now + SKEW_MS).map((p) => jobOf(p.id)));
    const newest = new Map<string, number>();
    for (const n of shown) newest.set(jobOf(n.request.identifier), Math.max(newest.get(jobOf(n.request.identifier)) ?? 0, n.date));
    for (const n of shown) {
      const job = jobOf(n.request.identifier);
      // "Driver has arrived" comes only from the server (two, 5 minutes apart)
      // and isn't in this phone's plan: it stays until it times out or is cleared.
      if (job.endsWith(':driver') && current(n.request)) continue;
      if (!due.has(job) || n.date < (newest.get(job) ?? 0) || !current(n.request)) await Notifications.dismissNotificationAsync(n.request.identifier);
    }
    const missing = want.filter((p) => !have.has(p.id) && p.at > now + LEAD_MS);
    if (missing.length) await makeChannel();
    for (const p of missing) {
      await Notifications.scheduleNotificationAsync({
        identifier: p.id,
        content: {
          title: titles[p.kind],
          body: '',
          sound: CHANNEL.sound,
          data: { url: '/jobs', alarm: '1', timeout: String(REPEAT_MS - 10_000), ch: CHANNEL.id, v: '4', date: p.date },
        },
        trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: p.at, channelId: CHANNEL.id },
      });
    }
  }).catch(() => { /* no permission yet: the next change tries again */ });
}

/** The server's on-time copy of an alert (web functions/staff-app-alerts):
 *  ring it now, under the same id, and drop this phone's own copy, which
 *  Android may deliver minutes late. One already showing isn't rung again. */
export function ringJobAlarm(id: string, kind: Kind, date: string, titles: AlarmTitles, dueAt?: number) {
  if (!id.startsWith(PREFIX)) return;
  // Seen on this phone already (the server may not have heard yet).
  // (the team finished at the first alert: this one's time less 5 min per alert before it).
  if (kind === 'pickup' && dueAt != null
    && (acked.get(id.split(':')[1]) ?? 0) >= dueAt - (Number(id.slice(id.lastIndexOf(':') + 1)) - 1) * REPEAT_MS) return;
  if (kind === 'pickup' && !pickupsDue.includes(id.split(':')[1])) pickupsDue = [...pickupsDue, id.split(':')[1]];
  chain = chain.then(async () => {
    // This one and every earlier one still waiting (Android may hand out the
    // 8:25 alert after the server's 8:30 one).
    const [jobKey, nth] = [id.slice(0, id.lastIndexOf(':')), Number(id.slice(id.lastIndexOf(':') + 1))];
    for (const n of await Notifications.getAllScheduledNotificationsAsync()) {
      const i = n.identifier;
      if (i === id || (i.startsWith(`${jobKey}:`) && Number(i.slice(i.lastIndexOf(':') + 1)) < nth)) {
        await Notifications.cancelScheduledNotificationAsync(i).catch(() => {});
      }
    }
    const shown = (await Notifications.getPresentedNotificationsAsync()).filter((n) => n.request.identifier.startsWith(PREFIX));
    if (shown.some((n) => n.request.identifier === id)) return;
    // Never one older than the alert already showing for this job.
    const num = (i: string) => Number(i.slice(i.lastIndexOf(':') + 1));
    if (shown.some((n) => n.request.identifier.startsWith(`${jobKey}:`) && num(n.request.identifier) > nth)) return;
    // The job's earlier alert stops: only the newest rings.
    const job = id.split(':').slice(0, 3).join(':');
    for (const n of shown) if (n.request.identifier.startsWith(`${job}:`)) await Notifications.dismissNotificationAsync(n.request.identifier);
    await makeChannel();
    await Notifications.scheduleNotificationAsync({
      identifier: id,
      content: {
        title: titles[kind],
        body: '',
        sound: CHANNEL.sound,
        data: { url: '/jobs', alarm: '1', timeout: String(REPEAT_MS - 10_000), ch: CHANNEL.id, v: '4', date },
      },
      trigger: Platform.OS === 'android' ? { channelId: CHANNEL.id } : null,
    });
  }).catch(() => {});
}

/** Resolves once every update asked for so far is done (a background wake
 *  must not end before the alerts are re-set). */
export function jobAlarmsSettled() { return chain.then(() => {}, () => {}); }

/** Signing out: this phone stops ringing for that person's jobs. */
export function clearJobAlarms() {
  chain = chain.then(async () => {
    const set = await Notifications.getAllScheduledNotificationsAsync();
    for (const n of set) if (n.identifier.startsWith(PREFIX)) await Notifications.cancelScheduledNotificationAsync(n.identifier);
    for (const n of await Notifications.getPresentedNotificationsAsync()) {
      if (n.request.identifier.startsWith(PREFIX)) await Notifications.dismissNotificationAsync(n.request.identifier);
    }
  }).catch(() => {});
}
