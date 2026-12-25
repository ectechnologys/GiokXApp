// Phone notifications and the in-app message sound.
//
// The server (customer-push on the web repo) sends to this phone's token:
// Android through Firebase (_shared/fcm.ts), iPhone straight through Apple
// (_shared/apns.ts). On iPhone the sound comes with each message (Team
// arrived uses arrived_ios.wav, its ring cut to under 30 s) and the server
// puts the data (channel, url) under "body", where the app reads it.
//
// On Android each kind of notification plays through its own
// channel, because on Android 8+ the sound belongs to the channel, not to the
// message; customers can also mute or change each channel in Settings.
//
// While the app is open the app plays the sound itself and shows its own
// banner — except a message for the chat that's on screen: that one plays the
// short in-app sound instead. Tapping a notification opens what it's about.
import { createAudioPlayer, type AudioPlayer } from 'expo-audio';
import Constants from 'expo-constants';
import * as Notifications from 'expo-notifications';
import { AndroidImportance, AndroidNotificationVisibility } from 'expo-notifications';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef } from 'react';
import { AppState, Platform } from 'react-native';
import { tenant } from '@/config/tenant';
import * as SecureStore from 'expo-secure-store';

import { callFunction } from '@/lib/api';

/** Channel ids are permanent on a phone once made (sound included): a new
 *  sound needs a new id, so they carry a version. The server uses the same. */
export const CHANNELS = [
  { id: 'messages_v1', name: 'Messages', sound: 'msg_push.wav', description: 'Chat messages from the team and customer service' },
  // Rings (L2 every 2 seconds). The sound runs 75 s and the server sends it
  // again every minute, so it rings without a gap for 3 rounds until the
  // customer opens the app (or taps it, or writes in the chat).
  { id: 'arrived_ring_v2', name: 'Team arrived', sound: 'arrived_loop.wav', description: 'Rings when your team has arrived' },
  { id: 'progress_v1', name: 'Cleaning progress', sound: 'status_progress.wav', description: 'Cleaning started and finished' },
  { id: 'booking_v1', name: 'Booking confirmed', sound: 'booking_confirmed.wav', description: 'Your booking is confirmed' },
  // No sound: messages that arrive while Team arrived is ringing, so they
  // don't cut the ringing short.
  { id: 'quiet_v1', name: 'While your team is arriving', sound: null, description: 'Messages that come in while Team arrived is ringing' },
  // The short sound for a message in the chat you're reading: played as a
  // notification so it follows the notification volume like every other
  // chime (the app's own player used the media volume, often near silent).
  // Removed again once played; no pop-up, no vibration (2026-12-17).
  { id: 'chat_open_v1', name: 'Open chat', sound: 'msg_inapp.wav', description: 'The short sound for a message in the chat you have open', quiet: true },
  // The message sound for a message that arrives live while the app is open
  // on another screen: the app plays it at once, about 2 s before the
  // message's notification comes (2026-12-17). The same file as Messages.
  { id: 'chat_sound_v1', name: 'Message sound in the app', sound: 'msg_push.wav', description: 'The message sound while the app is open', quiet: true },
  // The booking confirmed sound on the success screen of a booking made in
  // the app: the app's own player sometimes stayed silent, and the server's
  // Booking confirmed push is kept quiet after it, so some bookings got no
  // chime at all (2026-12-24). Same file as Booking confirmed.
  { id: 'booking_sound_v1', name: 'Booking sound in the app', sound: 'booking_confirmed.wav', description: 'The booking confirmed sound while the app is open', quiet: true },
] as const;

/** The chat on screen right now (its route), if any. */
let viewing: string | null = null;
/** Signed-in token, for telling the server a ring was seen. */
let session: string | null = null;
/** A Team arrived ring may be showing (cheap check before each touch). */
let mayRing = false;
/** Team arrived is sounding until about then (each round runs 75 s): no
 *  other sound meanwhile, from the app or a notification — a phone plays one
 *  at a time, and a new one cut the ringing short (2026-12-16). */
