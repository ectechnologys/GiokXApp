// The web's billing document preview (components/billing/TemplateEditor.tsx:
// LiveDocPreview and its Live* templates), copied verbatim. The web draws these
// <div>s in the page; here they are turned into the same HTML (renderHtml) and
// shown in a WebView, so the sheet looks exactly as on the website.
// The logo trimming (a browser canvas step on the web) runs before the markup
// is built: LiveDocSheet trims it itself (web/trimLogo), and docPageHtml's
// callers pass the company with the trimmed logo already in it.
/* eslint-disable */
import { Fragment, isValidElement, type ReactNode } from 'react'
import { View } from 'react-native'
import { WebView } from 'react-native-webview'
import { useTrimmedLogoUrl as useTrimmedLogo } from '../../web/trimLogo'
import type { PDFTemplateConfig } from '../../web/types'

// ─── Constants ────────────────────────────────────────────────────────────────

const PAPER_W = 560
const PAPER_H = 792
const PX      = (mm: number) => (mm / 210) * PAPER_W

// Receipt: 80 mm thermal paper width (4 px/mm)
export const RECEIPT_W = 320
const RPX = (mm: number) => (mm / 80) * RECEIPT_W


// ─── Types ────────────────────────────────────────────────────────────────────

export interface CompanyInfo {
  name?:      string
  address?:   string
  phone?:     string
  email?:     string
  reg?:       string
  logoUrl?:   string
  website?:   string
  tin?:       string
  sst?:       string
  facebook?:  string
  instagram?: string
  tiktok?:    string
}

// ─── Shared preview helpers ───────────────────────────────────────────────────

const FONT = '"Inter","Segoe UI",Arial,sans-serif'

function initials(name?: string): string {
  if (!name) return '?'
  const words = name.replace(/[^A-Za-z\s]/g, '').split(/\s+/).filter(Boolean)
  if (words.length >= 2) return (words[0][0] + words[1][0]).toUpperCase()
  return name.slice(0, 2).toUpperCase()
}

// Web: trims the transparent edges off the logo with a canvas. Here the markup
// is built by plain function calls (renderHtml), so no hook can run in it: the
// logo arrives already trimmed (web/trimLogo's useTrimmedLogoUrl, used by
// LiveDocSheet and DocView) and is used as given.
function useTrimmedLogoUrl(url?: string): string | undefined {
  return url
}

