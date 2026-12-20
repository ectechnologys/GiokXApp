// The web Billing page's document view (DocViewModal): the bill drawn on its
// paper sheet (shrunk to fit the width), with the Booking ID and loyalty
// points lines worked out exactly as on the web, and Edit / Email / Print /
// Download PDF. Print and the PDF use the same sheet HTML as the preview, laid
// out as the web's print (A4, no margin) and PDF (A4; receipt 80 mm wide and as
// tall as the receipt), then the PDF is shared under the web's file name.
import { useQuery } from '@tanstack/react-query';
import { Download, FileText, Mail, Pencil, Printer, X } from 'lucide-react-native';
import { useMemo, useState } from 'react';
import { Linking, Modal as RNModal, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { File, Paths } from 'expo-file-system';
import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';
import { tell } from '../../dialogs';
import { supabase } from '../../supabase';
import { gray } from '../../ui';
import { extractBookingUuid, extractBookingUuids, formatBookingId } from '../../web/bookingId';
import { useSettings } from '../../web/data';
import { applyPointsLines, billKindOf, buildCompanyInfo, buildLiveDocData, getBillingConfig, isMemberForBillGate, memberEarnBase } from '../../web/billingDocBuilder';
import { useTrimmedLogoUrl } from '../../web/trimLogo';
import { DOC_TITLES_MAP } from './DocForms';
import { Button } from './kit';
import { docPageHtml, LiveDocSheet, RECEIPT_W, type CompanyInfo } from './LiveDocPreview';

export function DocViewModal({
  tenantId, doc, docType, onClose, onEdit,
}: {
  tenantId: string; doc: any; docType: string
  onClose: () => void; onEdit: () => void
}) {
  const insets = useSafeAreaInsets()
  const { data: settings } = useSettings(tenantId)
  // Scale the fixed-width document sheet down to fit the preview area (mobile).
  const [areaW, setAreaW] = useState(0)
  const [pdfLoading,   setPdfLoading]   = useState(false)
  const [printLoading, setPrintLoading] = useState(false)
  // The receipt's height at its 320 px paper width (from the preview), so its
  // PDF page is exactly as tall as the receipt, as on the web.
  const [sheetH, setSheetH] = useState(0)
  // Where the last ink on the sheet ends (px at the paper width), so the A4
  // PDF stops there instead of adding a white page (web captureDocPdf).
  const [contentH, setContentH] = useState(0)

  // Resolve the Booking ID:
  //   1. Primary: the `booking:[uuid]` marker embedded in notes (set when billing is
  //      auto-generated from an appointment).
  //   2. Fallback: look up an appointment matching this bill by customer phone + date,
  //      so older bills (created before the marker was reliably stamped, or edited)
  //      still surface a Booking ID.
  // Points-reload invoices (notes `"<points name> reload"`) aren't bookings at
  // all — skip the fallback or it pins some unrelated appointment's ID on them.
  const noteBookingUuid = extractBookingUuid(doc.notes)
  // Membership fee invoices ("Membership Signup"/"Membership Extension") aren't
  // bookings either — skip the appointment fallback so it doesn't pin an
  // unrelated appointment's date on them (which would fake a "points earned"
  // line). Signup never earns; only an EXTENSION (customer was already a
  // member when they paid) earns loyalty points.
  const isReloadDoc = /\breload$/i.test(String(doc.notes ?? '').trim())
  const { membershipKind } = billKindOf(doc.notes)
  const isMembershipDoc = membershipKind !== null
  const { data: fallbackBookingUuid = null } = useQuery({
    queryKey: ['booking-for-doc', tenantId, doc.id, noteBookingUuid],
    enabled: !noteBookingUuid && !isReloadDoc && !isMembershipDoc && !!tenantId && (!!doc.customer_phone || !!doc.customer_name),
    staleTime: 5 * 60 * 1000,
    queryFn: async () => {
      const phoneDigits = (doc.customer_phone ?? '').replace(/\D/g, '').slice(-8)
      const billDate = doc.date
      let q = supabase
        .from('appointments').select('id,appointment_date,guest_phone,guest_name')
        .eq('tenant_id', tenantId)
        .order('appointment_date', { ascending: false })
        .limit(5)
      if (phoneDigits) q = q.ilike('guest_phone', `%${phoneDigits}%`)
      else if (doc.customer_name) q = q.ilike('guest_name', doc.customer_name)
      const { data } = await q
      if (!data?.length) return null
      // Prefer an exact date match, otherwise the most recent appointment before the bill.
      const exact = billDate ? data.find(a => a.appointment_date === billDate) : null
      return (exact ?? data[0]).id as string
    },
  })
  const resolvedBookingUuid = noteBookingUuid ?? fallbackBookingUuid

  // Pre-fetch customer's points balance (cached by React Query — instant on repeat views).
  //
  // The doc's customer_phone is stored as "<country-code> <number>" (e.g. "+60 129775922"),
  // while customers.phone stores just the national number (the country code is a separate
  // `phone_country_code` column). A strict .eq() never matches, so we look up by the last
  // 8 digits — same pattern as billingPointsOnSave and the appointment customer lookup.
  const custKey = doc.customer_phone || doc.customer_name || doc.payee_name || ''
  // Refund docs also need the customer's coin balance — for the "★ refunded"
  // + "★ balance" lines applyPointsLines adds in place of a "Balance Due".
  const showPoints = docType === 'invoice' || docType === 'cashbill' || docType === 'refund'
  // Fetch coins + membership info together so the "Points earned" line
  // can be gated by the same date-window rule used everywhere else.
  const { data: customerMemb } = useQuery({
    queryKey: ['customer-coins', tenantId, custKey],
    queryFn: async () => {
      const name  = doc.customer_name ?? doc.payee_name ?? ''
      const phone = doc.customer_phone ?? ''
      const phoneDigits = phone.replace(/\D/g, '').slice(-8)
      const select = 'c_coins, is_member, c_coins_start, c_coins_expires'

      // Try phone first (most specific) …
      if (phoneDigits) {
        const { data } = await supabase
          .from('customers').select(select)
          .eq('tenant_id', tenantId)
          .ilike('phone', `%${phoneDigits}%`)
          .limit(1).maybeSingle()
        if (data) return data
      }
      // … fall back to name (case-insensitive).
      if (name) {
        const { data } = await supabase
          .from('customers').select(select)
          .eq('tenant_id', tenantId)
          .ilike('name', name)
          .limit(1).maybeSingle()
        if (data) return data
      }
      return null
    },
    enabled: showPoints && !!custKey,
    staleTime: 30_000,
  })
  // Look up the bill's booking_date so the "Points earned" gate matches
  // the global rule: earn only when the booking falls inside the
  // customer's [start, expires] membership window AND is_member is on.
  // A COMBINED invoice covers several bookings on different dates, so every
  // linked booking's date is fetched and each is judged on its own — the
  // earned line then shows points for the member visits only.
  const billBookingIds = useMemo(() => extractBookingUuids(doc.notes), [doc.notes])
  const { data: bookingRows } = useQuery({
    queryKey: ['bill-booking-dates', billBookingIds.join(','), resolvedBookingUuid],
    queryFn: async () => {
      const ids = billBookingIds.length ? billBookingIds : (resolvedBookingUuid ? [resolvedBookingUuid] : [])
      if (!ids.length) return []
      const { data } = await supabase
        .from('bookings').select('id, booking_date').in('id', ids)
      return (data ?? []) as Array<{ id: string; booking_date: string | null }>
    },
    enabled: showPoints && (billBookingIds.length > 0 || !!resolvedBookingUuid),
    staleTime: 60_000,
  })
  const bookingDate = (bookingRows ?? []).find(b => b.id === resolvedBookingUuid)?.booking_date
    ?? (bookingRows ?? [])[0]?.booking_date ?? null

  const billingCfg = getBillingConfig(settings ?? {})
  const companyRaw: CompanyInfo = buildCompanyInfo(settings)
  // Print / PDF use the logo with its transparent edges trimmed, as the
  // preview does (web: useTrimmedLogoUrl in LogoBox).
  const logo = useTrimmedLogoUrl(companyRaw.logoUrl)
  const company: CompanyInfo = logo.url === companyRaw.logoUrl ? companyRaw : { ...companyRaw, logoUrl: logo.url }

  // Fit-to-width: shrink the sheet if the preview area is narrower than it.
  // baseZoom preserves the desktop look (full docs previewed at 0.85); on a
  // narrow phone we shrink further so the whole sheet is visible with no scroll.
  const docW = billingCfg.document_label === 'receipt' ? RECEIPT_W : 560
  const baseZoom = billingCfg.document_label === 'receipt' ? 1 : 0.85
  const fitScale = areaW > 0 ? Math.min(baseZoom, (areaW - 24) / docW) : baseZoom

  // Build live data with points info — the points lines come from the SHARED
  // applyPointsLines (billingDocBuilder), the same function the customer
  // /account download uses, so both are always assembled identically.
  const liveData = useMemo(() => {
    const base = buildLiveDocData(doc, docType, settings)
    // Header Booking ID is LEGACY-ONLY (current bills carry BK-… on each service
    // line, so buildLiveDocData leaves it empty). The resolved-uuid fallback
    // covers legacy docs whose notes lack the booking marker entirely.
    const linesCarryBk = ((doc.items ?? []) as any[]).some((i: any) => String(i.description ?? '').includes('BK-'))
    if (!linesCarryBk && !base.bookingId && resolvedBookingUuid && extractBookingUuids(doc.notes).length <= 1) {
      base.bookingId = formatBookingId(resolvedBookingUuid)
    }
    // Gate date mirrors isMemberForBill: booking date for booking bills; issue
    // date for reload / membership-extension bills; null (no earn) otherwise.
    const gateDate = bookingDate ?? ((isReloadDoc || membershipKind === 'extend') ? ((doc.date as string | null) ?? null) : null)
    // Multi-booking bill: split the earning amount across the bookings that
    // qualify, so the line matches the points actually credited.
    const rows = bookingRows ?? []
    const earnBase = rows.length > 1
      ? memberEarnBase(
          Number(doc.total) || 0,
          (doc.items ?? []) as Array<{ amount?: number | null; appointment_id?: string | null }>,
          rows.map(r => r.id),
          new Set(rows.filter(r => isMemberForBillGate(customerMemb as any, r.booking_date)).map(r => r.id)),
        )
      : null
    return applyPointsLines(base, doc, docType, settings, customerMemb as any, gateDate, { isReloadDoc, earnBase })
  }, [doc, docType, settings, customerMemb, bookingDate, bookingRows, membershipKind, resolvedBookingUuid, isReloadDoc])

  const isReceipt = billingCfg.document_label === 'receipt'

  // Web: html2canvas capture → jsPDF (A4, or 80 mm × content height for a
  // receipt), saved as `<number>.pdf`. App: the same sheet printed to a PDF,
  // then shared (save to Files / Drive, send …) under that name.
  const handlePDF = async () => {
    setPdfLoading(true)
    try {
      const mmToPt = (mm: number) => (mm / 25.4) * 72
      const receiptMm = (sheetH > 0 ? sheetH : 800) * (80 / RECEIPT_W)
      const { uri } = await Print.printToFileAsync(isReceipt
        ? { html: docPageHtml(billingCfg, company, liveData, 'receipt', receiptMm), width: mmToPt(80), height: mmToPt(receiptMm), margins: { top: 0, right: 0, bottom: 0, left: 0 } }
        : { html: docPageHtml(billingCfg, company, liveData, 'a4', undefined, contentH), width: mmToPt(210), height: mmToPt(297), margins: { top: 0, right: 0, bottom: 0, left: 0 } })
      const name = `${String(doc.number ?? 'document').replace(/[\\/:*?"<>|]/g, '-')}.pdf`
      let shareUri = uri
      try {
        const dest = new File(Paths.cache, name)
        if (dest.exists) dest.delete()
        new File(uri).move(dest)
        shareUri = dest.uri
      } catch { /* keep the generated name */ }
      await Sharing.shareAsync(shareUri, { mimeType: 'application/pdf', UTI: 'com.adobe.pdf', dialogTitle: name })
    } catch (e: any) {
      void tell(e?.message ?? 'Could not create the PDF. Please try again.')
    } finally {
      setPdfLoading(false)
    }
  }

  // Web: window.print() of the sheet on A4 portrait, no margin, scaled to the page width.
  const handlePrint = async () => {
    setPrintLoading(true)
    try {
      await Print.printAsync({ html: docPageHtml(billingCfg, company, liveData, 'print'), margins: { top: 0, right: 0, bottom: 0, left: 0 } })
    } catch (e: any) {
      if (!/cancel/i.test(String(e?.message ?? e))) void tell(e?.message ?? 'Could not print. Please try again.')
    } finally {
      setPrintLoading(false)
    }
  }

  const handleEmail = () => {
    const subject = encodeURIComponent(`${DOC_TITLES_MAP[docType] ?? docType} ${doc.number}`)
    // Web: window.open(mailto:) — the browser hands it to the mail app. With
    // no mail app on the phone, say so instead of doing nothing.
    void Linking.openURL(`mailto:${doc.customer_email ?? ''}?subject=${subject}`)
      .catch(() => tell('No email app found on this phone. Set up an email app to send this document.'))
  }

  return (
    <RNModal transparent animationType="fade" visible statusBarTranslucent navigationBarTranslucent onRequestClose={onClose}>
      <View style={[v.dim, { paddingTop: insets.top + 16, paddingBottom: insets.bottom + 16 }]}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel="Close" />
        <View style={v.box}>
          {/* top bar */}
          <View style={v.top}>
            <FileText size={16} color={gray[400]} strokeWidth={1.8} />
            <Text style={v.title} numberOfLines={1}>{DOC_TITLES_MAP[docType] ?? docType} {doc.number}</Text>
            <Pressable onPress={onClose} hitSlop={10} style={{ marginLeft: 'auto', padding: 6 }} accessibilityLabel="Close">
              <X size={16} color={gray[400]} />
            </Pressable>
          </View>

          {/* document preview area — sheet auto-scaled to fit the width */}
          <View style={{ flex: 1 }} onLayout={e => setAreaW(e.nativeEvent.layout.width)}>
            {areaW > 0 && <LiveDocSheet cfg={billingCfg} company={company} data={liveData} width={docW} zoom={fitScale} onMeasure={setSheetH} onMeasureContent={setContentH} />}
          </View>

          {/* bottom action bar */}
          <View style={v.bottom}>
            <Button variant="ghost" size="sm" icon={Pencil} onPress={onEdit}>Edit</Button>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexShrink: 1, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
              <Button variant="secondary" size="sm" icon={Mail} onPress={handleEmail}>Email</Button>
              <Button variant="secondary" size="sm" icon={Printer} onPress={handlePrint} loading={printLoading}>Print</Button>
              <Button variant="primary" size="sm" icon={Download} onPress={handlePDF} loading={pdfLoading}>Download PDF</Button>
            </View>
          </View>
        </View>
      </View>
      {logo.host}
    </RNModal>
  )
}

const v = StyleSheet.create({
  dim: { flex: 1, backgroundColor: 'rgba(0,0,0,0.6)', paddingHorizontal: 16, alignItems: 'center', justifyContent: 'center' },
  box: { width: '100%', maxWidth: 720, height: '100%', backgroundColor: '#fff', borderRadius: 16, overflow: 'hidden', elevation: 16, shadowColor: '#000', shadowOpacity: 0.3, shadowRadius: 30, shadowOffset: { width: 0, height: 16 } },
  top: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 20, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: gray[100] },
  title: { fontSize: 14, fontWeight: '600', color: gray[800], flexShrink: 1 },
  bottom: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 20, paddingVertical: 12, borderTopWidth: 1, borderTopColor: gray[100], backgroundColor: '#fff' },
});
