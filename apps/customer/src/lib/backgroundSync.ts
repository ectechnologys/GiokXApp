// Keeps the phone's copy current while the app is closed or in the background.
// With each notification (a team status tap, a chat message) the server also
// sends a hidden "update" message (_shared/fcm.ts, data `sync`). Android wakes
// the app for it without showing anything; this downloads what changed and
// saves it (lib/queries disk copy), so opening the app shows the new status or
// message at once instead of a second later (2026-12-09).
//
// Defined in the app's first module (index.js): Android loads the app without
// any screen to run it.
import * as Notifications from 'expo-notifications';
import * as TaskManager from 'expo-task-manager';

import { getBookings } from '@/lib/api';
import { chatList, supportList } from '@/lib/extras';
import { queryClient, saveNow } from '@/lib/queries';
import { readSavedSession } from '@/lib/session';

export const SYNC_TASK = 'giokx-sync';

/** The message's own data: FCM gives it as fields, or as a JSON string. */
function payload(data: unknown): Record<string, unknown> {
  const d = (data ?? {}) as Record<string, any>;
  const inner = (d.data ?? d) as Record<string, any>;
  if (typeof inner.dataString === 'string') {
    try { return JSON.parse(inner.dataString); } catch { return {}; }
  }
  return inner;
}

export async function syncFrom(url: string) {
  const s = await readSavedSession();
  if (!s) return;
  const jobs: Promise<unknown>[] = [];
  const booking = /^\/booking\/([^/]+)/.exec(url)?.[1];
  if (booking) {
    jobs.push(getBookings(s.token).then(r => queryClient.setQueryData(['bookings', s.customer.id], r.bookings ?? [])));
    if (url.endsWith('/chat')) jobs.push(chatList(s.token, booking).then(d => queryClient.setQueryData(['chat', booking], d)));
  } else if (url === '/support') {
    jobs.push(supportList(s.token).then(d => queryClient.setQueryData(['support'], d)));
  }
  if (!jobs.length) return;
  await Promise.allSettled(jobs);
  saveNow();
}

TaskManager.defineTask(SYNC_TASK, async ({ data }) => {
  const p = payload(data);
  if (p.sync !== '1' || typeof p.url !== 'string') return;
  try { await syncFrom(p.url); } catch { /* the app refreshes on opening anyway */ }
});

Notifications.registerTaskAsync(SYNC_TASK).catch(() => {});