let ringingUntil = 0;
// On the phone, across restarts: the last notification tap acted on, and when
// each booking's ring was answered (a sent message) — so a tap seen again
// never rings a booking the customer already answered.
const TAP_KEY = 'ring_last_tap';
// Bumped on every answered ring, for screens that hide on a reply.
let answeredVersion = 0;
const answeredSubs = new Set<() => void>();
export const onRingAnswered = (f: () => void) => { answeredSubs.add(f); return () => { answeredSubs.delete(f); }; };
export const ringAnsweredVersion = () => answeredVersion;
const readStore = (k: string) => { try { return SecureStore.getItem(k.replace(/[^\w.-]/g, '_')); } catch { return null; } };
const writeStore = (k: string, v: string) => { try { SecureStore.setItem(k.replace(/[^\w.-]/g, '_'), v); } catch { /* best effort */ } };
export const answeredSince = (booking: string, at: number) => Number(readStore(`ring_answered_${booking}`) ?? 0) >= at;
const ringing = () => Date.now() < ringingUntil;
/** Team arrived quick replies are on (components/ArrivalReplies, 2026-12-16):
 *  the ring then stops only when the customer sends a message to the team —
 *  a quick reply or one typed in the chat (stopRinging) — not on opening the
 *  app, a touch or tapping the notification. On until the company's setting
 *  says otherwise (the default is on). */
let holdRing = true;
/** A Team arrived ring came in, or its notification was tapped (the quick
 *  replies show again if the customer had closed them). */
let ringListener: ((bookingId: string) => void) | null = null;
export function onArrivedRing(f: ((bookingId: string) => void) | null) { ringListener = f; }
/** Bookings whose Team arrived ring has reached this phone (this run of the
 *  app): the quick replies wait for it, so they show after the chime. */
const rang = new Map<string, number>();
let rangVersion = 0;
const rangSubs = new Set<() => void>();
export const onRang = (f: () => void) => { rangSubs.add(f); return () => { rangSubs.delete(f); }; };
export const rangVersionNow = () => rangVersion;
/** Rang since `since` (the Arrived tap; a few seconds' grace for the phone's
 *  clock against the server's). */
export const hasRung = (booking: string, since: number) => (rang.get(booking) ?? 0) >= since - 10_000;
const markRung = (b: string) => { rang.set(b, Date.now()); rangVersion++; rangSubs.forEach(f => f()); };
/** Opened, or back to the front: a Team arrived notification still showing
 *  rang while the app was closed — the quick replies show at once rather
 *  than wait for a ring this run of the app heard (2026-12-17). */
function rungWhileAway() {
  void showingRings().then(rings => { for (const r of rings) if (!rang.has(r.booking)) markRung(r.booking); });
}
const ringFor = (url: unknown) => {
  const b = typeof url === 'string' ? /^\/booking\/([^/]+)/.exec(url)?.[1] : undefined;
  if (b) markRung(b);
  // Already in that chat (writing their own message): don't cover it.
  if (b && viewing !== `/booking/${b}/chat`) ringListener?.(b);
};
export function setRingHold(on: boolean) {
  if (holdRing === on) return;
  holdRing = on;
  if (!on && session && AppState.currentState === 'active') stopShowingRings();
}
let confirmedAt = 0;

/** Where a tapped notification goes. A booking's own page (Team arrived,
 *  cleaning started / complete, booking confirmed) is Home: its card shows
 *  the crew's progress and the Message crew button. Chats and invoices open
 *  as they are. */
export function appRoute(url: string): string {
  return /^\/booking\/[^/]+\/?$/.test(url) ? '/' : url;
}

/** Open what a tapped notification (or the in-app banner) is about, from a
 *  clean start: whatever was open is closed first, so Back from a chat goes
 *  to the chat list (not to the chat tapped before), and from anything else
 *  to Home. */
export function openFromNotification(url: string) {
  if (!url.startsWith('/')) return;
  const to = appRoute(url);
  if (router.canDismiss()) router.dismissAll();
  if (to === '/') { router.navigate('/'); return; }
  if (to.endsWith('/chat') || to === '/support') router.navigate('/chats');
  router.push(to as never);
}

/** Something to show in the app's own banner (components/InAppBanner). */
export type Banner = { id: string; title: string; body: string; url: string };
let showBanner: ((b: Banner) => void) | null = null;
/** How long the in-app banner waits for the phone to start the chime. */
export const BANNER_WAIT_MS = 650;
export function onBanner(f: ((b: Banner) => void) | null) { showBanner = f; }

