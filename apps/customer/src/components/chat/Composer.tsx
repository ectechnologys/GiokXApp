// The web workspace composer: "+" (attach), emoji, a rounded "Type a message"
// field and a round accent send button. While the field is empty that button
// is a mic (WhatsApp, web 2026-12-08): tap to record, then the bar's bin
// throws the recording away and its arrow sends it.
import { Camera, Image as ImageIcon, Loader2, Mic, Plus, Send, Smile, Trash2 } from 'lucide-react-native';
import { useEffect, useRef, useState, type ComponentRef, type ReactNode } from 'react';
import { Animated, Keyboard, Modal, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { KeyboardEvents, useKeyboardHandler } from 'react-native-keyboard-controller';
import Reanimated, { runOnJS, useAnimatedStyle, useSharedValue } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useKeyboardBackingColor } from '@/components/KeyboardBacking';
import { cw } from '@/components/chatUi';
import { KeepKeyboard } from '@/components/DismissKeyboard';
import { EmojiPanel } from '@/components/chat/EmojiPanel';
import { fmtDur, useVoiceRecorder, type Recording } from '@/components/chat/Voice';
import { useT } from '@/lib/i18n';
import { accent } from '@/lib/theme';

/** The gap kept under the chat bar for the phone's nav bar / home bar, beyond
 *  the bar's own 8. The chat screen lifts for the keyboard by this much less. */
export const chatNavGap = (bottomInset: number) => Math.max(bottomInset, 8) - 8;

/** Emoji panel height before the keyboard has been seen (then: the keyboard's). */
const EMOJI_H = 300;

