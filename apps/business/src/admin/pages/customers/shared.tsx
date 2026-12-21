// Pieces the web Customers page (pages/CustomersPage.tsx) shares between its
// list and its two dialogs: the full phone-prefix list and its auto-detect,
// the phone display formatter, the date helpers, the web Badge / Button, the
// "03 May 2026" inline date picker and the browser's prompt() as a dialog.
import { addDays as dfAddDays, addMonths, endOfMonth, endOfWeek, format, isSameDay, isSameMonth, startOfMonth, startOfWeek } from 'date-fns'
import { CalendarDays, ChevronLeft, ChevronRight, Lock } from 'lucide-react-native'
import { useState, type ReactNode } from 'react'
import {
  ActivityIndicator, KeyboardAvoidingView, Modal, Platform, Pressable, StyleSheet, Text, TextInput, View,
  type StyleProp, type TextStyle, type ViewStyle,
} from 'react-native'
import {
  parsePhoneNumberFromString as _parsePhoneNumber,
  type CountryCode as _CC,
} from 'libphonenumber-js'
import { blue, gray, useKeyboardHeight } from '../../ui'
import { FEATURE_TIER, tierLabel, type Feature } from '../../web/plans'
import type { Customer } from '../../web/types'

// ─── Phone country code auto-detect ──────────────────────────────────────────

