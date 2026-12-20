// Ported verbatim from the website's lib/tenantSite.ts (no browser parts).
// Shared types for the tenant-site builder. The Settings panel, the public site
// renderer, and the (future) live preview pane all import from here so the data
// model stays in one place.

export type SectionType =
  | 'hero' | 'about' | 'services' | 'whyUs' | 'process'
  | 'gallery' | 'testimonials' | 'pricing' | 'faq' | 'team'
  | 'contact' | 'bookingCta' | 'policy' | 'coverage'

/** A/B/C visual variants the tenant can switch between without losing content. */
export type SectionVariant = 'A' | 'B' | 'C'

export interface SiteSection {
  id: string                       // stable client-generated id (random)
  type: SectionType
  variant: SectionVariant
  visible: boolean
  /** Section-specific fields. Loose `Record<string, any>` for now — each section's
   *  editor knows its own shape; the renderer is forgiving with `?.`. */
  data: Record<string, any>
}

export interface SiteTheme {
  /** Brand accent hex (button colour, section dividers, link colour). */
  accent: string
  /** Font family preset key — actual stack defined in `FONTS` map. 'auto'
   *  (or a legacy value equal to the template's stamped default) keeps the
   *  template's own signature fonts; any other key overrides them. */
  font: 'auto' | 'inter' | 'playfair' | 'manrope' | 'dmserif'
  /** Header logo height in pixels (24–96). Undefined → defaults to 40. */
  logoSize?: number
}

export interface SiteMeta {
  title: string
  description: string
  og_image_url: string
}

export interface TenantSite {
  tenant_id: string
  is_published: boolean
  /** The chosen design template. New keys (aurora/noir/editorial/minimal/boutique);
   *  legacy keys (modern/bold) are mapped to a kit at render time for old rows. */
  template: TemplateKey | 'modern' | 'bold'
  theme: SiteTheme
  meta: SiteMeta
  sections: SiteSection[]
  updated_at: string
}

// ── Catalog: section types with their default content + display metadata ──

export const SECTION_LIBRARY: Record<SectionType, {
  label: string
  description: string
  icon: string                // single emoji — quick visual marker in the panel
  defaultData: Record<string, any>
  /** True for sections that pull from existing tenant tables (services, reviews,
   *  staff, etc.) — these don't need an editor on day 1, just toggle visibility
   *  and pick a variant. */
  autoPopulated?: boolean
}> = {
  hero:         { label: 'Hero',          icon: '🚀', description: 'Opening pitch + booking CTA',
                  defaultData: { heading: 'Welcome', sub: 'Your tagline goes here', ctaLabel: 'Book now' } },
  about:        { label: 'About',         icon: '📖', description: 'Your story + portrait',
                  defaultData: { heading: 'About us', body: '' } },
  services:     { label: 'Services',      icon: '🧰', description: 'Pulled from your services catalog',
                  defaultData: { heading: 'What we offer' }, autoPopulated: true },
  whyUs:        { label: 'Why choose us', icon: '⭐', description: 'Value props with icons',
                  defaultData: { heading: 'Why us', items: [] } },
  process:      { label: 'Process',       icon: '🛤️', description: 'How you work, step-by-step',
                  defaultData: { heading: 'How it works', steps: [] } },
  gallery:      { label: 'Gallery',       icon: '🖼️', description: 'Photo grid',
                  defaultData: { heading: 'Our work', images: [] } },
  testimonials: { label: 'Reviews',       icon: '💬', description: 'Customer reviews (auto from your reviews)',
                  defaultData: { heading: 'What clients say' }, autoPopulated: true },
  pricing:      { label: 'Pricing',       icon: '💲', description: 'Auto price list from your services',
                  defaultData: { heading: 'Pricing' }, autoPopulated: true },
  faq:          { label: 'FAQ',           icon: '❓', description: 'Common questions accordion',
                  defaultData: { heading: 'Questions', items: [] } },
  team:         { label: 'Team',          icon: '👥', description: 'Staff cards (auto from team members)',
                  defaultData: { heading: 'Meet the team' }, autoPopulated: true },
  contact:      { label: 'Contact',       icon: '📞', description: 'Company, address, socials + map (auto from Company Profile)',
                  defaultData: { heading: 'Get in touch' }, autoPopulated: true },
  coverage:     { label: 'Coverage',       icon: '🗺️', description: 'Service-area map + address checker',
                  defaultData: { heading: 'Areas We Serve', sub: '' }, autoPopulated: true },
  bookingCta:   { label: 'Booking CTA',   icon: '✅', description: 'Sticky bottom bar that opens the booking page',
                  defaultData: { ctaLabel: 'Book your slot' } },
  policy:       { label: 'Policy',        icon: '📜', description: 'Terms, refund, cancellation, privacy — collapsible list',
                  defaultData: { heading: 'Our policies', items: [
                    { title: 'Cancellation', body: 'Free cancellation up to 24 hours before your booking.' },
                    { title: 'Refunds',      body: 'Full refund if we cannot fulfil your booking. Partial refund within our cancellation window.' },
                    { title: 'Privacy',      body: 'We collect only what is needed to fulfil your booking and never share it with third parties.' },
                  ] } },
}