export function Composer({ placeholder, onSendText, onSendVoice, onError, onAttach, onFocus, topBar, fill, editing }: {
  placeholder?: string;
  onSendText: (body: string) => void;
  /** The "Replying to …" / "Edit message" strip above the box. */
  topBar?: ReactNode;
  /** Put this text in the box (an edit); a new `at` puts it there again. */
  fill?: { text: string; at: number } | null;
  /** Editing a message: the mic stays hidden, send saves the change. */
  editing?: boolean;
  /** Omit to hide the mic. */
  onSendVoice?: (rec: Recording) => void;
  onError?: (message: string) => void;
  /** Omit to hide the "+" button. */
  onAttach?: (source: 'library' | 'camera') => void;
  onFocus?: () => void;
}) {
  const { t } = useT();
  const insets = useSafeAreaInsets();
  // The keyboard's rounded corners show this white bar, not the chat behind.
  useKeyboardBackingColor(styles.wrap.backgroundColor as string);
  const [text, setText] = useState('');
  const [emoji, setEmojiState] = useState(false);
  // Shown or not, on the UI thread at once (the space below the bar reads it).
  const emojiOn = useSharedValue(0);
  const setEmoji = (on: boolean) => { emojiOn.value = on ? 1 : 0; setEmojiState(on); };
  // The panel is built on first use and then kept, hidden, so opening it
  // again has nothing to build. The first time, the keyboard is put away only
  // once the panel is on screen (a slower phone otherwise showed the chat drop
  // and come back up).
  const [panelBuilt, setPanelBuilt] = useState(false);
  const dismissWhenBuilt = useRef(false);
  // WhatsApp-style swap between the keyboard and the emoji panel: the panel is
  // the keyboard's height and lies behind it, and its space opens only as fast
  // as the keyboard slides away (and the other way round), so together they
  // always fill the same height and the chat above never jumps. Going back to
  // typing, the panel stays until the keyboard is fully up.
  const [panelH, setPanelH] = useState(EMOJI_H);
  const [toKeyboard, setToKeyboard] = useState(false);
  useEffect(() => {
    if (!toKeyboard) return;
    // The keyboard library's own "shown": at the end of the slide.
    const done = () => { emojiOn.value = 0; setEmojiState(false); setToKeyboard(false); };
    const sub = KeyboardEvents.addListener('keyboardDidShow', done);
    // A keyboard that never comes (hardware keyboard, focus lost): don't hold the panel.
    const t = setTimeout(done, 900);
    return () => { sub.remove(); clearTimeout(t); };
  }, [toKeyboard, emojiOn]);
  // The keyboard as the chat screen's KeyboardAvoidingView sees it: how far
  // open (0…1) and its full height. Read on the UI thread, so nothing redraws
  // while the keyboard moves; the panel learns the keyboard's height when an
  // opening ends.
  const kbProgress = useSharedValue(0);
  const kbFull = useSharedValue(0);
  const learnPanel = (h: number) => setPanelH(cur => (Math.abs(h - cur) > 1 ? h : cur));
  useKeyboardHandler({
    onStart: e => { 'worklet'; if (e.height > 0) kbFull.value = e.height; },
    onMove: e => { 'worklet'; kbProgress.value = e.progress; },
    onEnd: e => {
      'worklet';
      kbProgress.value = e.progress;
      if (e.height > 150) runOnJS(learnPanel)(e.height);
    },
  }, []);
  // The bar always keeps the nav bar's gap under it, and the chat screen lifts
  // for the keyboard by that much less (ChatThread), so the keyboard and one
  // smooth lift are all that move. (A gap that switched as the keyboard
  // opened or closed made the bar stop, then drop.)
  const navGap = chatNavGap(insets.bottom);
  const spaceStyle = useAnimatedStyle(() => {
    if (!emojiOn.value) return { height: 0 };
    const full = kbFull.value > 0 ? kbFull.value : panelH;
    // (iPhone's keyboard slightly overshoots at either end of its slide, so
    // "how far open" dips just below 0 for a frame; unclamped, the panel's
    // space grew past full and the chat hopped up.)
    const open = Math.min(Math.max(kbProgress.value, 0), 1);
    return { height: Math.max((full - navGap) * (1 - open), 0) };
  });
  const [menu, setMenu] = useState(false);
  const [barH, setBarH] = useState(56);
  const sel = useRef({ start: 0, end: 0 });
  const input = useRef<ComponentRef<typeof TextInput>>(null);

  // Text handed in from outside (an edit starting, or ending with "").
  const [fillAt, setFillAt] = useState<number | null>(null);
  if (fill && fill.at !== fillAt) {
    setFillAt(fill.at);
    setText(fill.text);
  }
  useEffect(() => {
    if (!fill) return;
    sel.current = { start: fill.text.length, end: fill.text.length };
    if (fill.text) setTimeout(() => input.current?.focus(), 50);
  }, [fill]);

  const send = () => {
    const body = text.trim();
    if (!body) return;
    setText('');
    sel.current = { start: 0, end: 0 };
    onSendText(body);
  };

  const insertEmoji = (e: string) => {
    const { start, end } = sel.current;
    const a = Math.min(start, text.length), b = Math.min(end, text.length);
    setText(text.slice(0, a) + e + text.slice(b));
    sel.current = { start: a + e.length, end: a + e.length };
  };

  const finishVoice = async () => {
    const r = await voice.finish();
    if (!r) return;
    if (r.seconds < 0.8) { onError?.(t('Too short — tap the mic and talk, then tap send.')); return; }
    onSendVoice?.(r);
  };
  const finishRef = useRef(finishVoice);
  finishRef.current = finishVoice;
  const voice = useVoiceRecorder(() => { void finishRef.current(); });
  const startVoice = async () => {
    Keyboard.dismiss();
    setEmoji(false);
    try { await voice.start(); } catch (e) {
      onError?.((e as Error).message === 'mic'
        ? t('Microphone not allowed — turn it on for this app in the phone’s Settings, then try again.')
        : t('Couldn’t start recording. Please try again.'));
    }
  };

  const toggleEmoji = () => {
    if (emoji) { setToKeyboard(true); input.current?.focus(); return; }
    setToKeyboard(false);
    setEmoji(true);
    if (panelBuilt) { Keyboard.dismiss(); return; }
    // First time: build it, and put the keyboard away once it's laid out.
    dismissWhenBuilt.current = true;
    setPanelBuilt(true);
  };
  const panelReady = () => {
    if (!dismissWhenBuilt.current) return;
    dismissWhenBuilt.current = false;
    requestAnimationFrame(() => Keyboard.dismiss());
  };

  const has = !!text.trim();
  const mic = !has && !!onSendVoice && !editing;
  const recording = voice.phase !== 'off';
  return (
    <View style={styles.wrap}>
      {topBar && !recording ? <View style={styles.topBar}>{topBar}</View> : null}
      <View style={[styles.bar, { paddingBottom: navGap + 8 }]} onLayout={e => setBarH(e.nativeEvent.layout.height)}>
        {recording ? (
          <View style={styles.rec}>
            <Pressable onPress={voice.cancel} style={styles.icon} accessibilityLabel={t('Delete recording')}>
              <Trash2 size={21} color={cw.danger} strokeWidth={2} />
            </Pressable>
            <View style={styles.timer}>
              <RecDot />
              <Text style={styles.timerText}>{fmtDur(voice.seconds)}</Text>
            </View>
            <View style={styles.levels}>
              {voice.phase === 'starting'
                ? <Text style={styles.starting}>{t('Starting microphone…')}</Text>
                : voice.levels.map((l, i) => <View key={i} style={[styles.lv, { height: Math.max(3, Math.round(l * 24)) }]} />)}
            </View>
            <KeepKeyboard>
              <Pressable onPress={() => { void finishVoice(); }} disabled={voice.phase !== 'on'} style={[styles.send, { opacity: voice.phase === 'on' ? 1 : 0.4 }]} accessibilityLabel={t('Send voice message')}>
                {voice.phase === 'starting'
                  ? <Loader2 size={18} color={cw.gold} strokeWidth={2.4} />
                  : <Send size={18} color={cw.gold} strokeWidth={2.2} style={{ marginLeft: -2 }} />}
              </Pressable>
            </KeepKeyboard>
          </View>
        ) : (<>
        {onAttach ? (
          <Pressable onPress={() => { Keyboard.dismiss(); setMenu(true); }} style={styles.icon} accessibilityLabel={t('Attach a photo or file')}>
            <Plus size={22} color={cw.sub} strokeWidth={2} />
          </Pressable>
        ) : null}
        <Pressable onPress={toggleEmoji} style={[styles.icon, emoji && { backgroundColor: cw.chip }]} accessibilityLabel={t('Emoji')}>
          <Smile size={22} color={cw.sub} strokeWidth={2} />
        </Pressable>
        <TextInput
          ref={input}
          value={text}
          onChangeText={setText}
          onSelectionChange={e => { sel.current = e.nativeEvent.selection; }}
          onFocus={() => { if (emoji) setToKeyboard(true); onFocus?.(); }}
          placeholder={placeholder ?? t('Type a message')}
          placeholderTextColor={cw.muted}
          multiline
          style={styles.input}
        />
        <KeepKeyboard>
          <Pressable onPress={mic ? () => { void startVoice(); } : send} disabled={!has && !mic}
            style={[styles.send, { opacity: has || mic ? 1 : 0.4 }]} accessibilityLabel={mic ? t('Record voice message') : t('Send')}>
            {mic
              ? <Mic size={19} color={cw.gold} strokeWidth={2.2} />
              : <Send size={18} color={cw.gold} strokeWidth={2.2} style={{ marginLeft: -2 }} />}
          </Pressable>
        </KeepKeyboard>
        </>)}
      </View>
      {panelBuilt ? (
        // One element throughout (hidden = no height), so it is never rebuilt.
        <Reanimated.View style={[styles.panelSpace, spaceStyle]} pointerEvents={emoji ? 'auto' : 'none'}>
          <View onLayout={panelReady} style={{ height: panelH - navGap, paddingBottom: insets.bottom, backgroundColor: '#fff' }}>
            <EmojiPanel onPick={insertEmoji} height={panelH - navGap - insets.bottom} />
          </View>
        </Reanimated.View>
      ) : null}
      <Modal visible={menu} transparent animationType="fade" onRequestClose={() => setMenu(false)}>
        <Pressable style={StyleSheet.absoluteFill} onPress={() => setMenu(false)}>
          <View style={[styles.pop, { bottom: barH + (emoji ? panelH - navGap : 0) + 6 }]}>
            {([['library', ImageIcon, 'Photo library'], ['camera', Camera, 'Take photo']] as const).map(([src, Icon, label]) => (
              <Pressable key={src} onPress={() => { setMenu(false); onAttach?.(src); }} style={({ pressed }) => [styles.popItem, pressed && { backgroundColor: cw.field }]}>
                <Icon size={19} color={accent} strokeWidth={2} />
                <Text style={styles.popText}>{t(label)}</Text>
              </Pressable>
            ))}
          </View>
        </Pressable>
      </Modal>
    </View>
  );
}

