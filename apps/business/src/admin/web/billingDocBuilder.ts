// Ported verbatim from the website's lib/billingDocBuilder.ts: how a stored
// bill becomes the document preview (LiveDocPreview), the points lines and the
// company block. The jsPDF-only builders (buildBillingDoc, toCurrencyConfig,
// buildCompanyProfile) are left out: the app's Print and PDF are made from the
// same sheet HTML as the preview (billing/LiveDocPreview docPageHtml). The
// default template configs come from the web's components/billing/pdfTemplates.ts.
/* eslint-disable */
import { format } from 'date-fns'
import { headerBookingId, stripBookingNote } from './bookingId'
import { displayPhone } from './phone'
import type { BillingLineItem, PDFTemplate, PDFTemplateConfig, SalarySlipItem } from './types'
import type { CompanyInfo, LiveDocData } from '../pages/billing/LiveDocPreview'

// ─── Default Configs (web components/billing/pdfTemplates.ts) ────────────────

const DEFAULT_VISIBILITY: Partial<PDFTemplateConfig> = {
  show_logo:            true,
  show_company_details: true,
  show_tax_ids:         true,
  show_social_details:  true,
  show_notes:           true,
  show_payment_history: true,
  show_payment_info:    true,
  logo_size:            100,
}

export const DEFAULT_TEMPLATE_CONFIGS: Record<PDFTemplate, PDFTemplateConfig> = {
  classic:      { ...DEFAULT_VISIBILITY, template: 'classic',      header_color: '#374151' },
  modern:       { ...DEFAULT_VISIBILITY, template: 'modern',       header_color: '#374151' },
  compact:      { ...DEFAULT_VISIBILITY, template: 'compact',      header_color: '#374151' },
  professional: { ...DEFAULT_VISIBILITY, template: 'professional', header_color: '#374151' },
  stripe:       { ...DEFAULT_VISIBILITY, template: 'stripe',       header_color: '#374151' },
}

// ─── Template Previews (used in Settings cards) ───────────────────────────────

export const CURRENCY_SYMBOLS: Record<string, string> = {
  MYR: 'RM', RM: 'RM', USD: '$', SGD: 'S$', EUR: '€', GBP: '£',
  IDR: 'Rp', THB: '฿', VND: '₫', AUD: 'A$', CAD: 'C$', JPY: '¥',
  KRW: '₩', PHP: '₱', CNY: '¥', HKD: 'HK$',
}

// ─── Billing config helper ────────────────────────────────────────────────────

export function getBillingConfig(settings: any): PDFTemplateConfig {
  const stored = settings?.pdf_template_config as PDFTemplateConfig | undefined
  // New format has `template` key
  if (stored?.template) return stored
  // Old format had `baseTemplate` — migrate gracefully
  const oldMap: Record<string, PDFTemplate> = {
    modern: 'modern', classic: 'classic', minimal: 'compact',
    corporate: 'professional', elegant: 'stripe',
  }
  if ((stored as any)?.baseTemplate) {
    return {
      template: oldMap[(stored as any).baseTemplate] ?? 'classic',
      header_color: (stored as any).primaryColor ?? '#2980b3',
      show_logo: true, show_company_details: true,
    }
  }
  const tpl = settings?.pdf_template as string | undefined
  return DEFAULT_TEMPLATE_CONFIGS[oldMap[tpl ?? ''] ?? (tpl as PDFTemplate) ?? 'classic']
}

const savedTotal = (v: unknown): number | null =>
  v == null || v === '' || Number.isNaN(Number(v)) ? null : Number(v)

// ─── Live HTML-preview doc data (LiveDocPreview → html2canvas capture) ────────
// Moved verbatim from BillingPage. This is the pipeline behind the admin's
// preview-modal Download button — the customer-side invoice download renders
// the SAME LiveDocPreview from the SAME data so both PDFs are identical.