// While the app is open it plays every sound itself and shows its own banner;
// the notification only goes into the list, without a sound. Android's
// "Notification cooldown" (on by default on newer phones) lowers or skips the
// sound of notifications that come in close together; the app's own sounds
// aren't touched by it, so every message chimes. Team arrived still rings
// through Android (its long ringing sound).
Notifications.setNotificationHandler({
  handleNotification: async n => {
    const content = n.request.content;
    const data = content.data ?? {};
    const channel = String(data.channel ?? '');
    const url = typeof data.url === 'string' ? data.url : '';
    const quietly = { shouldShowBanner: false, shouldShowList: true, shouldPlaySound: false, shouldSetBadge: false };
    // Signed out on this phone: a notice still on its way shows nothing.
    if (signedOut) return { shouldShowBanner: false, shouldShowList: false, shouldPlaySound: false, shouldSetBadge: false };
    // The hidden update sent with each notification (lib/backgroundSync):
    // nothing to show.
    if (data.sync === '1') return { shouldShowBanner: false, shouldShowList: false, shouldPlaySound: false, shouldSetBadge: false };
    // The open chat's sound (playInChat): sounded, then removed.
    if (channel === 'chat_open_v1' || channel === 'chat_sound_v1' || channel === 'booking_sound_v1') return { shouldShowBanner: false, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false };
    // Our own early alert (alertEarly): sound it now.
    if (data.early === '1') {
      if (channel === 'arrived_ring_v2') { ringFor(url); ringingUntil = Date.now() + 80_000; mayRing = true; }
      return { shouldShowBanner: false, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false };
    }
    // The push for a tap the app already chimed for: nothing more. Team
    // arrived keeps the early ring sounding (posting this one over it, even
    // silently, would cut it); Started still shows its banner.
    const early = /^\/booking\/([^/]+)/.exec(url)?.[1];
    // (Still waiting for its chat notice: the push goes first, so it all goes now.)
    if (early && channel === 'arrived_ring_v2' && chimedEarly('arrived', early)) {
      fireStatus(early, content.title ?? undefined, content.body ?? undefined);
      ringFor(url);
      return { shouldShowBanner: false, shouldShowList: false, shouldPlaySound: false, shouldSetBadge: false };
    }
    if (early && channel === 'progress_v1' && (chimedEarly('started', early) || chimedEarly('completed', early))) {
      fireStatus(early, content.title ?? undefined, content.body ?? undefined);
      return { shouldShowBanner: false, shouldShowList: false, shouldPlaySound: false, shouldSetBadge: false };
    }
    // Not on screen (in the background, or woken by the hidden update after
    // being closed): the app can't play its own sounds or show its banner,
    // so let the phone show it like any notification, with the channel's
    // sound. Without this, a closed app that had been woken once posted
    // every later message silently.
    if (channel === 'arrived_ring_v2') ringFor(url);
    if (channel === 'arrived_ring_v2') ringingUntil = Date.now() + 80_000;
    // The team started: the arrival is over, so its ring ends and Started
    // plays its own chime (2026-12-16).
    if (channel === 'progress_v1') {
      const b = /^\/booking\/([^/]+)/.exec(url)?.[1];
      if (b) stopRinging(b);
    }
    if (AppState.currentState !== 'active') {
      if (channel === 'arrived_ring_v2') mayRing = true;
      return { shouldShowBanner: true, shouldShowList: true, shouldPlaySound: channel === 'arrived_ring_v2' || !ringing(), shouldSetBadge: false };
    }
    if (channel === 'arrived_ring_v2') {
      mayRing = true;
      return { shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false };
    }
    const message = channel === 'messages_v1' || (channel === 'quiet_v1' && (url.endsWith('/chat') || url === '/support'));
    // Already reading that chat: the message is right there, with the short
    // in-app sound (also played here in case the live connection is late).
    if (message && url === viewing) {
      if (channel === 'messages_v1' && firstCopy(url, 'push')) playInChat();
      return { shouldShowBanner: false, shouldShowList: false, shouldPlaySound: false, shouldSetBadge: false };
    }
    // Its live copy came first and already chimed and dropped down
    // (playElsewhere): this one only goes in the notification list.
    if (message && !firstCopy(url, 'push')) {
      return { shouldShowBanner: false, shouldShowList: true, shouldPlaySound: false, shouldSetBadge: false };
    }
    // quiet_v1: Team arrived is ringing, so no sound over it. Booking
    // confirmed: the success screen has just played it.
    // The phone plays the channel's own sound (the same files), as it does
    // with the app closed: the app's player sometimes stayed silent, Started
    // most of all (2026-12-17). Listed only, as the banner is the app's own.
    const sound = !ringing() && (channel === 'messages_v1' || channel === 'progress_v1'
      || (channel === 'booking_v1' && Date.now() - confirmedAt > 120_000));
    // The phone loads the sound before playing it, so the chime starts
    // 0.6-0.7 s after the notification (measured 2026-12-17). The banner
    // waits for it so the two land together; a silent one shows at once.
    // Messages are sound-only while the app is open, as WhatsApp on Android:
    // the unread dot on the Chat tab shows them (2026-12-25). Status updates
    // (driver, started, completed, booking confirmed) keep the banner.
    if (message) return { ...quietly, shouldPlaySound: sound };
    // Booking confirmed for a booking just made in the app: its success
    // screen already says so and chimed, so no banner over it (2026-12-25).
    // One an admin confirms still drops down with its chime.
    if (channel === 'booking_v1' && Date.now() - confirmedAt <= 120_000) return { ...quietly, shouldPlaySound: false };
    const banner = { id: n.request.identifier + ':' + n.date, title: content.title ?? '', body: content.body ?? '', url };
    if (sound) setTimeout(() => showBanner?.(banner), BANNER_WAIT_MS);
    else showBanner?.(banner);
    return { ...quietly, shouldPlaySound: sound };
  },
});