// ── Templates: five distinct, cohesive designs a tenant can switch between at
// any time. Each template maps to a DESIGN KIT (see TEMPLATE_KITS) that the
// public site honours end-to-end. `accent` + `font` here are only the defaults
// stamped at first setup — switching template later keeps the tenant's own
// accent/font. `swatch`/`swatchText` drive the picker thumbnail. ────────────

export const TEMPLATES = [
  { key: 'aurora',    label: 'Luminous',  blurb: 'Cursor-reactive aurora, gradient headline, 3D glass booking panel', accent: '#3f7bff', font: 'inter',    swatch: '#060814', swatchText: '#8fd4ff' },
  { key: 'noir',      label: 'Cinematic', blurb: 'Dark luxury — spotlight tracks the cursor, shine-sweep, brass',      accent: '#e6c589', font: 'inter',    swatch: '#08070a', swatchText: '#e6c589' },
  { key: 'editorial', label: 'Couture',   blurb: 'Ultra-luxury — oversized italic serif, gold hairline, space',       accent: '#a98545', font: 'playfair', swatch: '#f5efe6', swatchText: '#1b1811' },
  { key: 'minimal',   label: 'Bold',      blurb: 'Brutalist — type that fills the frame, hot accent block, marquee',  accent: '#ff3b1d', font: 'manrope',  swatch: '#ece9e1', swatchText: '#0a0a0a' },
  { key: 'boutique',  label: 'Playful',   blurb: 'Fun 3D — floating shapes that bob, a spinning badge, warm palette', accent: '#ff7a59', font: 'dmserif',  swatch: '#ffe9d6', swatchText: '#2a1710' },
] as const

export type TemplateKey = (typeof TEMPLATES)[number]['key']

// ── Design kit: the tokens the public renderer applies for each template. ────
export interface TemplateKit {
  key: TemplateKey
  dark: boolean
  hero: 'aurora' | 'noir' | 'editorial' | 'minimal' | 'boutique'
  pageBg: string
  text: string          // base text colour (headings inherit this)
  headerBg: string      // sticky header background
  headingFont: string   // signature display face (drives the template identity)
  bodyFont: string      // body face for this template
  headingWeight: number
  headingTransform: 'none' | 'uppercase'
  headingTracking: string
  sectionPad: string    // vertical padding per section (desktop)
  tintBand: boolean     // alternate sections get a soft accent tint band
  divider: 'none' | 'hairline'
  radius: string        // card / button corner radius
}

const SANS = 'system-ui, -apple-system, sans-serif'
const SERIF = 'Georgia, "Times New Roman", serif'

