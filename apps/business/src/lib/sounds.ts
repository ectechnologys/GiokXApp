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

function play(sound: keyof typeof SOUNDS) {
  try {
    const p = (players[sound] ??= createAudioPlayer(SOUNDS[sound]));
    p.seekTo(0);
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
export function playIncoming(chat: string, messageId: string) {
  const id = `${chat}|${messageId}`;
  if (played.has(id) || AppState.currentState !== 'active') return;
  played.add(id);
  const now = Date.now();
  if (now - lastAt < 2500) return;
  lastAt = now;
  play(viewing === chat ? 'chat' : 'push');
}
