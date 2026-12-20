// Coverage-zone logic shared by the admin editor, the public landing-page map
// ("check your area" widget) and the booking flow's coverage gate.
//
// Zones are stored in ONE app_settings row (id='coverage_map') — publicly
// readable via the app_settings anon whitelist — as:
//   { zones: CoverageZone[], show_on_site: boolean, enforce_booking?: boolean }
//
// Pure math lives here (no Google Maps dependency) so a server-side check can
// reuse it later.

import { useQuery } from '@tanstack/react-query'
import { supabase } from '../supabase'

export interface LatLng { lat: number; lng: number }

export interface CoverageZone {
  id: string
  name: string
  color: string
  stage: 'active' | 'coming_soon'
  path: LatLng[]
  /** Services offered in this zone. null / undefined / empty = ALL services. */
  service_ids?: string[] | null
}

/** Does this zone offer the given service? (no list = every service) */
export function zoneAllowsService(zone: CoverageZone, serviceId: string): boolean {
  const ids = zone.service_ids
  if (!ids || ids.length === 0) return true
  return ids.includes(serviceId)
}

export interface CoverageMapConfig {
  zones: CoverageZone[]
  show_on_site: boolean
  /** When true, the booking flow blocks addresses outside every ACTIVE zone. */
  enforce_booking?: boolean
}

/** Ray-casting point-in-polygon. Treats the path as closed (last→first). */
export function pointInPolygon(pt: LatLng, path: LatLng[]): boolean {
  if (!path || path.length < 3) return false
  let inside = false
  for (let i = 0, j = path.length - 1; i < path.length; j = i++) {
    const xi = path[i].lng, yi = path[i].lat
    const xj = path[j].lng, yj = path[j].lat
    const intersects = ((yi > pt.lat) !== (yj > pt.lat)) &&
      (pt.lng < ((xj - xi) * (pt.lat - yi)) / (yj - yi) + xi)
    if (intersects) inside = !inside
  }
  return inside
}

export type CoverageResult =
  | { status: 'covered'; zone: CoverageZone }
  | { status: 'coming_soon'; zone: CoverageZone }
  | { status: 'outside' }

/** Active zones win over Coming-Soon when they overlap. */
export function checkCoverage(pt: LatLng, zones: CoverageZone[]): CoverageResult {
  const active = zones.filter(z => z.stage === 'active')
  for (const z of active) if (pointInPolygon(pt, z.path)) return { status: 'covered', zone: z }
  const soon = zones.filter(z => z.stage === 'coming_soon')
  for (const z of soon) if (pointInPolygon(pt, z.path)) return { status: 'coming_soon', zone: z }
  return { status: 'outside' }
}

// ── KML import (Google My Maps → zones) ──────────────────────────────────────
// My Maps: ⋮ menu → "Export to KML/KMZ" → untick KMZ → download .kml.
// Parses every <Placemark> polygon: name, best-effort colour from the KML
// styles (KML colours are aabbggrr — reversed byte order), and the outer ring.
// MultiGeometry placemarks yield one zone per polygon ("Name 1", "Name 2"…).

export interface ParsedKmlZone { name: string; color: string | null; path: LatLng[] }

