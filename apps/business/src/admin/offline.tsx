// The web's lib/offline.ts reconnect half and components/OfflineBanner, for
// the admin's query cache. The browser bits became the app's own:
//   - "online" / "offline" events → a small check against the server (no
//     NetInfo in this app): any answer means online, no answer means offline;
//   - visibilitychange / focus / pageshow → AppState;
//   - React Query's focusManager and onlineManager follow the same two, so
//     refetchOnWindowFocus, refetchIntervalInBackground and
//     refetchOnReconnect behave as they do in a browser tab.
// The saved copy of the cache (the web's localStorage half) is not ported.
import { focusManager, onlineManager, type QueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { Animated, AppState, Easing, StyleSheet, Text, View } from 'react-native';
import { RefreshCw } from 'lucide-react-native';
import { SUPABASE_ANON_KEY, SUPABASE_URL } from '@/lib/api';

export type OfflineState = 'online' | 'offline' | 'reconnected';

let listeners: Array<() => void> = [];
/** Reconnect / disconnect notifications for the banner. */
export function onOfflineChange(fn: () => void) {
  listeners.push(fn);
  return () => { listeners = listeners.filter(f => f !== fn); };
}
let state: OfflineState = 'online';
export const offlineState = () => state;
const setState = (s: OfflineState) => { state = s; listeners.forEach(f => f()); };

/** Every chat on screen (web CHAT_KEYS): refetched first, and after any short absence. */
const CHAT_KEYS = new Set([
  'admin-chat', 'admin-inbox-convos', 'staff-chat', 'customer-chat', 'customer-support',
  'support-threads', 'support-previews', 'team-chat-threads', 'team-chat-msgs',
]);
const firstSegment = (key: unknown) => Array.isArray(key) ? String(key[0] ?? '') : String(key ?? '');
const isChatKey = (key: unknown) => CHAT_KEYS.has(firstSegment(key));
const CHAT_AWAY_MS = 3_000;
const AWAY_MS = 20_000;
const REFRESH_FLOOR_MS = 5_000;

/** The browser's navigator.onLine, asked of the server: any HTTP answer is a
 *  connection; a network failure or no answer in time is none. */
const PROBE_TIMEOUT_MS = 8_000;
async function reachable(): Promise<boolean> {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), PROBE_TIMEOUT_MS);
  try {
    await fetch(`${SUPABASE_URL}/auth/v1/health`, { headers: { apikey: SUPABASE_ANON_KEY }, signal: ctl.signal });
    return true;
  } catch {
    return false;
  } finally {
    clearTimeout(t);
  }
}
/** How often the connection is checked while the app is on screen. */
const CHECK_ONLINE_MS = 20_000;
const CHECK_OFFLINE_MS = 4_000;

let installed: (() => void) | null = null;

/** Wire the reconnect refetch and React Query's focus / online state to the
 *  app. Once per query client; returns the undo. */