function LogoBox({ company, accent, logoSize = 100 }: { company: CompanyInfo; accent: string; logoSize?: number }) {
  const maxH = PX(13) * (logoSize / 100)
  const trimmedUrl = useTrimmedLogoUrl(company.logoUrl)
  if (trimmedUrl) {
    return <img src={trimmedUrl} alt="logo" style={{ height: maxH, width: 'auto', maxWidth: PX(70), objectFit: 'contain', display: 'block' }} />
  }
  const size = maxH
  return (
    <div style={{ width: size, height: size, borderRadius: 4, backgroundColor: accent, display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#fff', fontWeight: 700, fontSize: PX(5.5) }}>
      {initials(company.name)}
    </div>
  )
}

function CompanyBlock({ company, align = 'left', showSocial = true, showTaxIds = true }: {
  company: CompanyInfo; align?: 'left' | 'right'; showSocial?: boolean; showTaxIds?: boolean
}) {
  const right = align === 'right'
  const socials = [
    company.facebook  && `FB: ${company.facebook}`,
    company.instagram && `IG: ${company.instagram}`,
    company.tiktok    && `TikTok: ${company.tiktok}`,
  ].filter(Boolean).join('  |  ')

  // Build a flat list of text lines — same list, same CSS block, guaranteed identical spacing
  // Strip a label prefix if the stored value already contains it (e.g. "Tel: +60…" → don't add "Tel:" again)
  const noPrefix = (val: string | undefined, prefix: string) => {
    if (!val) return ''
    const t = val.trim()
    return t.toLowerCase().startsWith(prefix.toLowerCase()) ? t.slice(prefix.length).trim() : t
  }

  const lines: string[] = []
  const push = (text: string) => { const t = text.trim(); if (t) lines.push(t) }
  if (company.reg)               push(`Reg: ${noPrefix(company.reg, 'Reg:')}`)
  if (company.address) company.address.split(/\r?\n/).filter(l => l.trim()).forEach(l => push(l))
  if (showTaxIds && company.tin) push(`TIN: ${noPrefix(company.tin, 'TIN:')}`)
  if (showTaxIds && company.sst) push(`SST: ${noPrefix(company.sst, 'SST:')}`)
  if (company.phone)             push(`Tel: ${noPrefix(company.phone, 'Tel:')}`)
  if (company.email)             push(`Email: ${noPrefix(company.email, 'Email:')}`)
  if (company.website)           push(company.website)
  if (showSocial && socials)     push(socials)

  const LH = `${PX(4.2)}px`  // fixed pixel line-height applied to every line equally

  return (
    <div style={{ textAlign: right ? 'right' : 'left' }}>
      {company.name && (
        <div style={{ fontWeight: 700, color: '#1a1a1a', fontSize: PX(5.2), lineHeight: 1.1, marginBottom: PX(1.5) }}>
          {company.name}
        </div>
      )}
      <div style={{ fontSize: PX(2.8), color: '#686868', lineHeight: LH, whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
        {lines.join('\n')}
      </div>
    </div>
  )
}

const TOP_GAP = PX(15)   // standard top margin for all templates
const BOT_GAP = PX(7)    // standard bottom gap for footer

// ─── Live document data (real content passed from BillingPage) ────────────────

export interface LiveDocData {
  label:        string   // 'INVOICE' | 'CASH BILL' | 'QUOTATION' | 'PAYMENT VOUCHER' | 'SALARY SLIP'
  number:       string
  bookingId?:   string   // friendly Booking ID for billing generated from an appointment, e.g. 'BK-1A2B3C4D'
  date:         string
  dueDate?:     string
  payStatus?:   string
  partyLabel:   string   // 'Bill To' | 'Payee' | 'Employee'
  partyName:    string
  partyPhone?:  string
  partyEmail?:  string
  partyAddress?: string
  partyPosition?: string
  rows:         Array<{ desc: string; qty: string; rate: string; amt: string }>
  sub:          string
  taxLine?:     string   // e.g. 'Tax (6%)'
  tax?:         string
  roundLine?:   string   // 'Round up' when the total was rounded up after tax
  round?:       string
  discountLine?: string  // 'Discount' when the document carries discount_amount
  discount?:     string  // already signed, e.g. '-88.00'
  total:        string
  paid?:        string
  balance?:     string
  notes?:       string
  isSalary?:    boolean
  earnings?:    Array<{ desc: string; amt: string }>
  deductions?:  Array<{ desc: string; amt: string }>
  netPay?:      string
  // Loyalty points
  pointsEarned?:  string   // e.g. '+26.00'
  pointsReloaded?: string  // points credited by a reload invoice, e.g. '2,250.00'
  pointsRefunded?: string  // points credited back by a REFUND document, e.g. '117.00'
  pointsBalance?: string   // e.g. '120.50'
  pointsName?:    string   // e.g. 'C Coins'
  /** Currency symbol used by the doc builders (e.g. 'RM'). */
  currency?:      string
}

// ─── Live helper sub-components ───────────────────────────────────────────────

const STATUS_CLR: Record<string, string> = {
  paid: '#16a34a', cash: '#16a34a', partial: '#ea580c',
  unpaid: '#ca8a04', refund: '#6b7280', package: '#7c3aed', redemption: '#7c3aed',
}

function LiveMeta({ data }: { data: LiveDocData }) {
  const status = data.payStatus
  return (
    <div style={{ fontFamily: FONT, fontSize: PX(3), lineHeight: 1.8, textAlign: 'right' }}>
      <div><b style={{ color: '#64748b' }}>No: </b><span style={{ color: '#1a1a1a' }}>{data.number}</span></div>
      {data.bookingId && <div><b style={{ color: '#64748b' }}>Booking ID: </b><span style={{ color: '#1a1a1a' }}>{data.bookingId}</span></div>}
      <div><b style={{ color: '#64748b' }}>Date: </b><span style={{ color: '#1a1a1a' }}>{data.date}</span></div>
      {data.dueDate && <div><b style={{ color: '#64748b' }}>Due: </b><span style={{ color: '#1a1a1a' }}>{data.dueDate}</span></div>}
      {status && (
        <div style={{ display: 'inline-flex', marginTop: PX(1), padding: `${PX(0.6)}px ${PX(2)}px`, borderRadius: PX(2), backgroundColor: (STATUS_CLR[status] ?? '#ca8a04') + '22', color: STATUS_CLR[status] ?? '#ca8a04', fontSize: PX(2.5), fontWeight: 700, textTransform: 'uppercase', letterSpacing: 1 }}>
          {status}
        </div>
      )}
    </div>
  )
}

function LiveParty({ data, bg = '#f5f5f5', labelOverride }: { data: LiveDocData; bg?: string; labelOverride?: string }) {
  return (
    <div style={{ backgroundColor: bg, padding: `${PX(2)}px ${PX(3)}px`, fontFamily: FONT }}>
      <div style={{ fontSize: PX(3.2), fontWeight: 700, color: '#64748b', marginBottom: PX(1), textTransform: 'uppercase', letterSpacing: 1 }}>{labelOverride ?? data.partyLabel}</div>
      <div style={{ fontSize: PX(3.8), fontWeight: 700, color: '#1a1a1a' }}>{data.partyName}</div>
      {data.partyPosition && <div style={{ fontSize: PX(3), color: '#606060', marginTop: PX(0.5) }}>{data.partyPosition}</div>}
      {data.partyPhone    && <div style={{ fontSize: PX(3), color: '#606060', marginTop: PX(0.5) }}>{data.partyPhone}</div>}
      {data.partyEmail    && <div style={{ fontSize: PX(3), color: '#606060' }}>{data.partyEmail}</div>}
      {data.partyAddress  && <div style={{ fontSize: PX(3), color: '#606060' }}>{data.partyAddress}</div>}
    </div>
  )
}

function LiveTable({ data, headBg }: { data: LiveDocData; headBg: string }) {
  const m = PX(14)
  if (data.isSalary) {
    const section = (title: string, rows: Array<{ desc: string; amt: string }>, color: string) => (
      <div style={{ marginBottom: PX(3) }}>
        <div style={{ display: 'flex', backgroundColor: color, padding: `${PX(1.8)}px ${PX(2)}px` }}>
          <div style={{ flex: 1, fontSize: PX(3), fontWeight: 700, color: '#fff' }}>{title}</div>
          <div style={{ fontSize: PX(3), fontWeight: 700, color: '#fff', width: PX(40), textAlign: 'right' }}>Amount</div>
        </div>
        {rows.map((r, i) => (
          <div key={i} style={{ display: 'flex', padding: `${PX(1.5)}px ${PX(2)}px`, backgroundColor: i % 2 ? '#f8f9fa' : '#fff', borderBottom: '1px solid #f0f0f0' }}>
            <div style={{ flex: 1, fontSize: PX(3), color: '#282828' }}>{r.desc}</div>
            <div style={{ width: PX(40), fontSize: PX(3), color: '#282828', textAlign: 'right' }}>{r.amt}</div>
          </div>
        ))}
      </div>
    )
    return (
      <div style={{ margin: `0 ${m}px`, fontFamily: FONT }}>
        {data.earnings?.length   ? section('Earnings',   data.earnings,   headBg)    : null}
        {data.deductions?.length ? section('Deductions', data.deductions, '#dc2626') : null}
      </div>
    )
  }
  return (
    <div style={{ margin: `0 ${m}px`, fontFamily: FONT }}>
      <div style={{ display: 'flex', alignItems: 'center', backgroundColor: headBg }}>
        {['Description', 'Qty', 'Unit Price', 'Amount'].map((h, i) => (
          <div key={h} style={{ flex: i === 0 ? 1 : undefined, width: i !== 0 ? PX([14, 24, 28][i - 1]) : undefined, padding: `${PX(1.8)}px ${PX(1.5)}px`, fontSize: PX(3), fontWeight: 700, color: '#fff', textAlign: i > 0 ? 'right' : 'left' }}>{h}</div>
        ))}
      </div>
      {data.rows.map((r, i) => (
        <div key={i} style={{ display: 'flex', alignItems: 'center', backgroundColor: i % 2 ? '#f8f9fa' : '#fff', borderBottom: '1px solid #f0f0f0' }}>
          <div style={{ flex: 1, padding: `${PX(1.8)}px ${PX(1.5)}px`, fontSize: PX(3.1), color: '#282828' }}>{r.desc}</div>
          <div style={{ width: PX(14), padding: `${PX(1.8)}px ${PX(1.5)}px`, fontSize: PX(3.1), color: '#282828', textAlign: 'right' }}>{r.qty}</div>
          <div style={{ width: PX(24), padding: `${PX(1.8)}px ${PX(1.5)}px`, fontSize: PX(3.1), color: '#282828', textAlign: 'right' }}>{r.rate}</div>
          <div style={{ width: PX(28), padding: `${PX(1.8)}px ${PX(1.5)}px`, fontSize: PX(3.1), color: '#282828', textAlign: 'right' }}>{r.amt}</div>
        </div>
      ))}
    </div>
  )
}

function LiveTotals({ data, accent }: { data: LiveDocData; accent: string }) {
  const m = PX(14); const amtW = PX(32)
  if (data.isSalary) {
    return (
      <div style={{ margin: `${PX(5)}px ${m}px 0`, fontFamily: FONT }}>
        <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
          <div style={{ width: PX(80), backgroundColor: '#1a1a1a', display: 'flex', alignItems: 'center', padding: `${PX(2)}px 0` }}>
            <span style={{ flex: 1, textAlign: 'right', paddingRight: PX(3), fontSize: PX(3.8), fontWeight: 700, color: '#fff' }}>Net Pay</span>
            <span style={{ width: amtW, textAlign: 'right', paddingRight: PX(1.5), fontSize: PX(3.8), fontWeight: 700, color: '#fff' }}>{data.netPay ?? data.total}</span>
          </div>
        </div>
      </div>
    )
  }
  return (
    <div style={{ margin: `${PX(5)}px ${m}px 0`, fontFamily: FONT }}>
      <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
        <div style={{ width: PX(80) }}>
          {[['Subtotal:', data.sub], data.taxLine ? [`${data.taxLine}:`, data.tax!] : null, data.roundLine ? [`${data.roundLine}:`, data.round!] : null, data.discountLine ? [`${data.discountLine}:`, data.discount!] : null].filter(Boolean).map(r => r as string[]).map(([l, v]) => (
            <div key={l} style={{ display: 'flex', alignItems: 'center', fontSize: PX(3.1), color: '#606060', marginBottom: PX(1.5) }}>
              <span style={{ flex: 1, textAlign: 'right', paddingRight: PX(3) }}>{l}</span>
              <span style={{ width: amtW, textAlign: 'right', paddingRight: PX(1.5) }}>{v}</span>
            </div>
          ))}
        </div>
      </div>
      <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
        <div style={{ width: PX(80), backgroundColor: accent, display: 'flex', alignItems: 'center', padding: `${PX(2)}px 0` }}>
          <span style={{ flex: 1, textAlign: 'right', paddingRight: PX(3), fontSize: PX(3.8), fontWeight: 700, color: '#fff' }}>Total</span>
          <span style={{ width: amtW, textAlign: 'right', paddingRight: PX(1.5), fontSize: PX(3.8), fontWeight: 700, color: '#fff' }}>{data.total}</span>
        </div>
      </div>
      {data.paid && (
        <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
          <div style={{ width: PX(80), display: 'flex', alignItems: 'center', marginTop: PX(1.5) }}>
            <span style={{ flex: 1, textAlign: 'right', paddingRight: PX(3), fontSize: PX(3.1), color: '#16a34a', fontWeight: 700 }}>Paid:</span>
            <span style={{ width: amtW, textAlign: 'right', paddingRight: PX(1.5), fontSize: PX(3.1), color: '#16a34a', fontWeight: 700 }}>{data.paid}</span>
          </div>
        </div>
      )}
      {data.balance && (
        <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
          <div style={{ width: PX(80), display: 'flex', alignItems: 'center', marginTop: PX(1) }}>
            <span style={{ flex: 1, textAlign: 'right', paddingRight: PX(3), fontSize: PX(3.1), color: '#dc2626', fontWeight: 700 }}>Balance Due:</span>
            <span style={{ width: amtW, textAlign: 'right', paddingRight: PX(1.5), fontSize: PX(3.1), color: '#dc2626', fontWeight: 700 }}>{data.balance}</span>
          </div>
        </div>
      )}
    </div>
  )
}

function LiveNotes({ data }: { data: LiveDocData }) {
  if (!data.notes) return null
  return (
    <div style={{ margin: `${PX(3)}px ${PX(14)}px 0`, fontFamily: FONT }}>
      <div style={{ fontSize: PX(3.2), fontWeight: 700, color: '#333', marginBottom: PX(1) }}>Notes</div>
      <div style={{ fontSize: PX(2.8), color: '#888', lineHeight: 1.6, whiteSpace: 'pre-wrap' }}>{data.notes}</div>
    </div>
  )
}

function LivePointsInfo({ data }: { data: LiveDocData }) {
  if (!data.pointsEarned && !data.pointsBalance && !data.pointsReloaded && !data.pointsRefunded) return null
  const name = data.pointsName ?? 'Points'
  const m = PX(14); const amtW = PX(32)
  const row = (label: string, value: string) => (
    <div style={{ display: 'flex', alignItems: 'center', padding: `${PX(0.8)}px 0` }}>
      <span style={{ flex: 1, textAlign: 'right', paddingRight: PX(3), fontSize: PX(3.1), fontWeight: 700, color: '#92400e' }}>{label}</span>
      <span style={{ width: amtW, textAlign: 'right', paddingRight: PX(1.5), fontSize: PX(3.1), fontWeight: 700, color: '#92400e' }}>{value}</span>
    </div>
  )
  return (
    <div style={{ margin: `${PX(1.5)}px ${m}px 0`, fontFamily: FONT }}>
      <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
        <div style={{ width: PX(80), backgroundColor: '#fffbeb', border: '1px solid #fde68a', padding: `${PX(0.8)}px 0` }}>
          {data.pointsReloaded && row(`★ ${name} reloaded`, `+${data.pointsReloaded}`)}
          {data.pointsRefunded && row(`★ ${name} refunded`, `+${data.pointsRefunded}`)}
          {data.pointsEarned  && row(`★ ${name} earned`,  `+${data.pointsEarned}`)}
          {data.pointsBalance && row(`★ ${name} balance`, data.pointsBalance)}
        </div>
      </div>
    </div>
  )
}

function LivePaymentInfo({ cfg, isSalary }: { cfg: PDFTemplateConfig; isSalary?: boolean }) {
  if (isSalary) return null
  if (cfg.show_payment_info === false) return null
  if (!cfg.bank_account_info) return null
  return (
    <div style={{ margin: `${PX(3)}px ${PX(14)}px ${PX(3)}px`, fontFamily: FONT }}>
      <div style={{ fontSize: PX(3.2), fontWeight: 700, color: '#333', marginBottom: PX(1) }}>Payment Information</div>
      <div style={{ fontSize: PX(2.8), color: '#888', lineHeight: 1.7, whiteSpace: 'pre-wrap' }}>{cfg.bank_account_info}</div>
    </div>
  )
}

// ─── Live template renderers (real data, same layouts as preview) ─────────────

function LiveClassic({ cfg, company, data }: { cfg: PDFTemplateConfig; company: CompanyInfo; data: LiveDocData }) {
  const accent = cfg.header_color ?? '#374151'; const m = PX(14)
  const showLogo = cfg.show_logo !== false; const showCo = cfg.show_company_details !== false
  const showSoc = cfg.show_social_details !== false; const showTax = cfg.show_tax_ids !== false
  return (
    <div style={{ width: PAPER_W, minHeight: PAPER_H, backgroundColor: '#fff', fontFamily: FONT, paddingBottom: BOT_GAP * 2 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', padding: `${TOP_GAP}px ${m}px 0` }}>
        <div>
          {showLogo && <LogoBox company={company} accent={accent} logoSize={cfg.logo_size ?? 100} />}
          {showCo && <div style={{ marginTop: showLogo ? PX(3) : 0 }}><CompanyBlock company={company} showSocial={showSoc} showTaxIds={showTax} /></div>}
        </div>
        <div style={{ textAlign: 'right' }}>
          <div style={{ fontSize: PX(11), fontWeight: 700, color: '#1a1a1a', lineHeight: 1 }}>{data.label}</div>
        </div>
      </div>
      <div style={{ margin: `${PX(3)}px ${m}px`, height: 1, backgroundColor: '#ddd' }} />
      <div style={{ margin: `${PX(3)}px ${m}px ${PX(4)}px`, backgroundColor: '#f5f5f5', display: 'flex', alignItems: 'flex-start' }}>
        <div style={{ flex: 1 }}><LiveParty data={data} bg="transparent" /></div>
        <div style={{ padding: `${PX(2)}px ${PX(3)}px` }}><LiveMeta data={data} /></div>
      </div>
      <LiveTable data={data} headBg={accent} />
      <LiveTotals data={data} accent={accent} />
      <LivePointsInfo data={data} />
      <LiveNotes data={data} />
      <LivePaymentInfo cfg={cfg} isSalary={data.isSalary} />
    </div>
  )
}

function LiveModern({ cfg, company, data }: { cfg: PDFTemplateConfig; company: CompanyInfo; data: LiveDocData }) {
  const accent = cfg.header_color ?? '#374151'; const m = PX(14)
  const showLogo = cfg.show_logo !== false; const showCo = cfg.show_company_details !== false
  const showSoc = cfg.show_social_details !== false; const showTax = cfg.show_tax_ids !== false
  return (
    <div style={{ width: PAPER_W, minHeight: PAPER_H, backgroundColor: '#fff', fontFamily: FONT, paddingBottom: BOT_GAP * 2 }}>
      <div style={{ display: 'flex', alignItems: 'flex-start', padding: `${TOP_GAP}px ${m}px 0` }}>
        <div style={{ flex: 1 }}>{showLogo && <LogoBox company={company} accent={accent} logoSize={cfg.logo_size ?? 100} />}</div>
        {showCo && <CompanyBlock company={company} align="right" showSocial={showSoc} showTaxIds={showTax} />}
      </div>
      <div style={{ padding: `${PX(2)}px ${m}px 0` }}>
        <div style={{ fontSize: PX(9.5), fontWeight: 700, color: '#1a1a1a', lineHeight: 1 }}>{data.label}</div>
      </div>
      <div style={{ margin: `${PX(2.5)}px ${m}px`, height: 0.7, backgroundColor: '#ddd' }} />
      <div style={{ margin: `${PX(3)}px ${m}px ${PX(4)}px`, backgroundColor: '#f5f5f5', display: 'flex', alignItems: 'flex-start' }}>
        <div style={{ width: PX(90) }}><LiveParty data={data} bg="transparent" /></div>
        <div style={{ flex: 1, padding: `${PX(2)}px ${PX(3)}px` }}><LiveMeta data={data} /></div>
      </div>
      <LiveTable data={data} headBg={accent} />
      <LiveTotals data={data} accent={accent} />
      <LivePointsInfo data={data} />
      <LiveNotes data={data} />
      <LivePaymentInfo cfg={cfg} isSalary={data.isSalary} />
    </div>
  )
}

function LiveCompact({ cfg, company, data }: { cfg: PDFTemplateConfig; company: CompanyInfo; data: LiveDocData }) {
  const accent = cfg.header_color ?? '#374151'; const m = PX(14)
  const showLogo = cfg.show_logo !== false; const showCo = cfg.show_company_details !== false
  const showSoc = cfg.show_social_details !== false; const showTax = cfg.show_tax_ids !== false
  return (
    <div style={{ width: PAPER_W, minHeight: PAPER_H, backgroundColor: '#fff', fontFamily: FONT, paddingBottom: BOT_GAP * 2 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', padding: `${TOP_GAP}px ${m}px 0` }}>
        <div>
          <div style={{ fontSize: PX(9), fontWeight: 700, color: '#1a1a1a', lineHeight: 1 }}>{data.label}</div>
          {showCo && <div style={{ marginTop: PX(2) }}><CompanyBlock company={company} showSocial={showSoc} showTaxIds={showTax} /></div>}
        </div>
        {showLogo && <LogoBox company={company} accent={accent} logoSize={cfg.logo_size ?? 100} />}
      </div>
      <div style={{ margin: `${PX(3)}px ${m}px`, height: 1, backgroundColor: '#ddd' }} />
      <div style={{ margin: `${PX(3)}px ${m}px ${PX(4)}px`, backgroundColor: '#f5f5f5', display: 'flex', alignItems: 'flex-start' }}>
        <div style={{ flex: 1 }}><LiveParty data={data} bg="transparent" /></div>
        <div style={{ padding: `${PX(2)}px ${PX(3)}px` }}><LiveMeta data={data} /></div>
      </div>
      <LiveTable data={data} headBg={accent} />
      <LiveTotals data={data} accent={accent} />
      <LivePointsInfo data={data} />
      <LiveNotes data={data} />
      <LivePaymentInfo cfg={cfg} isSalary={data.isSalary} />
    </div>
  )
}

function LiveProfessional({ cfg, company, data }: { cfg: PDFTemplateConfig; company: CompanyInfo; data: LiveDocData }) {
  const accent = cfg.header_color ?? '#374151'; const m = PX(14)
  const showLogo = cfg.show_logo !== false; const showCo = cfg.show_company_details !== false
  const showSoc = cfg.show_social_details !== false; const showTax = cfg.show_tax_ids !== false
  return (
    <div style={{ width: PAPER_W, minHeight: PAPER_H, backgroundColor: '#fff', fontFamily: FONT, paddingBottom: BOT_GAP * 2 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', padding: `${TOP_GAP}px ${m}px 0` }}>
        {showLogo && <LogoBox company={company} accent={accent} logoSize={cfg.logo_size ?? 100} />}
        {showCo && <CompanyBlock company={company} align="right" showSocial={showSoc} showTaxIds={showTax} />}
      </div>
      <div style={{ padding: `${PX(4)}px ${m}px 0` }}>
        <div style={{ fontSize: PX(9), fontWeight: 700, color: '#1a1a1a', lineHeight: 1 }}>{data.label.charAt(0) + data.label.slice(1).toLowerCase()}</div>
      </div>
      <div style={{ margin: `${PX(3)}px ${m}px`, height: 2, backgroundColor: '#1a1a1a' }} />
      <div style={{ margin: `${PX(3)}px ${m}px ${PX(4)}px`, backgroundColor: '#f5f5f5', display: 'flex', alignItems: 'flex-start' }}>
        <div style={{ flex: 1 }}><LiveParty data={data} bg="transparent" labelOverride="BILL TO" /></div>
        <div style={{ padding: `${PX(2)}px ${PX(3)}px` }}><LiveMeta data={data} /></div>
      </div>
      <LiveTable data={data} headBg={accent} />
      <LiveTotals data={data} accent={accent} />
      <LivePointsInfo data={data} />
      <LiveNotes data={data} />
      <LivePaymentInfo cfg={cfg} isSalary={data.isSalary} />
    </div>
  )
}

function LiveStripe({ cfg, company, data }: { cfg: PDFTemplateConfig; company: CompanyInfo; data: LiveDocData }) {
  const accent = cfg.header_color ?? '#374151'; const m = PX(14)
  const showLogo = cfg.show_logo !== false; const showCo = cfg.show_company_details !== false
  const showSoc = cfg.show_social_details !== false; const showTax = cfg.show_tax_ids !== false
  return (
    <div style={{ width: PAPER_W, minHeight: PAPER_H, backgroundColor: '#fff', fontFamily: FONT, paddingBottom: BOT_GAP * 2, position: 'relative' }}>
      <div style={{ position: 'absolute', left: 0, top: 0, width: PX(6), height: '100%', backgroundColor: accent }} />
      <div style={{ display: 'flex', justifyContent: 'space-between', padding: `${TOP_GAP}px ${m}px 0` }}>
        <div>
          {showLogo && <LogoBox company={company} accent={accent} logoSize={cfg.logo_size ?? 100} />}
          {showCo && <div style={{ marginTop: showLogo ? PX(2) : 0 }}><CompanyBlock company={company} showSocial={showSoc} showTaxIds={showTax} /></div>}
        </div>
        <div style={{ textAlign: 'right' }}>
          <div style={{ fontSize: PX(11), fontWeight: 700, color: '#1a1a1a', lineHeight: 1 }}>{data.label}</div>
        </div>
      </div>
      <div style={{ margin: `${PX(3)}px ${m}px ${PX(4)}px`, backgroundColor: '#f5f5f5', display: 'flex', alignItems: 'flex-start' }}>
        <div style={{ flex: 1 }}><LiveParty data={data} bg="transparent" /></div>
        <div style={{ padding: `${PX(2)}px ${PX(3)}px` }}><LiveMeta data={data} /></div>
      </div>
      <LiveTable data={data} headBg={accent} />
      <LiveTotals data={data} accent={accent} />
      <LivePointsInfo data={data} />
      <LiveNotes data={data} />
      <LivePaymentInfo cfg={cfg} isSalary={data.isSalary} />
    </div>
  )
}

// ─── Receipt template (80 mm thermal paper) ──────────────────────────────────

function LiveReceipt({ cfg, company, data }: { cfg: PDFTemplateConfig; company: CompanyInfo; data: LiveDocData }) {
  const accent   = cfg.header_color ?? '#374151'
  const m        = RPX(5)   // 5 mm side margin
  const showLogo = cfg.show_logo !== false
  const showCo   = cfg.show_company_details !== false
  const showSoc  = cfg.show_social_details !== false
  const showTax  = cfg.show_tax_ids !== false
  const LH       = `${RPX(5)}px`

  const noPrefix = (val: string | undefined, prefix: string) => {
    if (!val) return ''; const t = val.trim()
    return t.toLowerCase().startsWith(prefix.toLowerCase()) ? t.slice(prefix.length).trim() : t
  }
  const coLines: string[] = []
  const pushL = (t: string) => { const v = t.trim(); if (v) coLines.push(v) }
  if (company.reg)    pushL(`Reg: ${noPrefix(company.reg, 'Reg:')}`)
  if (company.address) company.address.split(/\r?\n/).filter(l => l.trim()).forEach(pushL)
  if (showTax && company.tin) pushL(`TIN: ${noPrefix(company.tin, 'TIN:')}`)
  if (showTax && company.sst) pushL(`SST: ${noPrefix(company.sst, 'SST:')}`)
  const contactLine = [
    company.phone && `TEL: ${noPrefix(company.phone, 'Tel:')}`,
    company.email && noPrefix(company.email, 'Email:'),
  ].filter(Boolean).join(' | ')
  if (contactLine) pushL(contactLine)
  if (showSoc) {
    const soc = [
      company.facebook  && `FB: ${company.facebook}`,
      company.instagram && `IG: ${company.instagram}`,
      company.tiktok    && `TikTok: ${company.tiktok}`,
    ].filter(Boolean).join('  |  ')
    if (soc) pushL(soc)
  }

  return (
    <div style={{ width: RECEIPT_W, backgroundColor: '#fff', fontFamily: FONT, paddingBottom: RPX(6) }}>

      {/* ── Company header — centred ── */}
      <div style={{ textAlign: 'center', padding: `${RPX(8)}px ${m}px 0` }}>
        {showLogo && (
          <div style={{ display: 'flex', justifyContent: 'center', marginBottom: RPX(2) }}>
            <LogoBox company={company} accent={accent} logoSize={cfg.logo_size ?? 100} />
          </div>
        )}
        {showCo && (
          <div style={{ marginTop: showLogo ? RPX(1.5) : 0 }}>
            {company.name && (
              <div style={{ fontWeight: 700, fontSize: RPX(5.5), color: '#1a1a1a', marginBottom: RPX(1.5) }}>
                {company.name}
              </div>
            )}
            <div style={{ fontSize: RPX(2.8), color: '#686868', lineHeight: LH, whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
              {coLines.join('\n')}
            </div>
          </div>
        )}
      </div>

      {/* ── Divider ── */}
      <div style={{ margin: `${RPX(3)}px ${m}px`, height: 1, backgroundColor: '#ddd' }} />

      {/* ── Prominent total ── */}
      <div style={{ textAlign: 'center', padding: `${RPX(2)}px ${m}px ${RPX(3)}px` }}>
        <div style={{ fontSize: RPX(9), fontWeight: 700, color: '#1a1a1a', lineHeight: 1 }}>{data.total}</div>
        <div style={{ fontSize: RPX(3.8), color: '#888', marginTop: RPX(1.5) }}>Total</div>
      </div>

      {/* ── Divider ── */}
      <div style={{ margin: `0 ${m}px ${RPX(3)}px`, height: 1, backgroundColor: '#ddd' }} />

      {/* ── Customer info ── */}
      {(data.partyName || data.partyPhone || data.partyEmail || data.partyAddress) && (
        <div style={{ margin: `0 ${m}px ${RPX(3)}px`, fontFamily: FONT }}>
          {data.partyName    && <div style={{ fontSize: RPX(3.2), color: '#1a1a1a', marginBottom: RPX(0.8) }}>Customer: {data.partyName}</div>}
          {data.partyPhone   && <div style={{ fontSize: RPX(3), color: '#686868', marginBottom: RPX(0.5) }}>{data.partyPhone}</div>}
          {data.partyEmail   && <div style={{ fontSize: RPX(3), color: '#686868', marginBottom: RPX(0.5) }}>{data.partyEmail}</div>}
          {data.partyAddress && <div style={{ fontSize: RPX(3), color: '#686868' }}>{data.partyAddress}</div>}
        </div>
      )}

      {/* ── Line items ── */}
      <div style={{ margin: `0 ${m}px`, fontFamily: FONT }}>
        {data.rows.map((r, i) => (
          <div key={i} style={{ marginBottom: RPX(2.5) }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
              <div style={{ fontSize: RPX(3.5), fontWeight: 600, color: '#1a1a1a', flex: 1, paddingRight: RPX(2) }}>{r.desc}</div>
              <div style={{ fontSize: RPX(3.5), fontWeight: 600, color: '#1a1a1a' }}>{r.amt}</div>
            </div>
            <div style={{ fontSize: RPX(2.8), color: '#888', marginTop: RPX(0.5) }}>{r.qty} × {r.rate}</div>
          </div>
        ))}
      </div>

      {/* ── Divider ── */}
      <div style={{ margin: `${RPX(1)}px ${m}px ${RPX(2)}px`, height: 1, backgroundColor: '#ddd' }} />

      {/* ── Total row ── */}
      <div style={{ margin: `0 ${m}px ${RPX(1.5)}px`, display: 'flex', justifyContent: 'space-between', fontFamily: FONT }}>
        <div style={{ fontSize: RPX(4), fontWeight: 700, color: '#1a1a1a' }}>Total</div>
        <div style={{ fontSize: RPX(4), fontWeight: 700, color: '#1a1a1a' }}>{data.total}</div>
      </div>

      {/* ── Payment & balance ── */}
      {data.paid && (
        <div style={{ margin: `0 ${m}px ${RPX(1)}px`, display: 'flex', justifyContent: 'space-between', fontFamily: FONT }}>
          <div style={{ fontSize: RPX(3.5), color: '#1a1a1a' }}>Payment</div>
          <div style={{ fontSize: RPX(3.5), color: '#1a1a1a' }}>{data.paid}</div>
        </div>
      )}
      {data.balance && (
        <div style={{ margin: `0 ${m}px`, display: 'flex', justifyContent: 'space-between', fontFamily: FONT }}>
          <div style={{ fontSize: RPX(3.5), fontWeight: 700, color: '#dc2626' }}>Balance Due</div>
          <div style={{ fontSize: RPX(3.5), fontWeight: 700, color: '#dc2626' }}>{data.balance}</div>
        </div>
      )}

      {/* ── Points reloaded / refunded / earned / balance ── */}
      {(data.pointsEarned || data.pointsBalance || data.pointsReloaded || data.pointsRefunded) && (
        <div style={{ margin: `${RPX(2)}px ${m}px`, fontFamily: FONT, backgroundColor: '#fffbeb', border: '1px solid #fde68a', padding: `${RPX(1.5)}px ${RPX(2)}px`, borderRadius: RPX(1) }}>
          {data.pointsReloaded && (
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: `${RPX(0.3)}px 0` }}>
              <div style={{ fontSize: RPX(3), fontWeight: 700, color: '#92400e' }}>&#9733; {data.pointsName ?? 'Points'} reloaded</div>
              <div style={{ fontSize: RPX(3), fontWeight: 700, color: '#92400e' }}>+{data.pointsReloaded}</div>
            </div>
          )}
          {data.pointsRefunded && (
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: `${RPX(0.3)}px 0` }}>
              <div style={{ fontSize: RPX(3), fontWeight: 700, color: '#92400e' }}>&#9733; {data.pointsName ?? 'Points'} refunded</div>
              <div style={{ fontSize: RPX(3), fontWeight: 700, color: '#92400e' }}>+{data.pointsRefunded}</div>
            </div>
          )}
          {data.pointsEarned && (
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: `${RPX(0.3)}px 0` }}>
              <div style={{ fontSize: RPX(3), fontWeight: 700, color: '#92400e' }}>&#9733; {data.pointsName ?? 'Points'} earned</div>
              <div style={{ fontSize: RPX(3), fontWeight: 700, color: '#92400e' }}>+{data.pointsEarned}</div>
            </div>
          )}
          {data.pointsBalance && (
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: `${RPX(0.3)}px 0` }}>
              <div style={{ fontSize: RPX(3), fontWeight: 700, color: '#92400e' }}>&#9733; {data.pointsName ?? 'Points'} balance</div>
              <div style={{ fontSize: RPX(3), fontWeight: 700, color: '#92400e' }}>{data.pointsBalance}</div>
            </div>
          )}
        </div>
      )}

      {/* ── Notes / thank-you (green italic) ── */}
      {data.notes && (
        <div style={{ margin: `${RPX(4)}px ${m}px`, textAlign: 'center', fontFamily: FONT }}>
          <div style={{ fontSize: RPX(3.2), color: '#16a34a', fontStyle: 'italic', lineHeight: 1.7, whiteSpace: 'pre-wrap' }}>
            {data.notes}
          </div>
        </div>
      )}

      {/* ── Payment information (centred) ── */}
      {cfg.show_payment_info !== false && cfg.bank_account_info && (
        <div style={{ margin: `${RPX(3)}px ${m}px`, textAlign: 'center', fontFamily: FONT }}>
          <div style={{ fontSize: RPX(3.2), fontWeight: 700, color: '#333', marginBottom: RPX(1) }}>Payment Information</div>
          <div style={{ fontSize: RPX(2.8), color: '#888', lineHeight: 1.7, whiteSpace: 'pre-wrap' }}>{cfg.bank_account_info}</div>
        </div>
      )}

      {/* ── Footer: date · receipt number ── */}
      <div style={{ margin: `${RPX(4)}px ${m}px 0`, display: 'flex', justifyContent: 'space-between', fontFamily: FONT, borderTop: '1px dashed #ddd', paddingTop: RPX(2) }}>
        <div style={{ fontSize: RPX(2.8), color: '#888' }}>{data.date}</div>
        <div style={{ fontSize: RPX(2.8), color: '#888' }}>#{data.number}</div>
      </div>
      {data.bookingId && (
        <div style={{ margin: `${RPX(1)}px ${m}px 0`, textAlign: 'center', fontFamily: FONT, fontSize: RPX(2.6), color: '#999' }}>
          Booking ID: {data.bookingId}
        </div>
      )}
    </div>
  )
}

// ─── Public export ────────────────────────────────────────────────────────────

export function LiveDocPreview({ cfg, company, data }: { cfg: PDFTemplateConfig; company: CompanyInfo; data: LiveDocData }) {
  const inner = (() => {
    if (cfg.document_label === 'receipt') return <LiveReceipt cfg={cfg} company={company} data={data} />
    switch (cfg.template) {
      case 'modern':       return <LiveModern       cfg={cfg} company={company} data={data} />
      case 'compact':      return <LiveCompact      cfg={cfg} company={company} data={data} />
      case 'professional': return <LiveProfessional cfg={cfg} company={company} data={data} />
      case 'stripe':       return <LiveStripe       cfg={cfg} company={company} data={data} />
      default:             return <LiveClassic      cfg={cfg} company={company} data={data} />
    }
  })()
  // `doc-sheet` keeps the rendered document on true light paper even when the
  // admin dashboard is in dark mode — it's a printed artifact, and the dark
  // theme's utility remaps are re-asserted back to light inside this marker.
  return <div className="doc-sheet">{inner}</div>
}

// ─── App: the same markup as HTML, shown in a WebView ─────────────────────────

const UNITLESS = new Set(['flex', 'flexGrow', 'flexShrink', 'fontWeight', 'lineHeight', 'opacity', 'order', 'zIndex', 'zoom'])
const VOID = new Set(['img', 'br', 'hr', 'input'])
const esc = (v: string) => v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

function cssOf(style: Record<string, any>): string {
  return Object.entries(style)
    .filter(([, v]) => v != null && v !== false && v !== '')
    .map(([k, v]) => `${k.replace(/[A-Z]/g, m => `-${m.toLowerCase()}`)}:${typeof v === 'number' && !UNITLESS.has(k) ? `${v}px` : v}`)
    .join(';')
}

/** React elements made of plain tags (as the Live* templates are) → HTML, the
 *  way react-dom would write them. Components are called as functions. */
export function renderHtml(node: ReactNode): string {
  if (node == null || typeof node === 'boolean') return ''
  if (typeof node === 'string' || typeof node === 'number') return esc(String(node))
  if (Array.isArray(node)) return node.map(renderHtml).join('')
  if (!isValidElement(node)) return ''
  const { type, props } = node as { type: any; props: Record<string, any> }
  if (type === Fragment) return renderHtml(props.children)
  if (typeof type === 'function') return renderHtml(type(props))
  if (typeof type !== 'string') return ''
  let attrs = ''
  for (const [k, v] of Object.entries(props)) {
    if (k === 'children' || v == null || v === false) continue
    if (k === 'style') { const c = cssOf(v); if (c) attrs += ` style="${esc(c)}"`; continue }
    attrs += ` ${k === 'className' ? 'class' : k}="${esc(String(v))}"`
  }
  if (VOID.has(type)) return `<${type}${attrs}>`
  return `<${type}${attrs}>${renderHtml(props.children)}</${type}>`
}

// Tailwind's base rules the web page has around the sheet (box sizing, no
// default borders / margins, body line height) so spacing comes out the same.
const BASE_CSS = `*,::before,::after{box-sizing:border-box;border-width:0;border-style:solid;border-color:#e5e7eb}
html,body{margin:0;padding:0;line-height:1.5;-webkit-text-size-adjust:100%}
img{display:block;max-width:100%}b{font-weight:bolder}
*{-webkit-print-color-adjust:exact!important;print-color-adjust:exact!important}`

// The web's PDF skips A4 slices that are all white (no pixel below 250 in any
// channel). Without the pixels, the same line is found from the markup: the
// lowest text, image, or non-white background / border on the sheet. Posted
// as 'c:<fraction of the sheet's height>'.
const INK_SCRIPT = `function ink(s){var m=/rgba?\\(([^)]+)\\)/.exec(s||'');if(!m)return false;var p=m[1].split(',').map(parseFloat);if(p.length>3&&!(p[3]>0))return false;return p[0]<250||p[1]<250||p[2]<250}
function c(){var d=document.getElementById('doc');if(!d||!window.ReactNativeWebView)return;var R=d.getBoundingClientRect();if(!(R.height>0))return;var max=R.top;
var w=document.createTreeWalker(d,5),n,r;while((n=w.nextNode())){if(n.nodeType===3){if(!n.textContent.trim())continue;var g=document.createRange();g.selectNodeContents(n);r=g.getBoundingClientRect()}
else{var t=n.tagName,k=getComputedStyle(n);if(k.display==='none'||k.visibility==='hidden')continue;
if(!(t==='IMG'||t==='svg'||t==='SVG'||t==='CANVAS'||k.backgroundImage!=='none'||ink(k.backgroundColor)||(parseFloat(k.borderTopWidth)>0&&ink(k.borderTopColor))||(parseFloat(k.borderBottomWidth)>0&&ink(k.borderBottomColor))||(parseFloat(k.borderLeftWidth)>0&&ink(k.borderLeftColor))||(parseFloat(k.borderRightWidth)>0&&ink(k.borderRightColor))))continue;r=n.getBoundingClientRect()}
if(r.height>0&&r.bottom>max)max=r.bottom}
window.ReactNativeWebView.postMessage('c:'+String(Math.min(1,(max-R.top)/R.height)))}`

/** The sheet in a scrolling grey area, scaled by `zoom` (the web's fit-to-width).
 *  `onMeasure` gets the sheet's height at its full paper width (px). */
export function LiveDocSheet({ cfg, company, data, width, zoom, onMeasure, onMeasureContent }: {
  cfg: PDFTemplateConfig; company: CompanyInfo; data: LiveDocData; width: number; zoom: number
  onMeasure?: (height: number) => void
  /** Where the last ink on the sheet ends (px at the paper width) — the web's
   *  PDF leaves out pages that are entirely white below it. */
  onMeasureContent?: (height: number) => void
}) {
  const logo = useTrimmedLogo(company.logoUrl)
  const sheet = renderHtml(<LiveDocPreview cfg={cfg} company={logo.url === company.logoUrl ? company : { ...company, logoUrl: logo.url }} data={data} />)
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<style>${BASE_CSS}
html,body{background:#f1f5f9}
body{display:flex;align-items:flex-start;justify-content:center;padding:24px 12px}
.sheet{box-shadow:0 25px 50px -12px rgba(0,0,0,.25);border-radius:2px;overflow:hidden;background:#fff}</style></head>
<body><div class="sheet" style="zoom:${zoom};width:${width}px"><div id="doc">${sheet}</div></div>
<script>(function(){function m(){var d=document.getElementById('doc');if(d&&window.ReactNativeWebView)d.offsetWidth&&window.ReactNativeWebView.postMessage(String(d.offsetHeight/d.offsetWidth));c()}
${INK_SCRIPT}
window.addEventListener('load',m);setTimeout(m,300);setTimeout(m,1500)})()</script></body></html>`
  return (
    <View style={{ flex: 1, backgroundColor: '#f1f5f9' }}>
      {logo.host}
      <WebView originWhitelist={['*']} source={{ html }} style={{ flex: 1, backgroundColor: '#f1f5f9' }}
        onMessage={e => {
          const d = String(e.nativeEvent.data)
          if (d.startsWith('c:')) { const f = Number(d.slice(2)); if (f > 0) onMeasureContent?.(f * width); return }
          const r = Number(d); if (r > 0) onMeasure?.(r * width)
        }}
        showsVerticalScrollIndicator={false} showsHorizontalScrollIndicator={false} setBuiltInZoomControls={false} />
    </View>
  )
}

/** The sheet as a page for printing / PDF, matching the web:
 *  - 'print': A4 portrait, no margin, the 560 px sheet scaled to the page
 *    width (web handlePrint: scale 1.418 = 794 px A4 width ÷ 560).
 *  - 'a4': the web's PDF (captureDocPdf) — the sheet across A4's width,
 *    running onto more pages if longer.
 *  - 'receipt': 80 mm wide, as tall as the receipt (one page).
 *  Print pages use 96 CSS px per inch, so A4 (210 mm) is 794 px and 80 mm is
 *  302 px; the sheet is zoomed to fill that width. */
export function docPageHtml(cfg: PDFTemplateConfig, company: CompanyInfo, data: LiveDocData, kind: 'print' | 'a4' | 'receipt', receiptHeightMm?: number, contentHeightPx?: number): string {
  const sheetW = kind === 'receipt' ? RECEIPT_W : 560
  const page = kind === 'receipt' ? `80mm ${Math.ceil(receiptHeightMm ?? 200)}mm` : 'A4 portrait'
  const zoom = kind === 'receipt' ? (80 / 25.4 * 96) / RECEIPT_W : 1.418
  const sheet = renderHtml(<LiveDocPreview cfg={cfg} company={company} data={data} />)
  // 'a4' (the web's PDF): only as many A4 pages as reach the last ink on the
  // sheet (contentHeightPx, at the 560 px paper width), so no white page is
  // added after it — the web drops all-white slices after the first page.
  const A4_PX = (297 / 25.4) * 96
  const pages = kind === 'a4' && contentHeightPx && contentHeightPx > 0
    ? Math.max(1, Math.ceil((contentHeightPx * zoom) / A4_PX - 0.002)) : 0
  const clip = pages ? `<div style="height:${Math.floor(pages * A4_PX) - 1}px;overflow:hidden">` : '<div>'
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<style>${BASE_CSS}
@page{size:${page};margin:0}
html,body{background:#fff}
.sheet{width:${sheetW}px;zoom:${zoom};background:#fff}</style></head>
<body>${clip}<div class="sheet">${sheet}</div></div></body></html>`
}
