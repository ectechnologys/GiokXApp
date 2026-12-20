// The admin, rebuilt as app screens that look and work like the website's
// admin (App.tsx TenantApp, components/layout/SidebarLayout on the web).
import { Redirect, router } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ActivityIndicator, BackHandler, StyleSheet, Text, View } from 'react-native';
import { AdminData, clearAdminData, useAdmin } from '@/admin/AdminData';
import { Appointments } from '@/admin/Appointments';
import { AddonsPage } from '@/admin/pages/AddonsPage';
import { BillingPage } from '@/admin/pages/BillingPage';
import { ChatsPage } from '@/admin/pages/ChatsPage';
import { CustomersPage } from '@/admin/pages/CustomersPage';
import { FleetPage } from '@/admin/pages/FleetPage';
import { ServicesPage } from '@/admin/pages/ServicesPage';
import { SettingsPage } from '@/admin/pages/SettingsPage';
import { Shell, type PageId } from '@/admin/Shell';
import { SubscriptionGate } from '@/admin/SubscriptionGate';
import { AdminThemeProvider, useAdminDark } from '@/admin/theme/dark';
import { blue, gray } from '@/admin/ui';
import { supabase } from '@/admin/supabase';
import { unregisterAdminPush, useAdminPushTaps } from '@/lib/push';
import { useSession } from '@/lib/session';

export default function AdminScreen() {
  const { admin, ready, signOut } = useSession();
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
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      const prev = history.current.pop();
      if (!prev) return false;
      setPageState(prev);
      return true;
    });
    return () => sub.remove();
  }, []);

  // A tapped admin notification (web ?chat= / ?support= / ?team=) opens Chats
  // on that conversation.
  const [deepChat, setDeepChat] = useState<string | undefined>(undefined);
  const [deepChatNonce, setDeepChatNonce] = useState(0);
  useAdminPushTaps((chat) => { setDeepChat(chat); setDeepChatNonce((n) => n + 1); setPage('chats'); });
  // Leaving Chats spends the deep link, so the same one can open it again.
  useEffect(() => { if (page !== 'chats') setDeepChat(undefined); }, [page]);

  // Fleet Map is kept mounted (just hidden) after its first visit: its map is
  // a billed load each time one is CREATED, so coming back reuses it.
  const [fleetOpened, setFleetOpened] = useState(false);
  useEffect(() => { if (page === 'fleet') setFleetOpened(true); }, [page]);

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

  const render = () => {
    switch (page) {
      case 'appointments': return <Appointments />;
      case 'fleet': return null;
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
    <AdminThemeProvider>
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
                <FleetPage active={page === 'fleet'} />
              </View>
            )}
            {page !== 'fleet' && render()}
          </Shell>
        </Gate>
      </AdminData>
    </AdminThemeProvider>
  );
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
