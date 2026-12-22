import { Stack } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { useEffect } from 'react';
import { AppState, Platform, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { KeyboardProvider } from 'react-native-keyboard-controller';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { InAppBanner } from '@/components/InAppBanner';
import { showPickupPopup } from '@/lib/backgroundJobs';
import { KeyboardBacking } from '@/components/KeyboardBacking';
import { LangProvider } from '@/lib/i18n';
import { usePush } from '@/lib/push';
import { preloadSounds } from '@/lib/sounds';
import { SessionProvider, useSession } from '@/lib/session';
import { c } from '@/lib/theme';
import { LaunchLogo } from '@/components/LaunchLogo';

// The launch screen stays until we know who is signed in, so the app opens
// straight onto the saved jobs instead of a blank page first.
SplashScreen.preventAutoHideAsync().catch(() => {});
// The launch screen is plain charcoal, the same as the opening's ground
// (components/LaunchLogo), so drop it at once: a fade-out would hide the
// logo's zoom-in, which plays underneath it (as the customer app).
SplashScreen.setOptions({ duration: 0, fade: false });

export default function RootLayout() {
  // A pick-up driver's "team finished" alert shows its pop-up when they come
  // into the app or touch anywhere in it; its OK stops it (lib/backgroundJobs).
  useEffect(() => {
    preloadSounds();
    showPickupPopup();
    const sub = AppState.addEventListener('change', (st) => { if (st === 'active') showPickupPopup(); });
    return () => sub.remove();
  }, []);
  return (
    <View style={{ flex: 1 }} onTouchStart={() => { showPickupPopup(); }}>
    <KeyboardProvider statusBarTranslucent navigationBarTranslucent>
    <SafeAreaProvider>
      <LangProvider>
      <SessionProvider>
        <PushSetup />
        <StatusBar style="dark" />
        {/* A plain slide in from the right: Android's default opening drew a
            grey band down the right edge of the chat as it came in. iPhone keeps its own. */}
        <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: c.ground }, ...(Platform.OS === 'android' ? { animation: 'slide_from_right' as const } : {}) }} />
        <SignedInBanner />
        <Opening />
      </SessionProvider>
      </LangProvider>
      <KeyboardBacking />
    </SafeAreaProvider>
    </KeyboardProvider>
    </View>
  );
}

/** A message that comes in while the app is open drops down at the top. */
function SignedInBanner() {
  const { session } = useSession();
  return session ? <InAppBanner /> : null;
}

/** The GiokX opening, once the app underneath is ready to show. */
function Opening() {
  const { ready } = useSession();
  return ready ? <LaunchLogo /> : null;
}

/** Message notifications for whoever is signed in (lib/push). */
function PushSetup() {
  const { session, ready } = useSession();
  useEffect(() => { if (ready) requestAnimationFrame(() => { SplashScreen.hideAsync().catch(() => {}); }); }, [ready]);
  usePush(session?.token);
  return null;
}
