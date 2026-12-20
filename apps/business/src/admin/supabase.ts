// The admin screens talk to the database exactly as the website's admin does:
// the same Supabase client and the same queries (ported from the web's
// hooks/useData.ts), signed in with the admin's own sign-in from the app.
//
// The client keeps the sign-in only in memory; AdminData (below) hands it the
// admin's saved sign-in, and every renewal goes back into the app's secure
// storage, so there is only ever one copy that renews.
import 'react-native-url-polyfill/auto';
import { createClient } from '@supabase/supabase-js';
import { SUPABASE_ANON_KEY, SUPABASE_URL } from '@/lib/api';

export { SUPABASE_ANON_KEY, SUPABASE_URL };

export const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: { persistSession: false, autoRefreshToken: true, detectSessionInUrl: false },
});