export const TEMPLATE_KITS: Record<TemplateKey, TemplateKit> = {
  aurora: {
    key: 'aurora', dark: false, hero: 'aurora',
    pageBg: '#ffffff', text: '#0f172a', headerBg: 'rgba(255,255,255,0.9)',
    headingFont: `"Bricolage Grotesque", ${SANS}`, bodyFont: `"Instrument Sans", ${SANS}`,
    headingWeight: 800, headingTransform: 'none', headingTracking: '-0.03em',
    sectionPad: '6rem', tintBand: true, divider: 'none', radius: '1.25rem',
  },
  noir: { // Cinematic — dark luxury, spotlight, brass
    key: 'noir', dark: true, hero: 'noir',
    pageBg: '#08070a', text: 'rgba(243,239,231,0.82)', headerBg: 'rgba(8,7,10,0.82)',
    headingFont: `"Anton", ${SANS}`, bodyFont: `"Archivo", ${SANS}`,
    headingWeight: 400, headingTransform: 'uppercase', headingTracking: '0.01em',
    sectionPad: '6.5rem', tintBand: true, divider: 'hairline', radius: '0.25rem',
  },
  editorial: { // Couture — ivory, oversized italic serif, gold hairlines
    key: 'editorial', dark: false, hero: 'editorial',
    pageBg: '#f5efe6', text: '#1b1811', headerBg: 'rgba(245,239,230,0.9)',
    headingFont: `"Fraunces", ${SERIF}`, bodyFont: `"Newsreader", ${SERIF}`,
    headingWeight: 900, headingTransform: 'none', headingTracking: '-0.02em',
    sectionPad: '7rem', tintBand: false, divider: 'hairline', radius: '0.15rem',
  },
  minimal: { // Bold / Brutalist — paper ground, black rules, hot accent block
    key: 'minimal', dark: false, hero: 'minimal',
    pageBg: '#ece9e1', text: '#0a0a0a', headerBg: 'rgba(236,233,225,0.92)',
    headingFont: `"Archivo", ${SANS}`, bodyFont: `"Archivo", ${SANS}`,
    headingWeight: 900, headingTransform: 'none', headingTracking: '-0.045em',
    sectionPad: '6.5rem', tintBand: false, divider: 'none', radius: '0rem',
  },
  boutique: { // Playful 3D — sunny, bobbing shapes, chunky drop shadows
    key: 'boutique', dark: false, hero: 'boutique',
    pageBg: '#ffe9d6', text: '#2a1710', headerBg: 'rgba(255,233,214,0.9)',
    headingFont: `"Bricolage Grotesque", ${SANS}`, bodyFont: `"DM Sans", ${SANS}`,
    headingWeight: 800, headingTransform: 'none', headingTracking: '-0.02em',
    sectionPad: '6rem', tintBand: true, divider: 'none', radius: '1.5rem',
  },
}

/** Resolve a stored template value (incl. legacy keys) to a design kit. */
export function resolveKit(template: string | null | undefined): TemplateKit {
  const legacy: Record<string, TemplateKey> = { modern: 'aurora', bold: 'noir' }
  const key = (template && (template in TEMPLATE_KITS)) ? template as TemplateKey
    : (template && legacy[template]) ? legacy[template]
    : 'aurora'
  return TEMPLATE_KITS[key]
}

export const FONTS: Record<Exclude<SiteTheme['font'], 'auto'>, { heading: string; body: string }> = {
  inter:    { heading: '"Inter", system-ui, sans-serif',    body: '"Inter", system-ui, sans-serif' },
  manrope:  { heading: '"Manrope", system-ui, sans-serif',  body: '"Manrope", system-ui, sans-serif' },
  playfair: { heading: '"Playfair Display", Georgia, serif', body: '"Inter", system-ui, sans-serif' },
  dmserif:  { heading: '"DM Serif Display", Georgia, serif', body: '"DM Sans", system-ui, sans-serif' },
}

/** Default sections for a freshly-stamped tenant site. Mirrors the most common
 *  service-business homepage order. */
export const defaultSections = (): SiteSection[] => {
  const id = () => Math.random().toString(36).slice(2, 10)
  return [
    { id: id(), type: 'hero',         variant: 'A', visible: true, data: { ...SECTION_LIBRARY.hero.defaultData } },
    { id: id(), type: 'about',        variant: 'A', visible: true, data: { ...SECTION_LIBRARY.about.defaultData } },
    { id: id(), type: 'services',     variant: 'A', visible: true, data: { ...SECTION_LIBRARY.services.defaultData } },
    { id: id(), type: 'whyUs',        variant: 'A', visible: true, data: { ...SECTION_LIBRARY.whyUs.defaultData } },
    { id: id(), type: 'testimonials', variant: 'A', visible: true, data: { ...SECTION_LIBRARY.testimonials.defaultData } },
    { id: id(), type: 'faq',          variant: 'A', visible: false, data: { ...SECTION_LIBRARY.faq.defaultData } },
    { id: id(), type: 'contact',      variant: 'A', visible: true, data: { ...SECTION_LIBRARY.contact.defaultData } },
    { id: id(), type: 'policy',       variant: 'A', visible: false, data: { ...SECTION_LIBRARY.policy.defaultData } },
  ]
}

/** Storage helper: build a stable site-images public URL for a given path. The
 *  bucket policy makes anything in `tenant-site/{tenantId}/...` readable to
 *  everyone and writable only by that tenant's admin. */
export function siteImagePath(tenantId: string, kind: string, ext: string): string {
  return `${tenantId}/${kind}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`
}