/** Team arrived notifications showing now: their ids and bookings. Android
 *  posts the closed-app ones under an id that carries the tag; the app posts
 *  its own with the data attached. */
async function showingRings(): Promise<{ id: string; booking: string }[]> {
  const list = await Notifications.getPresentedNotificationsAsync().catch(() => []);
  const out: { id: string; booking: string }[] = [];
  for (const n of list) {
    const id = n.request.identifier;
    const data = n.request.content.data ?? {};
    const fromTag = /arrived-([0-9a-f-]{36})/i.exec(id)?.[1];
    const fromData = data.channel === 'arrived_ring_v2' && typeof data.url === 'string' ? /^\/booking\/([^/]+)/.exec(data.url)?.[1] : undefined;
    const booking = fromTag ?? fromData;
    if (booking) out.push({ id, booking });
  }
  return out;
}

/** With the app open, any touch on the screen stops Team arrived ringing —
 *  and counts as seen, like tapping it (no more rounds). */
export function stopRingingOnTouch() {
  if (holdRing || !mayRing || AppState.currentState !== 'active') return;
  stopShowingRings();
}

/** Stop whatever Team arrived is ringing and tell the server it was seen. */
function stopShowingRings() {
  mayRing = false;
  ringingUntil = 0;
  void showingRings().then(rings => {
    const done = new Set<string>();
    for (const r of rings) {
      void Notifications.dismissNotificationAsync(r.id).catch(() => {});
      if (done.has(r.booking) || !session) continue;
      done.add(r.booking);
      void callFunction('customer-push', { action: 'ack', appointment_id: r.booking }, session).catch(() => {});
    }
  });
}

/** A chat screen is open: its messages don't also pop up as notifications. */
export function useViewingChat(url: string) {
  useFocusEffect(useCallback(() => {
    viewing = url;
    return () => { if (viewing === url) viewing = null; };
  }, [url]));
}

/** Channels an earlier version made and nothing sends to any more. */
const RETIRED = ['arrived_v1', 'arrived_ring_v1'];

async function makeChannels() {
  if (Platform.OS !== 'android') return;
  await Promise.all(RETIRED.map(id => Notifications.deleteNotificationChannelAsync(id).catch(() => {})));
  await Promise.all(CHANNELS.map(c => Notifications.setNotificationChannelAsync(c.id, {
    name: c.name,
    description: c.description,
    importance: 'quiet' in c ? AndroidImportance.DEFAULT : AndroidImportance.HIGH,
    sound: c.sound,
    ...('quiet' in c ? { enableVibrate: false } : { vibrationPattern: [0, 180, 120, 180] }),
    lockscreenVisibility: AndroidNotificationVisibility.PRIVATE,
  })));
}

let lastToken: string | null = null;
// Set by signing out, cleared by the next sign-in (register).
let signedOut = false;
// A sign-out still finishing: the next sign-in waits for it, so it can't
// switch off the new push address.
let unregistering: Promise<void> | null = null;