export function parseKmlZones(kmlText: string): ParsedKmlZone[] {
  const doc = new DOMParser().parseFromString(kmlText, 'text/xml')
  if (doc.querySelector('parsererror')) throw new Error('This file is not valid KML')

  // KML colour aabbggrr → #rrggbb
  const kmlColor = (c: string | null | undefined): string | null => {
    const s = (c ?? '').trim()
    if (s.length !== 8) return null
    return `#${s.slice(6, 8)}${s.slice(4, 6)}${s.slice(2, 4)}`.toLowerCase()
  }
  // Style id → colour, then StyleMap id → its 'normal' style's colour.
  const styleColor: Record<string, string> = {}
  doc.querySelectorAll('Style[id]').forEach(s => {
    const c = kmlColor(s.querySelector('PolyStyle color')?.textContent ?? s.querySelector('LineStyle color')?.textContent)
    if (c) styleColor[`#${s.getAttribute('id')}`] = c
  })
  doc.querySelectorAll('StyleMap[id]').forEach(sm => {
    const pairs = Array.from(sm.querySelectorAll('Pair'))
    const normal = pairs.find(p => p.querySelector('key')?.textContent?.trim() === 'normal') ?? pairs[0]
    const url = normal?.querySelector('styleUrl')?.textContent?.trim()
    if (url && styleColor[url]) styleColor[`#${sm.getAttribute('id')}`] = styleColor[url]
  })

  const out: ParsedKmlZone[] = []
  doc.querySelectorAll('Placemark').forEach(pm => {
    const name = pm.querySelector('name')?.textContent?.trim() || 'Imported zone'
    const styleUrl = pm.querySelector('styleUrl')?.textContent?.trim()
    const inline = kmlColor(pm.querySelector('Style PolyStyle color')?.textContent
      ?? pm.querySelector('Style LineStyle color')?.textContent)
    const color = inline ?? (styleUrl ? styleColor[styleUrl] ?? null : null)

    const polys = Array.from(pm.querySelectorAll('Polygon'))
    polys.forEach((poly, idx) => {
      const coordsText = (poly.querySelector('outerBoundaryIs coordinates')
        ?? poly.querySelector('coordinates'))?.textContent ?? ''
      let path: LatLng[] = coordsText.trim().split(/\s+/).map(triplet => {
        const [lng, lat] = triplet.split(',').map(Number)
        return { lat, lng }
      }).filter(p => isFinite(p.lat) && isFinite(p.lng))
      // KML rings repeat the first point at the end — drop the duplicate.
      if (path.length >= 2) {
        const f = path[0], l = path[path.length - 1]
        if (Math.abs(f.lat - l.lat) < 1e-9 && Math.abs(f.lng - l.lng) < 1e-9) path = path.slice(0, -1)
      }
      // Very dense rings (traced roads) balloon the settings row — downsample
      // to ~200 vertices, which is visually identical at city scale.
      if (path.length > 400) {
        const step = Math.ceil(path.length / 200)
        path = path.filter((_, i) => i % step === 0)
      }
      if (path.length >= 3) {
        out.push({ name: polys.length > 1 ? `${name} ${idx + 1}` : name, color, path })
      }
    })
  })
  return out
}

/** Publicly-readable coverage config (anon RLS whitelist covers the key).
 *  Shares the query-cache key with the landing-page map so the two never
 *  fetch twice on the same page. */
export function coverageConfigQuery(tenantId: string | null | undefined) {
  return {
    queryKey: ['public-coverage', tenantId],
    queryFn: async (): Promise<CoverageMapConfig | null> => {
      const { data } = await supabase.from('app_settings')
        .select('value').eq('tenant_id', tenantId!).eq('id', 'coverage_map').maybeSingle()
      const raw: any = data?.value
      return (raw?.value ?? raw ?? null) as CoverageMapConfig | null
    },
    staleTime: 60_000,
  }
}
export function useCoverageConfig(tenantId: string | null | undefined) {
  return useQuery({ ...coverageConfigQuery(tenantId), enabled: !!tenantId })
}

// ── One verdict for any address form ─────────────────────────────────────────
// Same rules as the booking flow's gate (and _shared/coverage.ts on the
// server): ACTIVE zones win over Coming-Soon; when zones restrict their
// services, the address passes if ANY containing zone offers every service
// asked about. null = nothing to judge (no zones drawn, or no pin yet).

export type CoverageVerdict =
  | { kind: 'covered'; zoneName: string }
  | { kind: 'coming_soon'; zoneName: string }
  | { kind: 'outside' }
  | { kind: 'service'; zoneName: string; blockedIds: string[] }

export function judgeCoverage(
  cfg: CoverageMapConfig | null | undefined,
  pt: LatLng | null | undefined,
  serviceIds: Array<string | null | undefined> = [],
): CoverageVerdict | null {
  const zones = (cfg?.zones ?? []).filter(z => (z.path?.length ?? 0) >= 3)
  if (!zones.length || !pt || !isFinite(pt.lat) || !isFinite(pt.lng)) return null
  const wanted = serviceIds.filter((s): s is string => typeof s === 'string' && s.length > 0)
  const containing = zones.filter(z => z.stage === 'active' && pointInPolygon(pt, z.path))
  if (containing.length > 0) {
    const offersAll = (z: CoverageZone) => !(z.service_ids?.length) || wanted.every(s => z.service_ids!.includes(s))
    const ok = containing.find(offersAll)
    if (!wanted.length || ok) return { kind: 'covered', zoneName: (ok ?? containing[0]).name }
    const z0 = containing[0]
    const blocked = wanted.filter(s => !z0.service_ids!.includes(s))
    return { kind: 'service', zoneName: z0.name, blockedIds: blocked.length ? blocked : wanted }
  }
  const soon = zones.find(z => z.stage === 'coming_soon' && pointInPolygon(pt, z.path))
  if (soon) return { kind: 'coming_soon', zoneName: soon.name }
  return { kind: 'outside' }
}