export const COUNTRY_CODES_FULL = [
  { code: '+1',    label: '🇺🇸 +1',    name: 'US / Canada' },
  { code: '+1242', label: '🇧🇸 +1242', name: 'Bahamas' },
  { code: '+1246', label: '🇧🇧 +1246', name: 'Barbados' },
  { code: '+1264', label: '🇦🇮 +1264', name: 'Anguilla' },
  { code: '+1268', label: '🇦🇬 +1268', name: 'Antigua & Barbuda' },
  { code: '+1284', label: '🇻🇬 +1284', name: 'British Virgin Islands' },
  { code: '+1340', label: '🇻🇮 +1340', name: 'US Virgin Islands' },
  { code: '+1345', label: '🇰🇾 +1345', name: 'Cayman Islands' },
  { code: '+1441', label: '🇧🇲 +1441', name: 'Bermuda' },
  { code: '+1473', label: '🇬🇩 +1473', name: 'Grenada' },
  { code: '+1649', label: '🇹🇨 +1649', name: 'Turks & Caicos' },
  { code: '+1664', label: '🇲🇸 +1664', name: 'Montserrat' },
  { code: '+1670', label: '🇲🇵 +1670', name: 'Northern Mariana Islands' },
  { code: '+1671', label: '🇬🇺 +1671', name: 'Guam' },
  { code: '+1684', label: '🇦🇸 +1684', name: 'American Samoa' },
  { code: '+1758', label: '🇱🇨 +1758', name: 'Saint Lucia' },
  { code: '+1767', label: '🇩🇲 +1767', name: 'Dominica' },
  { code: '+1784', label: '🇻🇨 +1784', name: 'St Vincent & Grenadines' },
  { code: '+1787', label: '🇵🇷 +1787', name: 'Puerto Rico' },
  { code: '+1809', label: '🇩🇴 +1809', name: 'Dominican Republic' },
  { code: '+1868', label: '🇹🇹 +1868', name: 'Trinidad & Tobago' },
  { code: '+1869', label: '🇰🇳 +1869', name: 'Saint Kitts & Nevis' },
  { code: '+1876', label: '🇯🇲 +1876', name: 'Jamaica' },
  { code: '+7',    label: '🇷🇺 +7',    name: 'Russia / Kazakhstan' },
  { code: '+20',   label: '🇪🇬 +20',   name: 'Egypt' },
  { code: '+27',   label: '🇿🇦 +27',   name: 'South Africa' },
  { code: '+30',   label: '🇬🇷 +30',   name: 'Greece' },
  { code: '+31',   label: '🇳🇱 +31',   name: 'Netherlands' },
  { code: '+32',   label: '🇧🇪 +32',   name: 'Belgium' },
  { code: '+33',   label: '🇫🇷 +33',   name: 'France' },
  { code: '+34',   label: '🇪🇸 +34',   name: 'Spain' },
  { code: '+36',   label: '🇭🇺 +36',   name: 'Hungary' },
  { code: '+37',   label: '🇱🇹 +37',   name: 'Lithuania' },
  { code: '+370',  label: '🇱🇹 +370',  name: 'Lithuania' },
  { code: '+371',  label: '🇱🇻 +371',  name: 'Latvia' },
  { code: '+372',  label: '🇪🇪 +372',  name: 'Estonia' },
  { code: '+373',  label: '🇲🇩 +373',  name: 'Moldova' },
  { code: '+374',  label: '🇦🇲 +374',  name: 'Armenia' },
  { code: '+375',  label: '🇧🇾 +375',  name: 'Belarus' },
  { code: '+376',  label: '🇦🇩 +376',  name: 'Andorra' },
  { code: '+377',  label: '🇲🇨 +377',  name: 'Monaco' },
  { code: '+378',  label: '🇸🇲 +378',  name: 'San Marino' },
  { code: '+380',  label: '🇺🇦 +380',  name: 'Ukraine' },
  { code: '+381',  label: '🇷🇸 +381',  name: 'Serbia' },
  { code: '+382',  label: '🇲🇪 +382',  name: 'Montenegro' },
  { code: '+383',  label: '🇽🇰 +383',  name: 'Kosovo' },
  { code: '+385',  label: '🇭🇷 +385',  name: 'Croatia' },
  { code: '+386',  label: '🇸🇮 +386',  name: 'Slovenia' },
  { code: '+387',  label: '🇧🇦 +387',  name: 'Bosnia & Herzegovina' },
  { code: '+389',  label: '🇲🇰 +389',  name: 'North Macedonia' },
  { code: '+39',   label: '🇮🇹 +39',   name: 'Italy' },
  { code: '+40',   label: '🇷🇴 +40',   name: 'Romania' },
  { code: '+41',   label: '🇨🇭 +41',   name: 'Switzerland' },
  { code: '+420',  label: '🇨🇿 +420',  name: 'Czech Republic' },
  { code: '+421',  label: '🇸🇰 +421',  name: 'Slovakia' },
  { code: '+43',   label: '🇦🇹 +43',   name: 'Austria' },
  { code: '+44',   label: '🇬🇧 +44',   name: 'UK' },
  { code: '+45',   label: '🇩🇰 +45',   name: 'Denmark' },
  { code: '+46',   label: '🇸🇪 +46',   name: 'Sweden' },
  { code: '+47',   label: '🇳🇴 +47',   name: 'Norway' },
  { code: '+48',   label: '🇵🇱 +48',   name: 'Poland' },
  { code: '+49',   label: '🇩🇪 +49',   name: 'Germany' },
  { code: '+501',  label: '🇧🇿 +501',  name: 'Belize' },
  { code: '+502',  label: '🇬🇹 +502',  name: 'Guatemala' },
  { code: '+503',  label: '🇸🇻 +503',  name: 'El Salvador' },
  { code: '+504',  label: '🇭🇳 +504',  name: 'Honduras' },
  { code: '+505',  label: '🇳🇮 +505',  name: 'Nicaragua' },
  { code: '+506',  label: '🇨🇷 +506',  name: 'Costa Rica' },
  { code: '+507',  label: '🇵🇦 +507',  name: 'Panama' },
  { code: '+509',  label: '🇭🇹 +509',  name: 'Haiti' },
  { code: '+51',   label: '🇵🇪 +51',   name: 'Peru' },
  { code: '+52',   label: '🇲🇽 +52',   name: 'Mexico' },
  { code: '+53',   label: '🇨🇺 +53',   name: 'Cuba' },
  { code: '+54',   label: '🇦🇷 +54',   name: 'Argentina' },
  { code: '+55',   label: '🇧🇷 +55',   name: 'Brazil' },
  { code: '+56',   label: '🇨🇱 +56',   name: 'Chile' },
  { code: '+57',   label: '🇨🇴 +57',   name: 'Colombia' },
  { code: '+58',   label: '🇻🇪 +58',   name: 'Venezuela' },
  { code: '+591',  label: '🇧🇴 +591',  name: 'Bolivia' },
  { code: '+592',  label: '🇬🇾 +592',  name: 'Guyana' },
  { code: '+593',  label: '🇪🇨 +593',  name: 'Ecuador' },
  { code: '+595',  label: '🇵🇾 +595',  name: 'Paraguay' },
  { code: '+597',  label: '🇸🇷 +597',  name: 'Suriname' },
  { code: '+598',  label: '🇺🇾 +598',  name: 'Uruguay' },
  { code: '+60',   label: '🇲🇾 +60',   name: 'Malaysia' },
  { code: '+61',   label: '🇦🇺 +61',   name: 'Australia' },
  { code: '+62',   label: '🇮🇩 +62',   name: 'Indonesia' },
  { code: '+63',   label: '🇵🇭 +63',   name: 'Philippines' },
  { code: '+64',   label: '🇳🇿 +64',   name: 'New Zealand' },
  { code: '+65',   label: '🇸🇬 +65',   name: 'Singapore' },
  { code: '+66',   label: '🇹🇭 +66',   name: 'Thailand' },
  { code: '+670',  label: '🇹🇱 +670',  name: 'Timor-Leste' },
  { code: '+673',  label: '🇧🇳 +673',  name: 'Brunei' },
  { code: '+675',  label: '🇵🇬 +675',  name: 'Papua New Guinea' },
  { code: '+676',  label: '🇹🇴 +676',  name: 'Tonga' },
  { code: '+677',  label: '🇸🇧 +677',  name: 'Solomon Islands' },
  { code: '+678',  label: '🇻🇺 +678',  name: 'Vanuatu' },
  { code: '+679',  label: '🇫🇯 +679',  name: 'Fiji' },
  { code: '+680',  label: '🇵🇼 +680',  name: 'Palau' },
  { code: '+685',  label: '🇼🇸 +685',  name: 'Samoa' },
  { code: '+686',  label: '🇰🇮 +686',  name: 'Kiribati' },
  { code: '+81',   label: '🇯🇵 +81',   name: 'Japan' },
  { code: '+82',   label: '🇰🇷 +82',   name: 'South Korea' },
  { code: '+84',   label: '🇻🇳 +84',   name: 'Vietnam' },
  { code: '+850',  label: '🇰🇵 +850',  name: 'North Korea' },
  { code: '+852',  label: '🇭🇰 +852',  name: 'Hong Kong' },
  { code: '+853',  label: '🇲🇴 +853',  name: 'Macau' },
  { code: '+855',  label: '🇰🇭 +855',  name: 'Cambodia' },
  { code: '+856',  label: '🇱🇦 +856',  name: 'Laos' },
  { code: '+86',   label: '🇨🇳 +86',   name: 'China' },
  { code: '+880',  label: '🇧🇩 +880',  name: 'Bangladesh' },
  { code: '+886',  label: '🇹🇼 +886',  name: 'Taiwan' },
  { code: '+90',   label: '🇹🇷 +90',   name: 'Turkey' },
  { code: '+91',   label: '🇮🇳 +91',   name: 'India' },
  { code: '+92',   label: '🇵🇰 +92',   name: 'Pakistan' },
  { code: '+93',   label: '🇦🇫 +93',   name: 'Afghanistan' },
  { code: '+94',   label: '🇱🇰 +94',   name: 'Sri Lanka' },
  { code: '+95',   label: '🇲🇲 +95',   name: 'Myanmar' },
  { code: '+960',  label: '🇲🇻 +960',  name: 'Maldives' },
  { code: '+961',  label: '🇱🇧 +961',  name: 'Lebanon' },
  { code: '+962',  label: '🇯🇴 +962',  name: 'Jordan' },
  { code: '+963',  label: '🇸🇾 +963',  name: 'Syria' },
  { code: '+964',  label: '🇮🇶 +964',  name: 'Iraq' },
  { code: '+965',  label: '🇰🇼 +965',  name: 'Kuwait' },
  { code: '+966',  label: '🇸🇦 +966',  name: 'Saudi Arabia' },
  { code: '+967',  label: '🇾🇪 +967',  name: 'Yemen' },
  { code: '+968',  label: '🇴🇲 +968',  name: 'Oman' },
  { code: '+970',  label: '🇵🇸 +970',  name: 'Palestine' },
  { code: '+971',  label: '🇦🇪 +971',  name: 'UAE' },
  { code: '+972',  label: '🇮🇱 +972',  name: 'Israel' },
  { code: '+973',  label: '🇧🇭 +973',  name: 'Bahrain' },
  { code: '+974',  label: '🇶🇦 +974',  name: 'Qatar' },
  { code: '+975',  label: '🇧🇹 +975',  name: 'Bhutan' },
  { code: '+976',  label: '🇲🇳 +976',  name: 'Mongolia' },
  { code: '+977',  label: '🇳🇵 +977',  name: 'Nepal' },
  { code: '+992',  label: '🇹🇯 +992',  name: 'Tajikistan' },
  { code: '+993',  label: '🇹🇲 +993',  name: 'Turkmenistan' },
  { code: '+994',  label: '🇦🇿 +994',  name: 'Azerbaijan' },
  { code: '+995',  label: '🇬🇪 +995',  name: 'Georgia' },
  { code: '+996',  label: '🇰🇬 +996',  name: 'Kyrgyzstan' },
  { code: '+998',  label: '🇺🇿 +998',  name: 'Uzbekistan' },
  { code: '+211',  label: '🇸🇸 +211',  name: 'South Sudan' },
  { code: '+212',  label: '🇲🇦 +212',  name: 'Morocco' },
  { code: '+213',  label: '🇩🇿 +213',  name: 'Algeria' },
  { code: '+216',  label: '🇹🇳 +216',  name: 'Tunisia' },
  { code: '+218',  label: '🇱🇾 +218',  name: 'Libya' },
  { code: '+220',  label: '🇬🇲 +220',  name: 'Gambia' },
  { code: '+221',  label: '🇸🇳 +221',  name: 'Senegal' },
  { code: '+222',  label: '🇲🇷 +222',  name: 'Mauritania' },
  { code: '+223',  label: '🇲🇱 +223',  name: 'Mali' },
  { code: '+224',  label: '🇬🇳 +224',  name: 'Guinea' },
  { code: '+225',  label: '🇨🇮 +225',  name: 'Ivory Coast' },
  { code: '+226',  label: '🇧🇫 +226',  name: 'Burkina Faso' },
  { code: '+227',  label: '🇳🇪 +227',  name: 'Niger' },
  { code: '+228',  label: '🇹🇬 +228',  name: 'Togo' },
  { code: '+229',  label: '🇧🇯 +229',  name: 'Benin' },
  { code: '+230',  label: '🇲🇺 +230',  name: 'Mauritius' },
  { code: '+231',  label: '🇱🇷 +231',  name: 'Liberia' },
  { code: '+232',  label: '🇸🇱 +232',  name: 'Sierra Leone' },
  { code: '+233',  label: '🇬🇭 +233',  name: 'Ghana' },
  { code: '+234',  label: '🇳🇬 +234',  name: 'Nigeria' },
  { code: '+235',  label: '🇹🇩 +235',  name: 'Chad' },
  { code: '+236',  label: '🇨🇫 +236',  name: 'Central African Republic' },
  { code: '+237',  label: '🇨🇲 +237',  name: 'Cameroon' },
  { code: '+238',  label: '🇨🇻 +238',  name: 'Cape Verde' },
  { code: '+239',  label: '🇸🇹 +239',  name: 'Sao Tome & Principe' },
  { code: '+240',  label: '🇬🇶 +240',  name: 'Equatorial Guinea' },
  { code: '+241',  label: '🇬🇦 +241',  name: 'Gabon' },
  { code: '+242',  label: '🇨🇬 +242',  name: 'Congo' },
  { code: '+243',  label: '🇨🇩 +243',  name: 'DR Congo' },
  { code: '+244',  label: '🇦🇴 +244',  name: 'Angola' },
  { code: '+245',  label: '🇬🇼 +245',  name: 'Guinea-Bissau' },
  { code: '+246',  label: '🇮🇴 +246',  name: 'British Indian Ocean' },
  { code: '+248',  label: '🇸🇨 +248',  name: 'Seychelles' },
  { code: '+249',  label: '🇸🇩 +249',  name: 'Sudan' },
  { code: '+250',  label: '🇷🇼 +250',  name: 'Rwanda' },
  { code: '+251',  label: '🇪🇹 +251',  name: 'Ethiopia' },
  { code: '+252',  label: '🇸🇴 +252',  name: 'Somalia' },
  { code: '+253',  label: '🇩🇯 +253',  name: 'Djibouti' },
  { code: '+254',  label: '🇰🇪 +254',  name: 'Kenya' },
  { code: '+255',  label: '🇹🇿 +255',  name: 'Tanzania' },
  { code: '+256',  label: '🇺🇬 +256',  name: 'Uganda' },
  { code: '+257',  label: '🇧🇮 +257',  name: 'Burundi' },
  { code: '+258',  label: '🇲🇿 +258',  name: 'Mozambique' },
  { code: '+260',  label: '🇿🇲 +260',  name: 'Zambia' },
  { code: '+261',  label: '🇲🇬 +261',  name: 'Madagascar' },
  { code: '+262',  label: '🇷🇪 +262',  name: 'Reunion' },
  { code: '+263',  label: '🇿🇼 +263',  name: 'Zimbabwe' },
  { code: '+264',  label: '🇳🇦 +264',  name: 'Namibia' },
  { code: '+265',  label: '🇲🇼 +265',  name: 'Malawi' },
  { code: '+266',  label: '🇱🇸 +266',  name: 'Lesotho' },
  { code: '+267',  label: '🇧🇼 +267',  name: 'Botswana' },
  { code: '+268',  label: '🇸🇿 +268',  name: 'Eswatini' },
  { code: '+269',  label: '🇰🇲 +269',  name: 'Comoros' },
  { code: '+290',  label: '🇸🇭 +290',  name: 'Saint Helena' },
  { code: '+291',  label: '🇪🇷 +291',  name: 'Eritrea' },
  { code: '+297',  label: '🇦🇼 +297',  name: 'Aruba' },
  { code: '+298',  label: '🇫🇴 +298',  name: 'Faroe Islands' },
  { code: '+299',  label: '🇬🇱 +299',  name: 'Greenland' },
  { code: '+350',  label: '🇬🇮 +350',  name: 'Gibraltar' },
  { code: '+351',  label: '🇵🇹 +351',  name: 'Portugal' },
  { code: '+352',  label: '🇱🇺 +352',  name: 'Luxembourg' },
  { code: '+353',  label: '🇮🇪 +353',  name: 'Ireland' },
  { code: '+354',  label: '🇮🇸 +354',  name: 'Iceland' },
  { code: '+355',  label: '🇦🇱 +355',  name: 'Albania' },
  { code: '+356',  label: '🇲🇹 +356',  name: 'Malta' },
  { code: '+357',  label: '🇨🇾 +357',  name: 'Cyprus' },
  { code: '+358',  label: '🇫🇮 +358',  name: 'Finland' },
  { code: '+359',  label: '🇧🇬 +359',  name: 'Bulgaria' },
]