export function buildLiveDocData(doc: any, docType: string, settings: any): LiveDocData {
  const currency = CURRENCY_SYMBOLS[settings?.currency ?? 'RM'] ?? settings?.currency ?? 'RM'
  const fmt = (n: number) => `${currency}${Number(n).toFixed(2)}`
  const isSalary = docType === 'salaryslip'

  if (isSalary) {
    const items: SalarySlipItem[] = doc.items ?? []
    const earnings   = items.filter(i => i.type === 'earning')
    const deductions = items.filter(i => i.type === 'deduction')
    const netPay = earnings.reduce((s, i) => s + Number(i.amount), 0) - deductions.reduce((s, i) => s + Number(i.amount), 0)
    return {
      label: 'SALARY SLIP', number: doc.number ?? '', date: doc.date ?? '',
      partyLabel: 'Employee', partyName: doc.employee_name ?? '',
      partyPosition: doc.position,
      rows: [], sub: '', total: fmt(netPay),
      isSalary: true,
      earnings:   earnings.map(i => ({ desc: i.description, amt: fmt(Number(i.amount)) })),
      deductions: deductions.map(i => ({ desc: i.description, amt: fmt(Number(i.amount)) })),
      netPay: fmt(netPay),
      notes: doc.notes,
      currency,
    }
  }

  const LABELS: Record<string, string> = {
    invoice: 'INVOICE', cashbill: 'CASH BILL', quotation: 'QUOTATION', payvoucher: 'PAYMENT VOUCHER',
    refund: 'REFUND',
  }
  const items: BillingLineItem[] = doc.items ?? []
  const taxRate   = doc.tax_rate   ?? settings?.tax_rate ?? 0
  const subtotal  = doc.subtotal   ?? items.reduce((s: number, i: any) => s + Number(i.amount), 0)
  const taxAmount = doc.tax_amount ?? subtotal * (taxRate / 100)
  // A saved total of 0 is real (a bill paid in full by credit, 2026-12-17):
  // only a missing one is worked out from the subtotal.
  const total     = savedTotal(doc.total) ?? subtotal + taxAmount
  // Round-up top-up shown as its OWN line (total − subtotal − tax) so it doesn't
  // inflate the tax figure. 0 unless "Round up total after tax" bumped the total.
  const roundAdj  = Math.round((total - subtotal - taxAmount) * 100) / 100
  // Document-level discount (the Special Discount). Stored on the document, not
  // in the line items, so it belongs between Subtotal and Total.
  const discountAmt = Math.max(0, Number(doc.discount_amount ?? 0) || 0)
  const discountRate = Math.max(0, Number(doc.discount_rate ?? 0) || 0)
  const amtPaid   = (() => {
    const ps = doc.payment_status
    if (ps === 'paid' || ps === 'cash') return total
    if (ps === 'partial') return doc.paid_amount ?? 0
    return 0
  })()
  const balance = total - amtPaid
  // Header "Booking ID" is LEGACY-ONLY: current invoices carry each booking's
  // BK-… id on its dated service line (serviceLineDesc), so the header line is
  // redundant and hidden. Bills from before that format (no BK- in any line)
  // keep the header so they don't lose their only booking reference.
  const linesCarryBk = (doc.items ?? []).some((i: any) => String(i.description ?? '').includes('BK-'))
  const bookingId = linesCarryBk ? '' : headerBookingId(doc.notes)

  return {
    label: LABELS[docType] ?? 'INVOICE',
    number: doc.number ?? '',
    bookingId: bookingId || undefined,
    date:    doc.date    ? format(new Date(doc.date),     'dd MMM yyyy') : '',
    dueDate: doc.due_date ? format(new Date(doc.due_date), 'dd MMM yyyy') : undefined,
    payStatus: doc.payment_status,
    partyLabel: docType === 'payvoucher' ? 'Payee' : 'Bill To',
    partyName:  doc.payee_name ?? doc.customer_name ?? '',
    partyEmail: doc.customer_email, partyPhone: displayPhone(doc.customer_phone), partyAddress: doc.customer_address,
    rows: items.map(i => ({ desc: i.description, qty: String(i.quantity), rate: fmt(i.unit_price), amt: fmt(i.amount) })),
    sub:     fmt(subtotal),
    // Tax-INCLUSIVE (tax embedded in the price → total equals subtotal) is
    // labelled "Incl. SST" so it doesn't read as a separate charge on top.
    taxLine: taxRate > 0 ? `${(taxAmount > 0.001 && Math.abs(total - subtotal) < 0.01) ? 'Incl. ' : ''}${doc.tax_name ?? settings?.tax_name ?? 'Tax'} (${taxRate}%)` : undefined,
    tax:     taxRate > 0 ? fmt(taxAmount) : undefined,
    roundLine: roundAdj > 0.001 ? 'Round up' : undefined,
    round:   roundAdj > 0.001 ? fmt(roundAdj) : undefined,
    discountLine: discountAmt > 0.001 ? (discountRate > 0 ? `Discount (${discountRate}%)` : 'Discount') : undefined,
    discount: discountAmt > 0.001 ? `-${fmt(discountAmt)}` : undefined,
    total:   fmt(total),
    paid:    amtPaid > 0 ? fmt(amtPaid) : undefined,
    // Refund documents never show a "Balance Due" — the total IS the amount
    // credited back (as points), not money owed. applyPointsLines adds the
    // "★ refunded" + "★ balance" lines instead.
    balance: (docType !== 'refund' && balance > 0.001) ? fmt(balance) : undefined,
    notes:   stripBookingNote(doc.notes) || undefined,
    currency,
  }
}

