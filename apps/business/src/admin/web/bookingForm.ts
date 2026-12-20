// From the web's AppointmentsPage.tsx: the booking form's phone prefixes,
// time list and the saved-address coverage list.
/* eslint-disable */
import { pinKey } from './coverage'
import type { CoverageCheckItem } from '../CoverageNote'

export const BOOKING_COUNTRY_CODES = [
  { code: '+60',  label: '🇲🇾 +60'  }, { code: '+65',  label: '🇸🇬 +65'  },
  { code: '+61',  label: '🇦🇺 +61'  }, { code: '+62',  label: '🇮🇩 +62'  },
  { code: '+63',  label: '🇵🇭 +63'  }, { code: '+66',  label: '🇹🇭 +66'  },
  { code: '+84',  label: '🇻🇳 +84'  }, { code: '+86',  label: '🇨🇳 +86'  },
  { code: '+81',  label: '🇯🇵 +81'  }, { code: '+82',  label: '🇰🇷 +82'  },
  { code: '+91',  label: '🇮🇳 +91'  }, { code: '+44',  label: '🇬🇧 +44'  },
  { code: '+1',   label: '🇺🇸 +1'   }, { code: '+49',  label: '🇩🇪 +49'  },
  { code: '+33',  label: '🇫🇷 +33'  }, { code: '+971', label: '🇦🇪 +971' },
  { code: '+966', label: '🇸🇦 +966' }, { code: '+852', label: '🇭🇰 +852' },
  { code: '+886', label: '🇹🇼 +886' }, { code: '+855', label: '🇰🇭 +855' },
  { code: '+856', label: '🇱🇦 +856' }, { code: '+673', label: '🇧🇳 +673' },
  { code: '+64',  label: '🇳🇿 +64'  }, { code: '+7',   label: '🇷🇺 +7'   },
  { code: '+90',  label: '🇹🇷 +90'  }, { code: '+92',  label: '🇵🇰 +92'  },
  { code: '+93',  label: '🇦🇫 +93'  }, { code: '+94',  label: '🇱🇰 +94'  },
  { code: '+95',  label: '🇲🇲 +95'  }, { code: '+880', label: '🇧🇩 +880' },
  { code: '+977', label: '🇳🇵 +977' }, { code: '+234', label: '🇳🇬 +234' },
  { code: '+254', label: '🇰🇪 +254' }, { code: '+27',  label: '🇿🇦 +27'  },
  { code: '+55',  label: '🇧🇷 +55'  }, { code: '+52',  label: '🇲🇽 +52'  },
  { code: '+974', label: '🇶🇦 +974' }, { code: '+973', label: '🇧🇭 +973' },
  { code: '+968', label: '🇴🇲 +968' }, { code: '+965', label: '🇰🇼 +965' },
]
export const _BOOKING_CODES_SORTED = [...BOOKING_COUNTRY_CODES].sort((a, b) => b.code.length - a.code.length)


export function bookingTimeOptions(
  settings: { calendar_start_hour?: number; calendar_end_hour?: number; drag_snap_minutes?: 30 | 60; time_format?: '12h' | '24h' } | undefined,
  current: string,
): Array<{ value: string; label: string }> {
  const startH = Math.min(23, Math.max(0, Math.floor(Number(settings?.calendar_start_hour ?? 0))))
  const endH   = Math.min(24, Math.max(startH + 1, Math.floor(Number(settings?.calendar_end_hour ?? 24))))
  const step   = settings?.drag_snap_minutes === 60 ? 60 : 30
  const fmt    = settings?.time_format === '24h' ? '24h' : '12h'
  const mm2 = (m: number) => String(m).padStart(2, '0')
  const label = (h: number, m: number) =>
    fmt === '24h' ? `${String(h).padStart(2, '0')}:${mm2(m)}`
                  : `${h % 12 === 0 ? 12 : h % 12}:${mm2(m)} ${h < 12 ? 'AM' : 'PM'}`
  const out: Array<{ value: string; label: string }> = []
  for (let h = startH; h < endH; h++)
    for (let m = 0; m < 60; m += step) out.push({ value: `${String(h).padStart(2, '0')}:${mm2(m)}`, label: label(h, m) })
  const cur = String(current ?? '').slice(0, 5)
  if (cur && !out.some(o => o.value === cur)) {
    const [h, m] = cur.split(':').map(Number)
    if (Number.isFinite(h) && Number.isFinite(m)) out.push({ value: cur, label: `${label(h, m)} (current)` })
    out.sort((a, b) => a.value.localeCompare(b.value))
  }
  return out
}

/** Coverage pop-up entries for the addresses a booking dialog will write to
 *  the customer's account — only new or re-pinned ones (pins already in the
 *  loaded snapshot, an addrKey string, were saved before and aren't re-asked). */
export function accountAddrCoverageItems(list: any[], snapKey: string | null): CoverageCheckItem[] {
  const known = new Set<string>()
  try { for (const r of JSON.parse(snapKey ?? '[]') as string[][]) if (r[5] && r[6]) known.add(`${r[5]},${r[6]}`) } catch { /* none */ }
  const out: CoverageCheckItem[] = []
  list.forEach((a, i) => {
    const lat = Number(a?.lat), lng = Number(a?.lng)
    if (a?.lat == null || a?.lng == null || !isFinite(lat) || !isFinite(lng)) return
    if (known.has(pinKey({ lat, lng }))) return
    const where = [a.unit_number, a.address].map((v: any) => String(v ?? '').trim()).filter(Boolean).join(', ')
    out.push({ label: `Saved address ${i + 1}${where ? ` (${where.length > 48 ? where.slice(0, 47) + '…' : where})` : ''}`, coords: { lat, lng } })
  })
  return out
}


/** Web AppointmentsPage.tsx bookingAutoDetectCC: reads a pasted/typed number
 *  and moves a leading country code into the code box. */
export function bookingAutoDetectCC(value: string, set: (k: string, v: string) => void) {
  const v = value.replace(/[​-‏‪-‮⁠-⁩﻿]/g, '').trim()
  if (v.startsWith('+')) {
    for (const { code } of _BOOKING_CODES_SORTED) {
      if (v.startsWith(code)) { set('phone_country_code', code); set('customer_phone', v.slice(code.length).replace(/^\s+/, '')); return }
    }
  }
  if (v.startsWith('0') && v.length >= 9) { set('phone_country_code', '+60'); set('customer_phone', v.slice(1)); return }
  if (/^\d{10,}$/.test(v)) {
    for (const { code } of _BOOKING_CODES_SORTED) {
      const d = code.slice(1)
      if (v.startsWith(d) && v.length >= d.length + 6) { set('phone_country_code', code); set('customer_phone', v.slice(d.length)); return }
    }
  }
  set('customer_phone', v)
}

/** Web lib/emailRequirement.ts */
export type EmailRequirement = 'optional' | 'warn' | 'required'
export const emailRequirement = (v: unknown): EmailRequirement =>
  v === 'warn' || v === 'required' ? v : 'optional'

/** Web lib/noSpace.ts cleanEmail / cleanPhone */
const stripSpaces = (v: string) => v.replace(/[\s​-‍﻿]+/g, '')
export const cleanEmail = (v?: string | null): string | null => {
  const s = stripSpaces(String(v ?? '')).toLowerCase()
  return /^[^@]+@[^@]+$/.test(s) ? s : null
}
export const cleanPhone = (v: string) => {
  const s = stripSpaces(v)
  return (s.startsWith('+') ? '+' : '') + s.replace(/\D/g, '')
}
