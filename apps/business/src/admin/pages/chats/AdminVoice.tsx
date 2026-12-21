// The admin chat's voice-note player: the web's WsVoice (components/ChatPanel)
// on the phone. An admin-only copy of components/chat/Voice.tsx VoicePlayer
// (the staff app keeps that one), with what the web's player does on top:
//   • a spinner while a tapped note is still loading (extra taps do nothing),
//   • the knob can be dragged along the bar, not only tapped,
//   • a note that can't be played says "Can't play here — open file",
//   • the length is shown rounded before playing, 260 wide, 11px time,
//     the play button on my own bubble in white at 22%.
// Only one note plays at a time; a recording started in the composer stops it
// (stopAdminVoice).
import { setAudioModeAsync, useAudioPlayer, useAudioPlayerStatus } from 'expo-audio';
import { Loader2, Mic, Pause, Play } from 'lucide-react-native';
import { useEffect, useRef, useState } from 'react';
import { Linking, PanResponder, Pressable, StyleSheet, Text, View } from 'react-native';

import { cw } from '@/components/chatUi';
import { fmtDur } from '@/components/chat/Voice';
import { useChatT } from './chatT';

let stopCurrent: (() => void) | null = null;
let playingCount = 0;
const speaker = (on: boolean) => {
  playingCount = Math.max(0, playingCount + (on ? 1 : -1));
  void setAudioModeAsync({ playsInSilentMode: playingCount > 0, allowsRecording: false }).catch(() => {});
};
/** Stop whichever admin voice note is playing (a recording is starting). */
export const stopAdminVoice = () => { stopCurrent?.(); };

/** Web loadVoice gives up on a file after 25 s. */
const LOAD_LIMIT_MS = 25_000;

// Setting up an audio player is slow on a phone, and a chat can show many
// voice notes at once. Each note first draws a still copy of the player (it
// looks the same as one not loaded yet), then gets its real player in turn,
// one every QUEUE_GAP_MS, starting a moment after it appears so a chat opening
// or a list scrolling isn't held up. A tap on a still note loads it at once.
const START_DELAY_MS = 600;
const QUEUE_GAP_MS = 180;
const queue: (() => void)[] = [];
let pumping: ReturnType<typeof setTimeout> | null = null;
function pump() {
  if (pumping || !queue.length) return;
  pumping = setTimeout(() => { pumping = null; queue.shift()?.(); pump(); }, QUEUE_GAP_MS);
}

export function AdminVoicePlayer({ src, mine, meta }: { src: string; mine: boolean; meta: string }) {
  const [live, setLive] = useState<'auto' | 'play' | null>(null);
  useEffect(() => {
    if (live) return;
    let queued: (() => void) | null = null;
    const id = setTimeout(() => {
      queued = () => setLive(l => l ?? 'auto');
      queue.push(queued);
      pump();
    }, START_DELAY_MS);
    return () => {
      clearTimeout(id);
      if (queued) { const i = queue.indexOf(queued); if (i >= 0) queue.splice(i, 1); }
    };
  }, [live]);
  if (live) return <LiveVoice src={src} mine={mine} meta={meta} playNow={live === 'play'} />;
  return <StillVoice mine={mine} meta={meta} onPlay={() => setLive('play')} />;
}

// What LiveVoice draws before its audio has loaded, without a player.
function StillVoice({ mine, meta, onPlay }: { mine: boolean; meta: string; onPlay: () => void }) {
  const { t } = useChatT();
  const knob = mine ? '#fff' : cw.accent;
  return (
    <View style={styles.voice}>
      <Pressable onPress={onPlay} hitSlop={6} accessibilityLabel={t('Play voice message')}
        style={[styles.btn, { backgroundColor: mine ? 'rgba(255,255,255,0.22)' : cw.accent }]}>
        <Play size={16} color="#fff" fill="#fff" strokeWidth={0} style={{ marginLeft: 2 }} />
      </Pressable>
      <View style={{ flex: 1, minWidth: 0 }}>
        <View accessibilityLabel={t('Playback position')} style={styles.track}>
          <View pointerEvents="none" style={[styles.bar, { backgroundColor: mine ? 'rgba(255,255,255,0.35)' : cw.line }]}>
            <View style={{ width: '0%', height: '100%', borderRadius: 2, backgroundColor: knob }} />
          </View>
          <View pointerEvents="none" style={[styles.knob, { left: '0%', backgroundColor: knob }]} />
        </View>
        <Text style={[styles.time, { color: meta }]}>{fmtDur(0)}</Text>
      </View>
      <Mic size={16} color={mine ? meta : cw.accent} strokeWidth={2.2} />
    </View>
  );
}