/** What the server needs to reach this phone. iPhone: Apple addresses the
 *  app by its bundle id, and each tenant's app has its own. Android sends its
 *  package name: from this version on it takes the hidden update sent with
 *  each notification (lib/backgroundSync), and the server sends that only to
 *  phones that sent one. */
const device = (t: string) => ({
  action: 'register', token: t, platform: Platform.OS,
  app_id: Platform.OS === 'ios' ? Constants.expoConfig?.ios?.bundleIdentifier : Constants.expoConfig?.android?.package,
});

async function register(token: string) {
  if (unregistering) await unregistering;
  signedOut = false;
  await makeChannels();
  let { status } = await Notifications.getPermissionsAsync();
  if (status !== 'granted') ({ status } = await Notifications.requestPermissionsAsync());
  if (status !== 'granted') return;
  const t = await Notifications.getDevicePushTokenAsync();
  if (typeof t.data !== 'string' || !t.data) return;
  lastToken = t.data;
  await callFunction('customer-push', device(t.data), token);
}

/** Signing out: this phone stops getting the account's notifications.
 *  Two ways, so one failing can't leave it ringing (2026-12-25: a phone kept
 *  its sign-up from 17 Dec through sign-outs): the server forgets this
 *  phone, and the phone switches off its own push address, so nothing sent
 *  to the old address arrives (the server drops an address FCM / Apple
 *  report as gone). The next sign-in gets a new address. */
export function unregisterPush(token: string): Promise<void> {
  signedOut = true;
  mayRing = false;
  ringingUntil = 0;
  void Notifications.dismissAllNotificationsAsync().catch(() => {});
  const run = (async () => {
    let t = lastToken;
    lastToken = null;
    if (!t) {
      // Not learnt yet this run (sign-in still registering, or it failed):
      // ask the phone, without asking the customer for permission.
      try {
        const { status } = await Notifications.getPermissionsAsync();
        if (status === 'granted') {
          const d = await Notifications.getDevicePushTokenAsync();
          if (typeof d.data === 'string' && d.data) t = d.data;
        }
      } catch { /* no Firebase / offline */ }
    }
    if (t) {
      await Promise.race([
        callFunction('customer-push', { action: 'unregister', token: t }, token).catch(() => {}),
        new Promise(r => setTimeout(r, 5000)),
      ]);
    }
    await Notifications.unregisterForNotificationsAsync().catch(() => {});
  })().finally(() => { unregistering = null; });
  unregistering = run;
  return run;
}

/** While signed in: ask once, register this phone, keep the token current,
 *  and open whatever a tapped notification is about. */
export function usePush(sessionToken: string | undefined) {
  useEffect(preloadSounds, []);
  useEffect(() => {
    rungWhileAway();
    const sub = AppState.addEventListener('change', st => { if (st === 'active') rungWhileAway(); });
    return () => sub.remove();
  }, []);
  useEffect(() => {
    session = sessionToken ?? null;
    if (!sessionToken) return;
    register(sessionToken).catch(() => { /* no Firebase, no permission, offline: try next launch */ });
    // Opening the app (or bringing it back to the front) stops Team arrived:
    // the customer has seen it. One that comes in while it's open stops at
    // the next touch (stopRingingOnTouch).
    if (!holdRing) stopShowingRings();
    const front = AppState.addEventListener('change', st => { if (st === 'active' && !holdRing) stopShowingRings(); });
    const sub = Notifications.addPushTokenListener(t => {
      if (typeof t.data !== 'string' || t.data === lastToken) return;
      lastToken = t.data;
      void callFunction('customer-push', device(t.data), sessionToken).catch(() => {});
    });
    return () => { sub.remove(); front.remove(); };
  }, [sessionToken]);

  const response = Notifications.useLastNotificationResponse();
  const handled = useRef<string | null>(null);
  useEffect(() => {
    if (!sessionToken || !response) return;
    const id = response.notification.request.identifier;
    const tapKey = `${id}@${response.notification.date}`;
    if (handled.current === tapKey) return;
    handled.current = tapKey;
    // Android hands the last tap back each time the app restarts: act once.
    const replay = readStore(TAP_KEY) === tapKey;
    if (replay) return;
    writeStore(TAP_KEY, tapKey);
    const data = response.notification.request.content.data ?? {};
    const url = data.url;
    if (typeof url === 'string') setTimeout(() => openFromNotification(url), 0);
    // Tapped Team arrived: they've seen it, so no more rings.
    const booking = typeof url === 'string' ? /^\/booking\/([^/]+)/.exec(url)?.[1] : undefined;
    if (data.channel === 'arrived_ring_v2') ringFor(url);
    // Android takes a tapped notification away, and its sound with it. With
    // quick replies on, the customer hasn't answered yet: ring on.
    if (data.channel === 'arrived_ring_v2' && booking && holdRing && Platform.OS === 'android'
      && !answeredSince(booking, response.notification.date)) {
      const c = response.notification.request.content;
      ringingUntil = Date.now() + 80_000;
      void Notifications.scheduleNotificationAsync({
        identifier: `arrived-${booking}`,
        content: { title: c.title ?? '', body: c.body ?? '', data: { channel: 'arrived_ring_v2', url }, sound: 'arrived_loop.wav' },
        trigger: { channelId: 'arrived_ring_v2' },
      }).catch(() => {});
    }
    if (data.channel === 'arrived_ring_v2' && booking && !holdRing) {
      void callFunction('customer-push', { action: 'ack', appointment_id: booking }, sessionToken).catch(() => {});
    }
  }, [response, sessionToken]);
}

