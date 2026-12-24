import { QueryClientProvider } from '@tanstack/react-query';
import * as Linking from 'expo-linking';
import { DefaultTheme, Stack, ThemeProvider, router } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useRef } from 'react';
import { Platform, View } from 'react-native';
import { KeyboardProvider } from 'react-native-keyboard-controller';

import { DismissKeyboard } from '@/components/DismissKeyboard';
import { ArrivalReplies } from '@/components/ArrivalReplies';
import { InAppBanner } from '@/components/InAppBanner';
import { KeyboardBacking } from '@/components/KeyboardBacking';
import { LaunchLogo } from '@/components/LaunchLogo';
import { queryClient, usePrefetch } from '@/lib/queries';
import { accent } from '@/lib/theme';
import { setOutboxSession } from '@/lib/chatOutbox';
import { appRoute, stopRingingOnTouch, usePush } from '@/lib/push';
import { useLiveSync } from '@/lib/liveSync';
import { useT } from '@/lib/i18n';
import { SessionProvider, useSession } from '@/lib/session';

SplashScreen.preventAutoHideAsync();
// The launch screen is plain charcoal, the same as the opening's ground, so
// drop it at once: its 400 ms fade-out otherwise hid the logo's zoom-in,
// which plays underneath it (2026-12-17).
SplashScreen.setOptions({ duration: 0, fade: false });

function Routes() {
  const { session, loading } = useSession();
  const { t } = useT();
  // Admin saves (membership, prices, services, add-ons, settings) land at once.
  useLiveSync(session?.customer.id);
  usePrefetch(session?.customer.id);
  // Phone notifications: register this phone, open a tapped one.
  usePush(session?.token);

  useEffect(() => {
    if (!loading) SplashScreen.hideAsync();
  }, [loading]);

  // A link into the app (e.g. chiams://booking/<id>) that arrives before the
  // saved session has loaded, or while signed out, would hit a protected
  // screen that isn't there yet. Remember it and open it once signed in.
  const pending = useRef<string | null>(null);
  const link = Linking.useLinkingURL();
  useEffect(() => {
    if (!link) return;
    const { path } = Linking.parse(link);
    if (path && path.startsWith('booking/')) pending.current = appRoute(`/${path}`);
  }, [link]);
  useEffect(() => {
    if (loading || !session || !pending.current) return;
    const to = pending.current;
    pending.current = null;
    setTimeout(() => router.push(to as never), 0);
  }, [loading, session]);

  // Signing out drops every cached screen's data. Not while the saved session
  // is still loading: that would wipe the copy just restored from disk.
  useEffect(() => {
    if (!loading && !session) queryClient.clear();
  }, [loading, session]);

  // Chat messages waiting to go send from any screen (lib/chatOutbox).
  useEffect(() => {
    setOutboxSession(session?.token ?? null, session?.customer.id ?? null);
  }, [session]);

  if (loading) return null;

  return (
    <>
    {/* Android: a plain slide in from the right (its default opening drew a
        grey band down the right edge as a screen came in). iPhone keeps its own. */}
    <Stack screenOptions={{ headerShown: false, headerTintColor: accent, headerTitleStyle: { color: '#111827', fontWeight: '700' }, headerShadowVisible: false, ...(Platform.OS === 'android' ? { animation: 'slide_from_right' as const } : {}) }}>
      <Stack.Protected guard={!!session}>
        <Stack.Screen name="(tabs)" />
        <Stack.Screen name="book" />
        <Stack.Screen name="support" />
        <Stack.Screen name="info" />
        <Stack.Screen name="payment-methods" />
        <Stack.Screen name="credits" />
        <Stack.Screen name="booking/[id]/chat" options={{ headerShown: true, title: t('Chat') }} />
        <Stack.Screen name="booking/[id]/invoice" options={{ headerShown: true, title: t('Invoice') }} />
      </Stack.Protected>
      <Stack.Protected guard={!session}>
        {/* iPhone: light clock and battery on the charcoal sign-in ground
            (the app is light-only, so iOS would draw them dark). */}
        {/* No slide: the app opens on the signed-in routes and switches here
            when there's no session, and the slide carried the logo's
            opening (zoom) in from the side, half hidden (2026-12-17). */}
        <Stack.Screen name="sign-in" options={{ animation: 'none', ...(Platform.OS === 'ios' ? { statusBarStyle: 'light' as const } : {}) }} />
      </Stack.Protected>
    </Stack>
    {session && <InAppBanner />}
    {/* Team arrived: one-tap replies into the booking chat. */}
    {session && <ArrivalReplies />}
    <LaunchLogo active={!!session} />
    </>
  );
}

/** Dark clock and battery on the app's light screens, light ones on the
 *  charcoal sign-in, whatever the phone's own dark mode is. */
function StatusBarStyle() {
  const { session } = useSession();
  return <StatusBar style={session ? 'dark' : 'light'} />;
}

export default function RootLayout() {
  // Light-only, like the website: a phone in dark mode doesn't turn the
  // headers, maps or payment page dark (app.config userInterfaceStyle).
  const theme = { ...DefaultTheme, colors: { ...DefaultTheme.colors, primary: accent } };

  return (
    <KeyboardProvider statusBarTranslucent navigationBarTranslucent>
    <QueryClientProvider client={queryClient}>
      <ThemeProvider value={theme}>
        <SessionProvider>
          <StatusBarStyle />
          <DismissKeyboard style={{ flex: 1 }}>
            {/* Any touch while Team arrived rings stops it (lib/push). */}
            <View style={{ flex: 1 }} onTouchStart={stopRingingOnTouch}>
              <Routes />
            </View>
          </DismissKeyboard>
          <KeyboardBacking />
        </SessionProvider>
      </ThemeProvider>
    </QueryClientProvider>
    </KeyboardProvider>
  );
}
