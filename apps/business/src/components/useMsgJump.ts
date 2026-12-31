// Going to a message in a chat (the pinned bar, a quoted reply) — admin and
// staff chats alike.
//
// Like the web: one smooth glide that ends with the message in the middle
// of the screen. The web can glide at once because every message is already
// on the page; the list here only builds the rows near the screen. Gliding
// while building (2026-12-31, first tries) shared the one JS thread between
// both, so frames were dropped on the Galaxy A07 and the aim wandered. Now:
//   1. build: the list is told to build every row from here to the message
//      (a short pause, nothing moves), so its exact place is known;
//   2. glide: Reanimated moves the list on the UI thread, as a browser's
//      smooth scroll does, taking a little longer for a longer trip, with
//      nothing left to build on the way. (Android's own smooth scroll is a
//      fixed quarter second, which over a long chat looked like a jump.)
// The blue wash comes once it has arrived. A finger on the chat stops it.
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import type { FlatList } from 'react-native';
import { cancelAnimation, Easing, runOnJS, scrollTo, useAnimatedRef, useDerivedValue, useSharedValue, withTiming } from 'react-native-reanimated';

type Failed = { index: number; averageItemLength: number; highestMeasuredFrameIndex: number };
/** The list's own props while rows are being built for a jump. */
export type BuildProps = { windowSize: number; maxToRenderPerBatch: number; updateCellsBatchingPeriod: number };

const BUILD_MAX_MS = 2500;

