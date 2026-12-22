// The web workspace composer: "+" (attach), emoji, a rounded "Type a message"
// field and a round accent send button. While the field is empty that button
// is a mic (WhatsApp, web 2026-12-08): tap to record, then the bar's bin
// throws the recording away and its arrow sends it.
import { Camera, Image as ImageIcon, Loader2, Mic, Plus, Send, Smile, Trash2 } from 'lucide-react-native';
import { useEffect, useMemo, useRef, useState, type ComponentRef, type ReactNode } from 'react';
import * as SecureStore from 'expo-secure-store';
import { Animated, BackHandler, Keyboard, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { KeyboardEvents, useKeyboardHandler } from 'react-native-keyboard-controller';
import Reanimated, { Easing, runOnJS, useAnimatedStyle, useSharedValue, withTiming, type SharedValue } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useKeyboardBackingColor } from '@/components/KeyboardBacking';
import { ChatAvatar, cw } from '@/components/chatUi';
import { KeepKeyboard } from '@/components/DismissKeyboard';
import { EMOJI_SEARCH_H, EmojiPanel } from '@/components/chat/EmojiPanel';
import { fmtDur, useVoiceRecorder, type Recording } from '@/components/chat/Voice';
import { useT } from '@/lib/chatText';
import { accent } from '@/lib/chatTheme';
import { matchMentionables, mentionQuery, mentionsIn, withFirstNames, type Mentionable } from '@/lib/mentions';

/** The gap kept under the chat bar for the phone's nav bar, beyond the bar's
 *  own 8. The chat screen lifts for the keyboard by this much less. */
export const chatNavGap = (bottomInset: number) => Math.max(bottomInset, 8) - 8;

/** Emoji panel height before the keyboard has been seen (then: the keyboard's). */
const EMOJI_H = 300;
/** The panel's own slide when no keyboard is moving (opened or closed with the
 *  keyboard down): about the keyboard's own pace and curve. */
const SLIDE = { duration: 280, easing: Easing.bezier(0.4, 0, 0.2, 1) };
// The keyboard's height, remembered on the phone (2026-12-16, as the customer
// app): the panel opened before typing in a chat used EMOJI_H, shorter than
// the keyboard, so swapping to the keyboard later moved the bar. This file
// loads with the first chat, so the read can still be on its way when that
// chat's bar first draws: the bar picks it up when it lands.
const KB_KEY = 'chat_keyboard_height';
let knownKb = 0;
const kbRead = SecureStore.getItemAsync(KB_KEY)
  .then(v => { const n = Number(v); if (n > 150 && !knownKb) knownKb = n; })
  .catch(() => {});
function rememberKb(h: number) {
  const n = Math.round(h);
  if (Math.abs(n - knownKb) <= 1) return;
  knownKb = n;
  SecureStore.setItemAsync(KB_KEY, String(n)).catch(() => {});
}

/** What the chat screen needs to make room under the bar (ChatThread,
 *  2026-12-16, as the customer app): the screen slides up by liftOf() as the
 *  keyboard or the emoji panel opens, without resizing (resizing the message
 *  list on every frame of the slide stuttered on slower phones), and the
 *  list's far end gets `pad` once it's at rest. `panel`: the emoji panel's
 *  height, laid out under the bar and only seen as the screen slides up. */
export type ChatLift = {
  /** The keyboard: how far open (0…1) and its full height. */
  progress: SharedValue<number>; kbFull: SharedValue<number>;
  /** The emoji panel's space (0…1) and its full height (the keyboard's, once seen). */
  emojiOn: SharedValue<number>; panelFull: SharedValue<number>;
  /** Searching emoji (0…1): the search and two rows sit above the search's own keyboard. */
  searchOn: SharedValue<number>;
  /** The gap the bar keeps for the nav bar (chatNavGap). */
  navGap: SharedValue<number>;
  pad: SharedValue<number>; panel: SharedValue<number>;
};

/** How far the chat is lifted now: the keyboard's part plus the panel's.
 *  Swapping, the panel's space opens only as fast as the keyboard slides away
 *  (and the other way round), so the sum and the bar stay put. Worked out
 *  straight from the keyboard each frame, so the chat never lags it. */
