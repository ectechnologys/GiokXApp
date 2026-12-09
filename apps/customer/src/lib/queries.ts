// Cached server data for the signed-in customer (React Query). Screens read
// these hooks; pull-to-refresh and focus refetch keep them fresh.
import { dehydrate, focusManager, hydrate, QueryClient, useQuery } from '@tanstack/react-query';
import { File, Paths } from 'expo-file-system';
import { useEffect } from 'react';
import { AppState } from 'react-native';

import { ApiError, getBookings, getProfile } from '@/lib/api';
import { getAddons, getBookingConfig, getCoins, getPeakRules, getServices } from '@/lib/booking';
import { getAvatar } from '@/lib/extras';
import { useSession } from '@/lib/session';

const DAY = 24 * 60 * 60_000;

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      // Kept a day (not 5 minutes) so a screen opened again later, or the
      // next launch via the disk copy below, shows its last data at once.
      gcTime: DAY,
      retry: (count, err) => !(err instanceof ApiError && err.status === 401) && count < 2,
    },
  },
});

// ── Disk copy ────────────────────────────────────────────────────────────────
// Each launch used to start empty and wait ~1 s per server call before any
// screen had something to show. The last answers are saved to the app's own
// storage and loaded back before the first screen draws; they show straight
// away and refresh in the background (they load as stale). Booking chats and
// Customer Service are kept too, so a chat opens with its messages already
// there (2026-12-09). Live-moving data (slots, van ETA) and anything keyed by
// the sign-in token are left out.
const KEEP = new Set([
  'bookings', 'profile', 'coins', 'services', 'booking-config', 'peak-rules', 'addons', 'price-addons',
  'holidays', 'addon-options', 'app-ads', 'display-settings', 'site-sections', 'public-reviews', 'my-reviews', 'support',
  'chat', 'avatar',
]);
const CACHE_VERSION = 1;
const MAX_AGE = 7 * DAY;
const disk = new File(Paths.document, 'query-cache.json');

try {
  if (disk.exists) {
    const v = JSON.parse(disk.textSync());
    if (v?.v === CACHE_VERSION && Date.now() - v.at < MAX_AGE) hydrate(queryClient, v.state);
  }
} catch { /* a bad copy just means a cold start */ }

let saveTimer: ReturnType<typeof setTimeout> | null = null;
/** Writes the copy now (a background update may be stopped any moment). */
export function saveNow() {
  if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
  try {
    const state = dehydrate(queryClient, {
      shouldDehydrateQuery: q => q.state.status === 'success' && KEEP.has(String(q.queryKey[0])),
    });
    if (!state.queries.length) { if (disk.exists) disk.delete(); return; }
    disk.write(JSON.stringify({ v: CACHE_VERSION, at: Date.now(), state }));
  } catch { /* next change tries again */ }
}
function saveSoon() {
  if (saveTimer) return;
  saveTimer = setTimeout(saveNow, 2000);
}
// The chats check every few seconds; an answer that changed nothing keeps the
// same data object (React Query's structural sharing), so it isn't saved again.
const savedData = new WeakMap<object, unknown>();
queryClient.getQueryCache().subscribe(e => {
  if (e.type === 'added' || e.type === 'removed') { saveSoon(); return; }
  if (e.type !== 'updated' || e.action.type !== 'success' || !KEEP.has(String(e.query.queryKey[0]))) return;
  const data = e.query.state.data;
  if (savedData.has(e.query) && savedData.get(e.query) === data) return;
  savedData.set(e.query, data);
  saveSoon();
});

// ── Warm-up ──────────────────────────────────────────────────────────────────
// What Home, Book and the price list need, fetched together right after
// sign-in / launch instead of one screen at a time when each is opened.
// Booking add-ons for every service come too, so picking a service shows its
// extras without a wait.
export function usePrefetch(customerId: string | null | undefined) {
  useEffect(() => {
    if (!customerId) return;
    const q = queryClient;
    void q.prefetchQuery({ queryKey: ['booking-config'], queryFn: getBookingConfig, staleTime: 60_000 });
    void q.prefetchQuery({ queryKey: ['peak-rules'], queryFn: getPeakRules, staleTime: 5 * 60_000 });
    void q.fetchQuery({ queryKey: ['services'], queryFn: getServices, staleTime: 5 * 60_000 })
      .then(list => {
        for (const s of list) void q.prefetchQuery({ queryKey: ['addons', s.id], queryFn: () => getAddons(s.id), staleTime: 5 * 60_000 });
      })
      .catch(() => {});
  }, [customerId]);
}

// React Query's "window focus" for a phone app: coming back to the app counts
// as focus, so anything stale (settings changed on the web meanwhile) reloads.
focusManager.setEventListener(onFocus => {
  const sub = AppState.addEventListener('change', s => onFocus(s === 'active'));
  return () => sub.remove();
});

/** Signs the customer out when the server says the saved token is no longer
 *  accepted (expired, or signed in on another device). */
function useAuthed<T>(key: string, fn: (token: string) => Promise<T>) {
  const { session, signOut } = useSession();
  const token = session?.token;
  return useQuery({
    queryKey: [key, session?.customer.id],
    enabled: !!token,
    queryFn: async () => {
      try {
        return await fn(token!);
      } catch (e) {
        if (e instanceof ApiError && e.status === 401) await signOut();
        throw e;
      }
    },
  });
}

export const useBookings = () => useAuthed('bookings', t => getBookings(t).then(r => r.bookings ?? []));
export const useProfile = () => useAuthed('profile', getProfile);
export const useCoins = () => useAuthed('coins', getCoins);
/** The customer's profile photo URL (null = show the initial). Until the
 *  server has the photo feature this quietly stays null. */
export const useAvatar = () => useAuthed('avatar', t => getAvatar(t).catch(e => {
  if (e instanceof ApiError && e.status === 401) throw e;
  return null;
}));
