// Going to a message in a chat (the pinned bar, a quoted reply) — admin and
// staff chats alike.
//
// The list only knows where a message sits once it has drawn it. A message
// already drawn gets one smooth glide to the middle of the screen. One further
// up isn't drawn yet, and gliding toward a guess, drawing on the way and then
// correcting looked like the chat wandering about (2026-12-31). For those the
// chat fades for a moment, lands exactly on the message while hidden, and
// fades back in with it in the middle, as WhatsApp does. The blue wash comes
// once the message is on screen.
import { useEffect, useRef, type RefObject } from 'react';
import { Animated, Easing, type FlatList } from 'react-native';

type Failed = { index: number; averageItemLength: number; highestMeasuredFrameIndex: number };

export function useMsgJump(list: RefObject<FlatList<any> | null>, setFlash: (id: string | null) => void) {
  const fade = useRef(new Animated.Value(1)).current;
  const job = useRef<{ mid: string; index: number; tries: number; failed: boolean; avg: number; id: number } | null>(null);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const seq = useRef(0);
  const later = (fn: () => void, ms: number) => { timers.current.push(setTimeout(fn, ms)); };
  const stop = () => { timers.current.forEach(clearTimeout); timers.current = []; };
  useEffect(() => () => stop(), []);

  const flashSoon = (mid: string, ms: number) => {
    setFlash(null);
    later(() => setFlash(mid), ms);
  };
  // scrollToIndex answers at once: it either moves or calls onFailed.
  const exact = (animated: boolean) => {
    const j = job.current;
    if (!j) return false;
    j.failed = false;
    list.current?.scrollToIndex({ index: j.index, viewPosition: 0.5, animated });
    return !j.failed;
  };
  const show = (mid: string) => {
    Animated.timing(fade, { toValue: 1, duration: 170, easing: Easing.out(Easing.quad), useNativeDriver: true }).start();
    flashSoon(mid, 120);
  };
  // Hidden: step toward the message until it is drawn, then once more so it
  // sits exactly in the middle (rows near it are measured by then).
  const step = (id: number) => {
    const j = job.current;
    if (!j || j.id !== id) return;
    if (exact(false)) {
      later(() => {
        if (job.current?.id !== id) return;
        exact(false);
        job.current = null;
        later(() => show(j.mid), 40);
      }, 70);
      return;
    }
    if (++j.tries > 12) { job.current = null; fade.setValue(1); return; }
    list.current?.scrollToOffset({ offset: Math.max(0, j.avg * j.index), animated: false });
    later(() => step(id), 70);
  };

  const jump = (mid: string, index: number) => {
    stop();
    const id = ++seq.current;
    job.current = { mid, index, tries: 0, failed: false, avg: 0, id };
    fade.stopAnimation();
    if (exact(true)) {
      job.current = null;
      fade.setValue(1);
      flashSoon(mid, 320);
      return;
    }
    Animated.timing(fade, { toValue: 0, duration: 110, easing: Easing.in(Easing.quad), useNativeDriver: true })
      .start(() => step(id));
  };
  // The list's onScrollToIndexFailed.
  const onFailed = (info: Failed) => {
    const j = job.current;
    if (!j) return;
    j.failed = true;
    j.avg = info.averageItemLength || j.avg || 80;
  };
  return { jump, onFailed, fade };
}
