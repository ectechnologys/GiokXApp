// Who is signed in, to which company. Kept in the phone's secure storage.
// The staff token lasts 12 hours, so the PIN is kept too (encrypted, this
// phone only) and used to sign in again quietly when the token runs out.
import { clearCache } from '@/lib/cache';
import { clearJobAlarms } from '@/lib/jobAlarms';
import { unregisterPush } from '@/lib/push';
import * as SecureStore from 'expo-secure-store';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ApiError, staffLogin, type StaffProfile } from './api';
import { adminRefresh, adminSignIn as adminPasswordSignIn, adminSignOut, type AdminSession } from './adminAuth';

export interface Session {
  host: string;
  company: string;
  logoUrl: string | null;
  pin: string;
  token: string;
  staff: StaffProfile;
}

/** Also read outside the app's screens (lib/backgroundJobs). */
export const SESSION_KEY = 'giokx.business.session';
const KEY = SESSION_KEY;
/** An admin's sign-in (email and password) is kept apart from the staff one. */
const ADMIN_KEY = 'giokx.business.admin';
/** What was used last time (staff: the company address; admin: the email),
 *  filled in again on the sign-in screen. Never the PIN or password. */
const LAST_KEY = 'giokx.business.last';
export type SignInRole = 'staff' | 'admin';
export interface LastSignIn { code: string; role: SignInRole; email?: string }

export const readLastSignIn = async (): Promise<LastSignIn | null> => {
  try { const raw = await SecureStore.getItemAsync(LAST_KEY); return raw ? JSON.parse(raw) : null; } catch { return null; }
};
export const saveLastSignIn = (v: LastSignIn) => SecureStore.setItemAsync(LAST_KEY, JSON.stringify(v)).catch(() => {});

interface Ctx {
  session: Session | null;
  /** Signed in as the company's admin instead of a staff member. */
  admin: AdminSession | null;
  ready: boolean;
  signInAdmin: (email: string, password: string) => Promise<void>;
  /** Asks the server whether the admin sign-in still holds (another device can
   *  end it). Ended: the admin is signed out here and this returns false. */
  checkAdmin: () => Promise<boolean>;
  /** The admin screens' data connection renews the sign-in by itself; it
   *  hands each new sign-in back here so it is kept for next time. */
  updateAdminTokens: (accessToken: string, refreshToken: string, expiresAt: number) => Promise<void>;
  /** The admin's sign-in was ended elsewhere: forget it on this phone. */
  dropAdmin: () => Promise<void>;
  signIn: (s: Omit<Session, 'token' | 'staff'>) => Promise<void>;
  signOut: () => Promise<void>;
  /** Run a call with the token; on an expired token, sign in again once and retry. */
  authed: <T>(fn: (token: string) => Promise<T>) => Promise<T>;
}

const SessionContext = createContext<Ctx | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [admin, setAdmin] = useState<AdminSession | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    Promise.all([
      SecureStore.getItemAsync(KEY).then((raw) => { if (raw) setSession(JSON.parse(raw)); }).catch(() => {}),
      SecureStore.getItemAsync(ADMIN_KEY).then((raw) => { if (raw) setAdmin(JSON.parse(raw)); }).catch(() => {}),
    ]).finally(() => setReady(true));
  }, []);

  const saveAdmin = useCallback(async (a: AdminSession | null) => {
    setAdmin(a);
    if (a) await SecureStore.setItemAsync(ADMIN_KEY, JSON.stringify(a));
    else await SecureStore.deleteItemAsync(ADMIN_KEY).catch(() => {});
  }, []);

  const signInAdmin = useCallback(async (email: string, password: string) => {
    const a = await adminPasswordSignIn(email, password);
    await saveAdmin(a);
  }, [saveAdmin]);

  const checkAdmin = useCallback(async () => {
    if (!admin) return false;
    try {
      // The access token lasts an hour; a fresh one also proves the sign-in
      // was not ended by a newer device (the website's device limit).
      await saveAdmin(await adminRefresh(admin));
      return true;
    } catch (e) {
      if (e instanceof ApiError && e.status >= 400 && e.status < 500) { await saveAdmin(null); return false; }
      return true; // no signal: keep the sign-in
    }
  }, [admin, saveAdmin]);

  const adminRef = useRef<AdminSession | null>(null);
  adminRef.current = admin;
  const updateAdminTokens = useCallback(async (accessToken: string, refreshToken: string, expiresAt: number) => {
    const a = adminRef.current;
    if (!a || (a.accessToken === accessToken && a.refreshToken === refreshToken)) return;
    await saveAdmin({ ...a, accessToken, refreshToken, expiresAt });
  }, [saveAdmin]);
  const dropAdmin = useCallback(() => saveAdmin(null), [saveAdmin]);

  const save = useCallback(async (s: Session | null) => {
    setSession(s);
    if (s) await SecureStore.setItemAsync(KEY, JSON.stringify(s));
    else { clearCache(); clearJobAlarms(); await SecureStore.deleteItemAsync(KEY); }
  }, []);

  const signIn = useCallback(async (s: Omit<Session, 'token' | 'staff'>) => {
    const { token, staff } = await staffLogin(s.host, s.pin);
    await save({ ...s, token, staff });
  }, [save]);

  // Logging out: this phone stops getting that person's message notifications.
  const signOut = useCallback(async () => {
    if (admin) { await adminSignOut(admin.accessToken); await saveAdmin(null); }
    if (session) { await unregisterPush(session.token); await save(null); }
  }, [save, saveAdmin, session, admin]);

  const authed = useCallback(async <T,>(fn: (token: string) => Promise<T>): Promise<T> => {
    if (!session) throw new ApiError('Not signed in', 'signin_required', 401);
    try {
      return await fn(session.token);
    } catch (e) {
      if (!(e instanceof ApiError) || e.status !== 401) throw e;
      // Token ran out: sign in again with the saved PIN. A changed or removed
      // PIN fails here too, and then the staff member is signed out.
      try {
        const { token, staff } = await staffLogin(session.host, session.pin);
        const next = { ...session, token, staff };
        await save(next);
        return await fn(token);
      } catch (again) {
        if (again instanceof ApiError && again.status === 401) await save(null);
        throw again;
      }
    }
  }, [session, save]);

  const value = useMemo(() => ({ session, admin, ready, signIn, signInAdmin, checkAdmin, updateAdminTokens, dropAdmin, signOut, authed }),
    [session, admin, ready, signIn, signInAdmin, checkAdmin, updateAdminTokens, dropAdmin, signOut, authed]);
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession() {
  const c = useContext(SessionContext);
  if (!c) throw new Error('useSession outside SessionProvider');
  return c;
}
