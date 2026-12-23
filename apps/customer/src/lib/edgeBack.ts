// Which edge a Back swipe came from (plugins/withEdgeSwipes): a swipe from the
// right never arrives as Back; one from the left is announced just before its
// Back, so the tabs can answer it their own way (go to Home, or nothing on Home).
import { DeviceEventEmitter } from 'react-native';

let leftEdgeAt = 0;
DeviceEventEmitter.addListener('giokxBackEdge', () => { leftEdgeAt = Date.now(); });

/** Whether the Back being handled now came from a left-edge swipe (asked
 *  once: the answer is used up). */
export function takeLeftEdge(): boolean {
  const yes = Date.now() - leftEdgeAt < 1000;
  leftEdgeAt = 0;
  return yes;
}
