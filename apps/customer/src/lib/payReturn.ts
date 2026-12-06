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
  await WebBrowser.openBrowserAsync(url);
  return null;
}
