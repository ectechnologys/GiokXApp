// Customer-facing phone normaliser. Accepts the three forms a typical SE Asian
// user pastes into a login field and emits a canonical +<country><number>
// E.164 string. Used by /customer-login and the customer-auth edge function
// so client and server agree on the lookup key.
//
//   normalisePhone('0129775922',         { country: 'MY' }) === '+60129775922'
//   normalisePhone('60129775922',        { country: 'MY' }) === '+60129775922'
//   normalisePhone('+60129775922',       { country: 'MY' }) === '+60129775922'
//   normalisePhone('012 977 5922',       { country: 'MY' }) === '+60129775922'
//   normalisePhone('012-977-5922',       { country: 'MY' }) === '+60129775922'
//
// Returns null when the input clearly can't be a phone number. We deliberately
// don't do per-country validation (length / prefix checks) because tenants in
// other countries can switch the default — the edge function does a final
// sanity check on length.

/** ISO country code → international dialling code. Add more as tenants need. */
export const COUNTRY_DIAL: Record<string, string> = {
  MY: '60',  // Malaysia
  SG: '65',  // Singapore
  ID: '62',  // Indonesia
  TH: '66',  // Thailand
  VN: '84',  // Vietnam
  PH: '63',  // Philippines
  AU: '61',  // Australia
  HK: '852', // Hong Kong
  GB: '44',  // United Kingdom
  US: '1',   // United States
  CA: '1',   // Canada
  IN: '91',  // India
  CN: '86',  // China
}

interface NormaliseOpts {
  /** Default ISO country (e.g. 'MY'). Falls back to MY if unknown. */
  country?: string
}

export function normalisePhone(raw: string, opts: NormaliseOpts = {}): string | null {
  if (!raw) return null
  const country = opts.country?.toUpperCase() || 'MY'
  const dial = COUNTRY_DIAL[country] ?? '60'

  // Strip everything except digits and the leading + sign.
  const trimmed = String(raw).trim()
  const hadPlus = trimmed.startsWith('+')
  const digits = trimmed.replace(/[^\d]/g, '')
  if (digits.length < 6) return null

  // Case A — written with "+": a full international number, whatever its
  // country. Kept as typed — never given the default code ("+17813309307"
  // was being stored as "+6017813309307"). Same as the server's copy in
  // supabase/functions/_shared/customer.ts.
  if (hadPlus) return `+${digits}`

  // Case A2 — the default country's code without the "+".
  //   "60129775922" → "+60129775922"
  if (digits.startsWith(dial)) {
    const rest = digits.slice(dial.length)
    if (rest.length < 5) return null
    return `+${dial}${rest}`
  }

  // Case B — local trunk-prefix form: drop the leading 0, prepend the code.
  //   "0129775922" → "+60129775922"
  if (digits.startsWith('0')) {
    const rest = digits.replace(/^0+/, '')
    if (rest.length < 5) return null
    return `+${dial}${rest}`
  }

  // Case C — bare number, no prefix: assume local, prepend the code.
  //   "129775922" → "+60129775922"
  return `+${dial}${digits}`
}

/** Full readable phone for a stored value that may be local ("129775923"),
 *  trunk-prefixed ("0129775923") or already E.164 ("+60129775923") — normalises
 *  to the country code (default MY) and formats as "+<cc> <number>", e.g.
 *  "+60 129775922" (same shape for any country: "+65 91234567"). Returns the raw
 *  input unchanged when it can't be parsed, and '' for empty. Idempotent on
 *  already-E.164 values. Used for invoice/cash-bill BILL-TO phones. */
export function displayPhone(raw: string | null | undefined, country?: string): string {
  if (!raw) return ''
  const e164 = normalisePhone(String(raw), { country })
  if (!e164) return String(raw)
  // Split at the number's OWN code: "+17813309307" → "+1 7813309307".
  const { dialCode, national } = splitE164(e164)
  return `${dialCode} ${national}`
}

/** Soft display formatter — "+60 12-977 5922" for readback. Country-agnostic.
 *  We only group 4-3-4 / 3-4 in a generic-but-readable way. */
