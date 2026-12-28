import { Stack } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { useEffect, useMemo, type ReactNode } from 'react';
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
import { DARK_GROUND, StaffThemeProvider, useAdminDark, type ThemeRemote } from '@/admin/theme/dark';
import { call } from '@/lib/api';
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
        <StaffTheme>
        <StaffBar />
        {/* A plain slide in from the right: Android's default opening drew a
            grey band down the right edge of the chat as it came in. iPhone keeps its own. */}
        <Screens />
        <SignedInBanner />
        </StaffTheme>
        <Opening />
      </SessionProvider>
      </LangProvider>
      <KeyboardBacking />
    </SafeAreaProvider>
    </KeyboardProvider>
    </View>
  );
}

/** Team and driver Dark mode (Profile tab), only while one is signed in:
 *  the sign-in pages and the admin (its own switch) stay as they are. */
function StaffTheme({ children }: { children: ReactNode }) {
  const { session } = useSession();
  // The choice follows the account to every phone and browser (staff-prefs).
  const token = session?.token;
  const remote = useMemo<ThemeRemote | null>(() => token ? {
    load: () => call<{ dark_mode: boolean | null }>('staff-prefs', {}, token).then((r) => r.dark_mode),
    save: (dark) => call('staff-prefs', { dark_mode: dark }, token),
  } : null, [token]);
  return <StaffThemeProvider on={!!session} account={session ? `${session.staff.tenant_id}.${session.staff.id}` : null} remote={remote}>{children}</StaffThemeProvider>;
}
function StaffBar() {
  return <StatusBar style={useAdminDark() ? 'light' : 'dark'} />;
}
function Screens() {
  const dark = useAdminDark();
  return <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: dark ? DARK_GROUND : c.ground }, ...(Platform.OS === 'android' ? { animation: 'slide_from_right' as const } : {}) }} />;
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
