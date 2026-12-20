// The web's components/billing/pdfTemplates.ts pieces Settings → Billing uses:
// TEMPLATE_PREVIEWS (verbatim) and DEFAULT_TEMPLATE_CONFIGS (already ported in
// billingDocBuilder.ts, re-exported here). The jsPDF salary-slip builders are
// left out: the app makes no PDFs.
import type { PDFTemplate } from './types'
export { DEFAULT_TEMPLATE_CONFIGS } from './billingDocBuilder'

// ─── Template Previews (used in Settings cards) ───────────────────────────────

export const TEMPLATE_PREVIEWS: Record<PDFTemplate, { name: string; description: string; colors: string[] }> = {
  classic:      { name: 'Classic',      description: 'Traditional layout with logo left, title right, bill-to highlight', colors: ['#374151', '#374151', '#f5f5f5'] },
  modern:       { name: 'Modern',       description: 'Bold INVOICE title, company right, dark totals bar',               colors: ['#374151', '#374151', '#f9fafb'] },
  compact:      { name: 'Compact',      description: 'Tight header, logo right-aligned, minimal whitespace',             colors: ['#374151', '#374151', '#f9fafb'] },
  professional: { name: 'Professional', description: 'Title-case header, thick divider, clean bill-to block',           colors: ['#374151', '#374151', '#f9fafb'] },
  stripe:       { name: 'Stripe',       description: 'Colour accent sidebar, striped table rows, bold typography',      colors: ['#374151', '#374151', '#f9fafb'] },
}