export function formatPhoneDisplay(e164: string | null | undefined): string {
  if (!e164) return ''
  const m = e164.match(/^\+(\d{1,4})(\d{2,4})(\d{3,4})(\d{0,4})$/)
  if (!m) return e164
  const [, cc, a, b, c] = m
  return `+${cc} ${a}-${b}${c ? ` ${c}` : ''}`
}

/** Split a canonical E.164 string into the dial code and national digits the
 *  customers table stores separately: "+60129775922" → { dialCode: "+60",
 *  national: "129775922" }. Longest dial code wins ("852" before "8"). */
/** Every calling code the admin phone menus offer (the Customers list's full
 *  list), longest first. Calling codes are prefix-free, so the first match is
 *  the code. COUNTRY_DIAL alone has 13 countries — "+821023061878" (Korea)
 *  fell through to "+60". */
const DIAL_CODES: string[] = Array.from(new Set([
  '1','1242','1246','1264','1268','1284','1340','1345','1441','1473','1649','1664','1670','1671','1684','1758','1767','1784','1787','1809','1868','1869','1876','20','211','212','213','216','218','220','221','222','223','224','225','226','227','228','229','230','231','232','233','234','235','236','237','238','239','240','241','242','243','244','245','246','248','249','250','251','252','253','254','255','256','257','258','260','261','262','263','264','265','266','267','268','269','27','290','291','297','298','299','30','31','32','33','34','350','351','352','353','354','355','356','357','358','359','36','37','370','371','372','373','374','375','376','377','378','380','381','382','383','385','386','387','389','39','40','41','420','421','43','44','45','46','47','48','49','501','502','503','504','505','506','507','509','51','52','53','54','55','56','57','58','591','592','593','595','597','598','60','61','62','63','64','65','66','670','673','675','676','677','678','679','680','685','686','7','81','82','84','850','852','853','855','856','86','880','886','90','91','92','93','94','95','960','961','962','963','964','965','966','967','968','970','971','972','973','974','975','976','977','992','993','994','995','996','998',
  ...Object.values(COUNTRY_DIAL),
])).sort((a, b) => b.length - a.length)

export function splitE164(e164: string): { dialCode: string; national: string } {
  if (!e164?.startsWith('+')) return { dialCode: '+60', national: e164 ?? '' }
  const digits = e164.slice(1)
  const dials = DIAL_CODES
  for (const d of dials) {
    if (digits.startsWith(d)) return { dialCode: `+${d}`, national: digits.slice(d.length) }
  }
  return { dialCode: '+60', national: digits }
}

/**
 * Dial code + local number from a phone as stored or typed: "+60 12-345 6789"
 * (spaced, the app's own format), "+60123456789" / "+821023061878" (E.164, as
 * the customers trigger writes bookings), or bare digits (→ `fallbackDial`).
 *
 * Replaces /^\+\d{1,3}/, which on a number with no space after the code
 * took the first THREE digits: "+821023061878" read as "+821" + "023061878",
 * so the booking dialog showed +60 023061878 (2026-11-25).
 */
export function splitPhone(raw: string | null | undefined, fallbackDial = '+60'): { dialCode: string; national: string } {
  const s = String(raw ?? '').trim()
  if (!s.startsWith('+')) return { dialCode: fallbackDial, national: s }
  const spaced = s.match(/^\+(\d{1,4})[\s-]+(\S.*)$/)
  if (spaced && DIAL_CODES.includes(spaced[1])) return { dialCode: `+${spaced[1]}`, national: spaced[2].trim() }
  const r = splitE164('+' + s.slice(1).replace(/\D/g, ''))
  return r
}

/** E.164 from the admin forms' two fields (dial code select + local number).
 *  "+60" + "0129775922" → "+60129775922"; "+60" + "60129775922" → same.
 *  null when the local part has fewer than 5 digits. */
export function e164FromParts(dialCode: string, local: string): string | null {
  const dial = String(dialCode ?? '').replace(/\D/g, '') || '60'
  let digits = String(local ?? '').replace(/\D/g, '')
  if (digits.startsWith(dial) && digits.length > dial.length + 4) digits = digits.slice(dial.length)
  digits = digits.replace(/^0+/, '')
  if (digits.length < 5) return null
  return `+${dial}${digits}`
}
