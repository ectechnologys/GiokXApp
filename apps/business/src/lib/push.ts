// Message notifications for staff (the customer app's lib/push.ts, messages
// only): booking chats and team chats. The server (staff-push on the web
// repo) sends to this phone's Firebase token through _shared/fcm.ts.
//
// Closed or in the background: Android shows the notification with the
// message sound (msg_push.wav, channel messages_v1; on Android 8+ the sound
// belongs to the channel). Open: the app plays the sound itself (lib/sounds)
// — the short chime when it's for the chat on screen, which then shows no
// notification at all. Tapping a notification opens that chat.
import Constants from 'expo-constants';
import * as Notifications from 'expo-notifications';
import { AndroidImportance, AndroidNotificationVisibility } from 'expo-notifications';
import { router } from 'expo-router';
import { useEffect, useRef } from 'react';
import { AppState, Platform } from 'react-native';

import { call } from '@/lib/api';
import { payload, ringFromPush, showPickupPopup } from '@/lib/backgroundJobs';
import { notePickupRinging } from '@/lib/jobAlarms';
import { chimeDueIn, isViewing, playIncoming, setBannerSink, SOUND_ONLY } from '@/lib/sounds';

/** Channel ids are permanent on a phone once made (sound included): a new
 *  sound needs a new id. The server uses the same. */
const CHANNEL = { id: 'messages_v1', name: 'Messages', sound: 'msg_push.wav', description: 'Chat messages from customers, the office and your team' };

/** The home screen's Chats tab (set by (tabs)/index): a tapped
 *  notification opens on top of the chat list, so Back goes there. */
let showChats: (() => void) | null = null;
/** Tapped before Home was up (opened from closed): switch when it is. */
let chatsPending = false;
export function onShowChats(f: (() => void) | null) {
  showChats = f;
  if (f && chatsPending) { chatsPending = false; f(); }
}

/** The home screen's Jobs tab, for a tapped late-job alarm. */
let showJobs: (() => void) | null = null;
let jobsPending = false;
export function onShowJobs(f: (() => void) | null) {
  showJobs = f;
  if (f && jobsPending) { jobsPending = false; f(); }
}
function openJobs() {
  if (router.canDismiss()) router.dismissAll();
  if (showJobs) showJobs(); else jobsPending = true;
}

/** Open a tapped notification's chat from a clean start: whatever was open
 *  (another chat included) is closed, Home switches to Chats, then the chat
 *  opens on top — Back goes to the chat list, not to the previous chat. */
function openFresh(go: () => void) {
  if (router.canDismiss()) router.dismissAll();
  if (showChats) showChats(); else chatsPending = true;
  go();
}

/** A notification's url → its conversation key (lib/sounds) and route. */
function target(url: string): { chat: string; open: () => void } | null {
  const team = /^\/chat\/team\?key=(.+)$/.exec(url);
  if (team) {
    const key = decodeURIComponent(team[1]);
    return { chat: `t:${key}`, open: () => openFresh(() => router.push({ pathname: '/chat/team', params: { key } })) };
  }
  const booking = /^\/chat\/([0-9a-f-]{36})$/i.exec(url);
  if (booking) {
    const id = booking[1];
    return { chat: `b:${id}`, open: () => openFresh(() => router.push({ pathname: '/chat/[id]', params: { id } })) };
  }
  return null;
}

/** The app's own drop-down for a message while the app is open
 *  (components/InAppBanner). */
export type Banner = { id: string; title: string; body: string; url: string };
let showBanner: ((b: Banner) => void) | null = null;
export function onBanner(f: ((b: Banner) => void) | null) { showBanner = f; setBannerSink(f); }
/** A tapped banner: open its chat, as a tapped notification does. */
export function openFromNotification(url: string) { target(url)?.open(); }

