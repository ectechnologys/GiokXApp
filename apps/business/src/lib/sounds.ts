// Message sounds, as the customer app (apps/customer lib/push.ts): a message
// arriving in the chat on screen plays the short in-app chime; one arriving
// anywhere else in the app plays the message sound. (The customer app gets
// that second one from its push notification; this app has no staff push
// yet, so it plays it itself — only while the app is open.)
import { createAudioPlayer, type AudioPlayer } from 'expo-audio';
import * as Notifications from 'expo-notifications';
import { AndroidImportance, AndroidNotificationVisibility } from 'expo-notifications';
import { AppState, Platform } from 'react-native';

// Android plays both chimes as notifications, so they follow the phone's
// notification volume like every other alert (the app's own player used the
// media volume, often turned right down). Each comes on a quiet channel of
// its own (no pop-up, no buzz, the app's drop-down shows the message) and
// is taken away once it has played (2026-12-17).
const SOUND_CHANNELS = {
  chat: { id: 'chat_open_v1', name: 'Open chat', sound: 'msg_inapp.wav', description: 'The short sound for a message in the chat you have open', ms: 700 },
  push: { id: 'chat_sound_v1', name: 'Message sound in the app', sound: 'msg_push.wav', description: 'The message sound while the app is open', ms: 900 },
} as const;
let channelsMade: Promise<unknown> | null = null;
function makeSoundChannels() {
  channelsMade ??= Promise.all(Object.values(SOUND_CHANNELS).map(c => Notifications.setNotificationChannelAsync(c.id, {
    name: c.name, description: c.description, importance: AndroidImportance.DEFAULT, sound: c.sound,
    enableVibrate: false, lockscreenVisibility: AndroidNotificationVisibility.PRIVATE,
  }))).catch(() => {});
  return channelsMade;
}
/** Our own sound-only notification (push.ts lets it sound, nothing else). */
export const SOUND_ONLY = 'sound_only';

const SOUNDS = {
  chat: require('../../assets/sounds/msg_inapp.wav'),
  push: require('../../assets/sounds/msg_push.wav'),
};
const players: Partial<Record<keyof typeof SOUNDS, AudioPlayer>> = {};

/** Load both sounds up front: a player made on the first message took about
 *  a second to start, so the chime came well after the drop-down. */
export function preloadSounds() {
  if (Platform.OS === 'android') void makeSoundChannels();
  for (const k of Object.keys(SOUNDS) as (keyof typeof SOUNDS)[]) player(k);
}

/** A player kept ready at the start: rewound as soon as it finishes, so the
 *  next chime starts straight away (a rewind just before playing held it up). */
function player(sound: keyof typeof SOUNDS): AudioPlayer | null {
  try {
    let p = players[sound];
    if (!p) {
      p = players[sound] = createAudioPlayer(SOUNDS[sound]);
      const me = p;
      p.addListener('playbackStatusUpdate', (st) => { if (st.didJustFinish) { me.pause(); void me.seekTo(0); } });
    }
    return p;
  } catch { return null; }
}

function play(sound: keyof typeof SOUNDS) {
  if (Platform.OS === 'android') {
    const c = SOUND_CHANNELS[sound];
    const id = `${c.id}-${Date.now()}`;
    void makeSoundChannels()
      .then(() => Notifications.scheduleNotificationAsync({
        identifier: id,
        content: { title: 'GiokX Business', body: '', data: { [SOUND_ONLY]: '1' }, sound: c.sound },
        trigger: { channelId: c.id },
      }))
      .then(() => setTimeout(() => { void Notifications.dismissNotificationAsync(id).catch(() => {}); }, c.ms + 2500),
        () => playOwn(sound));
    return;
  }
  playOwn(sound);
}

function playOwn(sound: keyof typeof SOUNDS) {
  const p = player(sound);
  if (!p) return;
  try {
    if (p.currentTime > 0.05) void p.seekTo(0);
    p.play();
  } catch { /* sound is a nicety */ }
}

/** The conversation on screen: `b:<booking>` or `t:<thread key>`. */
let viewing: string | null = null;
export function setViewingChat(key: string | null) { viewing = key; }
export const isViewing = (key: string) => viewing === key;

const played = new Set<string>();
let lastAt = 0;

/** The app's own drop-down (lib/push registers it). */
export interface Banner { id: string; title: string; body: string; url: string }
let bannerSink: ((b: Banner) => void) | null = null;
export function setBannerSink(f: ((b: Banner) => void) | null) { bannerSink = f; }
/** What a live copy's drop-down says: the same as its push. */
export type LiveBanner = Omit<Banner, 'id'>;
export const bookingBanner = (appointmentId: string, name: string, text: string): LiveBanner =>
  ({ title: `New message from ${name || 'Team'}`, body: text || '📷 Photo', url: `/chat/${appointmentId}` });

/** Someone else's message just arrived in conversation `chat`, live
 *  (`fromPush` false) or as its push: one sound per message, and none within
 *  2.5 s of the last (a burst).
 *  Live copy: returns true when it started a chime.
 *  Push: returns true when it's the first copy of its message (the app shows
 *  its drop-down); false when the live copy already did. */