const CODES_SORTED = [...COUNTRY_CODES_FULL].sort((a, b) => b.code.length - a.code.length)

export function autoDetectCountryCode(
  value: string,
  set: (k: string, v: string) => void,
) {
  // Strip invisible Unicode characters (LTR/RTL marks, zero-width spaces, directional formatting)
  const v = value.replace(/[​-‏‪-‮⁠-⁩﻿]/g, '').trim()

  if (v.startsWith('+')) {
    for (const { code } of CODES_SORTED) {
      if (v.startsWith(code)) {
        set('phone_country_code', code)
        set('phone', v.slice(code.length).replace(/^\s+/, ''))
        return
      }
    }
  }

  if (v.startsWith('0') && v.length >= 9) {
    set('phone_country_code', '+60')
    set('phone', v.slice(1))
    return
  }

  if (/^\d{10,}$/.test(v)) {
    for (const { code } of CODES_SORTED) {
      const digits = code.slice(1)
      if (v.startsWith(digits) && v.length >= digits.length + 6) {
        set('phone_country_code', code)
        set('phone', v.slice(digits.length))
        return
      }
    }
  }

  set('phone', v)
}

// Display-format a customer's phone using libphonenumber-js (e.g. +60 12 977
// 5955). We prefer the canonical phone_e164 column when present and fall
// back to assembling country code + raw phone for very old rows.
// Parsing a number is slow and lists show the same ones again while scrolling.
const phoneShown = new Map<string, string>()
export function formatCustomerPhone(c: Pick<Customer, 'phone' | 'phone_country_code' | 'phone_e164'>): string {
  const key = `${c.phone_e164 ?? ''}|${c.phone ?? ''}|${c.phone_country_code ?? ''}`
  let hit = phoneShown.get(key)
  if (hit === undefined) {
    hit = formatCustomerPhoneRaw(c)
    if (phoneShown.size > 5000) phoneShown.clear()
    phoneShown.set(key, hit)
  }
  return hit
}
function formatCustomerPhoneRaw(c: Pick<Customer, 'phone' | 'phone_country_code' | 'phone_e164'>): string {
  let raw = c.phone_e164 ?? ''
  if (!raw && c.phone) {
    raw = c.phone.startsWith('+')
      ? c.phone
      : `${(c.phone_country_code ?? '+60').trim()}${c.phone.trim()}`
  }
  if (!raw) return '—'
  const parsed = _parsePhoneNumber(raw, 'MY' as _CC)
  return parsed?.formatInternational() ?? raw
}

