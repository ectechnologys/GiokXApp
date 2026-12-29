import { useEffect } from 'react';
import { DeviceEventEmitter, findNodeHandle, NativeModules } from 'react-native';

const Gate = NativeModules.RotationGate as undefined | {
  release?: (part: string) => void;
  setNeedCal?: (on: boolean) => void;
  setHidden?: (tag: number, hidden: boolean) => void;
  holdForCalendar?: () => void;
  setFullRate?: (on: boolean) => void;
  setEdgeBack?: (on: boolean) => void;
};

/**
 * Tell Android a part of the admin has its new layout after the phone turned:
 * 'win' the shell (new screen size), 'cal' the calendar on screen. Android
 * holds the screen until every part it waits for is in (see RotationGate.kt).
 */
export function rotationReady(part: 'win' | 'cal') { Gate?.release?.(part); }

/** Whether a turn should also wait for the calendar (it is the page on screen). */
export function rotationNeedsCalendar(on: boolean) { Gate?.setNeedCal?.(on); }

/** Hide a put-away view from Android drawing altogether (see RotationGate.kt). */
export function setNativeHidden(ref: unknown, hidden: boolean) {
  const tag = ref ? ((ref as { __nativeTag?: number }).__nativeTag ?? findNodeHandle(ref as never)) : null;
  if (tag != null) Gate?.setHidden?.(tag, hidden);
}

/** Hold the screen until the calendar coming back on screen has re-fitted. */
export function holdForCalendar() { Gate?.holdForCalendar?.(); }

// The chats run at the screen's full rate (90 Hz on the A07), the rest of the
// app at a steady 60 (MainActivity.setFullRate). Each screen that wants it
// holds it while on screen; any one holding it is enough.
let fullRateHolders = 0;
/** Hold the full frame rate while `on`. Unused since 2026-12-29: the chats
 *  ran at 90 Hz from 23 Dec, but on the Galaxy A07 a chat frame takes about
 *  15 ms (90 Hz allows 11), so scrolling stuttered — at 60 Hz the worst
 *  hitches halved (150 → 69 ms) and missed frames fell from 1.4% to 0.4%.
 *  The whole app now stays at a steady 60. */
export function useFullFrameRate(on: boolean) {
  useEffect(() => {
    if (!on) return;
    if (fullRateHolders++ === 0) Gate?.setFullRate?.(true);
    return () => { if (--fullRateHolders === 0) Gate?.setFullRate?.(false); };
  }, [on]);
}

// ── The admin's edge swipes (MainActivity edgeCallback) ──
// Android tells which edge a Back swipe came from: in the admin a swipe from
// the right never arrives, and one from the left is announced just before its
// Back, so the admin can open the side menu instead of going back a page.
let leftEdgeAt = 0;
DeviceEventEmitter.addListener('giokxBackEdge', () => { leftEdgeAt = Date.now(); });
/** Admin on screen: edge swipes work as above. */
export function setEdgeBack(on: boolean) { Gate?.setEdgeBack?.(on); }
/** Whether the Back being handled now came from a left-edge swipe (asked
 *  once: the answer is used up). */
export function takeLeftEdge(): boolean {
  const yes = Date.now() - leftEdgeAt < 1000;
  leftEdgeAt = 0;
  return yes;
}