/** Messages a tapped notification handed over (admin/web/pushLive): the
 *  phone already sounded for them, so opening the chat must not chime again. */
const heardByPush = new Set<string>();
export function heardFromPush(messageId: string) { if (messageId) heardByPush.add(String(messageId)); }

/** A message for the conversation on screen (the admin chats): the short
 *  in-chat sound, the same one the staff chats play inside a conversation. */
export function playOpenChat(chat: string, messageId: string): boolean {
  const id = `${chat}|${messageId}`;
  if (heardByPush.has(String(messageId).replace(/^team-/, ''))) return false;
  if (played.has(id) || AppState.currentState !== 'active') return false;
  played.add(id);
  return chime('chat');
}

export function playIncoming(chat: string, messageId: string, fromPush = false, banner?: LiveBanner): boolean {
  const id = `${chat}|${messageId}`;
  if (heardByPush.has(String(messageId).replace(/^team-/, ''))) return false;
  if (played.has(id) || AppState.currentState !== 'active') return false;
  played.add(id);
  // Each message comes twice (firstCopy): only the first chimes and drops down.
  const first = firstCopy(chat, fromPush ? 'push' : 'live');
  if (!first) return false;
  // In the chat on screen: its short chime. On Android it starts a moment
  // late (a notification sound), so the message stays off screen until then:
  // the bubble and the chime come together (2026-12-17).
  if (viewing === chat) {
    const ok = chime('chat');
    if (ok && Platform.OS === 'android' && !fromPush) hideUntilChime(messageId);
    return fromPush || ok;
  }
  // Elsewhere: the message sound and the drop-down. The live copy comes about
  // 2 s before its push, so it starts both itself (2026-12-17); its push then
  // only goes in the notification list. No live copy (the connection
  // dropped): the push does it, as before. The message's line in the Chats
  // list and the drop-down wait for the chime, so all three come together.
  const ok = chime('push');
  if (fromPush) return true;
  if (ok && Platform.OS === 'android') hideUntilChime(messageId);
  if (banner && bannerSink) {
    const b = { id: `live:${messageId}`, ...banner };
    const wait = chimeDueIn();
    if (wait > 0) setTimeout(() => bannerSink?.(b), wait); else bannerSink(b);
  }
  return ok;
}

/** Run `f` once this message may show (at once if it isn't held back). */
export function whenShown(messageId: string, f: () => void) {
  if (!hidden.has(messageId)) { f(); return; }
  const check = () => { if (!hidden.has(messageId)) { revealSubs.delete(check); f(); } };
  revealSubs.add(check);
}

/** Each message comes twice: live as it's sent, and as its push, which can be
 *  several seconds behind (3 s seen, 2026-12-17). The push doesn't say which
 *  message it is, so the two are paired up per conversation: a copy whose
 *  other half came in the last 15 s is the same message and stays quiet;
 *  several messages from one source each still count. Before this a late
 *  push chimed a second time. */
const PAIR_MS = 15_000;
const unpaired = new Map<string, { live: number[]; push: number[] }>();
function firstCopy(chat: string, from: 'live' | 'push'): boolean {
  const now = Date.now();
  const q = unpaired.get(chat) ?? { live: [], push: [] };
  q.live = q.live.filter((t) => now - t < PAIR_MS);
  q.push = q.push.filter((t) => now - t < PAIR_MS);
  unpaired.set(chat, q);
  const other = from === 'live' ? q.push : q.live;
  if (other.length) { other.shift(); return false; }
  q[from].push(now);
  return true;
}

/** The phone starts a notification's sound about 0.75 s after it's posted
 *  (measured 2026-12-17). */
export const CHIME_LAG_MS = 750;
const hidden = new Set<string>();
const revealSubs = new Set<() => void>();
function hideUntilChime(messageId: string) {
  hidden.add(messageId);
  setTimeout(() => { hidden.delete(messageId); revealSubs.forEach((f) => f()); }, CHIME_LAG_MS);
}
/** A message waiting for its chime: kept off screen until it starts. */
export const isHidden = (messageId: string) => hidden.has(String(messageId));
/** How long until the chime that's on its way is heard (0: none on its way):
 *  a drop-down waits that long so the two land together, also when the chime
 *  was started a moment earlier by the live copy of the message (its push
 *  can come a few seconds after it). Android only. */
export function chimeDueIn(): number {
  if (Platform.OS !== 'android') return 0;
  return Math.max(0, lastAt + BANNER_LAG_MS - Date.now());
}
const BANNER_LAG_MS = 650;

/** Called when a held-back message may show (the chat stores redraw). */
export function onReveal(f: () => void) { revealSubs.add(f); }

function chime(sound: keyof typeof SOUNDS): boolean {
  const now = Date.now();
  if (now - lastAt < 2500) return false;
  lastAt = now;
  play(sound);
  return true;
}