/** The customer wrote in a booking's chat: they know the team is there, so
 *  Team arrived stops ringing now (the server stops the next rounds). Only
 *  the customer stops it: a tap, or this. Android posts it under the tag;
 *  iPhone under the collapse id the server gives it (the same text), and
 *  the ones the app posted itself carry the booking in their data. */
/** With the app open, the team's Arrived / Started tap reaches it live a few
 *  seconds before its push: chime now, through the same channel (and sound)
 *  the push would use, and let the push pass quietly (2026-12-17). */
const earlyAt = new Map<string, number>();
const earlyDone = new Set<string>();
const chimedEarly = (kind: 'arrived' | 'started' | 'completed', booking: string) => Date.now() - (earlyAt.get(`${kind}:${booking}`) ?? 0) < 45_000;
type StatusKind = 'arrived' | 'started' | 'completed';
/** Status taps waiting for their chat notice, by booking. */
const pendingStatus = new Map<string, { kind: StatusKind; title: string; body: string; timer: ReturnType<typeof setTimeout> }>();
/** Bookings whose chime is on its way: when it's heard (Home's step waits). */
const statusShowAt = new Map<string, number>();
const statusSubs = new Set<(booking: string) => void>();
/** The server posts the step's chat notice (Your team has arrived…) a moment
 *  after the tap reaches the app: the chime waits for it, up to this long, so
 *  the chime, the drop-down, the chat message, its line in the Chats list and
 *  Home's tick all come together (2026-12-17). No notice (switched off, chat
 *  closed): the chime goes alone after this. */
const NOTICE_WAIT_MS = 2500;
/** The phone takes about 0.3 s to start a status chime. */
export const STATUS_LAG_MS = 300;

/** A fresh team tap on one of this customer's bookings (Arrived, Started,
 *  Completed): its chime and drop-down, with its chat notice. Returns true
 *  when the app takes the alert (its push then passes quietly). */
export function alertEarly(kind: StatusKind, booking: string, tapAt: string, title: string, body: string): boolean {
  if (Platform.OS !== 'android' || AppState.currentState !== 'active') return false;
  const once = `${kind}:${booking}:${tapAt}`;
  if (earlyDone.has(once)) return false;
  earlyDone.add(once);
  earlyAt.set(`${kind}:${booking}`, Date.now());
  if (kind !== 'arrived') stopRinging(booking);
  const old = pendingStatus.get(booking);
  if (old) clearTimeout(old.timer);
  pendingStatus.set(booking, { kind, title, body, timer: setTimeout(() => fireStatus(booking), NOTICE_WAIT_MS) });
  // Its notice already came (it overtook the tap): the chime goes now.
  const n = noticeSeen.get(booking);
  if (n && Date.now() - n.at < 5000 && fitsNotice(kind, n.notice)) {
    noticeSeen.delete(booking);
    fireStatus(booking, n.title, n.body);
  }
  return true;
}
const fitsNotice = (kind: StatusKind, notice: string) => notice === '*' || notice === kind || (kind === 'completed' && notice === 'review');
/** Step notices that came in with no tap waiting yet, by booking. */
const noticeSeen = new Map<string, { notice: string; at: number; title: string; body: string }>();