/** The pin of a saved-address-like object, or null when it has none. */
export function pinOf(a: { lat?: number | string | null; lng?: number | string | null } | null | undefined): LatLng | null {
  const lat = Number(a?.lat), lng = Number(a?.lng)
  if (a?.lat == null || a?.lng == null || !isFinite(lat) || !isFinite(lng) || (lat === 0 && lng === 0)) return null
  return { lat, lng }
}

/** "lat,lng" at 6 decimals — how address lists compare pins. */
export const pinKey = (p: LatLng) => `${p.lat.toFixed(6)},${p.lng.toFixed(6)}`

// ── Coverage from a chat message ─────────────────────────────────────────────
// The office's "Check coverage" on a WhatsApp / website message, and the
// badge on a shared location pin (components/chat/CoverageCheck.tsx).

/** The pin in a shared-location message. whatsapp-webhook writes a location
 *  as "📍 name / address / https://maps.google.com/?q=lat,lng". */
export function pinInText(text: string | null | undefined): LatLng | null {
  const m = /maps\.google\.com\/\?q=(-?\d{1,2}(?:\.\d+)?),\s*(-?\d{1,3}(?:\.\d+)?)/.exec(text ?? '')
  if (!m) return null
  return pinOf({ lat: m[1], lng: m[2] })
}

