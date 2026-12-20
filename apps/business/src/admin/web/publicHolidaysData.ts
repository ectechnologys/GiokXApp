// Ported verbatim from the website's lib/publicHolidaysData.ts.
// Static reference calendars for the Public Holidays importer in Settings. Kept
// inline (rather than hitting an external API) so the importer works offline and
// without per-tenant API keys. Cover-by-country, then optional state for Malaysia
// where peninsular vs East-coast holidays diverge most.
//
// Adding a year: append a new HolidayPack entry with the same (country, year, state)
// shape and the importer picks it up automatically — no UI changes needed.
//
// Movable dates — Chinese New Year, the Islamic holidays, Wesak/Vesak, Deepavali,
// the Thai Buddhist days — are calendar estimates until each government gazettes
// the year (Malaysia typically does so late in the preceding year). Mark them
// `provisional: true` when added ahead of that, and clear the flag once the
// official list is out. A date that decides whether a business takes bookings
// should not be a guess presented as a fact.

export type CountryCode = 'MY' | 'SG' | 'TH'

export interface CountryDef {
  code: CountryCode
  name: string
  /** State codes available; empty array = no state granularity (federal only). */
  states: Array<{ code: string; name: string }>
}

export const COUNTRIES: CountryDef[] = [
  {
    code: 'MY',
    name: 'Malaysia',
    states: [
      { code: 'FT',  name: 'Federal (national + Kuala Lumpur)' },
      { code: 'JHR', name: 'Johor' },
      { code: 'KDH', name: 'Kedah' },
      { code: 'KTN', name: 'Kelantan' },
      { code: 'MLK', name: 'Melaka' },
      { code: 'NSN', name: 'Negeri Sembilan' },
      { code: 'PHG', name: 'Pahang' },
      { code: 'PNG', name: 'Penang' },
      { code: 'PRK', name: 'Perak' },
      { code: 'PLS', name: 'Perlis' },
      { code: 'SBH', name: 'Sabah' },
      { code: 'SWK', name: 'Sarawak' },
      { code: 'SEL', name: 'Selangor' },
      { code: 'TRG', name: 'Terengganu' },
    ],
  },
  { code: 'SG', name: 'Singapore', states: [] },
  { code: 'TH', name: 'Thailand',  states: [] },
]

export interface HolidayEntry {
  date: string
  name: string
  /** The date follows a lunar or Islamic calendar and the government has not
   *  yet gazetted it for that year. Shown so a business checks it against the
   *  official list once published, instead of trusting a calendar estimate for
   *  a day that decides whether bookings are taken. Fixed-date holidays never
   *  carry this. */
  provisional?: boolean
}
export interface HolidayPack { country: CountryCode; year: number; state?: string; holidays: HolidayEntry[] }

