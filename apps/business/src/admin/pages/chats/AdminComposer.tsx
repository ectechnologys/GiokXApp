// The admin Chats page's composer: a copy of the staff app's
// components/chat/Composer.tsx with what the office's web chat box has on
// top — the text typed is kept per conversation (web draftKey; see
// admin/web/chatDrafts) and "+" also offers a document (any file), as the
// web's file picker does.
//
// The web workspace composer: "+" (attach), emoji, a rounded "Type a message"
// field and a round accent send button. While the field is empty that button
// is a mic (WhatsApp, web 2026-12-08): tap to record, then the bar's bin
// throws the recording away and its arrow sends it.
import { usePageActive } from '@/admin/pageActive';
import { Camera, FileText, Image as ImageIcon, ImagePlus, Loader2, Mic, Plus, Send, Smile, Trash2, X } from 'lucide-react-native';
import { Image } from 'expo-image';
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
import { onRemoteDraft, readDraft, writeDraft } from '../../web/chatDrafts';
import { firstUrl } from '../../web/chatLinkPreview';
import { matchQuickReplies, type QuickReply } from '../../web/quickReplies';
import { useChatT } from './chatT';
import type { PickedPhoto } from '@/components/chat/pickPhotos';
import { LinkPreviewStrip } from './LinkCards';
import { stopAdminVoice } from './AdminVoice';

/** Most photos staged for one Send (web ChatPanel MAX_CHAT_PHOTOS). */
export const MAX_CHAT_PHOTOS = 15;
/** Text handed to the box from outside: an edit, a coverage reply, or a quick
 *  reply picked from the header's list (`quick`: its photos are staged too). */
export type ComposerFill = { text: string; at: number; quick?: QuickReply };
/** A staged photo going out on Send: a quick reply's stored address, or a
 *  photo picked / taken here (`file`). */
export type StagedPhoto = { url: string; file?: PickedPhoto };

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

