// The company's country (Settings → General → Country) for the phone box,
// remembered on the phone so sign-in opens on it straight away instead of
// showing Malaysia until the setting arrives.
import * as SecureStore from 'expo-secure-store';
import { isSupportedCountry, type CountryCode } from 'libphonenumber-js';
import { useEffect, useSyncExternalStore } from 'react';

import { tenant } from '@/config/tenant';
import { useDisplaySettings } from '@/lib/settings';

const KEY = `phone_country_${tenant.slug}`;
let saved: CountryCode | null = null;
let read = false;
const subs = new Set<() => void>();
const emit = () => subs.forEach(f => f());
const subscribe = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };

SecureStore.getItemAsync(KEY)
  .then(v => { if (v && isSupportedCountry(v)) saved = v; })
  .catch(() => {})
  .finally(() => { read = true; emit(); });

/** The country to start the phone box on, or null while it isn't known yet
 *  (first open on this phone, setting still loading). */
export function useHomeCountry(): CountryCode | null {
  const q = useDisplaySettings();
  const live = q.data?.phoneCountry;
  const known = useSyncExternalStore(subscribe, () => saved);
  useSyncExternalStore(subscribe, () => read);
  const fresh = live && isSupportedCountry(live) ? live : null;

  useEffect(() => {
    if (fresh && fresh !== saved) { saved = fresh; SecureStore.setItemAsync(KEY, fresh).catch(() => {}); emit(); }
  }, [fresh]);

  if (fresh) return fresh;
  if (known) return known;
  // Nothing saved and the setting failed to load: fall back to Malaysia.
  return q.isError ? 'MY' : null;
}