export function installOffline(queryClient: QueryClient): () => void {
  if (installed) return installed;

  let lastRefreshAt = 0;
  const refreshChats = () => {
    void queryClient.invalidateQueries({ predicate: q => isChatKey(q.queryKey), refetchType: 'active' });
  };
  const refreshNow = (showBanner: boolean) => {
    if (Date.now() - lastRefreshAt < REFRESH_FLOOR_MS) return;
    lastRefreshAt = Date.now();
    // Chats first (their requests go out ahead of the rest), then everything else.
    refreshChats();
    void queryClient.invalidateQueries({ predicate: q => !isChatKey(q.queryKey), refetchType: 'active' });
    if (!showBanner) return;
    setState('reconnected');
    setTimeout(() => { if (online) setState('online'); }, 2_500);
  };

  // ── online / offline ──
  let online = true;
  let setRqOnline: ((v: boolean) => void) | null = null;
  onlineManager.setEventListener(set => { setRqOnline = set; return () => { setRqOnline = null; }; });
  const applyOnline = (v: boolean) => {
    if (v === online) return;
    online = v;
    setRqOnline?.(v);
    if (!v) { setState('offline'); return; }
    // Web 'online' event: refetch EVERYTHING on screen, not just stale queries.
    refreshNow(true);
  };
  let timer: ReturnType<typeof setTimeout> | null = null;
  let checking = false;
  const check = async () => {
    if (checking) return online;
    checking = true;
    try { applyOnline(await reachable()); } finally { checking = false; }
    return online;
  };
  const schedule = () => {
    if (timer) clearTimeout(timer);
    timer = null;
    if (AppState.currentState !== 'active') return;
    timer = setTimeout(() => { void check().then(schedule); }, online ? CHECK_ONLINE_MS : CHECK_OFFLINE_MS);
  };

  // ── focus (web visibilitychange / focus / pageshow) ──
  let setRqFocused: ((v: boolean) => void) | null = null;
  focusManager.setEventListener(set => { setRqFocused = set; return () => { setRqFocused = null; }; });
  let hiddenAt = 0;
  let wasOffline = false;
  const sub = AppState.addEventListener('change', st => {
    if (st !== 'active') {
      if (!hiddenAt) hiddenAt = Date.now();
      if (!online) wasOffline = true;
      setRqFocused?.(false);
      if (timer) { clearTimeout(timer); timer = null; }
      return;
    }
    const away = hiddenAt ? Date.now() - hiddenAt : 0;
    hiddenAt = 0;
    // Chats catch up the moment the app is back (a notification tap, the app
    // icon), not after the connection check: messages that came in while it
    // was away were missed by the live feed, and the chat on screen showed
    // without them until the refetch landed, then jumped (2026-12-22).
    const chatsNow = !wasOffline && away >= CHAT_AWAY_MS;
    if (chatsNow) { setRqFocused?.(true); refreshChats(); }
    void check().then(isOnline => {
      setRqFocused?.(true);
      schedule();
      if (!isOnline) { setState('offline'); return; }
      const cameBack = wasOffline;
      wasOffline = false;
      // Again once the connection is confirmed: the early fetch can go out
      // before Android has handed the app its network back, and stall.
      if (cameBack || away >= AWAY_MS) { lastRefreshAt = 0; refreshNow(cameBack); }
      else if (away >= CHAT_AWAY_MS) refreshChats();
    });
  });
  void check().then(schedule);

  installed = () => {
    installed = null;
    sub.remove();
    if (timer) clearTimeout(timer);
    onlineManager.setEventListener(() => undefined);
    focusManager.setEventListener(() => undefined);
    onlineManager.setOnline(true);
  };
  return installed;
}

/** Web OfflineBanner: "Back online — refreshing", in the middle of the
 *  screen for a moment after the connection returns; taps go through it. */
export function OfflineBanner() {
  const [st, setSt] = useState(offlineState);
  useEffect(() => onOfflineChange(() => setSt(offlineState())), []);
  const spin = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (st !== 'reconnected') return;
    spin.setValue(0);
    const loop = Animated.loop(Animated.timing(spin, { toValue: 1, duration: 1000, easing: Easing.linear, useNativeDriver: true }));
    loop.start();
    return () => loop.stop();
  }, [st, spin]);
  if (st !== 'reconnected') return null;
  const rotate = spin.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] });
  return (
    <View pointerEvents="none" style={[StyleSheet.absoluteFill, { alignItems: 'center', justifyContent: 'center', zIndex: 2000, elevation: 2000 }]}>
      <View accessibilityRole="text" accessibilityLiveRegion="polite" style={b.pill}>
        <Animated.View style={{ transform: [{ rotate }] }}><RefreshCw size={14} color="#fff" strokeWidth={2.25} /></Animated.View>
        <Text style={b.text}>Back online — refreshing</Text>
      </View>
    </View>
  );
}

const b = StyleSheet.create({
  pill: {
    flexDirection: 'row', alignItems: 'center', gap: 8, borderRadius: 999, paddingHorizontal: 14, paddingVertical: 8,
    backgroundColor: '#065f46', maxWidth: '92%',
    shadowColor: '#000', shadowOpacity: 0.2, shadowRadius: 10, shadowOffset: { width: 0, height: 4 }, elevation: 8,
  },
  text: { color: '#fff', fontSize: 12, fontWeight: '600' },
});