export const uid = () => Math.random().toString(36).slice(2)

export const ADDRESS_LABELS = ['Primary Address', 'Secondary Address', 'Third Address']
// Shown in an address card before the address has a pin.
export const KL_FALLBACK = { lat: 3.139, lng: 101.6869 }

// ─── Dates (web: toLocaleDateString in the same shapes) ─────────────────────

/** "03 May 2026" (en-GB day 2-digit, month short, year). */
export function fmtDate(iso: string) {
  return format(new Date(iso), 'dd MMM yyyy')
}
/** "03/05/2026" (en-GB default). */
const dmyShown = new Map<string, string>()
export function fmtDMY(iso: string) {
  let hit = dmyShown.get(iso)
  if (hit === undefined) {
    hit = format(new Date(iso), 'dd/MM/yyyy')
    if (dmyShown.size > 5000) dmyShown.clear()
    dmyShown.set(iso, hit)
  }
  return hit
}
/** "May 3, 2026" (en-US month short, day numeric, year). */
export function fmtBookingDate(iso: string) {
  return format(new Date(iso), 'MMM d, yyyy')
}

export function fmtTime(time: string, fmt: '12h' | '24h' = '12h') {
  if (!time) return '—'
  const [h, m] = time.split(':').map(Number)
  if (fmt === '24h') {
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`
  }
  const period = h >= 12 ? 'PM' : 'AM'
  const hour = h % 12 || 12
  return `${hour}:${String(m).padStart(2, '0')} ${period}`
}

/** True while the membership's date window still covers today. Date-only
 *  comparison: `new Date('2026-09-19') >= new Date()` reads that expiry as UTC
 *  midnight, which is 8am in Malaysia, so a member "expired" mid-morning on
 *  their own last day. */
export function memberWindowOpen(c: { c_coins_expires?: string | null }): boolean {
  const exp = String(c.c_coins_expires ?? '').slice(0, 10)
  return !exp || exp >= todayISO()
}

export function todayISO() {
  return new Date().toISOString().slice(0, 10)
}

export function addDays(iso: string, days: number) {
  const d = new Date(iso)
  d.setDate(d.getDate() + days)
  return d.toISOString().slice(0, 10)
}

/**
 * Expiry for a membership STARTING on `start`, for a Valid Period of `days`.
 * The start day counts as day one; a period of 0 means lifetime — no expiry.
 */
export function expiryFromStart(start: string, days: number) {
  return days > 0 ? addDays(start, days - 1) : ''
}

// ─── components/ui Badge / Button ───────────────────────────────────────────

export type BadgeVariant = 'green' | 'blue' | 'yellow' | 'red' | 'gray' | 'orange' | 'rose'
const BADGE: Record<BadgeVariant, [string, string]> = {
  green: ['#dcfce7', '#166534'],
  blue: ['#dbeafe', '#1e40af'],
  yellow: ['#fef9c3', '#854d0e'],
  red: ['#fee2e2', '#991b1b'],
  gray: ['#f3f4f6', '#374151'],
  orange: ['#ffedd5', '#9a3412'],
  rose: ['#fff1f2', '#b91c1c'],
}
export function Badge({ children, variant = 'gray' }: { children: ReactNode; variant?: BadgeVariant }) {
  const [bg, fg] = BADGE[variant]
  return (
    <View style={{ backgroundColor: bg, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 2, alignSelf: 'flex-start' }}>
      <Text style={{ color: fg, fontSize: 12, fontWeight: '500' }} numberOfLines={1}>{children}</Text>
    </View>
  )
}

/** The web's <Button variant size>: primary blue / secondary grey. */
export function Btn({ variant = 'secondary', size = 'md', loading, disabled, onPress, children, style }: {
  variant?: 'primary' | 'secondary' | 'danger' | 'ghost'; size?: 'sm' | 'md' | 'lg'
  loading?: boolean; disabled?: boolean; onPress?: () => void; children: ReactNode; style?: StyleProp<ViewStyle>
}) {
  const bg = variant === 'primary' ? blue : variant === 'danger' ? '#fee2e2' : variant === 'ghost' ? 'transparent' : gray[100]
  const fg = variant === 'primary' ? '#fff' : variant === 'danger' ? '#b91c1c' : variant === 'ghost' ? gray[600] : gray[700]
  const pad = size === 'sm' ? { paddingHorizontal: 12, paddingVertical: 7 } : size === 'lg' ? { paddingHorizontal: 20, paddingVertical: 10 } : { paddingHorizontal: 16, paddingVertical: 9 }
  const fs = size === 'sm' ? 12 : 14
  const off = disabled || loading
  return (
    <Pressable onPress={onPress} disabled={off} accessibilityRole="button"
      style={({ pressed }) => [{ flexDirection: 'row', alignItems: 'center', gap: 8, borderRadius: 8, backgroundColor: bg, transform: [{ scale: pressed ? 0.98 : 1 }] }, pad, off && { opacity: 0.5 }, style]}>
      {loading && <ActivityIndicator size="small" color={variant === 'primary' ? '#fff' : blue} />}
      {typeof children === 'string'
        ? <Text style={{ color: fg, fontSize: fs, fontWeight: size === 'lg' ? '600' : '500' }}>{children}</Text>
        : children}
    </Pressable>
  )
}

/** components/PlanGate PlanBadge: the small indigo "Pro" pill. */
export function PlanBadge({ feature }: { feature: Feature }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, borderRadius: 999, backgroundColor: '#eef2ff', paddingHorizontal: 6, paddingVertical: 2 }}>
      <Lock size={10} color="#4f46e5" strokeWidth={2.5} />
      <Text style={{ fontSize: 10, fontWeight: '700', color: '#4f46e5' }}>{tierLabel(FEATURE_TIER[feature])}</Text>
    </View>
  )
}

// ─── Month calendar (form.tsx DateField's sheet) ────────────────────────────

const WEEKDAYS = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su']

export function CalendarSheet({ value, onChange, onClose }: { value: string; onChange: (v: string) => void; onClose: () => void }) {
  const selected = value ? new Date(`${value}T00:00:00`) : null
  const [month, setMonth] = useState(() => startOfMonth(selected ?? new Date()))
  const today = new Date()
  const days: Date[] = []
  const from = startOfWeek(startOfMonth(month), { weekStartsOn: 1 })
  const to = endOfWeek(endOfMonth(month), { weekStartsOn: 1 })
  for (let d = from; d <= to; d = dfAddDays(d, 1)) days.push(d)
  while (days.length < 42) days.push(dfAddDays(days[days.length - 1], 1))
  const pick = (d: Date) => { onChange(format(d, 'yyyy-MM-dd')); onClose() }
  return (
    <Modal transparent animationType="fade" visible onRequestClose={onClose}>
      <Pressable style={cs.dim} onPress={onClose}>
        <Pressable style={cs.sheet} onPress={() => {}}>
          <View style={[cs.row, { justifyContent: 'space-between', marginBottom: 8 }]}>
            <Pressable onPress={() => setMonth(m => addMonths(m, -1))} style={cs.nav} accessibilityLabel="Previous month"><ChevronLeft size={16} color={gray[500]} /></Pressable>
            <Text style={{ fontSize: 14, fontWeight: '600', color: gray[900] }}>{format(month, 'MMMM yyyy')}</Text>
            <Pressable onPress={() => setMonth(m => addMonths(m, 1))} style={cs.nav} accessibilityLabel="Next month"><ChevronRight size={16} color={gray[500]} /></Pressable>
          </View>
          <View style={cs.grid}>
            {WEEKDAYS.map(w => <Text key={w} style={cs.wd}>{w}</Text>)}
            {days.map(d => {
              const inMonth = isSameMonth(d, month)
              const isSel = !!selected && isSameDay(d, selected)
              const isToday = isSameDay(d, today)
              return (
                <Pressable key={d.toISOString()} onPress={() => pick(d)} style={cs.cell}>
                  <View style={[cs.day, isSel ? { backgroundColor: blue } : isToday ? { backgroundColor: '#eff6ff' } : null]}>
                    <Text style={{ fontSize: 14, fontWeight: isSel || isToday ? '600' : '400', color: isSel ? '#fff' : isToday ? blue : inMonth ? gray[800] : gray[300] }}>{format(d, 'd')}</Text>
                  </View>
                </Pressable>
              )
            })}
          </View>
          <View style={[cs.row, { justifyContent: 'space-between', marginTop: 8, paddingTop: 8, borderTopWidth: 1, borderTopColor: gray[100] }]}>
            <Pressable onPress={() => { onChange(''); onClose() }} hitSlop={8}><Text style={{ fontSize: 12, fontWeight: '500', color: gray[500] }}>Clear</Text></Pressable>
            <Pressable onPress={() => pick(today)} hitSlop={8}><Text style={{ fontSize: 12, fontWeight: '600', color: blue }}>Today</Text></Pressable>
          </View>
        </Pressable>
      </Pressable>
    </Modal>
  )
}

/** Inline date picker — shows "03 May 2026" text; a tap opens the calendar. */
export function InlineDatePicker({
  value, onChange, textColor = gray[700], iconColor = gray[300], placeholder = 'Pick date',
}: {
  value: string
  onChange: (v: string) => void
  textColor?: string
  iconColor?: string
  placeholder?: string
}) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <Pressable onPress={() => setOpen(true)} hitSlop={6} style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
        <Text style={{ fontSize: 12, fontWeight: '500', color: value ? textColor : gray[300] }}>
          {value ? fmtDate(value) : placeholder}
        </Text>
        <CalendarDays size={12} color={iconColor} strokeWidth={2} />
      </Pressable>
      {open && <CalendarSheet value={value} onChange={onChange} onClose={() => setOpen(false)} />}
    </>
  )
}

// ─── window.prompt() as a dialog ────────────────────────────────────────────

type PromptReq = { message: string; value: string; resolve: (v: string | null) => void }

/** `const [promptEl, prompt] = usePrompt()` — render promptEl; `await prompt(msg, '')`
 *  resolves to the text (OK) or null (Cancel), as window.prompt does. */
export function usePrompt(): [ReactNode, (message: string, initial?: string) => Promise<string | null>] {
  const [req, setReq] = useState<PromptReq | null>(null)
  const kb = useKeyboardHeight()
  const ask = (message: string, initial = '') => new Promise<string | null>(resolve => setReq({ message, value: initial, resolve }))
  const done = (v: string | null) => { req?.resolve(v); setReq(null) }
  const el = req ? (
    <Modal transparent animationType="fade" visible onRequestClose={() => done(null)}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1, paddingBottom: Platform.OS === 'android' ? kb : 0 }}>
        <View style={cs.dim}>
          <View style={[cs.sheet, { padding: 18, maxWidth: 380 }]}>
            <Text style={{ fontSize: 14, color: gray[800], lineHeight: 20 }}>{req.message}</Text>
            <TextInput autoFocus value={req.value} onChangeText={v => setReq(r => (r ? { ...r, value: v } : r))}
              placeholderTextColor={gray[400]}
              style={{ marginTop: 12, borderWidth: 1, borderColor: blue, borderRadius: 8, paddingHorizontal: 12, paddingVertical: 9, fontSize: 14, color: gray[900] }} />
            <View style={[cs.row, { justifyContent: 'flex-end', gap: 8, marginTop: 14 }]}>
              <Btn onPress={() => done(null)}>Cancel</Btn>
              <Btn variant="primary" onPress={() => done(req.value)}>OK</Btn>
            </View>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  ) : null
  return [el, ask]
}

// ─── Shared styles (web iCls etc.) ──────────────────────────────────────────

export const cs = StyleSheet.create({
  // iCls: w-full border border-gray-200 rounded-lg px-3 py-2 text-sm
  input: { borderWidth: 1, borderColor: gray[200], borderRadius: 8, paddingHorizontal: 12, paddingVertical: 9, fontSize: 14, color: gray[900], backgroundColor: '#fff' },
  focus: { borderColor: blue },
  label: { fontSize: 14, fontWeight: '500', color: gray[700], marginBottom: 6 },
  smallLabel: { fontSize: 12, color: gray[400], marginBottom: 4 },
  req: { color: '#ef4444' },
  err: { fontSize: 12, color: '#ef4444', marginTop: 4 },
  row: { flexDirection: 'row', alignItems: 'center' },
  dim: { flex: 1, backgroundColor: 'rgba(0,0,0,0.3)', alignItems: 'center', justifyContent: 'center', padding: 24 },
  sheet: { width: '100%', maxWidth: 340, backgroundColor: '#fff', borderRadius: 14, overflow: 'hidden', padding: 12 },
  nav: { width: 32, height: 32, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
  grid: { flexDirection: 'row', flexWrap: 'wrap' },
  wd: { width: `${100 / 7}%`, textAlign: 'center', fontSize: 11, fontWeight: '600', color: gray[400], paddingVertical: 4 },
  cell: { width: `${100 / 7}%`, alignItems: 'center', paddingVertical: 1 },
  day: { width: 36, height: 36, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
  // Lobby / guard notes row under the pin map
  lobbyRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12, paddingVertical: 4, borderTopWidth: 1, borderTopColor: gray[100], backgroundColor: '#fff' },
  lobbyLabel: { fontSize: 12, fontWeight: '500', color: gray[500], flexShrink: 0 },
  lobbyInput: { flex: 1, minWidth: 0, fontSize: 14, color: gray[700], paddingVertical: 6 },
})

/** A text input with the web's focus ring colour. */
export function Field({ style, ...props }: React.ComponentProps<typeof TextInput> & { style?: StyleProp<TextStyle> }) {
  const [focus, setFocus] = useState(false)
  return (
    <TextInput placeholderTextColor={gray[400]} {...props}
      onFocus={e => { setFocus(true); props.onFocus?.(e) }}
      onBlur={e => { setFocus(false); props.onBlur?.(e) }}
      style={[cs.input, focus && cs.focus, style]} />
  )
}
