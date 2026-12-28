// The admin, rebuilt as app screens that look and work like the website's
// admin (App.tsx TenantApp, components/layout/SidebarLayout on the web).
import { Redirect, router } from 'expo-router';
import * as ScreenOrientation from 'expo-screen-orientation';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ActivityIndicator, BackHandler, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { AdminData, clearAdminData, queryClient, useAdmin } from '@/admin/AdminData';
import { Appointments } from '@/admin/Appointments';
import { supportThreadsQuery, waAccountQuery } from '@/admin/chatGlobal';
import { PageActiveCtx } from '@/admin/pageActive';
import { holdForCalendar, rotationNeedsCalendar, rotationReady, setEdgeBack, setNativeHidden, takeLeftEdge } from '@/admin/rotationGate';
import { useInvoices } from '@/admin/web/billing';
import { useCustomers } from '@/admin/web/customersExtra';
import { useAddons, useServices } from '@/admin/web/data';
import { AddonsPage } from '@/admin/pages/AddonsPage';
import { BillingPage } from '@/admin/pages/BillingPage';
import { ChatsPage } from '@/admin/pages/ChatsPage';
import { CustomersPage } from '@/admin/pages/CustomersPage';
import { FleetPage } from '@/admin/pages/FleetPage';
import { ServicesPage } from '@/admin/pages/ServicesPage';
import { SettingsPage } from '@/admin/pages/SettingsPage';
import { openAdminMenu, Shell, type PageId } from '@/admin/Shell';
import { SubscriptionGate } from '@/admin/SubscriptionGate';
import { AdminThemeProvider, HoldTheme, useAdminDark, type ThemeRemote } from '@/admin/theme/dark';
import { SUPABASE_ANON_KEY, SUPABASE_URL } from '@/admin/supabase';
import { blue, gray } from '@/admin/ui';
import { supabase } from '@/admin/supabase';
import { applyPushLive } from '@/admin/web/pushLive';
import { unregisterAdminPush, useAdminPushTaps } from '@/lib/push';
import { useSession } from '@/lib/session';