// Everyday words in an enquiry that are never the place: greetings,
// questions, the job, times, money, "in" / "di" / "kat". A message is read
// as runs of the OTHER words — "may i know if i wanted to hire service for
// 1 maid 2 hours for normal cleaning herz kepong, when is the available
// slot?" leaves "herz kepong".
const PLACE_CHATTER = new Set(`
  hi hii hiii hello helo hey hai dear morning afternoon evening night good boss sis bro sir madam miss mr mrs ms
  i im i'm i'd i'll me my mine we we're we'd our us you you're your u ur he she they their it it's its
  is are am was were be been being there here this that these those what which who whom whose when where why how
  a an the and or but so also just only still too very really already again then than if as
  in at on near nearby around beside opposite from to of for by with within inside into about between
  located locate location address area areas place stay staying stayed live living lives reside residing
  available availability avail any some can could do does did doing done will would shall should may might must
  got get have has had having need needs needed want wants wanted wanna like would'd looking look find finding
  know knowing ask asking asked enquire enquiry inquire inquiry check checking tell let see wonder wondering
  hire hiring book booking booked request require required arrange arranged schedule scheduled
  service services servis cleaning clean cleaned cleaner cleaners maid maids helper helpers worker workers
  part-time parttime fulltime full-time normal regular general basic deep detail details spring
  moving move out move-out moving-out move-in moving-in in-out renovation reno post after before
  cover covered covering coverage serve serving reach go going come coming came send sent datang sampai pergi
  how much price prices pricing rate rates quote quotation cost costs charge charges fee fees budget rm per
  room rooms bedroom bedrooms bathroom bathrooms toilet toilets kitchen floor floors storey sqft sq ft size
  hour hours hr hrs hrs. minute minutes min mins time times slot slots date dates day days week weeks month months year
  today tonight tomorrow tmr tmrw now later soon next last this weekend weekday weekdays daily weekly monthly once twice every
  monday tuesday wednesday thursday friday saturday sunday mon tue tues wed thu thur thurs fri sat sun
  jan feb mar apr jun jul aug sep sept oct nov dec january february april june july august september october november december
  am pm morning noon
  person persons people pax team teams job jobs work works free open
  referred refer referral friend friends family colleague
  please pls plz kindly thanks thank thx tq ty tqvm ok okay okey k yes yeah ya yup sure no not nope sorry
  la lah leh lor ah ar meh ka ke kah ye ya
  ada boleh tak x nak mau mahu saya kami kita awak anda dia rumah di kat dekat sini sana tu ni ini itu
  kawasan lokasi alamat tinggal duduk hari esok lusa pagi petang malam untuk dengan yang dan atau tolong terima kasih
  tanya nak tanya berapa harga bila mana kosong cuci bersih pembersihan orang jam minggu bulan sekali
`.trim().split(/\s+/))
// The kind of home: dropped when it leads ("my apartment is at…") but kept
// as the end of a name ("Vista Apartment", "Pavilion Residences").
const PLACE_KIND = new Set(`
  apartment apartments apt condo condos condominium house home unit units flat flats residence residences residency
  residensi rumah landed terrace townhouse office shop shoplot villa bungalow block blok tower
`.trim().split(/\s+/))
// Words that mark the next words as the place ("at", "di", "@").
const PLACE_CUE = new Set('at in near @ di kat dekat located address alamat lokasi kawasan area around'.split(' '))
// How strongly a word says "place": a building (residence, mall) beats a
// street or estate (jalan, taman), which beats a town (Kepong, Kota
// Damansara) — the most exact one found is what the map should land on.
const BUILDING_WORD = /^(mall|plaza|tower|towers|suites|suite|court|heights|hotel|hospital|school|sekolah|college|university|centre|center|square|sentral|point|park|parkcity|avenue|vista|regency|mansion|mansions|loft|lofts|soho|sovo|sofo|apartment|apartments|condo|condos|condominium|residence|residences|residency|residensi|pangsapuri|flat|flats|villa|villas|bungalow|townhouse|block|blok)$/i
const STREET_WORD = /^(jalan|jln|lorong|lrg|persiaran|lebuh|lebuhraya|taman|tmn|bandar|bdr|kampung|kampong|kg|seksyen|section|presint|precinct|ss\d+[a-z]?|usj\d*|pju\d*|psj\d*)$/i
const AREA_WORD = /^(kota|desa|bukit|bkt|sri|seri|subang|puchong|cheras|kepong|ampang|klang|petaling|damansara|cyberjaya|putrajaya|kajang|setapak|shah|alam|gombak|rawang|sentul|bangsar|kiara|mont|kl|pj|selangor|johor|penang|jaya|semenyih|bangi|serdang|sungai|sg|seremban|nilai|sunway|setia|wangsa|maju|ttdi|tropicana|ara|mutiara|kuchai|sri|segambut|batu|caves|selayang|keramat|melawati|pudu|bukit|bintang|jalil|kinrara|balakong|sepang|dengkil|klia|ipoh|melaka|kuantan|klcc|midvalley|mid|valley|brickfields|titiwangsa|kampar|cyber|bandar|utama)$/i
const placeRank = (w: string) => {
  const n = norm(w)
  return BUILDING_WORD.test(n) || PLACE_KIND.has(n) ? 4 : STREET_WORD.test(n) ? 3 : AREA_WORD.test(n) ? 2 : 0
}

const norm = (w: string) => w.toLowerCase().replace(/[\u2018\u2019]/g, "'").replace(/^[^\p{L}\p{N}@]+|[^\p{L}\p{N}]+$/gu, '')
const chatterWord = (w: string) => PLACE_CHATTER.has(norm(w))
// "RM200", "2pm", "3hrs", "1", a phone number, a unit number ("B2-11-06",
// "12-3", "A-3A-1"): never a place on their own.
const numberish = (w: string) => {
  const n = norm(w)
  if (/^(ss|usj|pju|psj)\d/i.test(n)) return false   // SS2/24, USJ 11/3: a street
  return /^(rm)?[\d.,:/-]+(am|pm|h|hr|hrs|k|m|sqft|pax|x)?$/i.test(n)
    || /^(no\.?|lot|unit)?[a-z]{0,2}-?\d+[a-z]?([-/.][a-z]?\d+[a-z]?)+$/i.test(n)
    || /^[a-z]{1,2}\d+$/i.test(n) && !STREET_WORD.test(n)
    || /^\d+[a-z]$/i.test(n)   // a house number: 11A
}
const tidy = (s: string) => s.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N})]+$/gu, '').replace(/\s+/g, ' ').trim()
const placeLike = (s: string) => /\p{L}/u.test(s) && s.length >= (/\p{Script=Han}/u.test(s) ? 2 : 3)

