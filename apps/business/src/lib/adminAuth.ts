// Admin sign-in: the same email and password as the website's /login
// (Supabase Auth), and the same check the website makes afterwards — the
// account must be an admin (user_roles) of a company, which it then opens
// on. Plain HTTP calls, so the app needs no extra library.
//
// Note: an admin signed in here counts as one of the company's devices
// (Lite 1 / Pro 2 / Max 5), the same as a browser on the website.
import { ApiError, SUPABASE_ANON_KEY, SUPABASE_URL, staffTenantInfo } from './api';

export interface AdminSession {
  host: string;
  company: string;
  logoUrl: string | null;
  email: string;
  userId: string;
  tenantId: string;
  accessToken: string;
  refreshToken: string;
  /** Seconds since 1970 when the access token runs out (it lasts an hour). */
  expiresAt: number;
}

/** The platform owner's account signs in on the website only (as on the web). */
const SUPER_ADMIN_EMAIL = 'account@ects.com.my';

interface TokenReply { access_token: string; refresh_token: string; expires_at?: number; expires_in?: number; user: { id: string; email?: string } }

async function auth<T>(path: string, body: unknown, token?: string): Promise<T> {
  const res = await fetch(`${SUPABASE_URL}/auth/v1/${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', apikey: SUPABASE_ANON_KEY, ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body ?? {}),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const code = data?.error_code || data?.code || data?.error || 'unknown';
    throw new ApiError(data?.msg || data?.error_description || data?.message || `Request failed (${res.status})`, String(code), res.status);
  }
  return data as T;
}

async function rest<T>(query: string, token: string): Promise<T> {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${query}`, {
    headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${token}` },
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(data?.message || `Request failed (${res.status})`, data?.code || 'unknown', res.status);
  return data as T;
}

const expiryOf = (r: TokenReply) => r.expires_at ?? Math.floor(Date.now() / 1000) + (r.expires_in ?? 3600);

/** Signs in with the website's email and password and finds the company the
 *  account is the admin of (user_roles), with its name and logo. Not an admin
 *  of any company: the new sign-in is ended again at once. */
export async function adminSignIn(email: string, password: string): Promise<AdminSession> {
  const clean = email.trim().toLowerCase();
  if (clean === SUPER_ADMIN_EMAIL) throw new ApiError('Use the website to sign in to this account.', 'super_admin', 403);
  const r = await auth<TokenReply>('token?grant_type=password', { email: clean, password });
  try {
    const roles = await rest<{ tenant_id: string }[]>(
      `user_roles?select=tenant_id&user_id=eq.${r.user.id}&role=eq.admin&tenant_id=not.is.null&limit=1`, r.access_token);
    const tenantId = roles[0]?.tenant_id;
    if (!tenantId) throw new ApiError('not_admin', 'not_admin', 403);
    const [t] = await rest<{ name: string | null; subdomain: string | null }[]>(
      `tenants?select=name,subdomain&id=eq.${tenantId}`, r.access_token);
    const host = t?.subdomain ? `${t.subdomain}.giokx.com` : '';
    // The same branding the staff sign-in shows (company name and logo from Settings).
    const brand = host ? await staffTenantInfo(host).catch(() => null) : null;
    return {
      host, company: brand?.name || t?.name || '', logoUrl: brand?.logoUrl ?? null,
      email: r.user.email ?? clean, userId: r.user.id, tenantId,
      accessToken: r.access_token, refreshToken: r.refresh_token, expiresAt: expiryOf(r),
    };
  } catch (e) {
    await adminSignOut(r.access_token);
    throw e;
  }
}

/** A fresh access token from the refresh token. Fails (401/400) once the
 *  website or another device has ended this sign-in. */
export async function adminRefresh(s: AdminSession): Promise<AdminSession> {
  const r = await auth<TokenReply>('token?grant_type=refresh_token', { refresh_token: s.refreshToken });
  return { ...s, accessToken: r.access_token, refreshToken: r.refresh_token, expiresAt: expiryOf(r) };
}

/** Ends this phone's sign-in on the server, which frees its device place. */
export async function adminSignOut(accessToken: string) {
  await auth('logout?scope=local', {}, accessToken).catch(() => {});
}
