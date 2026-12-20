// The web Billing page's Report tab: document type + period pickers, the
// date-range stepper, Custom range, stat cards, the stacked trend chart (tap a
// bar for its figures — the web shows them on hover), the payment-status
// breakdown and Export (CSV, saved into a folder the admin picks).
import {
  endOfDay, endOfMonth, endOfWeek, endOfYear, format, startOfDay, startOfMonth, startOfWeek, startOfYear,
} from 'date-fns';
import { Directory } from 'expo-file-system';
import {
  ChevronDown, ChevronLeft, ChevronRight, ChevronUp, ClipboardList, CreditCard, Download, FileText, Receipt, RotateCcw,
  TrendingDown, TrendingUp, Wallet, type LucideIcon,
} from 'lucide-react-native';
import { useMemo, useState, type ReactNode } from 'react';
import { Platform, Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { tell } from '../../dialogs';
import { DateField } from '../../form';
import { gray } from '../../ui';
import { CURRENCY_SYMBOLS } from '../../web/billingDocBuilder';
import { useBillingReport } from '../../web/billingExtra';
import { useSettings } from '../../web/data';
import { Spinner } from './kit';

// Web font-mono: Menlo on iPhone (no 'monospace' font there), monospace on Android.
const MONO = Platform.OS === 'ios' ? 'Menlo' : 'monospace'

type ReportPeriod = 'today' | 'week' | 'month' | 'quarter' | 'year' | 'all'

// offset shifts the window by N whole periods (0 = current, -1 = previous, +1 = next):
// prev/next-day, -week, -month, -quarter (3 months), -year. 'all' ignores the offset.
function getDateRange(period: ReportPeriod, offset = 0): { start: string; end: string } {
  const a = new Date()
  const fmt = (d: Date) => format(d, 'yyyy-MM-dd')
  switch (period) {
    case 'today':
      a.setDate(a.getDate() + offset)
      return { start: fmt(startOfDay(a)), end: fmt(endOfDay(a)) }
    case 'week':
      a.setDate(a.getDate() + offset * 7)
      return { start: fmt(startOfWeek(a, { weekStartsOn: 1 })), end: fmt(endOfWeek(a, { weekStartsOn: 1 })) }
    case 'month':
      a.setDate(1); a.setMonth(a.getMonth() + offset)  // set day 1 first so month math can't overflow
      return { start: fmt(startOfMonth(a)), end: fmt(endOfMonth(a)) }
    case 'quarter':
      // "Quarter" means the whole YEAR viewed as 4 quarters (Q1–Q4), so the window is
      // the full year; the offset steps by year and the chart/export bucket by quarter.
      a.setFullYear(a.getFullYear() + offset)
      return { start: fmt(startOfYear(a)), end: fmt(endOfYear(a)) }
    case 'year':
      a.setFullYear(a.getFullYear() + offset)
      return { start: fmt(startOfYear(a)), end: fmt(endOfYear(a)) }
    case 'all':
      return { start: '2000-01-01', end: fmt(endOfYear(a)) }
  }
}

const DOC_TYPE_FILTERS: { id: string; label: string; icon: LucideIcon }[] = [
  { id: 'invoice',          label: 'Invoices',      icon: FileText },
  { id: 'cash_bill',        label: 'Cash Bills',    icon: CreditCard },
  { id: 'refunds',          label: 'Refunds',       icon: RotateCcw },
  { id: 'quotation',        label: 'Quotations',    icon: ClipboardList },
  { id: 'payment_voucher',  label: 'Pay Vouchers',  icon: Wallet },
  { id: 'salary_slip',      label: 'Salary Slips',  icon: Receipt },
]

const PERIODS: { id: ReportPeriod; label: string }[] = [
  { id: 'today',   label: 'Today' },
  { id: 'week',    label: 'Week' },
  { id: 'month',   label: 'Month' },
  { id: 'quarter', label: 'Quarter' },
  { id: 'year',    label: 'Year' },
]

// Web: Tailwind bg / text / dot classes.
const PAY_STATUS_COLORS: Record<string, { bg: string; text: string; dot: string }> = {
  paid:    { bg: '#ecfdf5', text: '#047857', dot: '#10b981' },
  cash:    { bg: '#ecfdf5', text: '#059669', dot: '#34d399' },
  partial: { bg: '#fffbeb', text: '#b45309', dot: '#f59e0b' },
  unpaid:  { bg: '#fff7ed', text: '#ea580c', dot: '#f97316' },
  refund:  { bg: '#fefce8', text: '#ca8a04', dot: '#eab308' },
  package: { bg: '#eff6ff', text: '#2563eb', dot: '#3b82f6' },
}

const C = { emerald: '#10b981', orange: '#f97316', yellow: '#facc15', blue: '#3b82f6' }

export function ReportTab({ tenantId }: { tenantId: string }) {
  const { width: winW } = useWindowDimensions()
  const sm = winW >= 640, md = winW >= 768, lg = winW >= 1024
  const [period, setPeriod] = useState<ReportPeriod>('month')
  const [docFilter, setDocFilter] = useState('invoice')
  const [customStart, setCustomStart] = useState(format(startOfMonth(new Date()), 'yyyy-MM-dd'))
  const [customEnd,   setCustomEnd]   = useState(format(endOfMonth(new Date()),   'yyyy-MM-dd'))
  const [showCustom, setShowCustom]   = useState(false)
  // How many whole periods back/forward from the current one (0 = current).
  const [periodOffset, setPeriodOffset] = useState(0)
  const [tip, setTip] = useState<number | null>(null)
  const [chartW, setChartW] = useState(0)
  const { data: settings } = useSettings(tenantId)
  const currency = CURRENCY_SYMBOLS[settings?.currency ?? 'RM'] ?? settings?.currency ?? 'RM'
  const fmt = (n: number) => `${currency}${n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

  const { start, end } = period === 'all' ? getDateRange('all')
    : showCustom ? { start: customStart, end: customEnd }
    : getDateRange(period, periodOffset)
  // Switching the doc-type period pill or opening Custom resets navigation to the current window.
  const selectPeriod = (p: ReportPeriod) => { setPeriod(p); setShowCustom(false); setPeriodOffset(0) }

  const { data: report, isLoading } = useBillingReport(tenantId, start, end)

  // A refund is either a dedicated refund document or any doc flagged as refunded
  const isRefundRow = (r: any) => r.document_type === 'refund_note' || r.payment_status === 'refund'

  const filtered = useMemo(() => {
    const raw = report?.raw ?? []
    if (docFilter === 'refunds') return raw.filter(isRefundRow)
    // Refunds live in their own tab — keep them out of Invoices / Cash Bills / etc.
    return raw.filter((r: any) => r.document_type === docFilter && !isRefundRow(r))
  }, [report, docFilter])

  const paidStatuses = new Set(['paid', 'cash'])
  const paidTotal    = filtered.filter((r: any) => paidStatuses.has(r.payment_status)).reduce((s: number, r: any) => s + (Number(r.total) || 0), 0)
  const refundTotal  = filtered.filter((r: any) => r.payment_status === 'refund').reduce((s: number, r: any) => s + (Number(r.total) || 0), 0)
  const unpaidTotal  = filtered.filter((r: any) => !paidStatuses.has(r.payment_status) && r.payment_status !== 'refund').reduce((s: number, r: any) => s + (Number(r.total) || 0), 0)
  const totalRevenue = paidTotal + unpaidTotal + refundTotal
  const collectionRate = totalRevenue > 0 ? Math.round((paidTotal / totalRevenue) * 100) : 0
  // Quotations have no payment lifecycle — hide the Collected/Outstanding/Refunds breakdown for them
  const isQuotation = docFilter === 'quotation'
  // Pay vouchers & salary slips are outgoing — show Payout (disbursed) / Pending instead of Collected/Outstanding/Refunds
  const isPayVoucher = docFilter === 'payment_voucher'
  const isSalarySlip = docFilter === 'salary_slip'
  const isPayout = isPayVoucher || isSalarySlip
  // Dedicated Refunds tab — everything here is a refund, so no Collected/Outstanding split
  const isRefunds = docFilter === 'refunds'
  const pendingRate = totalRevenue > 0 ? Math.round((unpaidTotal / totalRevenue) * 100) : 0

  // Chart data
  const chartData = useMemo(() => {
    type Bucket = { paid: number; unpaid: number; refund: number }
    const dateMap: Record<string, Bucket> = {}
    const monthMap: Record<string, Bucket> = {}
    const empty = (): Bucket => ({ paid: 0, unpaid: 0, refund: 0 })
    for (const r of filtered as any[]) {
      const dateKey = String(r.date ?? '').slice(0, 10)
      const amt = Number(r.total) || 0
      const key = paidStatuses.has(r.payment_status) ? 'paid' : r.payment_status === 'refund' ? 'refund' : 'unpaid'
      if (dateKey.length === 10) {
        if (!dateMap[dateKey]) dateMap[dateKey] = empty()
        dateMap[dateKey][key] += amt
        const mm = dateKey.slice(5, 7)
        if (!monthMap[mm]) monthMap[mm] = empty()
        monthMap[mm][key] += amt
      }
    }
    if (period === 'quarter' && !showCustom) {
      // Whole year in 4 quarters (Q1 Jan–Mar … Q4 Oct–Dec).
      const q = [empty(), empty(), empty(), empty()]
      for (let m = 1; m <= 12; m++) {
        const e = monthMap[String(m).padStart(2, '0')] ?? empty()
        const qi = Math.floor((m - 1) / 3)
        q[qi].paid += e.paid; q[qi].unpaid += e.unpaid; q[qi].refund += e.refund
      }
      return q.map((b, i) => ({ label: ['Q1','Q2','Q3','Q4'][i], ...b }))
    }
    if (period === 'year' || period === 'all') {
      return Array.from({ length: 12 }, (_, i) => {
        const ms = String(i + 1).padStart(2, '0')
        const e = monthMap[ms] ?? empty()
        return { label: ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][i], ...e }
      })
    }
    const s0 = new Date(start + 'T00:00:00'), e0 = new Date(end + 'T00:00:00')
    const result: Array<{ label: string; paid: number; unpaid: number; refund: number }> = []
    const c = new Date(s0)
    while (c <= e0) {
      const ds = `${c.getFullYear()}-${String(c.getMonth()+1).padStart(2,'0')}-${String(c.getDate()).padStart(2,'0')}`
      const e = dateMap[ds] ?? empty()
      result.push({ label: String(c.getDate()), ...e })
      c.setDate(c.getDate() + 1)
    }
    return result
  }, [filtered, period, start, end, showCustom])

  const maxAmt = Math.max(...chartData.map(d => d.paid + d.unpaid + d.refund), 1)

  // Payment status breakdown
  const statusBreakdown = useMemo(() => {
    const map: Record<string, { count: number; total: number }> = {}
    for (const r of filtered as any[]) {
      const s = r.payment_status ?? 'unpaid'
      if (!map[s]) map[s] = { count: 0, total: 0 }
      map[s].count++
      map[s].total += Number(r.total) || 0
    }
    return ['paid','cash','partial','unpaid','refund','package']
      .filter(s => map[s])
      .map(s => ({ status: s, ...map[s]! }))
  }, [filtered])

  // Export a time-series breakdown whose granularity matches the period:
  //   Today            → invoice-level list (each document) + total
  //   Week / Month     → one row per DAY (daily totals) + grand total
  //   Year / All Time  → one row per MONTH (monthly totals) + grand total
  //   Quarter          → the YEAR broken into 4 quarters (Jan–Mar … Oct–Dec) + total
  //   Custom           → daily (or monthly if the range spans several months)
  const [exportBusy, setExportBusy] = useState(false)
  const exportCsv = async () => {
    if (exportBusy) return
    const typeLabel = DOC_TYPE_FILTERS.find(f => f.id === docFilter)?.label ?? docFilter
    const esc = (v: any) => { const s = String(v ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s }
    const paidSet = new Set(['paid', 'cash'])
    const num = (n: number) => n.toFixed(2)
    type Bucket = { count: number; collected: number; outstanding: number; refund: number; total: number }
    const blank = (): Bucket => ({ count: 0, collected: 0, outstanding: 0, refund: 0, total: 0 })
    const addTo = (b: Bucket, r: any) => {
      const amt = Number(r.total) || 0
      b.count++; b.total += amt
      if (paidSet.has(r.payment_status)) b.collected += amt
      else if (r.payment_status === 'refund') b.refund += amt
      else b.outstanding += amt
    }

    const customSpansMonths = showCustom && start.slice(0, 7) !== end.slice(0, 7) &&
      (new Date(end + 'T00:00:00').getFullYear() * 12 + new Date(end + 'T00:00:00').getMonth()) -
      (new Date(start + 'T00:00:00').getFullYear() * 12 + new Date(start + 'T00:00:00').getMonth()) > 2
    const mode: 'document' | 'daily' | 'monthly' | 'quarterly' =
      showCustom ? (customSpansMonths ? 'monthly' : 'daily')
      : period === 'today' ? 'document'
      : period === 'quarter' ? 'quarterly'
      : (period === 'year' || period === 'all') ? 'monthly'
      : 'daily'

    const periodLabel = showCustom ? 'Custom' : (PERIODS.find(p => p.id === period)?.label ?? period)
    const rows: string[][] = []
    rows.push(['Billing Report'])
    rows.push(['Type', typeLabel])
    rows.push(['Currency', currency])

    try {
      setExportBusy(true)
      if (mode === 'quarterly') {
        // Quarter view already spans the whole YEAR, so `filtered` is the year's data —
        // bucket it into the 4 quarters directly (no extra fetch needed).
        rows.push(['Period', `Quarterly · ${start.slice(0, 4)} (${start} to ${end})`])
        rows.push([])
        const q: Bucket[] = [blank(), blank(), blank(), blank()]
        for (const r of filtered as any[]) {
          const m = Number(String(r.date).slice(5, 7)) // 1-12
          if (m >= 1 && m <= 12) addTo(q[Math.floor((m - 1) / 3)], r)
        }
        const qLabels = ['Q1 (Jan–Mar)', 'Q2 (Apr–Jun)', 'Q3 (Jul–Sep)', 'Q4 (Oct–Dec)']
        rows.push(['Quarter', 'Documents', 'Collected', 'Outstanding', 'Refunds', 'Total'])
        const g = blank()
        q.forEach((b, i) => {
          rows.push([qLabels[i], String(b.count), num(b.collected), num(b.outstanding), num(b.refund), num(b.total)])
          g.count += b.count; g.collected += b.collected; g.outstanding += b.outstanding; g.refund += b.refund; g.total += b.total
        })
        rows.push([])
        rows.push(['Total', String(g.count), num(g.collected), num(g.outstanding), num(g.refund), num(g.total)])
      } else {
        rows.push(['Period', `${periodLabel} (${start} to ${end})`])
        rows.push([])
        if (mode === 'document') {
          rows.push(['No', 'Date', 'Customer', 'Status', 'Amount'])
          let total = 0
          const sorted = [...(filtered as any[])].sort((a, b) => String(a.date).localeCompare(String(b.date)) || String(a.number).localeCompare(String(b.number)))
          for (const r of sorted) { const amt = Number(r.total) || 0; total += amt; rows.push([r.number ?? '', r.date ?? '', r.customer ?? '', r.payment_status ?? '', num(amt)]) }
          rows.push([])
          rows.push(['', '', '', 'Total', num(total)])
        } else {
          const agg: Record<string, Bucket> = {}
          const keyOf = (date: string) => mode === 'daily' ? date : String(date).slice(0, 7)
          for (const r of filtered as any[]) { const k = keyOf(r.date); if (!k) continue; addTo(agg[k] ??= blank(), r) }
          const buckets: Array<{ key: string; label: string }> = []
          if (mode === 'daily') {
            const d = new Date(start + 'T00:00:00'), e = new Date(end + 'T00:00:00')
            while (d <= e) { const k = format(d, 'yyyy-MM-dd'); buckets.push({ key: k, label: k }); d.setDate(d.getDate() + 1) }
          } else if (!showCustom && period === 'all') {
            for (const k of Object.keys(agg).sort()) buckets.push({ key: k, label: format(new Date(k + '-01T00:00:00'), 'MMM yyyy') })
          } else {
            const d = new Date(start + 'T00:00:00'), e = new Date(end + 'T00:00:00')
            while (d <= e) { const k = format(d, 'yyyy-MM'); buckets.push({ key: k, label: format(d, 'MMM yyyy') }); d.setMonth(d.getMonth() + 1) }
          }
          rows.push([mode === 'daily' ? 'Date' : 'Month', 'Documents', 'Collected', 'Outstanding', 'Refunds', 'Total'])
          const g = blank()
          for (const b of buckets) {
            const a = agg[b.key] ?? blank()
            rows.push([b.label, String(a.count), num(a.collected), num(a.outstanding), num(a.refund), num(a.total)])
            g.count += a.count; g.collected += a.collected; g.outstanding += a.outstanding; g.refund += a.refund; g.total += a.total
          }
          rows.push([])
          rows.push(['Total', String(g.count), num(g.collected), num(g.outstanding), num(g.refund), num(g.total)])
        }
      }
    } catch (e) {
      console.error('Export failed:', e)
      setExportBusy(false)
      return
    }

    const csv = rows.map(cols => cols.map(esc).join(',')).join('\n')
    const fileName = `billing-report-${docFilter}-${showCustom ? 'custom' : period}-${start}_to_${end}.csv`
    // Web: a browser download. App: the admin picks a folder (Downloads, Drive …)
    // and the same file is written there.
    try {
      const dir = await Directory.pickDirectoryAsync()
      const file = dir.createFile(fileName, 'text/csv')
      file.write(`﻿${csv}`)
      void tell(`Saved ${fileName}`)
    } catch (e: any) {
      if (!/cancel/i.test(String(e?.message ?? e))) void tell('Export failed. Please try again.')
    } finally {
      setExportBusy(false)
    }
  }

  const statCard = (icon: ReactNode, iconBg: string, label: string, value: string, valueColor: string, big?: boolean, bar?: { pct: number; color: string }) => (
    <View style={[r.card, { padding: 20, width: lg && !(isQuotation || isRefunds) ? '22%' : '40%', flexGrow: 1, flexBasis: lg && !(isQuotation || isRefunds) ? '22%' : '40%' }]}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 12 }}>
        <View style={[r.statIcon, { backgroundColor: iconBg }]}>{icon}</View>
        <Text style={{ fontSize: 12, color: gray[500], fontWeight: '500', flexShrink: 1 }}>{label}</Text>
      </View>
      <Text style={{ fontSize: big ? 30 : 24, fontWeight: '700', color: valueColor }} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6}>{value}</Text>
      {bar && (
        <View style={{ marginTop: 8, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <View style={{ flex: 1, backgroundColor: gray[100], borderRadius: 999, height: 6, overflow: 'hidden' }}>
            <View style={{ height: '100%', borderRadius: 999, backgroundColor: bar.color, width: `${bar.pct}%` }} />
          </View>
          <Text style={{ fontSize: 10, fontWeight: '600', color: gray[400] }}>{bar.pct}%</Text>
        </View>
      )}
    </View>
  )

  const legend = (color: string, label: string) => (
    <View key={label} style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
      <View style={{ width: 10, height: 10, borderRadius: 2, backgroundColor: color }} />
      {/* Web: no colour of its own (text-[10px] only), so it inherits the
          page's body text colour, black in the light theme. */}
      <Text style={{ fontSize: 10, color: '#000' }}>{label}</Text>
    </View>
  )

  const tipD = tip != null ? chartData[tip] : null
  const tipTotal = tipD ? tipD.paid + tipD.unpaid + tipD.refund : 0
  const TIP_W = 120

  return (
    <View style={{ gap: 20 }}>

      {/* ── Top controls: doc type + period ── */}
      <View style={[r.card, { padding: md ? 16 : 12 }]}>
        <View style={{ flexDirection: md ? 'row' : 'column', flexWrap: md ? 'wrap' : 'nowrap', alignItems: md ? 'center' : 'stretch', justifyContent: 'space-between', gap: md ? 12 : 10 }}>
          {/* Doc type — icon-only segmented control (never scrolls); only the
              active type shows its label, on every screen size. */}
          <View style={r.seg}>
            {DOC_TYPE_FILTERS.map(f => {
              const Icon = f.icon
              const active = docFilter === f.id
              return (
                <Pressable key={f.id} onPress={() => setDocFilter(f.id)} accessibilityLabel={f.label}
                  style={[r.segBtn, !md && { flex: active ? 0 : 1, flexGrow: 1 }, active && r.segOn]}>
                  <Icon size={16} color={active ? gray[900] : gray[500]} strokeWidth={2} />
                  {active && <Text style={{ fontSize: 14, fontWeight: '600', color: gray[900] }} numberOfLines={1}>{f.label}</Text>}
                </Pressable>
              )
            })}
          </View>

          {/* Period + date range — stacks into tidy rows on mobile; wraps rather
              than overflowing on narrow landscape widths. */}
          <View style={{ flexDirection: md ? 'row' : 'column', flexWrap: md ? 'wrap' : 'nowrap', alignItems: md ? 'center' : 'stretch', gap: 8 }}>
            {/* Period pills — evenly fill the width on mobile */}
            <View style={[r.seg, { borderRadius: 8, padding: 2 }]}>
              {PERIODS.map(p => {
                const on = period === p.id && !showCustom
                return (
                  <Pressable key={p.id} onPress={() => selectPeriod(p.id)}
                    style={[r.pill, !md && { flex: 1 }, md && { paddingVertical: 4 }, on && r.segOn]}>
                    <Text style={{ fontSize: 12, color: on ? gray[900] : gray[500], fontWeight: on ? '600' : '400' }} numberOfLines={1}>{p.label}</Text>
                  </Pressable>
                )
              })}
            </View>

            {/* Date-range navigator */}
            {!showCustom && period !== 'all' ? (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, justifyContent: md ? 'flex-start' : 'space-between' }}>
                <Pressable onPress={() => setPeriodOffset(o => o - 1)} accessibilityLabel="Previous period" style={[r.nav, { width: md ? 24 : 28, height: md ? 24 : 28 }]}>
                  <ChevronLeft size={14} color={gray[500]} />
                </Pressable>
                <Text style={[r.range, !md && { flex: 1 }]} numberOfLines={1}>{start} — {end}</Text>
                <Pressable onPress={() => setPeriodOffset(o => Math.min(0, o + 1))} disabled={periodOffset >= 0} accessibilityLabel="Next period"
                  style={[r.nav, { width: md ? 24 : 28, height: md ? 24 : 28 }, periodOffset >= 0 && { opacity: 0.4 }]}>
                  <ChevronRight size={14} color={gray[500]} />
                </Pressable>
                {periodOffset !== 0 && (
                  <Pressable onPress={() => setPeriodOffset(0)} accessibilityLabel="Back to current" style={[r.nav, { paddingHorizontal: 8, paddingVertical: 4 }]}>
                    <Text style={{ fontSize: 11, color: gray[500] }}>Today</Text>
                  </Pressable>
                )}
              </View>
            ) : (
              <Text style={[r.range, { color: gray[400], textAlign: md ? 'left' : 'center' }]}>{start} — {end}</Text>
            )}

            {/* Custom toggle + Export */}
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Pressable onPress={() => setShowCustom(v => !v)}
                style={[r.small, !md && { flex: 1 }, md && { paddingVertical: 4 }, showCustom ? { backgroundColor: gray[900], borderColor: gray[900] } : null]}>
                <Text style={{ fontSize: 12, color: showCustom ? '#fff' : gray[500] }}>Custom</Text>
                {showCustom ? <ChevronUp size={12} color="#fff" /> : <ChevronDown size={12} color={gray[500]} />}
              </Pressable>
              <Pressable onPress={exportCsv} disabled={exportBusy} accessibilityLabel="Export the current view (this document type + period) as CSV"
                style={[r.small, !md && { flex: 1 }, md && { paddingVertical: 4 }, exportBusy && { opacity: 0.5 }]}>
                <Download size={12} color={gray[600]} />
                <Text style={{ fontSize: 12, color: gray[600] }}>{exportBusy ? 'Exporting…' : 'Export'}</Text>
              </Pressable>
            </View>
          </View>
        </View>

        {showCustom && (
          <View style={{ flexDirection: sm ? 'row' : 'column', gap: 12, marginTop: 12, paddingTop: 12, borderTopWidth: 1, borderTopColor: gray[100] }}>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={r.cap}>FROM</Text>
              <DateField value={customStart} onChange={setCustomStart} />
            </View>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={r.cap}>TO</Text>
              <DateField value={customEnd} onChange={setCustomEnd} />
            </View>
          </View>
        )}
      </View>

      {isLoading ? <Spinner /> : (
        <>
          {/* ── Stat cards ── */}
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 16 }}>
            {/* Total Documents */}
            {statCard(<FileText size={16} color={gray[500]} strokeWidth={2} />, gray[100], 'Documents', String(filtered.length), gray[900], true)}
            {/* Total Revenue */}
            {statCard(<TrendingUp size={16} color="#3b82f6" strokeWidth={2} />, '#eff6ff',
              isRefunds ? 'Total Refunded' : isQuotation || isPayout ? 'Total Value' : 'Total Revenue', fmt(totalRevenue), gray[900])}
            {isPayout && <>
              {/* Payout */}
              {statCard(<TrendingUp size={16} color="#10b981" strokeWidth={2} />, '#ecfdf5', 'Payout', fmt(paidTotal), '#059669', false, { pct: collectionRate, color: '#10b981' })}
              {/* Pending */}
              {statCard(<TrendingDown size={16} color="#f97316" strokeWidth={2} />, '#fff7ed', 'Pending', fmt(unpaidTotal), '#f97316', false, { pct: pendingRate, color: '#f97316' })}
            </>}
            {!isQuotation && !isPayout && !isRefunds && <>
              {/* Collected */}
              {statCard(<TrendingUp size={16} color="#10b981" strokeWidth={2} />, '#ecfdf5', 'Collected', fmt(paidTotal), '#059669', false, { pct: collectionRate, color: '#10b981' })}
              {/* Outstanding */}
              {statCard(<TrendingDown size={16} color="#f97316" strokeWidth={2} />, '#fff7ed', 'Outstanding', fmt(unpaidTotal), '#f97316', false,
                { pct: totalRevenue > 0 ? Math.round((unpaidTotal / totalRevenue) * 100) : 0, color: '#f97316' })}
            </>}
          </View>

          {/* ── Revenue chart ── */}
          <View style={[r.card, { padding: 20 }]}>
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 16, gap: 8, flexWrap: 'wrap' }}>
              <Text style={{ fontWeight: '600', fontSize: 14, color: gray[800] }}>{isQuotation ? 'Quotation Trend' : isSalarySlip ? 'Salary Trend' : isPayVoucher ? 'Payout Trend' : isRefunds ? 'Refund Trend' : 'Revenue Trend'}</Text>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 16 }}>
                {isQuotation ? legend(C.blue, 'Quotations')
                  : isPayout ? <>{legend(C.emerald, 'Payout')}{legend(C.orange, 'Pending')}</>
                  : isRefunds ? legend(C.yellow, 'Refunds')
                  : <>{legend(C.emerald, 'Collected')}{legend(C.orange, 'Outstanding')}</>}
              </View>
            </View>
            <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 3, height: 192 }} onLayout={e => setChartW(e.nativeEvent.layout.width)}>
              {chartData.map((d, i) => {
                const total = d.paid + d.unpaid + d.refund
                const paidH   = maxAmt > 0 ? (d.paid / maxAmt) * 100 : 0
                const unpaidH = maxAmt > 0 ? (d.unpaid / maxAmt) * 100 : 0
                const refundH = maxAmt > 0 ? (d.refund / maxAmt) * 100 : 0
                return (
                  <Pressable key={i} onPress={() => setTip(t => (t === i || total <= 0 ? null : i))}
                    style={{ flex: 1, minWidth: 0, height: '100%', alignItems: 'center', justifyContent: 'flex-end', gap: 4 }}>
                    {/* Stacked bar */}
                    <View style={{ width: '100%', borderTopLeftRadius: 6, borderTopRightRadius: 6, overflow: 'hidden' }}>
                      {isQuotation ? (
                        total > 0 && <View style={{ backgroundColor: C.blue, height: (maxAmt > 0 ? (total / maxAmt) * 100 : 0) * 1.92 }} />
                      ) : (<>
                        {d.refund > 0 && <View style={{ backgroundColor: C.yellow, height: refundH * 1.92 }} />}
                        {d.unpaid > 0 && <View style={{ backgroundColor: C.orange, height: unpaidH * 1.92 }} />}
                        {d.paid > 0 && <View style={{ backgroundColor: C.emerald, height: paidH * 1.92 }} />}
                      </>)}
                    </View>
                    {chartData.length <= 31 && (
                      chartData.length > 14 ? (
                        // Dense (e.g. daily month view): rotated labels so every day
                        // is visible without overlapping.
                        <View style={{ height: 20, width: '100%' }}>
                          <Text style={{ position: 'absolute', top: 4, left: '50%', width: 16, marginLeft: -8, textAlign: 'center', fontSize: 8, color: gray[400], transform: [{ rotate: '-90deg' }] }} numberOfLines={1}>{d.label}</Text>
                        </View>
                      ) : (
                        <Text style={{ fontSize: 9, color: gray[400], marginTop: 2 }} numberOfLines={1}>{d.label}</Text>
                      )
                    )}
                  </Pressable>
                )
              })}
              {/* Tapped bar's figures (the web's hover tooltip) */}
              {tipD && tipTotal > 0 && chartW > 0 && (
                <Pressable onPress={() => setTip(null)}
                  style={[r.tip, { width: TIP_W, left: Math.max(0, Math.min(chartW - TIP_W, ((tip! + 0.5) / chartData.length) * chartW - TIP_W / 2)) }]}>
                  <Text style={{ fontWeight: '600', marginBottom: 2, fontSize: 10, color: '#fff' }}>{tipD.label}</Text>
                  {isQuotation ? (
                    <TipLine color="#60a5fa" text={fmt(tipTotal)} />
                  ) : isRefunds ? (
                    <TipLine color={C.yellow} text={fmt(tipD.refund)} />
                  ) : (<>
                    <TipLine color="#34d399" text={fmt(tipD.paid)} />
                    <TipLine color={C.orange} text={fmt(tipD.unpaid)} />
                    {tipD.refund > 0 && <TipLine color={C.yellow} text={fmt(tipD.refund)} />}
                  </>)}
                </Pressable>
              )}
            </View>
          </View>

          {/* ── Payment breakdown ── */}
          {!isQuotation && !isRefunds && statusBreakdown.length > 0 && (
            <View style={[r.card, { padding: 20 }]}>
              <Text style={{ fontWeight: '600', fontSize: 14, color: gray[800], marginBottom: 16 }}>Payment Status</Text>

              {/* Segmented bar */}
              {totalRevenue > 0 && (
                <View style={{ flexDirection: 'row', borderRadius: 8, overflow: 'hidden', height: 12, marginBottom: 20 }}>
                  {statusBreakdown.map(s => {
                    const pct = (s.total / totalRevenue) * 100
                    const clr = PAY_STATUS_COLORS[s.status] ?? PAY_STATUS_COLORS.unpaid
                    return pct > 0 ? (
                      <View key={s.status} style={{ backgroundColor: clr.dot, width: `${pct}%` }}
                        accessibilityLabel={`${s.status}: ${fmt(s.total)} (${s.count})`} />
                    ) : null
                  })}
                </View>
              )}

              {/* Status rows */}
              <View style={{ gap: 8 }}>
                {statusBreakdown.map(s => {
                  const pct = totalRevenue > 0 ? Math.round((s.total / totalRevenue) * 100) : 0
                  const clr = PAY_STATUS_COLORS[s.status] ?? PAY_STATUS_COLORS.unpaid
                  return (
                    <View key={s.status} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 12, paddingVertical: 10, borderRadius: 12, backgroundColor: clr.bg }}>
                      <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: clr.dot }} />
                      <Text style={{ fontSize: 14, fontWeight: '500', flex: 1, color: clr.text }} numberOfLines={1}>{s.status.charAt(0).toUpperCase() + s.status.slice(1)}</Text>
                      <Text style={{ fontSize: 12, color: gray[400] }}>{s.count} doc{s.count !== 1 ? 's' : ''}</Text>
                      <Text style={{ fontSize: 14, fontWeight: '700', color: clr.text, width: md ? 112 : 96, textAlign: 'right' }} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7}>{fmt(s.total)}</Text>
                      <Text style={{ fontSize: 10, color: gray[400], width: 40, textAlign: 'right' }}>{pct}%</Text>
                    </View>
                  )
                })}
              </View>
            </View>
          )}
        </>
      )}
    </View>
  )
}

function TipLine({ color, text }: { color: string; text: string }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
      <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: color }} />
      <Text style={{ fontSize: 10, color: '#fff' }} numberOfLines={1}>{text}</Text>
    </View>
  )
}

const r = StyleSheet.create({
  card: { backgroundColor: '#fff', borderWidth: 1, borderColor: gray[100], borderRadius: 16 },
  statIcon: { width: 32, height: 32, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
  seg: { flexDirection: 'row', backgroundColor: gray[100], borderRadius: 12, padding: 4, gap: 2 },
  segBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingHorizontal: 12, paddingVertical: 6, borderRadius: 8 },
  segOn: { backgroundColor: '#fff', shadowColor: '#000', shadowOpacity: 0.06, shadowRadius: 2, shadowOffset: { width: 0, height: 1 }, elevation: 1 },
  pill: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: 6, alignItems: 'center' },
  nav: { alignItems: 'center', justifyContent: 'center', borderRadius: 6, borderWidth: 1, borderColor: gray[200], backgroundColor: '#fff' },
  range: { fontSize: 11, color: gray[500], fontFamily: MONO, textAlign: 'center' },
  small: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8, borderWidth: 1, borderColor: gray[200], backgroundColor: '#fff' },
  cap: { fontSize: 10, color: gray[400], marginBottom: 4, letterSpacing: 0.5 },
  tip: { position: 'absolute', top: 0, backgroundColor: 'rgba(31,41,55,0.95)', borderRadius: 8, paddingHorizontal: 10, paddingVertical: 6, elevation: 6, shadowColor: '#000', shadowOpacity: 0.2, shadowRadius: 8, shadowOffset: { width: 0, height: 4 } },
});