type PlaceRun = { text: string; score: number; rank: number; signal: boolean; address?: boolean }

/** The place words of one sentence: its runs of non-chatter words, each
 *  scored — after "at"/"di", on an "Address :" line, holding a building /
 *  street / town word, longer. */
function placeRuns(sentence: string, addressLine: boolean): PlaceRun[] {
  // Brackets and a spaced dash split names: "Bayberry residence(IOI
  // damansara mall)" is two places, as is "ioi mall - bayberry residence".
  const words = sentence.replace(/[()（）[\]{}]|\s[-–—|]\s/g, ' , ').split(/\s+/).filter(Boolean)
  // lead: the house / unit number just before ("11A, Jalan…"); adj: nothing
  // but a comma between this run and the one before — parts of one address.
  const runs: { words: string[]; cue: boolean; lead: string; adj: boolean }[] = []
  let cur: string[] = [], cue = false, lastCue = false, pendingNo = '', adj = false, sinceRun = false
  // A street name keeps its numbers: "Jalan USJ 12/3d", "Usj 12", "SS2/24".
  const streety = (ws: string[]) => ws.some(w => STREET_WORD.test(norm(w)))
  const close = () => {
    const lead: string[] = []
    while (cur.length && (PLACE_KIND.has(norm(cur[0])) || numberish(cur[0]))) lead.push(cur.shift()!)
    if (!streety(cur)) while (cur.length && numberish(cur[cur.length - 1])) cur.pop()
    const houseNo = tidy(lead.filter(numberish).join(' '))
    if (cur.length) {
      runs.push({ words: cur, cue, lead: houseNo || pendingNo, adj: adj && !sinceRun })
      pendingNo = ''; adj = true; sinceRun = false
    } else if (houseNo) pendingNo = houseNo
    cur = []
  }
  // Chatter between two runs: they are not one address.
  const brk = () => { close(); sinceRun = true; pendingNo = '' }
  for (const w of words) {
    const n = norm(w)
    if (!n) { if (/[,，.;:]/.test(w)) { close(); lastCue = false } continue }
    // An email address is never a place.
    if (/\S@\S+\.\S/.test(w)) { brk(); lastCue = false; continue }
    if (chatterWord(w)) {
      brk()
      lastCue = PLACE_CUE.has(n) || w.trim() === '@'
      continue
    }
    if (!cur.length) cue = lastCue
    cur.push(w)
    // A comma or full stop ends a run ("herz kepong, when…").
    if (/[,，.;:]$/.test(w)) { close(); lastCue = false }
  }
  close()
  const scored = runs.map(r => {
    const text = tidy(r.words.join(' '))
    const rank = Math.max(0, ...r.words.map(placeRank))
    return {
      text, rank, lead: r.lead, adj: r.adj, ok: placeLike(text),
      signal: r.cue || addressLine || rank > 0,
      score: (addressLine ? 5 : 0) + (r.cue ? 3 : 0) + rank + Math.min(text.length, 40) / 40,
    }
  })
  const out: PlaceRun[] = scored.filter(r => r.ok).map(({ text, rank, signal, score }) => ({ text, rank, signal, score }))
  // A written-out address — a street or building run and the comma-joined
  // parts after it, with its house number: "11A, Jalan USJ 12/3d, Usj 12,
  // Subang Jaya". Google knows a full address best, so it goes first.
  for (let i = 0; i < scored.length; i++) {
    if (!scored[i].ok || scored[i].rank < 3) continue
    let j = i + 1
    while (j < scored.length && scored[j].adj && scored[j].ok) j++
    if (j - i < 2 && !scored[i].lead) continue
    const text = (scored[i].lead ? scored[i].lead + ', ' : '') + scored.slice(i, j).map(r => r.text).join(', ')
    out.push({ text, rank: scored[i].rank, signal: true, address: true, score: Math.max(...scored.slice(i, j).map(r => r.score)) + 2.5 })
    i = j - 1   // its tail ("Usj 12, Subang Jaya") is not a second address
  }
  return out
}

// "Address : …" / "Alamat: …" / "地址：…" on a booking form.
const ADDRESS_LABEL = /\b(address|addr|alamat|location|lokasi|area|kawasan|venue|place|condo|building|property|premise|premises)\b|地址|地点|位置/i