export function useMsgJump(list: RefObject<FlatList<any> | null>, setFlash: (id: string | null) => void) {
  const aref = useAnimatedRef<any>();
  // The chat's FlatList ref: the chat's own `list` and Reanimated's both.
  const setRef = useCallback((r: FlatList<any> | null) => {
    (list as { current: FlatList<any> | null }).current = r;
    (aref as any)(r);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const y = useSharedValue(0);
  const on = useSharedValue(0);
  useDerivedValue(() => {
    if (on.value) scrollTo(aref, 0, y.value, false);
  });
  const [build, setBuild] = useState<BuildProps | null>(null);
  const job = useRef<{ id: number; mid: string; index: number } | null>(null);
  const seq = useRef(0);
  const raf = useRef<number | null>(null);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const later = (fn: () => void, ms: number) => { timers.current.push(setTimeout(fn, ms)); };
  const clear = () => {
    timers.current.forEach(clearTimeout); timers.current = [];
    if (raf.current != null) cancelAnimationFrame(raf.current);
    raf.current = null;
  };
  useEffect(() => () => clear(), []);

  const vl = () => (list.current as any)?._listRef;
  // Where to scroll to put row `index` in the middle, and where the list is
  // now. Exact once the row is measured. Not public API, so checked.
  const aim = (index: number) => {
    const v = vl();
    const lm = v?._listMetrics, sm = v?._scrollMetrics;
    if (!lm?.getCellMetricsApprox || !sm?.visibleLength) return null;
    const cell = lm.getCellMetricsApprox(index, v.props);
    if (!cell || !Number.isFinite(cell.offset)) return null;
    const maxOff = Math.max(0, (lm.getContentLength?.() ?? Infinity) - sm.visibleLength);
    const to = Math.min(maxOff, Math.max(0, cell.offset - 0.5 * (sm.visibleLength - cell.length)));
    return { now: sm.offset as number, to, visible: sm.visibleLength as number, measured: index <= lm.getHighestMeasuredCellIndex() };
  };

  const arrived = (id: number) => {
    if (job.current?.id !== id) return;
    const { mid } = job.current;
    job.current = null;
    on.value = 0;
    if (mid) setFlash(mid);
    // Back to the usual light building once it has settled.
    later(() => setBuild(null), 600);
  };
  const glide = (id: number, from: number, to: number) => {
    // A browser's smooth scroll: a little longer for a longer trip.
    const ms = Math.round(Math.min(800, Math.max(350, 300 + Math.abs(to - from) * 0.06)));
    cancelAnimation(y);
    y.value = from;
    on.value = 1;
    y.value = withTiming(to, { duration: ms, easing: Easing.inOut(Easing.cubic) }, (done) => {
      if (done) runOnJS(arrived)(id);
    });
  };

  const jump = (mid: string, index: number) => {
    clear();
    cancelAnimation(y);
    on.value = 0;
    setFlash(null);
    const id = ++seq.current;
    job.current = { id, mid, index };
    const a = aim(index);
    if (!a) {
      job.current = null;
      list.current?.scrollToIndex({ index, viewPosition: 0.5, animated: true });
      later(() => setFlash(mid), 320);
      return;
    }
    // Build every row from the screen to the message (and a little past it,
    // so it can sit in the middle), all in one go. The distance is a guess
    // until the rows are built and grows as they are, so the window grows
    // with it (2026-12-31: a fixed one stopped at row 120 of 142).
    let win = 0;
    const grow = (dist: number, visible: number) => {
      const need = Math.min(401, Math.ceil((dist / visible) * 2) + 7);
      if (need > win) { win = need; setBuild({ windowSize: need, maxToRenderPerBatch: 1000, updateCellsBatchingPeriod: 0 }); }
    };
    grow(Math.abs(a.to - a.now), a.visible);
    const t0 = Date.now();
    const wait = () => {
      if (job.current?.id !== id) return;
      const b = aim(index);
      const v = vl();
      const highest = v?._listMetrics?.getHighestMeasuredCellIndex?.() ?? -1;
      const rows = v?.props?.data?.length ?? 0;
      const ready = !!b && b.measured && (highest >= index + 3 || highest >= rows - 1);
      if (b && (ready || Date.now() - t0 > BUILD_MAX_MS)) { glide(id, b.now, b.to); return; }
      if (b) grow(Math.abs(b.to - b.now), b.visible);
      raf.current = requestAnimationFrame(wait);
    };
    raf.current = requestAnimationFrame(wait);
  };

  // The jump-to-latest arrow (and after sending). Android's own quick
  // scroll to the bottom stopped half way after a jump (2026-12-31): rows put
  // away after the jump were built again on the way down, the list nudged the
  // scroll to keep the bubbles still, and that nudge ended the scroll. Now
  // the same as a jump: build every row down to the newest, then one glide.
  // Close to the bottom already, Android's own scroll is enough.
  const toLatest = () => {
    clear();
    cancelAnimation(y);
    on.value = 0;
    const v = vl();
    const sm = v?._scrollMetrics;
    if (!sm?.visibleLength || sm.offset < sm.visibleLength * 1.5) {
      job.current = null;
      list.current?.scrollToOffset({ offset: 0, animated: true });
      return;
    }
    const id = ++seq.current;
    job.current = { id, mid: '', index: 0 };
    setBuild({ windowSize: Math.min(401, Math.ceil((sm.offset / sm.visibleLength) * 2) + 7), maxToRenderPerBatch: 1000, updateCellsBatchingPeriod: 0 });
    const t0 = Date.now();
    const wait = () => {
      if (job.current?.id !== id) return;
      const w = vl();
      const built = (w?.state?.cellsAroundViewport?.first ?? 1) === 0;
      if (built || Date.now() - t0 > BUILD_MAX_MS) { glide(id, w?._scrollMetrics?.offset ?? sm.offset, 0); return; }
      raf.current = requestAnimationFrame(wait);
    };
    raf.current = requestAnimationFrame(wait);
  };

  // A finger on the chat takes over (the list's onScrollBeginDrag).
  const cancel = () => {
    if (!job.current) return;
    job.current = null;
    clear();
    cancelAnimation(y);
    on.value = 0;
    later(() => setBuild(null), 600);
  };
  // Only the fallback uses scrollToIndex; a miss there needs nothing more.
  const onFailed = (_info: Failed) => {};
  return { jump, toLatest, onFailed, cancel, build, setRef };
}
