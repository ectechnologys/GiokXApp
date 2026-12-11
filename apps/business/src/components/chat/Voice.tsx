// Voice messages (web ChatPanel WsVoice / lib/voiceNote, 2026-12-08).
//
// Recording: AAC in an .m4a, mono — every chat side (web, staff, phones)
// plays it, and the chat servers already take audio/mp4. Playing: in the
// bubble, one at a time, through the speaker even with the phone on silent
// (as WhatsApp does).
import {
  RecordingPresets, requestRecordingPermissionsAsync, setAudioModeAsync, useAudioPlayer, useAudioPlayerStatus,
  useAudioRecorder, useAudioRecorderState, type RecordingOptions,
} from 'expo-audio';
import { File } from 'expo-file-system';
import { Mic, Pause, Play } from 'lucide-react-native';
import { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { cw } from '@/components/chatUi';
import { useT } from '@/lib/chatText';
import { accent } from '@/lib/chatTheme';

export const VOICE_MAX_SECONDS = 10 * 60;

export const fmtDur = (s: number) => {
  const n = Math.max(0, Math.floor(s || 0));
  return `${Math.floor(n / 60)}:${String(n % 60).padStart(2, '0')}`;
};

const OPTIONS: RecordingOptions = {
  ...RecordingPresets.HIGH_QUALITY,
  numberOfChannels: 1,
  bitRate: 64000,
  isMeteringEnabled: true,
};

// Only one voice message plays at a time: starting one pauses the last.
let stopCurrent: (() => void) | null = null;
let playingCount = 0;
const speaker = (on: boolean) => {
  playingCount = Math.max(0, playingCount + (on ? 1 : -1));
  void setAudioModeAsync({ playsInSilentMode: playingCount > 0, allowsRecording: false }).catch(() => {});
};

export type Recording = { uri: string; name: string; seconds: number };

/** The composer's mic: start, live level and time, then send or throw away. */
export function useVoiceRecorder(onFull: () => void) {
  const rec = useAudioRecorder(OPTIONS);
  const st = useAudioRecorderState(rec, 100);
  const [phase, setPhase] = useState<'off' | 'starting' | 'on'>('off');
  const [levels, setLevels] = useState<number[]>([]);
  const full = useRef(onFull);
  full.current = onFull;

  useEffect(() => {
    if (phase !== 'on') return;
    // Metering is in dB (-160 silent … 0 loudest); speech sits around -40…-10.
    const db = st.metering ?? -160;
    const l = Math.max(0, Math.min(1, (db + 55) / 50));
    setLevels(v => [...v.slice(-39), l]);
    if (st.durationMillis / 1000 >= VOICE_MAX_SECONDS) full.current();
  }, [st.durationMillis, st.metering, phase]);

  const start = async () => {
    if (phase !== 'off') return;
    setPhase('starting');
    try {
      const p = await requestRecordingPermissionsAsync();
      if (!p.granted) throw new Error('mic');
      stopCurrent?.();
      await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
      await rec.prepareToRecordAsync();
      rec.record();
      setLevels([]);
      setPhase('on');
    } catch (e) {
      setPhase('off');
      void setAudioModeAsync({ allowsRecording: false, playsInSilentMode: false }).catch(() => {});
      throw e;
    }
  };

  const end = async (): Promise<Recording | null> => {
    const seconds = rec.getStatus().durationMillis / 1000;
    setPhase('off');
    try { await rec.stop(); } catch { /* nothing recorded */ }
    void setAudioModeAsync({ allowsRecording: false, playsInSilentMode: false }).catch(() => {});
    const uri = rec.uri;
    if (!uri) return null;
    // Android says "stopped" before the file is written: an upload made then
    // sends 0 bytes, is refused, and only goes on the retry 5 s later.
    // Wait (at most 2 s) until the file has its size and stops growing.
    let last = -1;
    for (let i = 0; i < 40; i++) {
      let size = 0;
      try { size = new File(uri).size; } catch { /* not there yet */ }
      if (size > 0 && size === last) break;
      last = size;
      await new Promise(r => setTimeout(r, 50));
    }
    if (!(last > 0)) return null;
    const d = new Date();
    const stamp = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}_${String(d.getHours()).padStart(2, '0')}.${String(d.getMinutes()).padStart(2, '0')}.${String(d.getSeconds()).padStart(2, '0')}`;
    // No spaces: the upload would send them as %20 (web names it with spaces).
    return { uri, name: `Voice-message-${stamp}.m4a`, seconds };
  };

  return { phase, seconds: st.durationMillis / 1000, levels, start, finish: end, cancel: () => { void end(); } };
}

/** WhatsApp-style voice bubble: play/pause, a bar you tap to jump, the time. */
export function VoicePlayer({ src, mine, meta }: { src: string; mine: boolean; meta: string }) {
  const { t } = useT();
  // The audio loads a moment after the bubble appears, not while a chat is
  // sliding open (loading every voice message then dropped frames).
  const [loadSrc, setLoadSrc] = useState<string | null>(null);
  useEffect(() => { const id = setTimeout(() => setLoadSrc(src), 600); return () => clearTimeout(id); }, [src]);
  const player = useAudioPlayer(loadSrc, { updateInterval: 200 });
  // Play tapped before the audio was loaded: play once it is.
  const playWhenLoaded = useRef(false);
  useEffect(() => {
    if (!loadSrc || !playWhenLoaded.current) return;
    playWhenLoaded.current = false;
    stopCurrent?.();
    player.play();
  }, [player, loadSrc]);
  const s = useAudioPlayerStatus(player);
  const [w, setW] = useState(0);
  const playing = s.playing;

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
    if (playing) { player.pause(); return; }
    if (!loadSrc) { playWhenLoaded.current = true; setLoadSrc(src); return; }
    stopCurrent?.();
    if (s.duration && s.currentTime >= s.duration - 0.05) void player.seekTo(0);
    player.play();
  };
  const dur = s.duration || 0;
  const pct = dur ? Math.min(1, s.currentTime / dur) : 0;
  const knob = mine ? '#fff' : accent;

  return (
    <View style={styles.voice}>
      <Pressable onPress={toggle} hitSlop={6} accessibilityLabel={playing ? t('Pause') : t('Play voice message')}
        style={[styles.btn, { backgroundColor: mine ? 'rgba(245,242,234,0.16)' : accent }]}>
        {playing
          ? <Pause size={16} color="#fff" fill="#fff" strokeWidth={0} />
          : <Play size={16} color="#fff" fill="#fff" strokeWidth={0} style={{ marginLeft: 2 }} />}
      </Pressable>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Pressable hitSlop={{ top: 10, bottom: 10 }} onLayout={e => setW(e.nativeEvent.layout.width)}
          onPress={e => { if (dur && w) void player.seekTo(Math.max(0, Math.min(1, e.nativeEvent.locationX / w)) * dur); }}
          accessibilityLabel={t('Playback position')} style={styles.track}>
          <View style={[styles.bar, { backgroundColor: mine ? 'rgba(255,255,255,0.35)' : cw.line }]}>
            <View style={{ width: `${pct * 100}%`, height: '100%', borderRadius: 2, backgroundColor: knob }} />
          </View>
          <View style={[styles.knob, { left: `${pct * 100}%`, backgroundColor: knob }]} />
        </Pressable>
        <Text style={[styles.time, { color: meta }]}>{fmtDur(playing || s.currentTime > 0 ? s.currentTime : dur)}</Text>
      </View>
      <Mic size={16} color={mine ? meta : accent} strokeWidth={2.2} />
    </View>
  );
}

const styles = StyleSheet.create({
  voice: { flexDirection: 'row', alignItems: 'center', gap: 10, width: 240, maxWidth: '100%', paddingTop: 4, paddingBottom: 2 },
  btn: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  track: { height: 20, justifyContent: 'center' },
  bar: { height: 3, borderRadius: 2, overflow: 'hidden' },
  knob: { position: 'absolute', width: 12, height: 12, borderRadius: 6, marginLeft: -6, top: 4 },
  time: { fontSize: 12, lineHeight: 14, marginTop: 1, fontVariant: ['tabular-nums'] },
});