/** The pulsing red dot beside the recording time. */
function RecDot() {
  const o = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    const a = Animated.loop(Animated.sequence([
      Animated.timing(o, { toValue: 0.25, duration: 500, useNativeDriver: true }),
      Animated.timing(o, { toValue: 1, duration: 500, useNativeDriver: true }),
    ]));
    a.start();
    return () => a.stop();
  }, [o]);
  return <Animated.View style={[styles.dot, { opacity: o }]} />;
}

const styles = StyleSheet.create({
  topBar: { paddingHorizontal: 10, paddingTop: 8 },
  panelSpace: { overflow: 'hidden', backgroundColor: '#fff' },
  wrap: { backgroundColor: '#fff', borderTopWidth: 1, borderTopColor: cw.line },
  bar: { flexDirection: 'row', alignItems: 'flex-end', gap: 4, paddingHorizontal: 8, paddingTop: 8 },
  icon: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  input: {
    flex: 1, minWidth: 0, borderRadius: 20, backgroundColor: cw.field, color: cw.text,
    paddingHorizontal: 16, paddingTop: 10, paddingBottom: 10, fontSize: 16, lineHeight: 21.6, minHeight: 40, maxHeight: 96,
  },
  send: { width: 40, height: 40, borderRadius: 20, marginLeft: 4, marginBottom: 1, backgroundColor: cw.mine, alignItems: 'center', justifyContent: 'center' },
  rec: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 4, height: 42 },
  timer: { width: 62, flexDirection: 'row', alignItems: 'center', gap: 6 },
  timerText: { fontSize: 15, color: cw.text, fontVariant: ['tabular-nums'] },
  dot: { width: 10, height: 10, borderRadius: 5, backgroundColor: cw.danger },
  levels: {
    flex: 1, minWidth: 0, height: 34, borderRadius: 17, backgroundColor: cw.field, flexDirection: 'row', alignItems: 'center',
    justifyContent: 'flex-end', gap: 2, paddingHorizontal: 12, overflow: 'hidden',
  },
  lv: { width: 3, borderRadius: 2, backgroundColor: cw.sub },
  starting: { fontSize: 13, color: cw.sub, marginRight: 'auto' },
  pop: {
    position: 'absolute', left: 8, minWidth: 200, backgroundColor: '#fff', borderRadius: 12, borderWidth: 1, borderColor: cw.line,
    paddingVertical: 4, boxShadow: '0 8px 28px rgba(15,23,42,0.14)',
  },
  popItem: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 14, paddingVertical: 11 },
  popText: { fontSize: 16, color: cw.text },
});