// ─── What kind of non-booking bill this is ─────────────────────────────────────
// From the notes the server writes: "<points name> reload" for a top-up,
// "Membership Signup …" / "Membership Extension …" for membership fees.
// Only a top-up gets the "★ reloaded" line; a membership fee never does
// (it buys membership, not credits). Signup never earns; an extension does.
// Shared by admin Billing and the customer /account download (2026-11-27:
// the customer side drew every linked bill as a top-up).
export function billKindOf(notes: unknown, items?: Array<{ description?: string | null }>): {
  isReloadDoc: boolean
  membershipKind: 'signup' | 'extend' | null
} {
  const n = String(notes ?? '').trim()
  const membershipKind: 'signup' | 'extend' | null =
    /^membership (extension|renewal)/i.test(n) ? 'extend'
    : /^membership signup/i.test(n) ? 'signup'
    : null
  const isReloadDoc = membershipKind === null && (
    /\breload$/i.test(n) || (items ?? []).some(i => /\breload\b/i.test(String(i.description ?? ''))))
  return { isReloadDoc, membershipKind }
}

// ─── Points lines (★ earned / balance / reloaded) ─────────────────────────────
// SINGLE source of truth for the loyalty-points section on invoices/cash bills.
// Extracted verbatim from the admin Billing > Invoice preview modal (the main
// path) and now called by BOTH that modal AND the customer /account download,
// so the two PDFs can never drift apart.

export interface CustomerMembershipLite {
  c_coins?: number | null
  is_member?: boolean | null
  c_coins_start?: string | null
  c_coins_expires?: string | null
}

/** Mirrors billingPointsOnSave's earn gate: the gate date must sit inside the
 *  customer's membership window; past dates keep their status forever, while
 *  today/future also require the master is_member switch. */
export function isMemberForBillGate(cust: CustomerMembershipLite | null | undefined, gateDate: string | null | undefined): boolean {
  if (!gateDate) return false
  const start   = cust?.c_coins_start
  const expires = cust?.c_coins_expires
  if (!start || !expires) return false
  const bd = String(gateDate).slice(0, 10)
  if (bd < String(start).slice(0, 10) || bd > String(expires).slice(0, 10)) return false
  const today = new Date().toISOString().slice(0, 10)
  if (bd < today) return true
  return !!cust?.is_member
}

/**
 * The share of a bill that earns points.
 *
 * A COMBINED invoice covers several bookings, and they can fall on different
 * sides of a membership window — 17 Sep outside it, 18 and 19 Sep inside,
 * 20 Sep outside again. Judging the whole bill by one booking gave the customer
 * either everything or nothing. The bill's line items each carry the booking
 * they belong to, so the earning share is the member bookings' slice of the
 * total (kept as a ratio, so tax and discounts are split the same way).
 */
export function memberEarnBase(
  total: number,
  items: Array<{ amount?: number | null; appointment_id?: string | null }> | undefined,
  allIds: string[],
  eligibleIds: Set<string>,
): number {
  const amount = Number(total) || 0
  if (amount <= 0) return 0
  if (allIds.length <= 1) return eligibleIds.size > 0 ? amount : 0
  const tagged = (items ?? []).filter(i =>
    i.appointment_id && allIds.includes(String(i.appointment_id)) && Number(i.amount ?? 0) > 0)
  // Untagged (legacy) items can't be split by booking — fall back to the share
  // of bookings that qualify, which is right when every visit costs the same.
  if (!tagged.length) return Math.round(amount * (eligibleIds.size / allIds.length) * 100) / 100
  const whole = tagged.reduce((s, i) => s + Number(i.amount ?? 0), 0)
  if (whole <= 0) return 0
  const mine = tagged
    .filter(i => eligibleIds.has(String(i.appointment_id)))
    .reduce((s, i) => s + Number(i.amount ?? 0), 0)
  return Math.round(amount * (mine / whole) * 100) / 100
}