/** Still waiting for this booking's chime (Home's step holds its tick). */
export const statusHeld = (booking: string) => pendingStatus.has(booking) || (statusShowAt.get(booking) ?? 0) > Date.now();
/** Called with the booking when its status chime is heard. */
export function onStatusShown(f: (booking: string) => void) { statusSubs.add(f); return () => { statusSubs.delete(f); }; }

/** The step's chat notice came in live (lib/live): the chime and drop-down go
 *  now, with the notice's own words. Returns how long the notice should stay
 *  off screen (until the chime is heard), or null when nothing was waiting. */
export function statusNoticeArrived(booking: string, notice: string, title: string, body: string): number | null {
  const p = pendingStatus.get(booking);
  if (!p) { noticeSeen.set(booking, { notice, at: Date.now(), title, body }); return null; }
  if (!fitsNotice(p.kind, notice)) return null;
  fireStatus(booking, title || p.title, body || p.body);
  return STATUS_LAG_MS;
}

function fireStatus(booking: string, title?: string, body?: string) {
  const p = pendingStatus.get(booking);
  if (!p) return;
  clearTimeout(p.timer);
  pendingStatus.delete(booking);
  const arrived = p.kind === 'arrived';
  const url = `/booking/${booking}`;
  const b = { id: `status:${booking}:${Date.now()}`, title: title || p.title, body: body || p.body, url };
  statusShowAt.set(booking, Date.now() + STATUS_LAG_MS);
  void Notifications.scheduleNotificationAsync({
    identifier: arrived ? `arrived-${booking}` : `status-${booking}`,
    content: {
      title: b.title, body: b.body,
      data: { channel: arrived ? 'arrived_ring_v2' : 'progress_v1', url, early: '1' },
      sound: arrived ? 'arrived_loop.wav' : 'status_progress.wav',
    },
    trigger: { channelId: arrived ? 'arrived_ring_v2' : 'progress_v1' },
  }).catch(() => {});
  setTimeout(() => {
    statusShowAt.delete(booking);
    showBanner?.(b);
    statusSubs.forEach(f => f(booking));
  }, STATUS_LAG_MS);
}

export function stopRinging(bookingId: string) {
  ringingUntil = 0;
  writeStore(`ring_answered_${bookingId}`, String(Date.now()));
  answeredVersion++;
  answeredSubs.forEach(f => f());
  void Notifications.dismissNotificationAsync(`arrived-${bookingId}`).catch(() => {});
  void showingRings().then(rings => {
    for (const r of rings) if (r.booking === bookingId) void Notifications.dismissNotificationAsync(r.id).catch(() => {});
  });
}

// ── In-app sounds ────────────────────────────────────────────────────────────

const SOUNDS = {
  chat: require('../../assets/sounds/msg_inapp.wav'),
  push: require('../../assets/sounds/msg_push.wav'),
  progress: require('../../assets/sounds/status_progress.wav'),
  booking: require('../../assets/sounds/booking_confirmed.wav'),
};
const players: Partial<Record<keyof typeof SOUNDS, AudioPlayer>> = {};

const playerFor = (sound: keyof typeof SOUNDS) => (players[sound] ??= createAudioPlayer(SOUNDS[sound]));
/** Load every chime when the app opens: one made on the spot was told to play
 *  before it had loaded and stayed silent — always so for Started, which
 *  comes once a visit (2026-12-16). */
function preloadSounds() {
  try { (Object.keys(SOUNDS) as (keyof typeof SOUNDS)[]).forEach(playerFor); } catch { /* nicety */ }
}
function play(sound: keyof typeof SOUNDS) {
  if (ringing()) return;
  try {
    const p = playerFor(sound);
    // Back to the start first, then play: playing before the rewind had
    // finished left a chime that had played once at its end, silent (2026-12-17).
    if (p.isLoaded) { void p.seekTo(0).then(() => p.play(), () => p.play()); return; }
    // Still loading: play the moment it's ready.
    const sub = p.addListener('playbackStatusUpdate', st => {
      if (!st.isLoaded) return;
      sub.remove();
      p.play();
    });
  } catch { /* sound is a nicety */ }
}

const played = new Set<string>();
let chatChimeAt = 0;

/** Each message comes twice: live as it's sent, and as its notification,
 *  which can be several seconds behind (3 s seen, 2026-12-17). The
 *  notification doesn't say which message it is, so the two are paired up
 *  per chat: a copy whose other half arrived (and chimed) in the last 15 s
 *  is the same message and stays quiet; several messages from one source
 *  each still chime. Before this a late notification chimed a second time. */
