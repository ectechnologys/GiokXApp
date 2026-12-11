// The full emoji picker under the composer (web chat/EmojiPicker): search on
// top, a row of category tabs, then every emoji (1,870, Unicode 15) in one
// scrolling grid with a heading per category. Recently used ones come first.
// Long-press an emoji with skin tones to choose one; the choice is kept.
import * as SecureStore from 'expo-secure-store';
import { Search, X } from 'lucide-react-native';
import { useEffect, useMemo, useRef, useState } from 'react';
import { FlatList, Modal, Pressable, StyleSheet, Text, TextInput, View, useWindowDimensions } from 'react-native';
import { KeyboardEvents } from 'react-native-keyboard-controller';

import { cw } from '@/components/chatUi';
import { useT } from '@/lib/chatText';
import { EMOJI_GROUPS, EMOJI_TONES } from '@/lib/emojiData';

const CATS: { key: string; label: string; icon: string }[] = [
  { key: 'recent', label: 'Recent', icon: '🕘' },
  { key: 'smileys', label: 'Smileys & people', icon: '😀' },
  { key: 'nature', label: 'Animals & nature', icon: '🐻' },
  { key: 'food', label: 'Food & drink', icon: '🍔' },
  { key: 'activity', label: 'Activity', icon: '⚽' },
  { key: 'travel', label: 'Travel & places', icon: '🚗' },
  { key: 'objects', label: 'Objects', icon: '💡' },
  { key: 'symbols', label: 'Symbols', icon: '🔣' },
  { key: 'flags', label: 'Flags', icon: '🏳️' },
];

const COLS = 8;
const ROW_H = 44;
const HEAD_H = 32;
const STARTER = ['👍', '🙏', '😊', '😂', '❤️', '👌', '✅', '🙌', '😅', '🤝', '📍', '🚗', '🧹', '✨', '🏠', '⏰'];
const RECENT_KEY = 'giokx.business.emojiRecent';
const TONE_KEY = 'giokx.business.emojiTone';

// Kept for the app's life and on the phone.
let recentlyUsed = STARTER;
let tones: Record<string, string> = {};
SecureStore.getItemAsync(RECENT_KEY).then((v) => { try { const a = JSON.parse(v ?? '[]'); if (Array.isArray(a) && a.length) recentlyUsed = a.slice(0, 24); } catch { /* ignore */ } }).catch(() => {});
SecureStore.getItemAsync(TONE_KEY).then((v) => { try { const o = JSON.parse(v ?? '{}'); if (o && typeof o === 'object') tones = o; } catch { /* ignore */ } }).catch(() => {});

function rememberRecent(e: string) {
  recentlyUsed = [e, ...recentlyUsed.filter((x) => x !== e)].slice(0, 24);
  SecureStore.setItemAsync(RECENT_KEY, JSON.stringify(recentlyUsed)).catch(() => {});
  return recentlyUsed;
}
function rememberTone(base: string, chosen: string) {
  const next = { ...tones };
  if (chosen === base) delete next[base]; else next[base] = chosen;
  tones = next;
  SecureStore.setItemAsync(TONE_KEY, JSON.stringify(next)).catch(() => {});
  return next;
}

// A variant back to the emoji it is a tone of.
const BASE_OF = new Map<string, string>();
for (const [b, vs] of Object.entries(EMOJI_TONES)) { BASE_OF.set(b, b); for (const v of vs) BASE_OF.set(v, b); }

type Row = { kind: 'head'; key: string; label: string } | { kind: 'cells'; key: string; list: string[] };

function chunk(list: string[], key: string): Row[] {
  const out: Row[] = [];
  for (let i = 0; i < list.length; i += COLS) out.push({ kind: 'cells', key: `${key}:${i}`, list: list.slice(i, i + COLS) });
  return out;
}

export const EMOJI_SEARCH_H = 50 + 44 * 2 + 8;