/** Apply the points lines to a built LiveDocData, exactly as the admin preview
 *  does. `gateDate` drives the earned-line member gate (booking date for booking
 *  bills; issue date for reload / membership-extension bills; null → no earn).
 *  `opts.earnBase` overrides it with an already-split amount (see
 *  memberEarnBase) for a bill covering several bookings. */
export function applyPointsLines(
  base: LiveDocData,
  doc: any,
  docType: string,
  settings: any,
  cust: CustomerMembershipLite | null | undefined,
  gateDate: string | null,
  opts?: { isReloadDoc?: boolean; earnBase?: number | null },
): LiveDocData {
  // REFUND document: mirror the invoice's points section, but with a "refunded"
  // line (the amount credited back to the customer as points) + the running
  // balance. No earned line, no member gate — a refund is a straight credit.
  if (docType === 'refund' || docType === 'refund_note') {
    base.pointsName = settings?.points_display_name || 'C Coins'
    const refunded = Number(doc.total) || 0
    if (refunded > 0) base.pointsRefunded = refunded.toFixed(2)
    if (cust?.c_coins != null) base.pointsBalance = Number(cust.c_coins).toFixed(2)
    return base
  }
  if (docType !== 'invoice' && docType !== 'cashbill') return base
  const customerCoins = cust?.c_coins ?? 0
  const memberForBill = isMemberForBillGate(cust, gateDate)
  const pointsName = settings?.points_display_name || 'C Coins'
  // Same default as the settings page, the admin paid path and the server's
  // finalizers (1%): a tenant that never touched the setting still earns, so
  // the preview must show the earned line too — defaulting to 0 here hid it.
  const earningPct = settings?.earning_percentage != null ? Number(settings.earning_percentage) : 1
  const total = Number(doc.total) || 0
  // Only show the "earned" line when the booking actually qualifies — matching
  // the on-screen amount and the actual billingPointsOnSave behaviour. Redemption
  // bills NEVER earn: points are being spent, not a cash/paid settlement, so a
  // partial-redemption remainder (total > 0) must not accrue points either.
  const earnBase = opts?.earnBase != null ? opts.earnBase : (memberForBill ? total : 0)
  const earned = (earningPct > 0 && earnBase > 0 && doc.payment_status !== 'redemption') ? earnBase * (earningPct / 100) : 0
  // When the bill is already paid, customerCoins already includes this bill's
  // earnings (credited on save). When unpaid, project the post-paid balance.
  const ps = doc.payment_status
  const alreadyCredited = ps === 'paid' || ps === 'cash'
  const projectedBalance = alreadyCredited ? Number(customerCoins) : Number(customerCoins) + earned
  base.pointsName = pointsName
  if (earned > 0) base.pointsEarned = earned.toFixed(2)
  base.pointsBalance = projectedBalance.toFixed(2)
  if (opts?.isReloadDoc) {
    // Points credited by this top-up: the paid amount plus any bonus advertised
    // on the zero-amount "Reload Bonus (+RMxx …)" line item.
    const bonus = ((doc.items ?? []) as Array<{ description?: string }>).reduce((s, it) => {
      if (!/reload bonus/i.test(String(it.description ?? ''))) return s
      const m = String(it.description).match(/\+RM\s*([\d,]+(?:\.\d+)?)/i)
      return s + (m ? Number(m[1].replace(/,/g, '')) : 0)
    }, 0)
    const credited = (Number(doc.total) || 0) + bonus
    if (credited > 0) base.pointsReloaded = credited.toFixed(2)
  }
  return base
}

// CompanyInfo for LiveDocPreview.
export function buildCompanyInfo(settings: any): CompanyInfo {
  return {
    name:      settings?.company_name,
    address:   settings?.company_address,
    phone:     settings?.contact_number,
    email:     settings?.email,
    reg:       settings?.registration_number,
    logoUrl:   settings?.company_logo_url,
    website:   settings?.website,
    tin:       settings?.tin,
    sst:       settings?.sst,
    facebook:  settings?.facebook,
    instagram: settings?.instagram,
    tiktok:    settings?.tiktok,
  }
}