export function liftOf(r: ChatLift): number {
  'worklet';
  // (iPhone's keyboard slightly overshoots at either end of its slide, so
  // "how far open" dips just below 0 for a frame: clamped.)
  const open = Math.min(Math.max(r.progress.get(), 0), 1);
  const gap = r.navGap.get();
  const kbH = r.kbFull.get();
  const kb = kbH > 0 ? Math.max(kbH - gap, 0) * open : 0;
  const full = kbH > 0 ? kbH : r.panelFull.get();
  const panel = Math.max(full - gap, 0) * (1 - open) * r.emojiOn.get();
  // Searching: the search strip rides on the search's keyboard; the full panel
  // holds the bar up until that keyboard is past it (no dip as it opens).
  return Math.max(kb + panel, (kb + EMOJI_SEARCH_H) * r.searchOn.get());
}

export function Composer({ placeholder, onSendText, onSendVoice, onError, onAttach, onFocus, topBar, fill, editing, mentionables, room }: {
  /** The chat screen's slide (see ChatLift). */
  room: ChatLift;
  placeholder?: string;
  /** `mentions`: ids of the people the text @mentions (lib/mentions). */
  onSendText: (body: string, mentions: string[]) => void;
  /** The "Replying to …" / "Edit message" strip above the box. */
  topBar?: ReactNode;
  /** Put this text in the box (an edit); a new `at` puts it there again. */
  fill?: { text: string; at: number } | null;
  /** Editing a message: the mic stays hidden, send saves the change. */
  editing?: boolean;
  /** Group chats: who can be @mentioned (never me). */
  mentionables?: Mentionable[];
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
  // How far the panel's space is open (0…1), on the UI thread. Swapping with
  // the keyboard it's 1 at once and the keyboard's slide does the moving; with
  // no keyboard up it slides by itself (2026-12-16: it used to appear and
  // vanish in one frame, so the bar and the chat jumped).
  const emojiOn = room.emojiOn;
  // Where the panel is heading (1 = staying open), for the room at rest.
  const emojiGoal = useSharedValue(0);
  const kbUp = () => Keyboard.isVisible();
  const showEmoji = () => {
    setEmojiState(true);
    emojiGoal.set(1);
    if (kbUp()) { emojiOn.set(1); return; }
    emojiOn.set(withTiming(1, SLIDE, done => { if (done) settle(); }));
  };
  /** Close the panel to nothing (Back, the mic): slides down. */
  const hideEmoji = () => {
    if (!emoji) return;
    setEmojiState(false);
    emojiGoal.set(0);
    room.pad.set(0);
    emojiOn.set(withTiming(0, SLIDE));
  };
  // Back closes the panel first, as WhatsApp does (it used to leave the chat).
  useEffect(() => {
    if (!emoji) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => { hideEmoji(); return true; });
    return () => sub.remove();
  });
  // The panel (hundreds of emoji) is built on first use and then kept, hidden,
  // so opening it again has nothing to build. The first time, the keyboard is
  // put away only once the panel is on screen: on a slower phone the keyboard
  // used to slide away before the panel was there, and the chat dropped and
  // came back up.
  const [panelBuilt, setPanelBuilt] = useState(false);
  const dismissWhenBuilt = useRef(false);
  // WhatsApp-style swap between the keyboard and the emoji panel: the panel is
  // exactly the keyboard's height and lies behind it, and its space only opens
  // as fast as the keyboard slides away (max(panel − keyboard, 0)), and the
  // other way round — so together they always fill the same height and the
  // chat above never jumps. Going back to typing, the panel stays until the
  // keyboard is fully up.
  const [panelH, setPanelH] = useState(() => knownKb || EMOJI_H);
  const [searching, setSearching] = useState(false);
  const [toKeyboard, setToKeyboard] = useState(false);
  // Searching emoji: the search and two rows sit above the search's own keyboard.
  const searchOn = room.searchOn;
  // Ending a search eases the strip away rather than dropping the bar at once.
  useEffect(() => { searchOn.set(searching ? 1 : withTiming(0, SLIDE)); }, [searching, searchOn]);
  useEffect(() => {
    if (!toKeyboard) return;
    // The keyboard library's own "shown": at the end of the slide (React
    // Native's keyboardDidShow comes as it starts, on Android).
    const done = () => { emojiOn.set(0); emojiGoal.set(0); setEmojiState(false); setToKeyboard(false); };
    const sub = KeyboardEvents.addListener('keyboardDidShow', done);
    // A keyboard that never comes (hardware keyboard, focus lost): don't hold the panel.
    const t = setTimeout(done, 900);
    return () => { sub.remove(); clearTimeout(t); };
  }, [toKeyboard, emojiOn]);
  // The keyboard exactly as the chat screen's KeyboardAvoidingView sees it:
  // how far open (0…1) and its full height, taken as each opening starts.
  // Using its own height and a separately learned one instead put the emoji
  // space out of step on Samsung phones (the chat dipped, then came back).
  // The panel learns its height (the keyboard's) when an opening ends — an
  // event, not a watch, so nothing redraws while the keyboard moves.
  const kbProgress = room.progress;
  const kbFull = room.kbFull;
  useEffect(() => { if (!kbFull.get() && knownKb) kbFull.set(knownKb); }, [kbFull]);
  const learnPanel = (h: number) => { rememberKb(h); setPanelH((cur) => (Math.abs(h - cur) > 1 ? h : cur)); };
  // The bar always keeps the nav bar's gap under it, and the screen lifts by
  // that much less, so the keyboard and one smooth lift are all that move.
  // (Animating the gap separately finished out of step with the keyboard on
  // Samsung phones: the bar stopped, then dropped.)
  const navGap = chatNavGap(insets.bottom);
  useEffect(() => { room.navGap.set(navGap); }, [navGap, room.navGap]);
  const panelFull = room.panelFull;
  useEffect(() => { panelFull.set(panelH); }, [panelH, panelFull]);
  /** At rest: the list's far end gets the lifted height. */
  const settle = () => { 'worklet'; room.pad.set(liftOf(room)); };
  useKeyboardHandler({
    onStart: (e) => {
      'worklet';
      if (e.height > 0) kbFull.set(e.height);
      // Coming down: give the list its room back first, then slide.
      const full = kbFull.get() > 0 ? kbFull.get() : panelFull.get();
      const kbGoal = e.height > 0 ? e.height - navGap : 0;
      const goal = Math.max(kbGoal + (searchOn.get() ? EMOJI_SEARCH_H : 0), emojiGoal.get() ? full - navGap : 0, 0);
      if (goal < room.pad.get()) room.pad.set(goal);
    },
    onMove: (e) => { 'worklet'; kbProgress.set(e.progress); },
    onInteractive: (e) => { 'worklet'; room.pad.set(0); kbProgress.set(e.progress); },
    onEnd: (e) => {
      'worklet';
      kbProgress.set(e.progress);
      settle();
      if (e.height > 150 && !searchOn.get()) runOnJS(learnPanel)(e.height);
    },
  }, [navGap]);
  useEffect(() => {
    let live = true;
    void kbRead.then(() => {
      if (!live || !knownKb) return;
      if (!kbFull.get()) kbFull.set(knownKb);
      setPanelH(cur => (cur === EMOJI_H ? knownKb : cur));
    });
    return () => { live = false; };
  }, [kbFull]);
  const P = Math.max(panelH - navGap, 0);
  useEffect(() => { room.panel.set(P); }, [P, room.panel]);
  // Gone (the chat closed while open): give the room back, or the thread stays
  // taller than the screen by the panel and its closed note sits under the bar.
  useEffect(() => () => {
    room.panel.set(0); room.pad.set(0); room.navGap.set(0); room.progress.set(0); room.emojiOn.set(0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // The panel shows only while it's open or opening, so the strip under the
  // bar never flashes emoji as the keyboard comes and goes.
  const panelStyle = useAnimatedStyle(() => ({ opacity: emojiOn.get() > 0 ? 1 : 0 }));
  const showKeyboard = () => { emojiGoal.set(0); setToKeyboard(true); input.current?.focus(); };
  const [menu, setMenu] = useState(false);
  const [barH, setBarH] = useState(56);
  const sel = useRef({ start: 0, end: 0 });
  const input = useRef<ComponentRef<typeof TextInput>>(null);
  const [caret, setCaret] = useState(0);

  // Text handed in from outside (an edit starting, or ending with "").
  const [fillAt, setFillAt] = useState<number | null>(null);
  if (fill && fill.at !== fillAt) {
    setFillAt(fill.at);
    setText(fill.text);
    setCaret(fill.text.length);
  }
  useEffect(() => {
    if (!fill) return;
    sel.current = { start: fill.text.length, end: fill.text.length };
    if (fill.text) setTimeout(() => input.current?.focus(), 50);
  }, [fill]);

  // @mentions: "@Everyone" first, then the people in this chat.
  const mnList = useMemo<Mentionable[]>(() => (mentionables?.length
    ? [{ id: 'everyone', name: 'Everyone', sub: 'Everyone in this chat' }, ...mentionables] : []), [mentionables]);
  const mnQ = mnList.length ? mentionQuery(text, Math.min(caret, text.length)) : null;
  // Once a name is picked, that "@…" stays closed (a new @ opens the list again).
  const [mnOffAt, setMnOffAt] = useState<number | null>(null);
  if (mnOffAt != null && mnQ?.start !== mnOffAt) setMnOffAt(null);
  const mnHits = mnQ && mnQ.start !== mnOffAt ? matchMentionables(mnList, mnQ.query).slice(0, 8) : [];
  const pickMention = (p: Mentionable) => {
    if (!mnQ) return;
    const end = mnQ.start + 1 + mnQ.query.length;
    const next = `${text.slice(0, mnQ.start)}@${p.name} ${text.slice(end)}`;
    const at = mnQ.start + p.name.length + 2;
    setText(next);
    setCaret(at);
    setMnOffAt(mnQ.start);
    sel.current = { start: at, end: at };
  };

  const send = () => {
    const body = text.trim();
    if (!body) return;
    setText('');
    setCaret(0);
    sel.current = { start: 0, end: 0 };
    onSendText(body, mentionsIn(body, withFirstNames(mnList)));
  };

  const insertEmoji = (e: string) => {
    const { start, end } = sel.current;
    const a = Math.min(start, text.length), b = Math.min(end, text.length);
    setText(text.slice(0, a) + e + text.slice(b));
    sel.current = { start: a + e.length, end: a + e.length };
    setCaret(a + e.length);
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
    hideEmoji();
    try { await voice.start(); } catch (e) {
      onError?.((e as Error).message === 'mic'
        ? t('Microphone not allowed — turn it on for this app in the phone’s Settings, then try again.')
        : t('Couldn’t start recording. Please try again.'));
    }
  };

  const toggleEmoji = () => {
    if (emoji) { showKeyboard(); return; }
    setToKeyboard(false);
    showEmoji();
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
      {mnHits.length && !recording ? (
        <ScrollView style={styles.mnList} keyboardShouldPersistTaps="always">
          {mnHits.map((p) => (
            <Pressable key={`${p.id}:${p.name}`} onPress={() => pickMention(p)} style={({ pressed }) => [styles.mnRow, pressed && { backgroundColor: cw.field }]}>
              <ChatAvatar id={p.id} name={p.name} channel={p.id === 'everyone' ? 'group' : 'person'} size={32} />
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={styles.mnName} numberOfLines={1}>{p.id === 'everyone' ? t('Everyone') : p.name}</Text>
                {p.sub ? <Text style={styles.mnSub} numberOfLines={1}>{t(p.sub)}</Text> : null}
              </View>
            </Pressable>
          ))}
        </ScrollView>
      ) : null}
      {topBar && !recording ? <View style={styles.topBar}>{topBar}</View> : null}
      <Reanimated.View style={[styles.bar, { paddingBottom: navGap + 8 }]} onLayout={e => setBarH(e.nativeEvent.layout.height)}>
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
          onChangeText={v => { setText(v); setCaret(c => (v.length > text.length ? c + (v.length - text.length) : Math.min(c, v.length))); }}
          onSelectionChange={e => { sel.current = e.nativeEvent.selection; setCaret(e.nativeEvent.selection.end); }}
          onFocus={() => { if (emoji) { emojiGoal.set(0); setToKeyboard(true); } onFocus?.(); }}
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
      </Reanimated.View>
      {/* Under the bar, always laid out at full height; the screen slides up
          to show it (ChatLift). One element throughout (searching only
          changes heights), so it is never rebuilt and the search box keeps
          its focus. */}
      <Reanimated.View style={[{ height: P }, styles.panelBg, panelStyle]} pointerEvents={emoji ? 'auto' : 'none'}>
        {panelBuilt ? (
          <View onLayout={panelReady} style={[styles.panelBg, searching ? { height: EMOJI_SEARCH_H } : { height: P, paddingBottom: insets.bottom }]}>
            <EmojiPanel onPick={insertEmoji} height={P - insets.bottom} onSearching={setSearching} />
          </View>
        ) : null}
      </Reanimated.View>
      <Modal visible={menu} transparent animationType="fade" onRequestClose={() => setMenu(false)}>
        <Pressable style={StyleSheet.absoluteFill} onPress={() => setMenu(false)}>
          <View style={[styles.pop, { bottom: barH + (emoji ? (searching ? EMOJI_SEARCH_H : panelH) : 0) + 6 }]}>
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
  panelBg: { backgroundColor: '#fff' },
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
  topBar: { paddingHorizontal: 10, paddingTop: 8 },
  mnList: { maxHeight: 220, borderBottomWidth: 1, borderBottomColor: cw.line },
  mnRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 14, paddingVertical: 7 },
  mnName: { fontSize: 15.5, fontWeight: '600', color: cw.text },
  mnSub: { fontSize: 12.5, color: cw.sub },
});