// All federal holidays unless tagged with `state`. The importer concatenates the
// federal list with the chosen state's extras (if any).
export const HOLIDAY_DATA: HolidayPack[] = [
  // ── Malaysia federal 2025 ───────────────────────────────────────────────────
  { country: 'MY', year: 2025, holidays: [
    { date: '2025-01-01', name: "New Year's Day" },
    { date: '2025-01-29', name: 'Chinese New Year' },
    { date: '2025-01-30', name: 'Chinese New Year Holiday' },
    { date: '2025-03-18', name: 'Nuzul Al-Quran' },
    { date: '2025-03-31', name: 'Hari Raya Aidilfitri' },
    { date: '2025-04-01', name: 'Hari Raya Aidilfitri Holiday' },
    { date: '2025-05-01', name: 'Labour Day' },
    { date: '2025-05-12', name: 'Wesak Day' },
    { date: '2025-06-02', name: "Agong's Birthday" },
    { date: '2025-06-07', name: 'Hari Raya Haji' },
    { date: '2025-06-27', name: 'Awal Muharram' },
    { date: '2025-08-31', name: 'National Day (Merdeka)' },
    { date: '2025-09-05', name: "Prophet Muhammad's Birthday" },
    { date: '2025-09-16', name: 'Malaysia Day' },
    { date: '2025-10-20', name: 'Deepavali' },
    { date: '2025-12-25', name: 'Christmas Day' },
  ]},
  // ── Malaysia federal 2026 ───────────────────────────────────────────────────
  { country: 'MY', year: 2026, holidays: [
    { date: '2026-01-01', name: "New Year's Day" },
    { date: '2026-02-17', name: 'Chinese New Year' },
    { date: '2026-02-18', name: 'Chinese New Year Holiday' },
    { date: '2026-03-07', name: 'Nuzul Al-Quran' },
    { date: '2026-03-21', name: 'Hari Raya Aidilfitri' },
    { date: '2026-03-22', name: 'Hari Raya Aidilfitri Holiday' },
    { date: '2026-05-01', name: 'Labour Day' },
    { date: '2026-05-03', name: 'Wesak Day' },
    { date: '2026-05-28', name: 'Hari Raya Haji' },
    { date: '2026-06-01', name: "Agong's Birthday" },
    { date: '2026-06-17', name: 'Awal Muharram' },
    { date: '2026-08-26', name: "Prophet Muhammad's Birthday" },
    { date: '2026-08-31', name: 'National Day (Merdeka)' },
    { date: '2026-09-16', name: 'Malaysia Day' },
    { date: '2026-11-08', name: 'Deepavali' },
    { date: '2026-12-25', name: 'Christmas Day' },
  ]},
  // ── Malaysia state-specific (2025) ──────────────────────────────────────────
  { country: 'MY', year: 2025, state: 'FT',  holidays: [{ date: '2025-02-01', name: 'Federal Territory Day' }] },
  { country: 'MY', year: 2025, state: 'JHR', holidays: [{ date: '2025-03-22', name: "Sultan of Johor's Birthday" }] },
  { country: 'MY', year: 2025, state: 'PNG', holidays: [{ date: '2025-07-11', name: 'Penang Governor’s Birthday' }] },
  { country: 'MY', year: 2025, state: 'SEL', holidays: [{ date: '2025-12-11', name: 'Sultan of Selangor’s Birthday' }] },
  { country: 'MY', year: 2025, state: 'SBH', holidays: [{ date: '2025-05-30', name: 'Kaamatan / Harvest Festival Day 1' }, { date: '2025-05-31', name: 'Kaamatan Day 2' }] },
  { country: 'MY', year: 2025, state: 'SWK', holidays: [{ date: '2025-06-01', name: 'Gawai Dayak' }, { date: '2025-06-02', name: 'Gawai Dayak Day 2' }, { date: '2025-07-22', name: 'Sarawak Day' }] },
  // ── Malaysia state-specific (2026) ──────────────────────────────────────────
  { country: 'MY', year: 2026, state: 'FT',  holidays: [{ date: '2026-02-01', name: 'Federal Territory Day' }] },
  { country: 'MY', year: 2026, state: 'JHR', holidays: [{ date: '2026-03-23', name: "Sultan of Johor's Birthday" }] },
  { country: 'MY', year: 2026, state: 'PNG', holidays: [{ date: '2026-07-11', name: 'Penang Governor’s Birthday' }] },
  { country: 'MY', year: 2026, state: 'SEL', holidays: [{ date: '2026-12-11', name: 'Sultan of Selangor’s Birthday' }] },
  { country: 'MY', year: 2026, state: 'SBH', holidays: [{ date: '2026-05-30', name: 'Kaamatan Day 1' }, { date: '2026-05-31', name: 'Kaamatan Day 2' }] },
  { country: 'MY', year: 2026, state: 'SWK', holidays: [{ date: '2026-06-01', name: 'Gawai Dayak' }, { date: '2026-06-02', name: 'Gawai Dayak Day 2' }, { date: '2026-07-22', name: 'Sarawak Day' }] },

  // ── Singapore 2025 ──────────────────────────────────────────────────────────
  { country: 'SG', year: 2025, holidays: [
    { date: '2025-01-01', name: "New Year's Day" },
    { date: '2025-01-29', name: 'Chinese New Year' },
    { date: '2025-01-30', name: 'Chinese New Year Day 2' },
    { date: '2025-03-31', name: 'Hari Raya Puasa' },
    { date: '2025-04-18', name: 'Good Friday' },
    { date: '2025-05-01', name: 'Labour Day' },
    { date: '2025-05-12', name: 'Vesak Day' },
    { date: '2025-06-07', name: 'Hari Raya Haji' },
    { date: '2025-08-09', name: 'National Day' },
    { date: '2025-10-20', name: 'Deepavali' },
    { date: '2025-12-25', name: 'Christmas Day' },
  ]},
  // ── Singapore 2026 ──────────────────────────────────────────────────────────
  { country: 'SG', year: 2026, holidays: [
    { date: '2026-01-01', name: "New Year's Day" },
    { date: '2026-02-17', name: 'Chinese New Year' },
    { date: '2026-02-18', name: 'Chinese New Year Day 2' },
    { date: '2026-03-21', name: 'Hari Raya Puasa' },
    { date: '2026-04-03', name: 'Good Friday' },
    { date: '2026-05-01', name: 'Labour Day' },
    { date: '2026-05-03', name: 'Vesak Day' },
    { date: '2026-05-28', name: 'Hari Raya Haji' },
    { date: '2026-08-09', name: 'National Day' },
    { date: '2026-11-08', name: 'Deepavali' },
    { date: '2026-12-25', name: 'Christmas Day' },
  ]},

  // ── Thailand 2025 ───────────────────────────────────────────────────────────
  { country: 'TH', year: 2025, holidays: [
    { date: '2025-01-01', name: "New Year's Day" },
    { date: '2025-02-12', name: 'Makha Bucha Day' },
    { date: '2025-04-06', name: 'Chakri Day' },
    { date: '2025-04-13', name: 'Songkran Festival Day 1' },
    { date: '2025-04-14', name: 'Songkran Festival Day 2' },
    { date: '2025-04-15', name: 'Songkran Festival Day 3' },
    { date: '2025-05-01', name: 'Labour Day' },
    { date: '2025-05-05', name: 'Coronation Day' },
    { date: '2025-05-12', name: 'Visakha Bucha Day' },
    { date: '2025-06-03', name: "Queen Suthida's Birthday" },
    { date: '2025-07-10', name: 'Asahna Bucha Day' },
    { date: '2025-07-28', name: "King Vajiralongkorn's Birthday" },
    { date: '2025-08-12', name: "The Queen Mother's Birthday" },
    { date: '2025-10-13', name: 'Passing of King Bhumibol' },
    { date: '2025-10-23', name: 'Chulalongkorn Day' },
    { date: '2025-12-05', name: "King Bhumibol's Birthday" },
    { date: '2025-12-10', name: 'Constitution Day' },
    { date: '2025-12-31', name: "New Year's Eve" },
  ]},
  // ── Thailand 2026 ───────────────────────────────────────────────────────────
  { country: 'TH', year: 2026, holidays: [
    { date: '2026-01-01', name: "New Year's Day" },
    { date: '2026-03-03', name: 'Makha Bucha Day' },
    { date: '2026-04-06', name: 'Chakri Day' },
    { date: '2026-04-13', name: 'Songkran Festival Day 1' },
    { date: '2026-04-14', name: 'Songkran Festival Day 2' },
    { date: '2026-04-15', name: 'Songkran Festival Day 3' },
    { date: '2026-05-01', name: 'Labour Day' },
    { date: '2026-05-05', name: 'Coronation Day' },
    { date: '2026-05-31', name: 'Visakha Bucha Day' },
    { date: '2026-06-03', name: "Queen Suthida's Birthday" },
    { date: '2026-07-28', name: "King Vajiralongkorn's Birthday" },
    { date: '2026-07-29', name: 'Asahna Bucha Day' },
    { date: '2026-08-12', name: "The Queen Mother's Birthday" },
    { date: '2026-10-13', name: 'Passing of King Bhumibol' },
    { date: '2026-10-23', name: 'Chulalongkorn Day' },
    { date: '2026-12-05', name: "King Bhumibol's Birthday" },
    { date: '2026-12-10', name: 'Constitution Day' },
    { date: '2026-12-31', name: "New Year's Eve" },
  ]},

  // ── Malaysia federal 2027 — movable dates provisional until gazetted ────────
  { country: 'MY', year: 2027, holidays: [
    { date: '2027-01-01', name: "New Year's Day" },
    { date: '2027-02-06', name: 'Chinese New Year', provisional: true },
    { date: '2027-02-07', name: 'Chinese New Year Holiday', provisional: true },
    { date: '2027-02-24', name: 'Nuzul Al-Quran', provisional: true },
    { date: '2027-03-10', name: 'Hari Raya Aidilfitri', provisional: true },
    { date: '2027-03-11', name: 'Hari Raya Aidilfitri Holiday', provisional: true },
    { date: '2027-05-01', name: 'Labour Day' },
    { date: '2027-05-17', name: 'Hari Raya Haji', provisional: true },
    { date: '2027-05-20', name: 'Wesak Day', provisional: true },
    { date: '2027-06-06', name: 'Awal Muharram', provisional: true },
    { date: '2027-06-07', name: "Agong's Birthday" },
    { date: '2027-08-15', name: "Prophet Muhammad's Birthday", provisional: true },
    { date: '2027-08-31', name: 'National Day (Merdeka)' },
    { date: '2027-09-16', name: 'Malaysia Day' },
    { date: '2027-10-29', name: 'Deepavali', provisional: true },
    { date: '2027-12-25', name: 'Christmas Day' },
  ]},
  // ── Malaysia state-specific (2027) ──────────────────────────────────────────
  { country: 'MY', year: 2027, state: 'FT',  holidays: [{ date: '2027-02-01', name: 'Federal Territory Day' }] },
  { country: 'MY', year: 2027, state: 'JHR', holidays: [{ date: '2027-03-23', name: "Sultan of Johor's Birthday" }] },
  { country: 'MY', year: 2027, state: 'PNG', holidays: [{ date: '2027-07-10', name: 'Penang Governor’s Birthday' }] },
  { country: 'MY', year: 2027, state: 'SEL', holidays: [{ date: '2027-12-11', name: 'Sultan of Selangor’s Birthday' }] },
  { country: 'MY', year: 2027, state: 'SBH', holidays: [{ date: '2027-05-30', name: 'Kaamatan Day 1' }, { date: '2027-05-31', name: 'Kaamatan Day 2' }] },
  { country: 'MY', year: 2027, state: 'SWK', holidays: [{ date: '2027-06-01', name: 'Gawai Dayak' }, { date: '2027-06-02', name: 'Gawai Dayak Day 2' }, { date: '2027-07-22', name: 'Sarawak Day' }] },

  // ── Singapore 2027 — movable dates provisional until gazetted ───────────────
  { country: 'SG', year: 2027, holidays: [
    { date: '2027-01-01', name: "New Year's Day" },
    { date: '2027-02-06', name: 'Chinese New Year', provisional: true },
    { date: '2027-02-07', name: 'Chinese New Year Day 2', provisional: true },
    { date: '2027-03-10', name: 'Hari Raya Puasa', provisional: true },
    { date: '2027-03-26', name: 'Good Friday' },
    { date: '2027-05-01', name: 'Labour Day' },
    { date: '2027-05-17', name: 'Hari Raya Haji', provisional: true },
    { date: '2027-05-20', name: 'Vesak Day', provisional: true },
    { date: '2027-08-09', name: 'National Day' },
    { date: '2027-10-29', name: 'Deepavali', provisional: true },
    { date: '2027-12-25', name: 'Christmas Day' },
  ]},

  // ── Thailand 2027 — Buddhist calendar dates provisional until gazetted ──────
  { country: 'TH', year: 2027, holidays: [
    { date: '2027-01-01', name: "New Year's Day" },
    { date: '2027-02-21', name: 'Makha Bucha Day', provisional: true },
    { date: '2027-04-06', name: 'Chakri Day' },
    { date: '2027-04-13', name: 'Songkran Festival Day 1' },
    { date: '2027-04-14', name: 'Songkran Festival Day 2' },
    { date: '2027-04-15', name: 'Songkran Festival Day 3' },
    { date: '2027-05-01', name: 'Labour Day' },
    { date: '2027-05-05', name: 'Coronation Day' },
    { date: '2027-05-20', name: 'Visakha Bucha Day', provisional: true },
    { date: '2027-06-03', name: "Queen Suthida's Birthday" },
    { date: '2027-07-18', name: 'Asahna Bucha Day', provisional: true },
    { date: '2027-07-28', name: "King Vajiralongkorn's Birthday" },
    { date: '2027-08-12', name: "The Queen Mother's Birthday" },
    { date: '2027-10-13', name: 'Passing of King Bhumibol' },
    { date: '2027-10-23', name: 'Chulalongkorn Day' },
    { date: '2027-12-05', name: "King Bhumibol's Birthday" },
    { date: '2027-12-10', name: 'Constitution Day' },
    { date: '2027-12-31', name: "New Year's Eve" },
  ]},
]

/** Pack lookup helper. Federal entries are ALWAYS included; state-specific ones
 *  are appended when a state is selected. Sorts by date for the preview list. */
export function getHolidaysFor(country: CountryCode, year: number, state?: string): HolidayEntry[] {
  const federal = HOLIDAY_DATA.find(p => p.country === country && p.year === year && !p.state)?.holidays ?? []
  const stateExtras = state
    ? (HOLIDAY_DATA.find(p => p.country === country && p.year === year && p.state === state)?.holidays ?? [])
    : []
  return [...federal, ...stateExtras].sort((a, b) => a.date.localeCompare(b.date))
}
