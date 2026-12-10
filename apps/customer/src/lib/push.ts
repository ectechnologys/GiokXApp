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
] as const;

/** The chat on screen right now (its route), if any. */
let viewing: string | null = null;
/** Signed-in token, for telling the server a ring was seen. */
let session: string | null = null;
/** A Team arrived ring may be showing (cheap check before each touch). */
let mayRing = false;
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
    // The hidden update sent with each notification (lib/backgroundSync):
    // nothing to show.
    if (data.sync === '1') return { shouldShowBanner: false, shouldShowList: false, shouldPlaySound: false, shouldSetBadge: false };
    // Not on screen (in the background, or woken by the hidden update after
    // being closed): the app can't play its own sounds or show its banner,
    // so let the phone show it like any notification, with the channel's
    // sound. Without this, a closed app that had been woken once posted
    // every later message silently.
    if (AppState.currentState !== 'active') {
      if (channel === 'arrived_ring_v2') mayRing = true;
      return { shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false };
    }
    if (channel === 'arrived_ring_v2') {
      mayRing = true;
      return { shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false };
    }
    const message = channel === 'messages_v1' || (channel === 'quiet_v1' && (url.endsWith('/chat') || url === '/support'));
    // Already reading that chat: the message is right there, with the short
    // in-app sound (also played here in case the live connection is late).
    if (message && url === viewing) {
      if (channel === 'messages_v1') playInChat();
      return { shouldShowBanner: false, shouldShowList: false, shouldPlaySound: false, shouldSetBadge: false };
    }
    showBanner?.({ id: n.request.identifier + ':' + n.date, title: content.title ?? '', body: content.body ?? '', url });
    // quiet_v1: Team arrived is ringing, so no sound over it. Booking
    // confirmed: the success screen has just played it.
    if (channel === 'messages_v1') play('push');
    else if (channel === 'progress_v1') play('progress');
    else if (channel === 'booking_v1' && Date.now() - confirmedAt > 120_000) play('booking');
    return quietly;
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
  if (!mayRing || AppState.currentState !== 'active') return;
  stopShowingRings();
}

/** Stop whatever Team arrived is ringing and tell the server it was seen. */
function stopShowingRings() {
  mayRing = false;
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
    importance: AndroidImportance.HIGH,
    sound: c.sound,
    vibrationPattern: [0, 180, 120, 180],
    lockscreenVisibility: AndroidNotificationVisibility.PRIVATE,
  })));
}

let lastToken: string | null = null;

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
  await makeChannels();
  let { status } = await Notifications.getPermissionsAsync();
  if (status !== 'granted') ({ status } = await Notifications.requestPermissionsAsync());
  if (status !== 'granted') return;
  const t = await Notifications.getDevicePushTokenAsync();
  if (typeof t.data !== 'string' || !t.data) return;
  lastToken = t.data;
  await callFunction('customer-push', device(t.data), token);
}

/** Signing out: this phone stops getting the account's notifications. */
export async function unregisterPush(token: string) {
  if (!lastToken) return;
  const t = lastToken;
  lastToken = null;
  await callFunction('customer-push', { action: 'unregister', token: t }, token).catch(() => {});
}

/** While signed in: ask once, register this phone, keep the token current,
 *  and open whatever a tapped notification is about. */
export function usePush(sessionToken: string | undefined) {
  useEffect(() => {
    session = sessionToken ?? null;
    if (!sessionToken) return;
    register(sessionToken).catch(() => { /* no Firebase, no permission, offline: try next launch */ });
    // Opening the app (or bringing it back to the front) stops Team arrived:
    // the customer has seen it. One that comes in while it's open stops at
    // the next touch (stopRingingOnTouch).
    stopShowingRings();
    const front = AppState.addEventListener('change', st => { if (st === 'active') stopShowingRings(); });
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
    if (handled.current === id) return;
    handled.current = id;
    const data = response.notification.request.content.data ?? {};
    const url = data.url;
    if (typeof url === 'string') setTimeout(() => openFromNotification(url), 0);
    // Tapped Team arrived: they've seen it, so no more rings.
    const booking = typeof url === 'string' ? /^\/booking\/([^/]+)/.exec(url)?.[1] : undefined;
    if (data.channel === 'arrived_ring_v2' && booking) {
      void callFunction('customer-push', { action: 'ack', appointment_id: booking }, sessionToken).catch(() => {});
    }
  }, [response, sessionToken]);
}

/** The customer wrote in a booking's chat: they know the team is there, so
 *  Team arrived stops ringing now (the server stops the next rounds). Only
 *  the customer stops it: a tap, or this. Android posts it under the tag;
 *  iPhone under the collapse id the server gives it (the same text), and
 *  the ones the app posted itself carry the booking in their data. */
export function stopRinging(bookingId: string) {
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

function play(sound: keyof typeof SOUNDS) {
  try {
    const p = players[sound] ??= createAudioPlayer(SOUNDS[sound]);
    p.seekTo(0);
    p.play();
  } catch { /* sound is a nicety */ }
}

const played = new Set<string>();
let chatChimeAt = 0;

/** The open chat's sound, once per message: the live message and its
 *  notification both ask for it, whichever comes first plays. */
function playInChat() {
  if (Date.now() - chatChimeAt < 2500) return;
  chatChimeAt = Date.now();
  play('chat');
}

/** Live chat key (`b:<booking>` / `s:support`) → that chat's route. */
const chatRoute = (key: string) => key === 's:support' ? '/support' : key.startsWith('b:') ? `/booking/${key.slice(2)}/chat` : '';

/** A message from the team or customer service just arrived live while its
 *  chat is on screen: the short in-app sound, once per message. Anywhere else
 *  in the app its notification brings the banner and the message sound. */
export function playIncoming(messageId: string) {
  if (played.has(messageId) || AppState.currentState !== 'active') return;
  if (!viewing || chatRoute(messageId.split('|')[0]) !== viewing) return;
  played.add(messageId);
  playInChat();
}

/** The customer's own booking just went through (Book → success screen). */
export function playBookingConfirmed() {
  confirmedAt = Date.now();
  play('booking');
}
