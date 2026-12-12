// Message sounds, as the customer app (apps/customer lib/push.ts): a message
// arriving in the chat on screen plays the short in-app chime; one arriving
// anywhere else in the app plays the message sound. (The customer app gets
// that second one from its push notification; this app has no staff push
// yet, so it plays it itself — only while the app is open.)
import { createAudioPlayer, type AudioPlayer } from 'expo-audio';
import { AppState } from 'react-native';

const SOUNDS = {
  chat: require('../../assets/sounds/msg_inapp.wav'),
  push: require('../../assets/sounds/msg_push.wav'),
};
const players: Partial<Record<keyof typeof SOUNDS, AudioPlayer>> = {};

/** Load both sounds up front: a player made on the first message took about
 *  a second to start, so the chime came well after the drop-down. */
export function preloadSounds() {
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

/** Someone else's message just arrived live in conversation `chat`: one
 *  sound per message, and none within 2.5 s of the last (a burst). */
export function playIncoming(chat: string, messageId: string, fromPush = false) {
  const id = `${chat}|${messageId}`;
  if (played.has(id) || AppState.currentState !== 'active') return;
  played.add(id);
  // In the chat on screen: its short chime at once (no drop-down there).
  if (viewing === chat) { chime('chat'); return; }
  // Elsewhere the message also drops down, from its push (lib/push), which
  // comes a moment after the live copy: the sound waits for it, so the two
  // come together. No push within HOLD_MS (none sent): the sound plays alone.
  if (fromPush) {
    const h = held.get(chat);
    if (h) { clearTimeout(h); held.delete(chat); }
    pushedAt.set(chat, Date.now());
    chime('push');
    return;
  }
  // Its push came first (and chimed with its drop-down).
  if (held.has(chat) || Date.now() - (pushedAt.get(chat) ?? 0) < 5000) return;
  held.set(chat, setTimeout(() => { held.delete(chat); chime('push'); }, HOLD_MS));
}

/** Live copies waiting for their push's drop-down, per conversation. */
const held = new Map<string, ReturnType<typeof setTimeout>>();
const HOLD_MS = 3000;
const pushedAt = new Map<string, number>();

function chime(sound: keyof typeof SOUNDS) {
  const now = Date.now();
  if (now - lastAt < 2500) return;
  lastAt = now;
  play(sound);
}