export function EmojiPanel({ onPick, height = 300, onSearching }: {
  onPick: (e: string) => void;
  height?: number;
  /** The search box has the keyboard (the panel is then just the search and two rows). */
  onSearching?: (on: boolean) => void;
}) {
  const { t } = useT();
  const { width } = useWindowDimensions();
  const [recent, setRecent] = useState(() => recentlyUsed);
  const [prefTone, setPrefTone] = useState(() => tones);
  const [q, setQ] = useState('');
  const [active, setActive] = useState('recent');
  const [toneFor, setToneFor] = useState<string | null>(null);
  const list = useRef<FlatList<Row>>(null);
  // Typing a search: the keyboard is up, so keep to the search and two rows.
  // Only for the search box's own keyboard — not the chat field's keyboard
  // sliding away while the panel takes its place.
  // (Watched only while the search box has focus: the panel is kept built in
  // the background, and redrawing it whenever the chat's keyboard moved cost
  // frames.) Back can close the keyboard with the box still focused.
  const [searchFocus, setSearchFocus] = useState(false);
  const [searchKb, setSearchKb] = useState(true);
  useEffect(() => {
    if (!searchFocus) return;
    const a = KeyboardEvents.addListener('keyboardDidHide', () => setSearchKb(false));
    const b = KeyboardEvents.addListener('keyboardWillShow', () => setSearchKb(true));
    return () => { a.remove(); b.remove(); };
  }, [searchFocus]);
  const searching = searchFocus && searchKb;

  // Recent: one of each emoji, in the tone it was last used in.
  const recentShown = useMemo(() => {
    const seen = new Map<string, string>();
    for (const r of recent) { const b = BASE_OF.get(r) ?? r; if (!seen.has(b)) seen.set(b, r === b ? (prefTone[b] ?? r) : r); }
    return [...seen.values()];
  }, [recent, prefTone]);

  const { rows, starts } = useMemo(() => {
    const rows: Row[] = [];
    const starts: Record<string, number> = {};
    for (const c of CATS) {
      starts[c.key] = rows.length;
      rows.push({ kind: 'head', key: `h:${c.key}`, label: c.label });
      const items = c.key === 'recent' ? recentShown : (EMOJI_GROUPS[c.key] ?? []).map((x) => x.split('|')[0]);
      rows.push(...chunk(items, c.key));
    }
    return { rows, starts };
  }, [recentShown]);
  const offsets = useMemo(() => {
    const o: number[] = [];
    let y = 0;
    for (const r of rows) { o.push(y); y += r.kind === 'head' ? HEAD_H : ROW_H; }
    return o;
  }, [rows]);

  // Search: each typed word must start a word of the emoji's name.
  const results = useMemo(() => {
    const s = q.trim().toLowerCase();
    if (!s) return null;
    const words = s.split(/\s+/);
    const exact: string[] = [], prefix: string[] = [];
    for (const group of Object.values(EMOJI_GROUPS)) {
      for (const entry of group) {
        const [e, name] = entry.split('|');
        const nw = name.toLowerCase().split(/[\s:,-]+/);
        if (!words.every((w) => nw.some((x) => x.startsWith(w)))) continue;
        (words.every((w) => nw.includes(w)) ? exact : prefix).push(e);
      }
    }
    return chunk([...exact, ...prefix].slice(0, 160), 'q');
  }, [q]);

  const pick = (e: string) => {
    setRecent(rememberRecent(e));
    onPick(e);
  };
  const pickTone = (base: string, chosen: string) => {
    setPrefTone(rememberTone(base, chosen));
    setToneFor(null);
    pick(chosen);
  };

  const jump = (key: string) => {
    setQ('');
    setActive(key);
    list.current?.scrollToOffset({ offset: offsets[starts[key]] ?? 0, animated: false });
  };

  const cellW = (width - 12) / COLS;
  const cell = (raw: string, i: number) => {
    const base = BASE_OF.get(raw) ?? raw;
    const toned = !!EMOJI_TONES[base];
    const show = raw === base ? (prefTone[base] ?? raw) : raw;
    return (
      <Pressable key={`${raw}-${i}`} onPress={() => pick(show)} onLongPress={toned ? () => setToneFor(base) : undefined} delayLongPress={350}
        style={({ pressed }) => [styles.cell, { width: cellW }, pressed && { backgroundColor: cw.chip }]}>
        <Text style={styles.emoji}>{show}</Text>
        {toned ? <View style={styles.toneMark} /> : null}
      </Pressable>
    );
  };

  return (
    <View style={{ height: searching ? EMOJI_SEARCH_H : height }}>
      <View style={styles.searchWrap}>
        <View style={styles.search}>
          <Search size={16} color={cw.sub} strokeWidth={2.2} />
          <TextInput value={q} onChangeText={setQ} onFocus={() => { setSearchFocus(true); setSearchKb(true); onSearching?.(true); }} onBlur={() => { setSearchFocus(false); onSearching?.(false); }} placeholder={t('Search emoji')} placeholderTextColor={cw.muted} style={styles.searchInput} />
          {q ? (
            <Pressable onPress={() => setQ('')} hitSlop={8} accessibilityLabel={t('Clear search')}><X size={15} color={cw.sub} strokeWidth={2.5} /></Pressable>
          ) : null}
        </View>
      </View>
      {!results ? (
        <View style={styles.tabs}>
          {CATS.map((c) => (
            <Pressable key={c.key} onPress={() => jump(c.key)} style={[styles.tab, active === c.key && styles.tabOn]} accessibilityLabel={t(c.label)}>
              <Text style={[styles.tabIcon, { opacity: active === c.key ? 1 : 0.55 }]}>{c.icon}</Text>
            </Pressable>
          ))}
        </View>
      ) : null}
      {results ? (
        results.length ? (
          <FlatList data={results} keyExtractor={(r) => r.key} keyboardShouldPersistTaps="always" style={{ paddingHorizontal: 6 }}
            renderItem={({ item }) => <View style={styles.row}>{item.kind === 'cells' ? item.list.map(cell) : null}</View>} />
        ) : <Text style={styles.none}>{t('No emoji found')}</Text>
      ) : (
        <FlatList
          ref={list}
          data={rows}
          keyExtractor={(r) => r.key}
          keyboardShouldPersistTaps="always"
          style={{ paddingHorizontal: 6 }}
          initialNumToRender={12}
          windowSize={7}
          getItemLayout={(_, i) => ({ length: rows[i]?.kind === 'head' ? HEAD_H : ROW_H, offset: offsets[i] ?? 0, index: i })}
          onScroll={(e) => {
            const y = e.nativeEvent.contentOffset.y + 8;
            let cur = 'recent';
            for (const c of CATS) if ((offsets[starts[c.key]] ?? 0) <= y) cur = c.key;
            if (cur !== active) setActive(cur);
          }}
          scrollEventThrottle={64}
          renderItem={({ item }) => item.kind === 'head'
            ? <Text style={styles.head}>{t(item.label)}</Text>
            : <View style={styles.row}>{item.list.map(cell)}</View>}
        />
      )}
      <Modal visible={!!toneFor} transparent animationType="fade" onRequestClose={() => setToneFor(null)}>
        <Pressable style={styles.toneScrim} onPress={() => setToneFor(null)}>
          {toneFor ? (
            <View style={styles.tonePop}>
              {[toneFor, ...(EMOJI_TONES[toneFor] ?? [])].map((v) => (
                <Pressable key={v} onPress={() => pickTone(toneFor, v)}
                  style={[styles.toneBtn, (prefTone[toneFor] ?? toneFor) === v && { backgroundColor: cw.accentSoft }]}>
                  <Text style={styles.toneText}>{v}</Text>
                </Pressable>
              ))}
            </View>
          ) : null}
        </Pressable>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  searchWrap: { paddingHorizontal: 10, paddingTop: 8, paddingBottom: 6 },
  search: { flexDirection: 'row', alignItems: 'center', gap: 8, height: 36, borderRadius: 10, paddingHorizontal: 10, backgroundColor: cw.field },
  searchInput: { flex: 1, minWidth: 0, fontSize: 15, color: cw.text, paddingVertical: 0 },
  tabs: { flexDirection: 'row', paddingHorizontal: 6, borderBottomWidth: 1, borderBottomColor: cw.line },
  tab: { flex: 1, height: 36, alignItems: 'center', justifyContent: 'center' },
  tabOn: { borderBottomWidth: 2, borderBottomColor: cw.accent },
  tabIcon: { fontSize: 18 },
  head: { height: HEAD_H, paddingHorizontal: 6, paddingTop: 10, fontSize: 12.5, fontWeight: '600', color: cw.sub },
  row: { flexDirection: 'row', height: ROW_H },
  cell: { height: ROW_H, alignItems: 'center', justifyContent: 'center', borderRadius: 8 },
  emoji: { fontSize: 26 },
  toneMark: {
    position: 'absolute', right: 3, bottom: 4, width: 0, height: 0, borderLeftWidth: 5, borderLeftColor: 'transparent',
    borderBottomWidth: 5, borderBottomColor: cw.sub, opacity: 0.45,
  },
  none: { textAlign: 'center', fontSize: 14, color: cw.sub, paddingTop: 40 },
  toneScrim: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(0,0,0,0.25)' },
  tonePop: { flexDirection: 'row', gap: 2, padding: 6, borderRadius: 14, backgroundColor: '#fff', boxShadow: '0 8px 28px rgba(15,23,42,0.18)' },
  toneBtn: { width: 48, height: 48, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  toneText: { fontSize: 30 },
});