export function AdminComposer({ workspaceLook = true, placeholder, onSendText, onSendVoice, onError, onAttach, onFocus, topBar, fill, editing, mentionables, room, draftKey, quickReplies, canSendPhotoUrl, addPhotos }: {
  /** Photos picked with "+" (library or camera): they wait in the tray with
   *  any quick reply's, and go out together on one Send (web addFiles). A new
   *  `at` adds them. */
  addPhotos?: { files: PickedPhoto[]; at: number } | null;
  /** The business's saved answers: "/" in the box lists them (web ChatPanel). */
  quickReplies?: QuickReply[];
  /** A quick reply's photos can be sent here (by their stored address). */
  canSendPhotoUrl?: boolean;
  /** The conversation the text belongs to: kept as its draft. */
  draftKey?: string | null;
  /** The chat screen's slide (see ChatLift). */
  room: ChatLift;
  placeholder?: string;
  /** `mentions`: ids of the people the text @mentions (lib/mentions);
   *  `photos`: a quick reply's staged photos, sent with the text (photos first). */
  onSendText: (body: string, mentions: string[], photos: StagedPhoto[]) => void;
  /** The "Replying to …" / "Edit message" strip above the box. */
  topBar?: ReactNode;
  /** Put this text in the box (an edit); a new `at` puts it there again. */
  fill?: ComposerFill | null;
  /** Editing a message: the mic stays hidden, send saves the change. */
  editing?: boolean;
  /** Group chats: who can be @mentioned (never me). */
  mentionables?: Mentionable[];
  /** The web workspace look: the emoji button and the link preview over the box (off in the classic look). */
  workspaceLook?: boolean;
  /** Omit to hide the mic. */
  onSendVoice?: (rec: Recording) => void;
  onError?: (message: string) => void;
  /** Omit to hide the "+" button. */
  onAttach?: (source: 'library' | 'camera' | 'document') => void;
  onFocus?: () => void;
}) {
  const { t } = useT();
  const { t: ct } = useChatT();
  const insets = useSafeAreaInsets();
  // The keyboard's rounded corners show this white bar, not the chat behind.
  useKeyboardBackingColor(styles.wrap.backgroundColor as string);
  const [text, setText] = useState(() => readDraft(draftKey));
  // Keep what is typed as this conversation's draft (not an edit's words).
  const editingRef = useRef(!!editing);
  editingRef.current = !!editing;
  useEffect(() => { if (!editingRef.current && text !== readDraft(draftKey)) writeDraft(draftKey, text); }, [text, draftKey]);
  // The same draft changed on another of this user's devices (web
  // onRemoteDraft): taken into the box only while it isn't being typed in or
  // used for an edit, so nothing under the user's fingers moves.
  useEffect(() => onRemoteDraft(k => {
    if (k !== draftKey || editingRef.current) return;
    if (input.current?.isFocused()) return;
    const v = readDraft(k);
    setText(v);
    setCaret(v.length);
  }), [draftKey]);
  // A link being typed gets its preview above the box, a moment after typing
  // stops; × hides it for that address (web ChatPanel composerUrl).
  const [composerUrl, setComposerUrl] = useState<string | null>(null);
  const [hiddenPreview, setHiddenPreview] = useState<string | null>(null);
  useEffect(() => {
    const u = firstUrl(text);
    if (!u) { setComposerUrl(null); return; }
    const tm = setTimeout(() => setComposerUrl(u), 500);
    return () => clearTimeout(tm);
  }, [text]);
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
  const pageActive = usePageActive();
  useEffect(() => {
    if (!emoji || !pageActive) return;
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

  // Quick replies (web ChatPanel): the menu comes from what's typed ("/…"),
  // so there's no state to keep in sync — only whether it was dismissed for
  // the "/…" typed right now (a picked reply may itself start with "/").
  const [qrOff, setQrOff] = useState(false);
  const qrAll = !qrOff && quickReplies?.length ? matchQuickReplies(quickReplies, text) : null;
  const qrShown = qrAll && qrAll.length ? qrAll : null;
  // A quick reply's photos are STAGED rather than sent on the spot, so the
  // wording and the picture go out together on one Send.
  // Staged photos, in send order. A quick reply's are stored addresses;
  // photos picked or taken here are local files, kept in pickedRef — so a
  // batch from the album, several camera shots and a quick reply's pictures
  // all wait in the same tray for one Send.
  const [qrPhotos, setQrPhotos] = useState<string[]>([]);
  const [qrNote, setQrNote] = useState<string | null>(null);
  const pickedRef = useRef(new Map<string, PickedPhoto>());
  /** Forget picked photos (all, or just these). */
  const dropPicked = (urls?: string[]) => {
    for (const u of urls ?? [...pickedRef.current.keys()]) pickedRef.current.delete(u);
  };
  function stageQuick(r: QuickReply) {
    setQrNote(null);
    const picked = (p: string[]) => p.filter(u => pickedRef.current.has(u));
    if (r.images.length) {
      // Where photos can't be sent, say so rather than staging a picture
      // that can't go anywhere. A reply's photos replace an earlier reply's;
      // photos picked here stay.
      if (canSendPhotoUrl) setQrPhotos(p => [...picked(p), ...r.images].slice(0, MAX_CHAT_PHOTOS));
      else { setQrPhotos(picked); setQrNote(ct("This reply's photos can't be sent here — the wording went in without them.")); }
    } else setQrPhotos(picked);
    setQrOff(true);
  }
  // Photos picked with "+": into the tray, up to MAX_CHAT_PHOTOS at a time.
  const addSeen = useRef<number | null>(null);
  useEffect(() => {
    if (!addPhotos || addSeen.current === addPhotos.at) return;
    addSeen.current = addPhotos.at;
    const files = addPhotos.files;
    if (!files.length) return;
    const room = Math.max(0, MAX_CHAT_PHOTOS - qrPhotos.length);
    const take = files.filter(f => !qrPhotos.includes(f.uri)).slice(0, room);
    for (const f of take) pickedRef.current.set(f.uri, f);
    setQrPhotos(p => [...p, ...take.map(f => f.uri)]);
    setQrNote(files.length > room
      ? ct('Up to {max} photos at a time — {n} not added.', { max: MAX_CHAT_PHOTOS, n: files.length - room })
      : null);
    setTimeout(() => input.current?.focus(), 50);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [addPhotos]);
  const qrPick = (r: QuickReply) => {
    setText(r.text);
    setCaret(r.text.length);
    sel.current = { start: r.text.length, end: r.text.length };
    stageQuick(r);
    input.current?.focus();
  };
  const unstage = (u: string) => { dropPicked([u]); setQrPhotos(p => p.filter(x => x !== u)); };

  // Text handed in from outside (an edit starting, or ending with "").
  const [fillAt, setFillAt] = useState<number | null>(null);
  if (fill && fill.at !== fillAt) {
    setFillAt(fill.at);
    setText(fill.text);
    setCaret(fill.text.length);
    if (fill.quick) stageQuick(fill.quick);
  }
  useEffect(() => {
    if (!fill) return;
    sel.current = { start: fill.text.length, end: fill.text.length };
    if (fill.text) setTimeout(() => input.current?.focus(), 50);
  }, [fill]);

  // @mentions: "@Everyone" first, then the people in this chat.
  const mnList = useMemo<Mentionable[]>(() => (mentionables?.length
    ? [{ id: 'everyone', name: 'Everyone', sub: 'Everyone in this chat' }, ...mentionables] : []), [mentionables]);
  const mnQ = mnList.length && !qrShown ? mentionQuery(text, Math.min(caret, text.length)) : null;
  // Once a name is picked, that "@…" stays closed (a new @ opens the list again).
  const [mnOffAt, setMnOffAt] = useState<number | null>(null);
  if (mnOffAt != null && mnQ?.start !== mnOffAt) setMnOffAt(null);
  const mnHits = mnQ && mnQ.start !== mnOffAt ? matchMentionables(mnList, mnQ.query).slice(0, 50) : [];
  // Web mnPick: written with a capital on every word, as mentions are drawn.
  const capWords = (n: string) => n.replace(/(^|\s)(\p{L})/gu, (_, a: string, b: string) => a + b.toUpperCase());
  const pickMention = (p: Mentionable) => {
    if (!mnQ) return;
    const end = mnQ.start + 1 + mnQ.query.length;
    const ins = `@${capWords(p.name)} `;
    const next = `${text.slice(0, mnQ.start)}${ins}${text.slice(end)}`;
    const at = mnQ.start + ins.length;
    setText(next);
    setCaret(at);
    setMnOffAt(mnQ.start);
    sel.current = { start: at, end: at };
  };

  const send = () => {
    const body = text.trim();
    // Either half alone is a valid send: wording, a staged photo, or both.
    const photos: StagedPhoto[] = editing ? [] : qrPhotos.map(u => ({ url: u, file: pickedRef.current.get(u) }));
    if (!body && !photos.length) return;
    // Saving an edit puts back this conversation's draft; a send clears it.
    const after = editing ? readDraft(draftKey) : '';
    setText(after);
    setCaret(after.length);
    sel.current = { start: after.length, end: after.length };
    if (!editing) { setQrPhotos([]); setQrNote(null); pickedRef.current = new Map(); }
    setQrOff(false);
    onSendText(body, body ? mentionsIn(body, withFirstNames(mnList)) : [], photos);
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
    if (r.seconds < 0.8) { setQrNote(t('Too short — tap the mic and talk, then tap send.')); return; }
    onSendVoice?.(r);
  };
  const finishRef = useRef(finishVoice);
  finishRef.current = finishVoice;
  const voice = useVoiceRecorder(() => { void finishRef.current(); });
  const startVoice = async () => {
    stopAdminVoice();
    setQrNote(null);
    Keyboard.dismiss();
    hideEmoji();
    try { await voice.start(); } catch (e) {
      // Web: the reason in the note above the box (the browser's wording
      // for a blocked microphone becomes the phone's Settings).
      setQrNote((e as Error).message === 'mic'
        ? t('Microphone not allowed — turn it on for this app in the phone’s Settings, then try again.')
        : ct('Could not start recording — {reason}.', { reason: (e as Error)?.message || ct('please try again') }));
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

  const has = !!text.trim() || (!editing && qrPhotos.length > 0);
  const mic = !has && !!onSendVoice && !editing;
  const recording = voice.phase !== 'off';
  return (
    <View style={styles.wrap}>
      {mnHits.length && !recording ? (
        <View style={styles.qrBox}>
        <Text style={styles.qrHead}>{ct('Mention someone')}</Text>
        <ScrollView style={styles.mnList} keyboardShouldPersistTaps="always">
          {mnHits.map((p) => (
            <Pressable key={`${p.id}:${p.name}`} onPress={() => pickMention(p)} style={({ pressed }) => [styles.mnRow, pressed && { backgroundColor: cw.field }]}>
              <ChatAvatar id={p.id} name={p.name} channel={p.id === 'everyone' ? 'group' : 'person'} size={32} />
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={styles.mnName} numberOfLines={1}>{capWords(p.name)}</Text>
                {p.sub ? <Text style={styles.mnSub} numberOfLines={1}>{t(p.sub)}</Text> : null}
              </View>
            </Pressable>
          ))}
        </ScrollView>
        </View>
      ) : null}
      {qrShown && !recording ? (
        <View style={styles.qrBox}>
          <Text style={styles.qrHead}>{ct('Quick replies')}</Text>
          <ScrollView style={{ maxHeight: 240 }} keyboardShouldPersistTaps="always">
            {qrShown.map(r => (
              <Pressable key={r.id} onPress={() => qrPick(r)} style={({ pressed }) => [styles.qrRow, pressed && { backgroundColor: cw.sel }]}>
                {r.images[0] ? (
                  <View>
                    <Image source={{ uri: r.images[0] }} style={styles.qrThumb} contentFit="cover" />
                    {r.images.length > 1 ? <View style={styles.qrCount}><Text style={styles.qrCountText}>{r.images.length}</Text></View> : null}
                  </View>
                ) : null}
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={styles.qrShortcut}>/{r.shortcut}</Text>
                  <Text style={styles.qrText} numberOfLines={1}>{r.text || (r.images.length > 1 ? ct('{n} photos', { n: r.images.length }) : ct('Photo'))}</Text>
                </View>
              </Pressable>
            ))}
          </ScrollView>
        </View>
      ) : null}
      {(qrPhotos.length > 0 || qrNote) && !qrShown && !recording ? (
        <View style={styles.tray}>
          {qrPhotos.length > 0 ? (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexShrink: 1, flexGrow: 0 }} contentContainerStyle={{ gap: 6, paddingVertical: 4, paddingRight: 4 }} keyboardShouldPersistTaps="always">
              {qrPhotos.map((u, i) => (
                <View key={u}>
                  <Image source={{ uri: u }} style={styles.trayThumb} contentFit="cover" accessibilityLabel={ct('Photo {n}', { n: i + 1 })} />
                  <Pressable onPress={() => unstage(u)} hitSlop={6} style={styles.trayX} accessibilityLabel={ct('Remove photo {n}', { n: i + 1 })}>
                    <X size={10} color="#fff" strokeWidth={3} />
                  </Pressable>
                </View>
              ))}
            </ScrollView>
          ) : null}
          <Text style={styles.trayNote} numberOfLines={2}>
            {qrNote ?? (qrPhotos.length > 1 ? ct('{n} photos will send with this message', { n: qrPhotos.length }) : ct('Photo will send with this message'))}
          </Text>
          <Pressable onPress={() => { dropPicked(); setQrPhotos([]); setQrNote(null); }} hitSlop={6} style={styles.trayAll} accessibilityLabel={ct('Remove all photos')}>
            <X size={14} color={cw.muted} strokeWidth={2.5} />
          </Pressable>
        </View>
      ) : null}
      {topBar && !recording ? <View style={styles.topBar}>{topBar}</View> : null}
      {workspaceLook && composerUrl && composerUrl !== hiddenPreview && !recording ? (
        <View style={styles.topBar}><LinkPreviewStrip url={composerUrl} onClose={() => setHiddenPreview(composerUrl)} /></View>
      ) : null}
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
              <Pressable onPress={() => { void finishVoice(); }} disabled={voice.phase !== 'on'} style={[styles.send, { opacity: voice.phase === 'on' ? 1 : 0.4 }]} accessibilityLabel={ct('Send voice note')}>
                {voice.phase === 'starting'
                  ? <Loader2 size={18} color={cw.gold} strokeWidth={2.4} />
                  : <Send size={18} color={cw.gold} strokeWidth={2.2} style={{ marginLeft: -2 }} />}
              </Pressable>
            </KeepKeyboard>
          </View>
        ) : (<>
        {onAttach ? (
          <Pressable onPress={() => { Keyboard.dismiss(); setMenu(true); }} style={styles.icon} accessibilityLabel={t('Attach a photo or file')}>
            {workspaceLook ? <Plus size={22} color={cw.sub} strokeWidth={2} /> : <ImagePlus size={16} color="#6b7280" strokeWidth={2.5} />}
          </Pressable>
        ) : null}
        {workspaceLook ? (
        <Pressable onPress={toggleEmoji} style={[styles.icon, emoji && { backgroundColor: cw.chip }]} accessibilityLabel={t('Emoji')}>
          <Smile size={22} color={cw.sub} strokeWidth={2} />
        </Pressable>
        ) : null}
        <TextInput
          ref={input}
          value={text}
          onChangeText={v => {
            setText(v);
            setCaret(c => (v.length > text.length ? c + (v.length - text.length) : Math.min(c, v.length)));
            // Leaving the slash behind (or clearing the box) re-arms the menu.
            if (!v.startsWith('/')) setQrOff(false);
          }}
          onSelectionChange={e => { sel.current = e.nativeEvent.selection; setCaret(e.nativeEvent.selection.end); }}
          onFocus={() => { if (emoji) { emojiGoal.set(0); setToKeyboard(true); } onFocus?.(); }}
          placeholder={placeholder ?? (workspaceLook ? t('Type a message') : ct('Type a message…'))}
          placeholderTextColor={cw.muted}
          multiline
          style={styles.input}
        />
        <KeepKeyboard>
          <Pressable onPress={mic ? () => { void startVoice(); } : send} disabled={!has && !mic}
            style={[styles.send, { opacity: has || mic ? 1 : 0.4 }]} accessibilityLabel={mic ? ct('Record a voice note') : t('Send')}>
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
            {([['library', ImageIcon, 'Photo library'], ['camera', Camera, 'Take photo'], ['document', FileText, 'Document']] as const).map(([src, Icon, label]) => (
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
  qrBox: { borderBottomWidth: 1, borderBottomColor: cw.line },
  qrHead: { paddingHorizontal: 12, paddingVertical: 6, fontSize: 10, fontWeight: '700', letterSpacing: 0.5, textTransform: 'uppercase', color: cw.muted, borderBottomWidth: 1, borderBottomColor: cw.line },
  qrRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 14, paddingVertical: 10 },
  qrThumb: { width: 40, height: 40, borderRadius: 4, backgroundColor: cw.field },
  qrCount: { position: 'absolute', right: -4, bottom: -4, minWidth: 16, height: 16, paddingHorizontal: 4, borderRadius: 8, backgroundColor: '#1f2937', alignItems: 'center', justifyContent: 'center' },
  qrCountText: { color: '#fff', fontSize: 9, fontWeight: '700' },
  qrShortcut: { fontSize: 15, lineHeight: 20, fontWeight: '600', color: '#1f80ff' },
  qrText: { fontSize: 14, lineHeight: 19, color: cw.sub },
  tray: { flexDirection: 'row', alignItems: 'center', gap: 8, marginHorizontal: 8, marginTop: 8, paddingHorizontal: 8, paddingVertical: 6, borderRadius: 12, backgroundColor: '#fff', borderWidth: 1, borderColor: cw.line },
  trayThumb: { width: 40, height: 40, borderRadius: 8, backgroundColor: cw.field },
  trayX: { position: 'absolute', top: -4, right: -4, width: 16, height: 16, borderRadius: 8, backgroundColor: '#374151', alignItems: 'center', justifyContent: 'center' },
  trayNote: { flex: 1, minWidth: 90, fontSize: 11, color: '#6b7280' },
  trayAll: { padding: 4 },
  mnList: { maxHeight: 220, borderBottomWidth: 1, borderBottomColor: cw.line },
  mnRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 14, paddingVertical: 7 },
  mnName: { fontSize: 15.5, fontWeight: '600', color: cw.text },
  mnSub: { fontSize: 12.5, color: cw.sub },
});
