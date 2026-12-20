// Google address search (Places API New) and unit geocoding for the admin's
// booking windows: the phone version of the web's AddressAutocomplete and
// geocodeCached. The key (private/keys.json, git-ignored) is restricted to
// com.giokx.business; the X-Android-* / X-Ios-* headers let that restriction
// accept these calls, the same rule the Google SDKs use.
import Constants from 'expo-constants';
import { Platform } from 'react-native';

type Extra = { googleMapsKey?: string; googleMapsKeyIos?: string; androidPackage?: string; iosBundleId?: string; androidCertSha1?: string };
const extra = (Constants.expoConfig?.extra ?? {}) as Extra;

const ios = Platform.OS === 'ios';
export const GMAPS_KEY = (ios ? extra.googleMapsKeyIos : extra.googleMapsKey) ?? '';
/** A real map can be drawn: Apple Maps on iPhone needs no key; Google Maps on
 *  Android needs the key. */
export const HAS_MAP = ios || !!extra.googleMapsKey;

const headers = (): Record<string, string> => ({
  'X-Goog-Api-Key': GMAPS_KEY,
  ...(ios
    ? { 'X-Ios-Bundle-Identifier': extra.iosBundleId ?? '' }
    : {
        'X-Android-Package': extra.androidPackage ?? '',
        ...(extra.androidCertSha1 ? { 'X-Android-Cert': extra.androidCertSha1 } : {}),
      }),
});

export interface PlaceSuggestion { placeId: string; main: string; secondary: string }

/** One search "session" (typing + the pick) is billed once by Google. */
export const newSessionToken = () =>
  'xxxxxxxxxxxx4xxxyxxxxxxxxxxxxxxx'.replace(/[xy]/g, c => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });

type Pred = { placeId: string; structuredFormat?: { mainText?: { text: string }; secondaryText?: { text: string } }; text?: { text: string } };

/** Malaysia only, as the web's componentRestrictions: { country: 'my' }. */
export async function autocomplete(input: string, sessionToken: string): Promise<PlaceSuggestion[]> {
  if (!GMAPS_KEY || input.trim().length < 3) return [];
  const res = await fetch('https://places.googleapis.com/v1/places:autocomplete', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers() },
    body: JSON.stringify({ input, includedRegionCodes: ['my'], sessionToken }),
  });
  const d = await res.json().catch(() => ({}));
  return ((d.suggestions ?? []) as { placePrediction?: Pred }[])
    .map(s => s.placePrediction)
    .filter((p): p is Pred => !!p)
    .map(p => ({
      placeId: p.placeId,
      main: p.structuredFormat?.mainText?.text ?? p.text?.text ?? '',
      secondary: p.structuredFormat?.secondaryText?.text ?? '',
    }));
}

export interface PickedPlace { address: string; postcode: string; city: string; lat: number; lng: number }

type Comp = { longText?: string; types?: string[] };

/** The picked suggestion as the web's place_changed fills it: street part of
 *  the formatted address (place name first when it isn't in it), postcode,
 *  city, pin. */
export async function placeDetails(s: PlaceSuggestion, sessionToken: string): Promise<PickedPlace | null> {
  const res = await fetch(`https://places.googleapis.com/v1/places/${encodeURIComponent(s.placeId)}?sessionToken=${sessionToken}&languageCode=en`, {
    headers: { ...headers(), 'X-Goog-FieldMask': 'addressComponents,formattedAddress,location,displayName,types' },
  });
  const p = await res.json().catch(() => null);
  if (!p?.location) return null;
  const comps: Comp[] = p.addressComponents ?? [];
  const get = (k: string) => comps.find(c => c.types?.includes(k))?.longText ?? '';
  const postcode = get('postal_code');
  const city = get('locality') || get('administrative_area_level_2') || get('administrative_area_level_1');
  const parts = String(p.formattedAddress ?? '').split(',').map(x => x.trim()).filter(Boolean);
  const pcIdx = postcode ? parts.findIndex(x => x.startsWith(postcode)) : -1;
  const addrParts = pcIdx > 0 ? parts.slice(0, pcIdx) : parts.slice(0, Math.max(1, parts.length - 2));
  const name = p.displayName?.text ?? '';
  if (name && !addrParts.some(x => x.toLowerCase().includes(name.toLowerCase()))) addrParts.unshift(name);
  const loc = { lat: p.location.latitude as number, lng: p.location.longitude as number };
  // web addressAutocomplete: remember the pick so the unit geocode reuses it.
  const kinds = new Set<string>([...(p.types ?? []), ...comps.flatMap(c => c.types ?? [])]);
  const precise = ['street_number', 'premise', 'subpremise', 'establishment', 'point_of_interest'].some(t => kinds.has(t));
  notePickedPlace(s.main, precise, loc);
  return { address: addrParts.join(', '), postcode, city, ...loc };
}

// ── web lib/geocode.ts: fewer billed geocodes ─────────────────────────────
// Skips Google when the address is a suggestion picked moments ago and that
// place is precise (a unit inside a condo doesn't move the pin), and replays
// an identical query from memory.
type LatLng = { lat: number; lng: number };
type Pick = { main: string; precise: boolean; location: LatLng; at: number };
const PICK_TTL_MS = 30 * 60_000;
const picks: Pick[] = [];
const cache = new Map<string, LatLng>();

function notePickedPlace(main: string, precise: boolean, location: LatLng) {
  if (!main || main.trim().length < 4) return;
  picks.unshift({ main: main.trim().toLowerCase(), precise, location, at: Date.now() });
  picks.length = Math.min(picks.length, 10);
}

/** Pin for "unit, address, postcode, city, Malaysia" (web geocodeCached). */
export async function geocodeCached(address: string): Promise<LatLng | null> {
  const q = address.trim().toLowerCase().replace(/\s+/g, ' ');
  if (!q || !GMAPS_KEY) return null;
  const pick = picks.find(p => p.precise && Date.now() - p.at < PICK_TTL_MS && q.includes(p.main));
  if (pick) return pick.location;
  const key = `my|${q}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const res = await fetch(`https://maps.googleapis.com/maps/api/geocode/json?address=${encodeURIComponent(address)}&region=my&key=${GMAPS_KEY}`, { headers: headers() });
  const d = await res.json().catch(() => null);
  const loc = d?.status === 'OK' ? d.results?.[0]?.geometry?.location : null;
  if (!loc) return null;
  if (cache.size > 200) cache.clear();
  const out = { lat: loc.lat as number, lng: loc.lng as number };
  cache.set(key, out);
  return out;
}
