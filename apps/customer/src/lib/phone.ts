import { parsePhoneNumberFromString, type CountryCode } from 'libphonenumber-js';

/** Default country for numbers typed without a +code (web default: MY). */
export const DEFAULT_COUNTRY: CountryCode = 'MY';

/** E.164 (+60123456789) for a valid number, otherwise null. Accepts local
 *  forms like 012-345 6789 as well as +60 12 345 6789. */
export function toE164(input: string, country: CountryCode = DEFAULT_COUNTRY): string | null {
  const p = parsePhoneNumberFromString(input.trim(), country);
  return p?.isValid() ? p.number : null;
}

export function formatPhone(e164: string): string {
  return parsePhoneNumberFromString(e164)?.formatInternational() ?? e164;
}

/** Web parseFlexible: read a typed number the way a customer means it.
 *  "+65…" → by its prefix; "0…" → the picked country; bare digits → as an
 *  international number if that's valid ("6591234567" → SG), else the picked
 *  country. */
export function parseFlexible(raw: string, hint: CountryCode) {
  const s = (raw ?? '').trim();
  if (!s) return null;
  if (s.startsWith('+')) return parsePhoneNumberFromString(s) ?? null;
  if (s.startsWith('0')) return parsePhoneNumberFromString(s, hint) ?? null;
  const asPlus = parsePhoneNumberFromString('+' + s);
  if (asPlus?.isValid()) return asPlus;
  const asHint = parsePhoneNumberFromString(s, hint);
  if (asHint?.isValid()) return asHint;
  return asPlus ?? asHint ?? null;
}

/** Flag emoji from the two-letter code. */
export const flagOf = (cc: CountryCode) =>
  cc.toUpperCase().replace(/./g, c => String.fromCodePoint(127397 + c.charCodeAt(0)));
