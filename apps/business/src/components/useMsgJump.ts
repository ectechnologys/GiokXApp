// Going to a message in a chat (the pinned bar, a quoted reply) — admin and
// staff chats alike.
//
// One smooth glide to the message, ending with it in the middle of the
// screen, as the web does (2026-12-31). The list only knows exactly where a
// message sits once it has drawn it, so the glide is driven a frame at a
// time: every frame it re-reads where the message is now thought to be (the
// list's own estimate, which sharpens as the rows on the way are drawn) and
// moves a little closer, so the aim is corrected along the way instead of
// with a second motion at the end. The blue wash comes once it has arrived.
// If the list's estimate can't be read, the chat fades, lands on the message
// while hidden and fades back in.
import { useEffect, useRef, useState, type RefObject } from 'react';
import { Animated, Easing, type FlatList } from 'react-native';

type Failed = { index: number; averageItemLength: number; highestMeasuredFrameIndex: number };

export function useMsgJump(list: RefObject<FlatList<any> | null>, setFlash: (id: string | null) => void) {
  const fade = useRef(new Animated.Value(1)).current;
  const job = useRef<{ mid: string; index: number; tries: number; failed: boolean; avg: number; id: number } | null>(null);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const seq = useRef(0);
  const raf = useRef<number | null>(null);
  // While gliding, the list builds rows in bigger batches so it keeps up and
  // no empty patch shows (the chat's props read `active`).
  const [active, setActive] = useState(false);
  const later = (fn: () => void, ms: number) => { timers.current.push(setTimeout(fn, ms)); };
  const stop = () => { timers.current.forEach(clearTimeout); timers.current = []; };
  useEffect(() => () => { stop(); if (raf.current != null) cancelAnimationFrame(raf.current); }, []);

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

  // Where the list thinks row `index` sits, and where to scroll to put it in
  // the middle. Read from the list's own measurements (not public API, so
  // checked; null means use the fade).
  const aim = (index: number): { now: number; to: number } | null => {
    const vl = (list.current as any)?._listRef;
    const lm = vl?._listMetrics, sm = vl?._scrollMetrics;
    if (!lm?.getCellMetricsApprox || !sm || typeof sm.offset !== 'number' || !sm.visibleLength) return null;
    const cell = lm.getCellMetricsApprox(index, vl.props);
    if (!cell || !Number.isFinite(cell.offset)) return null;
    return { now: sm.offset, to: Math.max(0, cell.offset - 0.5 * (sm.visibleLength - cell.length)) };
  };
  const ease = (x: number) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);
  const glide = (id: number, mid: string, index: number, from: number, first: number) => {
    // Longer trips take a little longer, as a browser's smooth scroll does.
    const ms = Math.min(700, Math.max(320, 260 + Math.abs(first - from) * 0.12));
    const t0 = Date.now();
    let lastNow = -1, still = 0;
    const frame = () => {
      if (job.current?.id !== id) return;
      const a = aim(index);
      if (!a) { job.current = null; setActive(false); return; }
      const el = Date.now() - t0;
      const k = Math.min(1, el / ms);
      if (k < 1) {
        list.current?.scrollToOffset({ offset: from + (a.to - from) * ease(k), animated: false });
        raf.current = requestAnimationFrame(frame);
        return;
      }
      // The glide can get there before the rows round the message are drawn,
      // and the aim was still a guess: keep easing toward the sharpened aim
      // (a quarter of the way each frame) until the message itself is drawn
      // and it sits where it should, then one exact placement. Never a stop
      // short of it (2026-12-31: it ended at 26 Nov with the pin on 21 Nov).
      const drawn = index <= (list.current as any)?._listRef?._listMetrics?.getHighestMeasuredCellIndex?.();
      const off = a.to - a.now;
      // Near the chat's first message it can't be put in the middle: once
      // drawn and no longer moving, that's as close as it goes.
      still = drawn && Math.abs(a.now - lastNow) < 0.5 ? still + 1 : 0;
      lastNow = a.now;
      if ((!drawn || Math.abs(off) > 2) && still < 3 && el < ms + 1500) {
        list.current?.scrollToOffset({ offset: a.now + off * (drawn ? 0.25 : 0.35), animated: false });
        raf.current = requestAnimationFrame(frame);
        return;
      }
      exact(false);
      job.current = null;
      setActive(false);
      flashSoon(mid, 60);
    };
    raf.current = requestAnimationFrame(frame);
  };

  const jump = (mid: string, index: number) => {
    stop();
    if (raf.current != null) cancelAnimationFrame(raf.current);
    const id = ++seq.current;
    job.current = { mid, index, tries: 0, failed: false, avg: 0, id };
    fade.stopAnimation();
    fade.setValue(1);
    const a = aim(index);
    if (a) { setActive(true); glide(id, mid, index, a.now, a.to); return; }
    if (exact(true)) {
      job.current = null;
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
  // A finger on the chat mid-glide takes over (the list's onScrollBeginDrag).
  const cancel = () => {
    if (!job.current) return;
    job.current = null;
    stop();
    if (raf.current != null) cancelAnimationFrame(raf.current);
    fade.stopAnimation();
    fade.setValue(1);
    setActive(false);
  };
  return { jump, onFailed, fade, cancel, active };
}