const PAIR_MS = 15_000;
const unpaired = new Map<string, { live: number[]; push: number[] }>();
function firstCopy(chat: string, from: 'live' | 'push'): boolean {
  const now = Date.now();
  const q = unpaired.get(chat) ?? { live: [], push: [] };
  q.live = q.live.filter(t => now - t < PAIR_MS);
  q.push = q.push.filter(t => now - t < PAIR_MS);
  unpaired.set(chat, q);
  const other = from === 'live' ? q.push : q.live;
  if (other.length) { other.shift(); return false; }
  q[from].push(now);
  return true;
}

/** The open chat's sound, once per message: the live message and its
 *  notification both ask for it, whichever comes first plays. */
function playInChat(): boolean {
  if (Date.now() - chatChimeAt < 2500) return false;
  chatChimeAt = Date.now();
  return soundOnly('chat');
}

/** Android: the sound through the notification volume (its own quiet
 *  channel), like every other chime; taken away again once it has played.
 *  Returns true when it plays that way (it starts about 0.7 s later). */
function soundOnly(sound: 'chat' | 'push' | 'booking'): boolean {
  if (Platform.OS !== 'android') { play(sound); return false; }
  if (ringing()) return false;
  const channelId = sound === 'chat' ? 'chat_open_v1' : sound === 'booking' ? 'booking_sound_v1' : 'chat_sound_v1';
  const file = sound === 'chat' ? 'msg_inapp.wav' : sound === 'booking' ? 'booking_confirmed.wav' : 'msg_push.wav';
  const id = `${channelId}-${Date.now()}`;
  void Notifications.scheduleNotificationAsync({
    identifier: id,
    content: { title: tenant.name, body: '', data: { channel: channelId }, sound: file },
    trigger: { channelId },
  }).then(() => setTimeout(() => { void Notifications.dismissNotificationAsync(id).catch(() => {}); }, 3500), () => play(sound));
  return true;
}

let elsewhereAt = 0;
/** A message from the team or customer service arrived live while the app is
 *  open on another screen (not its chat): the message sound at once (no
 *  drop-down since 2026-12-25), as its notification would bring them about 2 s later
 *  (2026-12-17). Its notification then only goes in the list (firstCopy).
 *  Returns true when the chime is on its way (the message's line in the
 *  Chats list then waits BANNER_WAIT_MS for it). */
export function playElsewhere(chat: string, messageId: string, banner: { title: string; body: string }): boolean {
  const key = `${chat}|${messageId}`;
  if (played.has(key) || AppState.currentState !== 'active' || ringing()) return false;
  const url = chatRoute(chat);
  if (!url || url === viewing) return false;
  played.add(key);
  // Its notification came first and did all this already.
  if (!firstCopy(url, 'live')) return false;
  const chimes = Date.now() - elsewhereAt >= 2500;
  if (chimes) elsewhereAt = Date.now();
  // Sound only, no banner (as WhatsApp on Android, 2026-12-25).
  void banner;
  return chimes && soundOnly('push');
}
/** The phone starts a notification's sound about 0.75 s after it's posted
 *  (measured 2026-12-17): a chiming message shows that much later, so the
 *  bubble and the chime come together (lib/live). */
export const CHIME_LAG_MS = 750;

/** Live chat key (`b:<booking>` / `s:support`) → that chat's route. */
const chatRoute = (key: string) => key === 's:support' ? '/support' : key.startsWith('b:') ? `/booking/${key.slice(2)}/chat` : '';

/** A message from the team or customer service just arrived live while its
 *  chat is on screen: the short in-app sound, once per message. Anywhere else
 *  in the app its notification brings the banner and the message sound. */
/** This chat (`b:<booking>` / `s:support`) is the one on screen. */
export const viewingChat = (chat: string) => !!viewing && chatRoute(chat) === viewing;

/** Returns true when it started the chime (the message then waits for it). */
export function playIncoming(messageId: string): boolean {
  if (played.has(messageId) || AppState.currentState !== 'active') return false;
  if (!viewing || chatRoute(messageId.split('|')[0]) !== viewing) return false;
  played.add(messageId);
  if (!firstCopy(viewing, 'live')) return false;
  return playInChat();
}

/** The customer's own booking just went through (Book → success screen). */
export function playBookingConfirmed() {
  confirmedAt = Date.now();
  soundOnly('booking');
}
