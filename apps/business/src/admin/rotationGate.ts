import { findNodeHandle, NativeModules } from 'react-native';

const Gate = NativeModules.RotationGate as undefined | {
  release?: (part: string) => void;
  setNeedCal?: (on: boolean) => void;
  setHidden?: (tag: number, hidden: boolean) => void;
  holdForCalendar?: () => void;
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