function LiveVoice({ src, mine, meta, playNow }: { src: string; mine: boolean; meta: string; playNow: boolean }) {
  const { t } = useChatT();
  const player = useAudioPlayer(src, { updateInterval: 200 });
  const s = useAudioPlayerStatus(player);
  // Tapped while still: show the spinner and play once loaded.
  const [wait, setWait] = useState(playNow);
  const [err, setErr] = useState(false);
  const [w, setW] = useState(0);
  const [drag, setDrag] = useState<number | null>(null);
  const playing = s.playing;
  const dur = s.duration || 0;

  // Play tapped before the audio was loaded: play once it is.
  const playWhenLoaded = useRef(playNow);
  useEffect(() => {
    if (!s.isLoaded || !playWhenLoaded.current) return;
    playWhenLoaded.current = false;
    stopCurrent?.();
    player.play();
  }, [player, s.isLoaded]);
  useEffect(() => { if (playing) setWait(false); }, [playing]);
  useEffect(() => {
    if (!wait) return;
    const id = setTimeout(() => { playWhenLoaded.current = false; setWait(false); setErr(true); }, LOAD_LIMIT_MS);
    return () => clearTimeout(id);
  }, [wait]);

  useEffect(() => {
    if (!playing) return;
    const stop = () => player.pause();
    stopCurrent = stop;
    speaker(true);
    return () => { if (stopCurrent === stop) stopCurrent = null; speaker(false); };
  }, [playing, player]);

  useEffect(() => {
    if (s.didJustFinish) { player.pause(); void player.seekTo(0); }
  }, [s.didJustFinish, player]);

  const toggle = () => {
    // Still loading: extra taps change nothing.
    if (wait) return;
    if (playing) { player.pause(); return; }
    setErr(false);
    stopCurrent?.();
    if (!s.isLoaded) { playWhenLoaded.current = true; setWait(true); return; }
    if (s.duration && s.currentTime >= s.duration - 0.05) void player.seekTo(0);
    player.play();
  };

  // Tap or drag along the bar (web: pointer down + move).
  const geo = useRef({ w: 0, dur: 0 });
  geo.current = { w, dur };
  const at = (x: number) => Math.max(0, Math.min(1, x / (geo.current.w || 1))) * geo.current.dur;
  // eslint-disable-next-line react-hooks/refs -- the handlers read the ref only when a finger moves, never while drawing
  const [pan] = useState(() => PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onMoveShouldSetPanResponder: () => true,
    onPanResponderTerminationRequest: () => false,
    onPanResponderGrant: e => { if (geo.current.dur) setDrag(at(e.nativeEvent.locationX)); },
    onPanResponderMove: e => { if (geo.current.dur) setDrag(at(e.nativeEvent.locationX)); },
    onPanResponderRelease: e => {
      if (geo.current.dur) void player.seekTo(at(e.nativeEvent.locationX));
      setDrag(null);
    },
    onPanResponderTerminate: () => setDrag(null),
  }));

  const cur = drag ?? s.currentTime;
  const pct = dur ? Math.min(1, cur / dur) : 0;
  const knob = mine ? '#fff' : cw.accent;

  return (
    <View style={styles.voice}>
      <Pressable onPress={toggle} hitSlop={6} accessibilityLabel={wait ? t('Loading') : playing ? t('Pause') : t('Play voice message')}
        style={[styles.btn, { backgroundColor: mine ? 'rgba(255,255,255,0.22)' : cw.accent }]}>
        {wait
          ? <Loader2 size={16} color="#fff" strokeWidth={2.5} />
          : playing
          ? <Pause size={16} color="#fff" fill="#fff" strokeWidth={0} />
          : <Play size={16} color="#fff" fill="#fff" strokeWidth={0} style={{ marginLeft: 2 }} />}
      </Pressable>
      <View style={{ flex: 1, minWidth: 0 }}>
        <View {...pan.panHandlers} hitSlop={{ top: 10, bottom: 10 }} onLayout={e => setW(e.nativeEvent.layout.width)}
          accessibilityLabel={t('Playback position')} style={styles.track}>
          <View pointerEvents="none" style={[styles.bar, { backgroundColor: mine ? 'rgba(255,255,255,0.35)' : cw.line }]}>
            <View style={{ width: `${pct * 100}%`, height: '100%', borderRadius: 2, backgroundColor: knob }} />
          </View>
          <View pointerEvents="none" style={[styles.knob, { left: `${pct * 100}%`, backgroundColor: knob }]} />
        </View>
        {err ? (
          <Text style={[styles.time, { color: meta, textDecorationLine: 'underline' }]} onPress={() => { void Linking.openURL(src).catch(() => {}); }}>
            {t("Can't play here — open file")}
          </Text>
        ) : (
          <Text style={[styles.time, { color: meta }]}>{fmtDur(playing || cur > 0 ? cur : Math.round(dur))}</Text>
        )}
      </View>
      <Mic size={16} color={mine ? meta : cw.accent} strokeWidth={2.2} />
    </View>
  );
}

const styles = StyleSheet.create({
  voice: { flexDirection: 'row', alignItems: 'center', gap: 10, width: 260, maxWidth: '100%', paddingTop: 4, paddingBottom: 2 },
  btn: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  track: { height: 20, justifyContent: 'center' },
  bar: { height: 3, borderRadius: 2, overflow: 'hidden' },
  knob: { position: 'absolute', width: 12, height: 12, borderRadius: 6, marginLeft: -6, top: 4 },
  time: { fontSize: 11, lineHeight: 13, marginTop: 2, fontVariant: ['tabular-nums'] },
});