export default function AdminScreen() {
  const { admin, ready, signOut } = useSession();
  // Dark mode follows the admin's account to every phone and browser: kept in
  // their sign-in's user_metadata (the web admin reads and writes the same).
  const adminToken = admin?.accessToken;
  const themeRemote = useMemo<ThemeRemote | null>(() => {
    if (!adminToken) return null;
    const user = (init?: RequestInit) => fetch(`${SUPABASE_URL}/auth/v1/user`, {
      ...init, headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
    }).then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))));
    return {
      load: () => user().then((u) => (typeof u?.user_metadata?.dark_mode === 'boolean' ? u.user_metadata.dark_mode : null)),
      save: (dark) => user({ method: 'PUT', body: JSON.stringify({ data: { dark_mode: dark } }) }),
    };
  }, [adminToken]);
  const [page, setPageState] = useState<PageId>('appointments');
  // Web: an in-app page change adds a history entry, so Back walks the pages.
  const history = useRef<PageId[]>([]);
  const pageRef = useRef(page);
  pageRef.current = page;
  const setPage = (p: PageId) => {
    if (p === pageRef.current) return;
    history.current.push(pageRef.current);
    if (history.current.length > 50) history.current.shift();
    setPageState(p);
  };
  useEffect(() => {
    // Registered once, so a screen's own Back handler (registered later, e.g.
    // an open chat) still runs first. At the first page Back works as before.
    // A swipe from the left edge (with nothing on top left to close: those
    // screens' own handlers ran first) slides the side menu out instead of
    // going back a page or closing the app; from the right it never arrives
    // (MainActivity). The Back button walks the pages as before.
    setEdgeBack(true);
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (takeLeftEdge()) { openAdminMenu(); return true; }
      const prev = history.current.pop();
      if (!prev) return false;
      setPageState(prev);
      return true;
    });
    return () => { sub.remove(); setEdgeBack(false); };
  }, []);

  // The admin turns with the phone (when the phone's Auto-rotate is on); the
  // rest of the app stays upright, so leaving the admin locks it again.
  useEffect(() => {
    void ScreenOrientation.unlockAsync().catch(() => {});
    return () => { void ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT_UP).catch(() => {}); };
  }, []);

  // The phone turned: the shell (and the page on screen) has the new screen
  // size once this commits. On the calendar Android also waits for the
  // calendar's own re-fit (it says so itself).
  const win = useWindowDimensions();
  useLayoutEffect(() => { rotationReady('win'); }, [win.width, win.height]);
  useLayoutEffect(() => { rotationNeedsCalendar(page === 'appointments'); }, [page]);

  // A tapped admin notification (web ?chat= / ?support= / ?team=) opens Chats
  // on that conversation.
  const [deepChat, setDeepChat] = useState<string | undefined>(undefined);
  const [deepChatNonce, setDeepChatNonce] = useState(0);
  // The message the notification is about goes in before the chat opens
  // (held until the sign-in has loaded, on a cold start).
  const pushLive = useRef<unknown[]>([]);
  const tenantForLive = admin?.tenantId ? String(admin.tenantId) : '';
  useEffect(() => {
    if (!tenantForLive || !pushLive.current.length) return;
    for (const l of pushLive.current.splice(0)) applyPushLive(queryClient, tenantForLive, l);
  }, [tenantForLive]);
  useAdminPushTaps((chat, live) => {
    if (live) {
      if (tenantForLive) applyPushLive(queryClient, tenantForLive, live);
      else pushLive.current.push(live);
    }
    setDeepChat(chat); setDeepChatNonce((n) => n + 1); setPage('chats');
  });
  // Leaving Chats spends the deep link, so the same one can open it again.
  useEffect(() => { if (page !== 'chats') setDeepChat(undefined); }, [page]);

  // Fleet Map is kept mounted (just hidden) after its first visit: its map is
  // a billed load each time one is CREATED, so coming back reuses it.
  const [fleetOpened, setFleetOpened] = useState(false);
  useEffect(() => { if (page === 'fleet') setFleetOpened(true); }, [page]);

  // The calendar's size while on screen, so it keeps it while put away.
  const [calSize, setCalSize] = useState<{ width: number; height: number } | null>(null);
  const calOn = page === 'appointments';
  // Put away, the calendar is also left out of Android's drawing altogether:
  // see-through alone still has every turn of the phone (a full redraw)
  // re-record its thousands of views before the turn can play.
  const calBox = useRef<React.ComponentRef<typeof View>>(null);
  useLayoutEffect(() => { setNativeHidden(calBox.current, !calOn); }, [calOn]);
  // Back on the calendar after the phone turned elsewhere: it is still at its
  // old size, so the screen waits for it to re-fit rather than show it wrong.
  const prevCalOn = useRef(calOn);
  useLayoutEffect(() => {
    const back = calOn && !prevCalOn.current;
    prevCalOn.current = calOn;
    if (back && calSize && (calSize.width > calSize.height) !== (win.width > win.height)) holdForCalendar();
  }, [calOn]);

  // A few seconds after opening, the other pages' first lists load in the
  // background (once), so opening them later shows no loading spinner.
  const [warm, setWarm] = useState(false);
  useEffect(() => {
    const on = setTimeout(() => setWarm(true), 6000);
    const off = setTimeout(() => setWarm(false), 30000);
    return () => { clearTimeout(on); clearTimeout(off); };
  }, []);

  if (ready && !admin) return <Redirect href="/sign-in" />;
  if (!admin) return <View />;

  // Web: Sign Out signs out at once, no question.
  const logout = async () => {
    try {
      const token = (await supabase.auth.getSession()).data.session?.access_token;
      if (token) await unregisterAdminPush(admin.tenantId, token);
    } catch { /* signing out anyway */ }
    supabase.auth.stopAutoRefresh();
    clearAdminData();
    await signOut();
    router.replace('/sign-in');
  };

  const renderPage = (p: PageId) => {
    switch (p) {
      case 'chats': return <ChatsPage openChat={deepChat} openChatNonce={deepChatNonce} />;
      case 'services': return <ServicesPage />;
      case 'addons': return <AddonsPage />;
      case 'customers': return <CustomersPage />;
      case 'billing': return <BillingPage />;
      case 'settings': return <SettingsPage />;
      default: return <Appointments />;
    }
  };

  return (
    // Web SidebarLayout's Dark mode (admin-theme.css): the admin only.
    <AdminThemeProvider account={admin ? `${admin.tenantId}.${admin.userId}` : null} remote={themeRemote}>
      <AdminStatusBar />
      <AdminData fallback={(st) => (
        <View style={s.center}>
          {st === 'connecting' && <ActivityIndicator size="large" color={blue} />}
          {/* 'ended': the sign-in was dropped, so this screen goes straight
              to the sign-in page, which says why (web LoginPage). */}
          {st === 'ended' && <ActivityIndicator size="large" color={blue} />}
          {st === 'offline' && <Text style={s.note}>No connection. Check the internet and open the app again.</Text>}
        </View>
      )}>
        <Gate onSignOut={logout}>
          <Shell page={page} onNavigate={setPage} onSignOut={logout}>
            {(fleetOpened || page === 'fleet') && (
              // Web passes active={page === 'fleet'} to pause its polling while hidden.
              <View style={{ flex: 1, display: page === 'fleet' ? 'flex' : 'none' }}>
                <HoldTheme lag={page === 'fleet' ? 0 : 1200}><FleetPage active={page === 'fleet'} /></HoldTheme>
              </View>
            )}
            {warm && <WarmPages />}
            {/* The calendar stays built while another page is open, so coming
                back shows it at once. Its screen views stay too: while away
                it sits out of sight, see-through (not drawn), at its own
                size. Hiding it with display: 'none' instead threw its ~5,000
                views away, and making them again took a 230 ms frame on
                coming back. */}
            <View style={calOn ? { flex: 1 } : [StyleSheet.absoluteFill, { opacity: 0 }]} pointerEvents={calOn ? 'auto' : 'none'}
              collapsable={false}
              // Measured only on screen: a turn on another page leaves the put-
              // away calendar alone (re-fitting it then froze that turn), and
              // coming back re-fits it with the screen held meanwhile.
              onLayout={calOn ? (e) => {
                const { width, height } = e.nativeEvent.layout;
                if (width > 10 && height > 10) setCalSize({ width, height });
              } : undefined}>
              <View ref={calBox} collapsable={false} style={calOn || !calSize ? { flex: 1 } : { position: 'absolute', top: 0, left: 100000, width: calSize.width, height: calSize.height }}>
                <HoldTheme lag={calOn ? 0 : 700}><PageActiveCtx.Provider value={calOn}><Appointments /></PageActiveCtx.Provider></HoldTheme>
              </View>
            </View>
            {page !== 'fleet' && page !== 'appointments' && renderPage(page)}
          </Shell>
        </Gate>
      </AdminData>
    </AdminThemeProvider>
  );
}

/** Loads the other pages' first lists (same queries and keys as the pages),
 *  so they're on the phone before the page is first opened. */
function WarmPages() {
  const { tenantId } = useAdmin();
  useServices(tenantId);
  useAddons(tenantId);
  useCustomers(tenantId, '');
  useInvoices(tenantId, '');
  useQuery(waAccountQuery(tenantId));
  useQuery(supportThreadsQuery(tenantId));
  return null;
}

function AdminStatusBar() {
  return <StatusBar style={useAdminDark() ? 'light' : 'dark'} />;
}

/** Web SubscriptionGate around the whole admin (needs the admin's data). */
function Gate({ onSignOut, children }: { onSignOut: () => void; children: ReactNode }) {
  const { tenantId } = useAdmin();
  return <SubscriptionGate tenantId={tenantId} onSignOut={onSignOut}>{children}</SubscriptionGate>;
}

const s = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, gap: 16, backgroundColor: '#fff' },
  note: { fontSize: 15, color: gray[500], textAlign: 'center', lineHeight: 22 },
});