Notifications.setNotificationHandler({
  handleNotification: async (n) => {
    const data = n.request.content.data ?? {};
    const url = typeof data.url === 'string' ? data.url : '';
    // The hidden update after a teammate's status tap (lib/backgroundJobs):
    // nothing to show.
    if (data.jobs === '1') return { shouldShowBanner: false, shouldShowList: false, shouldPlaySound: false, shouldSetBadge: false };
    // Our own chat chime (lib/sounds): its sound only, at the notification volume.
    if (data[SOUND_ONLY] === '1') return { shouldShowBanner: false, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false };
    // The server's on-time late-job alert: the app rings it as its own alert.
    if (payload(data).ring === '1') {
      void ringFromPush(data);
      return { shouldShowBanner: false, shouldShowList: false, shouldPlaySound: false, shouldSetBadge: false };
    }
    // A late-job alarm (lib/jobAlarms): always the phone's own alert, with its
    // sound and buzz, open or not — as the web page's system notification.
    if (data.alarm === '1' && AppState.currentState === 'active' && n.request.identifier.includes(':pickup:')) {
      // Open: "Ready for pick-up" shows its pop-up with the chime.
      notePickupRinging(n.request.identifier);
      showPickupPopup();
    }
    if (data.alarm === '1') return { shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false };
    // Not on screen: the phone shows it with the channel's sound.
    if (AppState.currentState !== 'active') {
      return { shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false };
    }
    const to = target(url);
    // Open: the app plays the sound (once per message, with the live copy).
    // (The notification id is one per chat, so its time makes each message's own.)
    const first = to ? playIncoming(to.chat, `n:${n.request.identifier}:${n.date}`, true) : true;
    // Already reading that chat: the message is right there.
    if (to && isViewing(to.chat)) {
      return { shouldShowBanner: false, shouldShowList: false, shouldPlaySound: false, shouldSetBadge: false };
    }
    // Its live copy came first and already chimed and dropped down: this one
    // only goes in the notification list.
    if (!first) return { shouldShowBanner: false, shouldShowList: true, shouldPlaySound: false, shouldSetBadge: false };
    // Open on another screen: the app's own drop-down (Android doesn't drop
    // down a notification that comes without a sound, and the app plays the
    // sound itself), and the notification goes in the list.
    const content = n.request.content;
    // Android plays the chime as a notification (lib/sounds), which starts
    // about 0.65 s later (lib/sounds chimeDueIn): the drop-down waits for it so the two land together
    // (as the customer app, 2026-12-17).
    const banner = { id: `${n.request.identifier}:${n.date}`, title: content.title ?? '', body: content.body ?? '', url };
    const wait = chimeDueIn();
    if (wait > 0) setTimeout(() => showBanner?.(banner), wait);
    else showBanner?.(banner);
    return { shouldShowBanner: false, shouldShowList: true, shouldPlaySound: false, shouldSetBadge: false };
  },
});

async function makeChannel() {
  if (Platform.OS !== 'android') return;
  await Notifications.setNotificationChannelAsync(CHANNEL.id, {
    name: CHANNEL.name,
    description: CHANNEL.description,
    importance: AndroidImportance.HIGH,
    sound: CHANNEL.sound,
    vibrationPattern: [0, 180, 120, 180],
    lockscreenVisibility: AndroidNotificationVisibility.PRIVATE,
  });
}

let lastToken: string | null = null;

const device = (t: string) => ({
  action: 'register', token: t, platform: Platform.OS,
  app_id: Platform.OS === 'ios' ? Constants.expoConfig?.ios?.bundleIdentifier : Constants.expoConfig?.android?.package,
});

async function register(session: string) {
  await makeChannel();
  let { status } = await Notifications.getPermissionsAsync();
  if (status !== 'granted') ({ status } = await Notifications.requestPermissionsAsync());
  if (status !== 'granted') return;
  const t = await Notifications.getDevicePushTokenAsync();
  if (typeof t.data !== 'string' || !t.data) return;
  lastToken = t.data;
  await call('staff-push', device(t.data), session);
}

/** Logging out: this phone stops getting that person's messages. */
export async function unregisterPush(session: string) {
  if (!lastToken) return;
  const t = lastToken;
  lastToken = null;
  await call('staff-push', { action: 'unregister', token: t }, session).catch(() => {});
}

/** While signed in: ask once, register this phone, keep the token current,
 *  and open the chat a tapped notification is about. */
export function usePush(session: string | undefined) {
  useEffect(() => {
    if (!session) return;
    register(session).catch(() => { /* no Firebase, no permission, offline: next launch */ });
    const sub = Notifications.addPushTokenListener((t) => {
      if (typeof t.data !== 'string' || t.data === lastToken) return;
      lastToken = t.data;
      void call('staff-push', device(t.data), session).catch(() => {});
    });
    return () => sub.remove();
  }, [session]);

  const response = Notifications.useLastNotificationResponse();
  const handled = useRef<string | null>(null);
  useEffect(() => {
    if (!session || !response) return;
    const id = response.notification.request.identifier;
    if (handled.current === id) return;
    handled.current = id;
    const data = response.notification.request.content.data ?? {};
    if (data.alarm === '1') { setTimeout(openJobs, 0); return; }
    const url = data.url;
    const to = typeof url === 'string' ? target(url) : null;
    if (to) setTimeout(to.open, 0);
  }, [response, session]);
}