/** What to search a map for in a message, best first. Each sentence is read
 *  as runs of non-chatter words; on a form, the "Address :" line counts most
 *  and the other "Label : value" lines (name, phone, date, email…) are
 *  skipped. When anything carries a place signal (a cue, an address line, a
 *  building / street / town word), runs without one are dropped — a long
 *  message's other words are not places. A message of pure chatter gives
 *  none, so nothing is sent to Google. */
export function placeQueriesIn(text: string | null | undefined): string[] {
  const lines = String(text ?? '').split(/\r?\n/)
    .map(l => l.replace(/https?:\/\/\S+/g, '').replace(/^📍\s*/u, '').trim())
    .filter(l => l.length >= 2 && l.length <= 300)
  const ranked: PlaceRun[] = []
  const plain: string[] = []
  for (let line of lines) {
    let addressLine = false
    const form = /^([^:：]{1,45}?)\s*[:：](\s*)(.*)$/.exec(line)
    if (form) {
      if (ADDRESS_LABEL.test(form[1])) { addressLine = true; line = form[3] }
      // "Name : …", "Date : …", "Vacuum (RM30) :" — a form field, not a place.
      else if (form[2] || !form[3]) continue
    }
    if (line.length >= 3) plain.push(line)
    for (let sentence of line.split(/[?!？！。]+|\.(?=\s|$)/)) {
      // Chinese runs without spaces: "我在蒲种" / "我住在…" → after 在.
      sentence = sentence.replace(/^\s*(?:我们?|我家)?(?:住)?在/u, '')
      const all = placeRuns(sentence, addressLine)
      if (!all.length) continue
      ranked.push(...all)
      // A written-out address already joins its parts.
      if (all.some(r => r.address)) continue
      const runs = all
      // All the runs together, when the others only name the town ("Taman
      // Desa in Cheras" → "Taman Desa Cheras"): first. Otherwise, after.
      if (runs.length > 1 && runs.length <= 3) {
        const top = runs.reduce((x, y) => (y.score > x.score ? y : x))
        const exact = runs.reduce((x, y) => (y.rank > x.rank ? y : x))
        const townsOnly = runs.every(r => r === exact || r.rank <= 2)
        ranked.push({ text: runs.map(r => r.text).join(' '), rank: top.rank, signal: top.signal,
          score: top.score + (townsOnly ? 0.5 : -0.5) })
      }
    }
  }
  const strong = ranked.some(r => r.signal)
  const kept = ranked.filter(r => !strong || r.signal)
  kept.sort((x, y) => y.score - x.score)
  const out: string[] = []
  const add = (q: string) => {
    if (q && q.length <= 120 && !out.some(o => o.toLowerCase() === q.toLowerCase())) out.push(q)
  }
  kept.forEach(r => add(r.text))
  // The plain line last — only for a short message (a long one's whole
  // line is never a search), and never one with no place words at all,
  // which Google would happily "find" as some business's name.
  if (out.length && plain.length <= 2) plain.forEach(add)
  return out
}

/** Roughly how far (km) a point is from the edge of the nearest ACTIVE zone.
 *  Flat-earth maths around the point — plenty at city scale. */
export function kmToNearestZone(pt: LatLng, zones: CoverageZone[]): { km: number; zone: CoverageZone } | null {
  const kx = 111.32 * Math.cos(pt.lat * Math.PI / 180), ky = 110.57
  let best: { km: number; zone: CoverageZone } | null = null
  for (const z of zones) {
    if (z.stage !== 'active' || (z.path?.length ?? 0) < 3) continue
    for (let i = 0, j = z.path.length - 1; i < z.path.length; j = i++) {
      const ax = (z.path[j].lng - pt.lng) * kx, ay = (z.path[j].lat - pt.lat) * ky
      const bx = (z.path[i].lng - pt.lng) * kx, by = (z.path[i].lat - pt.lat) * ky
      const dx = bx - ax, dy = by - ay
      const len2 = dx * dx + dy * dy
      const t = len2 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2)) : 0
      const km = Math.hypot(ax + t * dx, ay + t * dy)
      if (!best || km < best.km) best = { km, zone: z }
    }
  }
  return best
}
