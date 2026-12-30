// Connects the admin screens to the database with the admin's sign-in, and
// keeps the sign-in fresh while the app is open (the website does the same in
// the browser). A sign-in ended elsewhere (the company's device limit, a
// password change) signs the admin out here.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { AppState } from 'react-native';
import { useSession } from '@/lib/session';
import { unregisterAdminPush } from '@/lib/push';
import { installOffline, OfflineBanner } from './offline';
import { setSignedOutReason } from './signedOutReason';
import { supabase } from './supabase';

// The web's lib/queryClient defaults: a long stale window, because the
// tenant-wide live subscription (admin/realtimeAll) refreshes the cache the
// moment a row changes; no refetch on coming back to the app (live updates
// cover it; admin/offline refreshes after a real absence); and back online →
// refetch even fresh queries, so an admin left open through a dropout
// catches up by itself.
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 5 * 60_000,
      // Kept for the session (12 h), so a page opened again later shows what
      // it had at once (refreshing behind) instead of a loading spinner.
      gcTime: 12 * 60 * 60_000,
      refetchOnWindowFocus: false,
      refetchOnReconnect: 'always',
      retry: 1,
    },
  },
});

type State = 'connecting' | 'ready' | 'ended' | 'offline';
const Ctx = createContext<{ tenantId: string; email: string }>({ tenantId: '', email: '' });
export const useAdmin = () => useContext(Ctx);

export function AdminData({ children, fallback }: { children: ReactNode; fallback: (s: State) => ReactNode }) {
  const { admin, updateAdminTokens, dropAdmin } = useSession();
  const [state, setState] = useState<State>('connecting');

  useEffect(() => {
    if (!admin) return;
    let alive = true;
    // Signed out by the server (device limit, a refused renewal): this phone
    // stops getting the office's alerts too. The app's own Sign Out does this
    // itself (app/admin.tsx).
    let dropped = false;
    const endSignIn = () => {
      if (dropped) return;
      dropped = true;
      // At most 3 s: the sign-in page doesn't wait on a slow connection.
      void Promise.race([unregisterAdminPush(admin.tenantId, admin.accessToken), new Promise(r => setTimeout(r, 3000))])
        .finally(() => { void dropAdmin(); });
    };
    supabase.auth.setSession({ access_token: admin.accessToken, refresh_token: admin.refreshToken })
      .then(({ data, error }) => {
        if (!alive) return;
        if (error || !data.session) {
          const status = (error as { status?: number } | null)?.status ?? 0;
          // The sign-in was ended elsewhere: the sign-in page says why (web).
          if (status >= 400 && status < 500) { setSignedOutReason('device'); setState('ended'); endSignIn(); }
          else setState('offline');
          return;
        }
        void updateAdminTokens(data.session.access_token, data.session.refresh_token, data.session.expires_at ?? 0);
        setState('ready');
      });
    const { data: sub } = supabase.auth.onAuthStateChange((event, s) => {
      if (s && (event === 'TOKEN_REFRESHED' || event === 'SIGNED_IN')) {
        void updateAdminTokens(s.access_token, s.refresh_token, s.expires_at ?? 0);
      }
      // Web: SIGNED_OUT (a renewal refused, the session gone) returns to the
      // sign-in page. The app's own Sign Out never signs this client out.
      if (event === 'SIGNED_OUT' && alive) endSignIn();
    });
    // Device limit (Lite 1 / Pro 2 / Max 5): a newer sign-in elsewhere deletes
    // this phone's session on the server, but the access token in hand keeps
    // working for up to an hour. As the web, ask the auth server every minute
    // and whenever the app comes back: "session not found" → signed out, and
    // the sign-in page says why.
    const checkDevice = async () => {
      if (!alive || AppState.currentState !== 'active') return;
      const { data, error } = await supabase.auth.getUser();
      if (!alive) return;
      if (!data?.user && error?.name === 'AuthSessionMissingError') {
        setSignedOutReason('device');
        await supabase.auth.signOut({ scope: 'local' }).catch(() => {});
        endSignIn();
      }
    };
    const deviceTimer = setInterval(() => { void checkDevice(); }, 60_000);
    // Renew only while the app is on screen (Supabase's advice for apps).
    supabase.auth.startAutoRefresh();
    const app = AppState.addEventListener('change', (st) => {
      if (st === 'active') { supabase.auth.startAutoRefresh(); void checkDevice(); } else supabase.auth.stopAutoRefresh();
    });
    return () => { alive = false; clearInterval(deviceTimer); sub.subscription.unsubscribe(); app.remove(); supabase.auth.stopAutoRefresh(); };
    // The sign-in is handed over once; renewals come back through onAuthStateChange.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [admin?.userId]);

  // App focus and connection drive React Query (web: the browser's own
  // visibility and online events), and a reconnect refreshes what's on screen.
  useEffect(() => installOffline(queryClient), []);

  // One value per sign-in: a new object on every render made React walk the
  // whole admin for readers of this context each time.
  const ctxValue = useMemo(() => ({ tenantId: admin?.tenantId as string, email: admin?.email as string }), [admin?.tenantId, admin?.email]);
  if (!admin || state !== 'ready') return <>{fallback(state)}</>;
  return (
    <QueryClientProvider client={queryClient}>
      <Ctx.Provider value={ctxValue}>{children}</Ctx.Provider>
      <OfflineBanner />
    </QueryClientProvider>
  );
}

/** Logging out: forget the cached data so the next admin starts clean. */
export function clearAdminData() {
  queryClient.clear();
}
