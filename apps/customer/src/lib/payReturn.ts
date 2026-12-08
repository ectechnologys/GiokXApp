// Where HitPay sends the browser tab after a payment.
//
// HitPay can only return to a web address, so it goes to the company's site at
// /app-return/<this app's link, base64url>/…; that page (web repo,
// src/lib/appReturn.ts) jumps straight back into the app. The app ignores the
// incoming link (see app/+native-intent.tsx): the screen that started the
// payment is still polling payments-status and shows the result itself.
import * as Linking from 'expo-linking';
import * as WebBrowser from 'expo-web-browser';
import { Platform } from 'react-native';

import { tenant } from '@/config/tenant';

/** chiamstest://pay-return in the real app; exp://…/--/pay-return in Expo Go. */
export const appReturnLink = Linking.createURL('pay-return');

const b64url = (s: string) => btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

export const paymentReturnOrigin = `https://${tenant.host}/app-return/${b64url(appReturnLink)}`;

/** Opens a HitPay page (pay, or save a card) and resolves when it closes.
 *  iPhone: Safari's plain in-app view won't follow /app-return's jump into
 *  the app, so it was left on a black page. The auth-session view watches
 *  for our link and closes itself; private session = no "wants to sign in"
 *  prompt. Resolves with the link it caught (e.g. …/account?card_ref=…).
 *  Android: Custom Tab as before; the link arrives as a normal app link. */
export async function openCheckout(url: string): Promise<string | null> {
  if (Platform.OS === 'ios') {
    const r = await WebBrowser.openAuthSessionAsync(url, appReturnLink, { preferEphemeralSession: true });
    return r.type === 'success' ? r.url : null;
  }
  await openLight(url);
  return null;
}

const CHROME = 'com.android.chrome';
let chrome: Promise<boolean> | null = null;

/** Android: open a page in an in-app tab that stays light. Chrome follows
 *  the app's light setting; Samsung Internet (the default browser on
 *  Samsung phones) forces its own dark mode onto pages, which turned the
 *  payment page odd colours. So Chrome when the phone has it, as a sheet
 *  from the bottom like on iPhone (patches/expo-web-browser), else the
 *  phone's default browser, full screen. */
export async function openLight(url: string) {
  if (Platform.OS !== 'android') { await WebBrowser.openBrowserAsync(url); return; }
  chrome ??= WebBrowser.getCustomTabsSupportingBrowsersAsync()
    .then(r => r.servicePackages.includes(CHROME) || r.browserPackages.includes(CHROME))
    .catch(() => false);
  if (await chrome) {
    try { await WebBrowser.openBrowserAsync(url, { browserPackage: CHROME, sheet: true } as WebBrowser.WebBrowserOpenOptions); return; } catch { /* Chrome turned off: default */ }
  }
  await WebBrowser.openBrowserAsync(url);
}
