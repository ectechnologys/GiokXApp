// The Billing page, as the web admin's (pages/BillingPage.tsx): Invoices, Cash
// Bills, Refunds, Quotations, Pay Vouchers, Salary Slips and Report. Each list
// has search, the record count, New, and per record View / Edit / Copy to… /
// Delete; documents open on their paper sheet. A wide screen gets the web's
// tab strip and table, a phone the tab picker and record cards. Print and
// Download PDF are in the document view (billing/DocView).
import { useQueryClient } from '@tanstack/react-query';
import {
  BarChart3, ChevronDown, ClipboardList, Copy, CreditCard, Eye, FileText, Pencil, Plus, Receipt, RotateCcw, Trash2, Wallet,
  type LucideIcon,
} from 'lucide-react-native';
import { createContext, useContext, useEffect, useRef, useState, type ComponentRef } from 'react';
import { useProgressive } from '../progressive';
import {
  Modal as RNModal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View, useWindowDimensions,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAdmin } from '../AdminData';
import { ask } from '../dialogs';
import { useMenu } from '../Shell';
import { blue, gray } from '../ui';
import {
  useCashBills, useCreateCashBill, useCreateInvoice, useDeleteCashBill, useDeleteInvoice, useDeleteRefundNote,
  useInvoices, usePaymentVouchers, useQuotations, useRefundNotes, useUpdateCashBill, useUpdateInvoice,
} from '../web/billing';
import { CURRENCY_SYMBOLS } from '../web/billingDocBuilder';
import {
  useCreatePaymentVoucher, useCreateQuotation, useCreateSalarySlip, useDeletePaymentVoucher, useDeleteQuotation,
  useDeleteSalarySlip, useRealtimeBilling, useRealtimeCustomers, useSalarySlips, useUpdatePaymentVoucher,
  useUpdateQuotation, useUpdateSalarySlip,
} from '../web/billingExtra';
import { useSettings } from '../web/data';
import { DocFormModal, getNumberFormat, SalarySlipFormModal } from './billing/DocForms';
import { DocViewModal } from './billing/DocView';
import { Badge, Button, k, PlanGate, Spinner, statusBadgeVariant } from './billing/kit';
import { ReportTab } from './billing/Report';

// Web font-mono: Menlo on iPhone (no 'monospace' font there), monospace on Android.
const MONO = Platform.OS === 'ios' ? 'Menlo' : 'monospace'

const TABS: { id: string; icon: LucideIcon; label: string }[] = [
  { id: 'invoices',     icon: FileText,     label: 'Invoices' },
  { id: 'cashbills',    icon: CreditCard,   label: 'Cash Bills' },
  { id: 'refunds',      icon: RotateCcw,    label: 'Refunds' },
  { id: 'quotations',   icon: ClipboardList,label: 'Quotations' },
  { id: 'payvouchers',  icon: Wallet,       label: 'Pay Vouchers' },
  { id: 'salaryslips',  icon: Receipt,      label: 'Salary Slips' },
  { id: 'report',       icon: BarChart3,    label: 'Report' },
]

// ─── MAIN PAGE ────────────────────────────────────────────────────────────────

export function BillingPage() {
  const { tenantId } = useAdmin()
  const menu = useMenu()
  const insets = useSafeAreaInsets()
  const { width } = useWindowDimensions()
  const md = width >= 768, xl = width >= 1280
  useRealtimeBilling(tenantId)
  useRealtimeCustomers(tenantId)
  const [tab, setTab] = useState('invoices')
  const [rowLimit, setRowLimit] = useState(ROW_STEP)
  useEffect(() => { setRowLimit(ROW_STEP) }, [tab])
  const [tabMenuOpen, setTabMenuOpen] = useState(false)
  const currentTab = TABS.find(t => t.id === tab) ?? TABS[0]
  const CurrentIcon = currentTab.icon
  // When user clicks "Copy to → Invoice/CashBill/…", store the raw doc here
  // and switch to the target tab which picks it up as a pre-filled new doc.
  const [copyPayload, setCopyPayload] = useState<any>(null)

  const handleCopyTo = (targetTab: string, rawDoc: any) => {
    const { id, number, ...rest } = rawDoc
    void id; void number
    setCopyPayload({ ...rest, status: 'draft', payment_status: 'unpaid' })
    setTab(targetTab)
  }

  const logo = menu.isMobile ? (
    <Pressable onPress={menu.openMenu} accessibilityLabel="Open menu" style={{ justifyContent: 'center', paddingHorizontal: md ? 8 : 0 }}>
      {menu.renderLogo(md ? 42 : 40)}
    </Pressable>
  ) : null

  return (
    <View style={{ flex: 1, backgroundColor: gray[50], paddingTop: menu.isMobile ? insets.top : 0 }}>
      {md ? (
        /* Desktop / tablet: single-row tab strip that never scrolls — tabs are
           icon-only when space is tight (only the active tab keeps its label),
           and every tab shows its label on wide (xl) screens. */
        <View style={p.strip}>
          {logo}
          {TABS.map(t => {
            const Icon = t.icon
            const active = tab === t.id
            return (
              <Pressable key={t.id} onPress={() => setTab(t.id)} accessibilityLabel={t.label}
                style={[p.stripTab, { borderBottomColor: active ? blue : 'transparent' }]}>
                <Icon size={16} color={active ? blue : gray[500]} strokeWidth={2} />
                {(active || xl) && <Text style={{ fontSize: 14, color: active ? blue : gray[500], fontWeight: active ? '600' : '400' }} numberOfLines={1}>{t.label}</Text>}
              </Pressable>
            )
          })}
        </View>
      ) : (
        /* Mobile: logo + a dropdown tab-picker (no horizontal scrolling) */
        <View style={p.mobileHead}>
          {logo}
          <Pressable onPress={() => setTabMenuOpen(o => !o)} style={({ pressed }) => [p.picker, pressed && { backgroundColor: gray[100] }]}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexShrink: 1 }}>
              <View style={p.pickerIcon}><CurrentIcon size={14} color={blue} strokeWidth={2} /></View>
              <Text style={{ fontWeight: '600', fontSize: 14, color: gray[800], flexShrink: 1 }} numberOfLines={1}>{currentTab.label}</Text>
            </View>
            <ChevronDown size={16} color={gray[400]} strokeWidth={2.5} style={{ transform: [{ rotate: tabMenuOpen ? '180deg' : '0deg' }] }} />
          </Pressable>

          {tabMenuOpen && (
            <View style={p.tabMenu}>
              {TABS.map(t => {
                const Icon = t.icon
                const active = t.id === tab
                return (
                  <Pressable key={t.id} onPress={() => { setTab(t.id); setTabMenuOpen(false) }}
                    style={({ pressed }) => [p.tabItem, active ? { backgroundColor: '#eff6ff', borderColor: '#bfdbfe' } : pressed && { backgroundColor: gray[50] }]}>
                    <Icon size={16} color={active ? blue : gray[600]} strokeWidth={2} />
                    <Text style={{ fontSize: 14, color: active ? blue : gray[600], fontWeight: active ? '600' : '400', flexShrink: 1 }} numberOfLines={1}>{t.label}</Text>
                  </Pressable>
                )
              })}
            </View>
          )}
        </View>
      )}
      <View style={{ flex: 1 }}>
        <ScrollView key={tab} style={{ flex: 1 }} contentContainerStyle={{ padding: md ? 24 : 16, paddingBottom: (md ? 24 : 16) + insets.bottom }}
          keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}
          scrollEventThrottle={200} onScroll={(e) => {
            // Rows are drawn as you scroll down (all 500 at once froze the phone for seconds).
            const { contentOffset, layoutMeasurement, contentSize } = e.nativeEvent
            if (contentOffset.y + layoutMeasurement.height > contentSize.height - 1200) setRowLimit((l) => l + ROW_STEP)
          }}>
          <RowLimitCtx.Provider value={rowLimit}>
          {tab === 'invoices'    && <InvoicesTab    tenantId={tenantId} onCopyTo={handleCopyTo} copyPayload={copyPayload} onCopyConsumed={() => setCopyPayload(null)} />}
          {tab === 'cashbills'   && <CashBillsTab   tenantId={tenantId} onCopyTo={handleCopyTo} copyPayload={copyPayload} onCopyConsumed={() => setCopyPayload(null)} />}
          {tab === 'refunds'     && <RefundsTab     tenantId={tenantId} />}
          {tab === 'quotations'  && <PlanGate tenantId={tenantId} feature="extra_documents"><QuotationsTab  tenantId={tenantId} onCopyTo={handleCopyTo} copyPayload={copyPayload} onCopyConsumed={() => setCopyPayload(null)} /></PlanGate>}
          {tab === 'payvouchers' && <PlanGate tenantId={tenantId} feature="extra_documents"><PayVouchersTab tenantId={tenantId} onCopyTo={handleCopyTo} copyPayload={copyPayload} onCopyConsumed={() => setCopyPayload(null)} /></PlanGate>}
          {tab === 'salaryslips' && <PlanGate tenantId={tenantId} feature="extra_documents"><SalarySlipsTab tenantId={tenantId} onCopyTo={handleCopyTo} copyPayload={copyPayload} onCopyConsumed={() => setCopyPayload(null)} /></PlanGate>}
          {tab === 'report'      && <ReportTab      tenantId={tenantId} />}
          </RowLimitCtx.Provider>
        </ScrollView>
        {/* Tap outside the open tab picker closes it (web: a fixed backdrop). */}
        {tabMenuOpen && !md && <Pressable style={StyleSheet.absoluteFill} onPress={() => setTabMenuOpen(false)} />}
      </View>
    </View>
  )
}

// ─── SHARED LIST HEADER ───────────────────────────────────────────────────────

function SearchBox({ value, onChange, placeholder, style }: { value: string; onChange: (v: string) => void; placeholder: string; style?: any }) {
  const [focus, setFocus] = useState(false)
  return (
    <TextInput placeholder={placeholder} placeholderTextColor={gray[400]} value={value} onChangeText={onChange}
      onFocus={() => setFocus(true)} onBlur={() => setFocus(false)} autoCorrect={false}
      style={[k.input, focus && k.focus, style]} />
  )
}

function CountPill({ count }: { count: number }) {
  return (
    <View style={p.count}>
      <Text style={{ fontSize: 12, fontWeight: '500', color: gray[500] }} numberOfLines={1}>{count} {count === 1 ? 'record' : 'records'}</Text>
    </View>
  )
}

function ListHeader({
  search, onSearch, onNew, placeholder, newLabel, count,
}: {
  search: string; onSearch: (v: string) => void
  onNew: () => void; placeholder?: string; newLabel?: string; count?: number
}) {
  const md = useWindowDimensions().width >= 768
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16, gap: 12 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minWidth: 0, flex: 1 }}>
        <SearchBox placeholder={placeholder ?? 'Search…'} value={search} onChange={onSearch} style={{ flex: 1, maxWidth: 288, minWidth: 0 }} />
        {count !== undefined && <CountPill count={count} />}
      </View>
      <Button variant="primary" onPress={onNew} icon={Plus}>
        {md ? (newLabel ?? 'New') : undefined}
      </Button>
    </View>
  )
}

// ─── SHARED BILLING TABLE ─────────────────────────────────────────────────────

interface BillingRow {
  id: string; num: string; party: string; date: string
  status: string; pay?: string; total: string
  raw?: any
}

const COPY_TARGETS = [
  { tab: 'invoices',    label: 'Invoice' },
  { tab: 'cashbills',   label: 'Cash Bill' },
  { tab: 'quotations',  label: 'Quotation' },
  { tab: 'payvouchers', label: 'Pay Voucher' },
  { tab: 'salaryslips', label: 'Salary Slip' },
]

function CopyDropdown({ row, onCopyTo }: { row: BillingRow; onCopyTo: (tab: string, raw: any) => void }) {
  const [open, setOpen] = useState(false)
  const btnRef = useRef<ComponentRef<typeof View>>(null)
  const [pos, setPos] = useState({ top: 0, left: 0 })
  const { width: winW, height: winH } = useWindowDimensions()

  const openMenu = () => {
    btnRef.current?.measureInWindow((x: number, y: number, w: number, h: number) => {
      // 160 = menu width; kept on screen.
      const top = y + h + 4
      setPos({ top: top + 230 > winH ? Math.max(8, y - 234) : top, left: Math.max(8, Math.min(winW - 168, x + w - 160)) })
      setOpen(true)
    })
  }

  return (
    <>
      <View ref={btnRef} collapsable={false}>
        <Pressable onPress={openMenu} accessibilityLabel="Copy to…" hitSlop={4}
          style={({ pressed }) => [p.action, pressed && { backgroundColor: gray[100] }]}>
          <Copy size={14} color={gray[400]} strokeWidth={2} />
        </Pressable>
      </View>
      {open && (
        <RNModal transparent visible animationType="none" statusBarTranslucent navigationBarTranslucent onRequestClose={() => setOpen(false)}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setOpen(false)} />
          <View style={[p.copyMenu, { top: pos.top, left: pos.left }]}>
            <Text style={p.copyHead}>COPY TO</Text>
            {COPY_TARGETS.map(t => (
              <Pressable key={t.tab} onPress={() => { setOpen(false); onCopyTo(t.tab, row.raw) }}
                style={({ pressed }) => [{ paddingHorizontal: 12, paddingVertical: 9 }, pressed && { backgroundColor: gray[50] }]}>
                <Text style={{ fontSize: 14, color: gray[700] }}>{t.label}</Text>
              </Pressable>
            ))}
          </View>
        </RNModal>
      )}
    </>
  )
}

function BillingTable({
  data, onView, onEdit, onCopyTo, onDelete, showPayment = true,
}: {
  data: BillingRow[]
  onView?: (row: BillingRow) => void
  onEdit?: (row: BillingRow) => void
  onCopyTo?: (tab: string, raw: any) => void
  onDelete?: (id: string, num: string) => void
  showPayment?: boolean
}) {
  const md = useWindowDimensions().width >= 768
  const all = data
  // A screenful first, then the rest of the step over the next frames (25
  // cards at once froze the page's first frame for ~200 ms).
  const limit = Math.min(all.length, useContext(RowLimitCtx))
  data = all.slice(0, useProgressive(limit, 6))
  if (!all.length) {
    return <View style={p.empty}><Text style={{ fontSize: 14, color: gray[400] }}>No records found</Text></View>
  }
  const payPill = (pay: string) => pay === 'unpaid'
    ? <Badge bg="#f97316" fg="#fff">{pay}</Badge>
    : <Badge variant={pay === 'paid' || pay === 'cash' ? 'green' : 'yellow'}>{pay}</Badge>
  // Web: the actions cell stops the click, so a tap between the buttons does
  // not open the record (the responder here swallows it).
  const actions = (r: BillingRow) => (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 2 }} onStartShouldSetResponder={() => true}>
      <ActionBtn icon={Eye}    title="View"   onClick={() => onView?.(r)} />
      {onEdit && <ActionBtn icon={Pencil} title="Edit" onClick={() => onEdit(r)} />}
      {onCopyTo && <CopyDropdown row={r} onCopyTo={onCopyTo} />}
      <ActionBtn icon={Trash2} title="Delete" danger onClick={() => onDelete?.(r.id, r.num)} />
    </View>
  )

  if (!md) {
    /* Mobile (portrait): each record as a professional card — no side-scroll. */
    return (
      <View style={{ gap: 10 }}>
        {data.map(r => (
          <Pressable key={r.id} onPress={() => onView?.(r)}
            style={({ pressed }) => [p.card, pressed && { backgroundColor: gray[50] }]}>
            {/* status-tinted accent rail */}
            <View style={[p.rail, { backgroundColor: statusRailColor(r.status) }]} />
            <View style={{ flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, minWidth: 0, flex: 1 }}>
                <View style={p.cardIcon}><FileText size={16} color={blue} strokeWidth={2} /></View>
                <View style={{ minWidth: 0, flex: 1 }}>
                  <Text style={p.num} numberOfLines={1}>{r.num}</Text>
                  <Text style={{ fontSize: 12, color: gray[500], marginTop: 2 }} numberOfLines={1}>
                    {r.party || '—'}<Text style={{ color: gray[300] }}> · </Text>{r.date}
                  </Text>
                </View>
              </View>
              <Text style={{ fontWeight: '700', color: gray[900], fontSize: 14 }} numberOfLines={1}>{r.total}</Text>
            </View>
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginTop: 12 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap', flexShrink: 1 }}>
                <Badge variant={statusBadgeVariant(r.status)}>{r.status}</Badge>
                {showPayment && r.pay && payPill(r.pay)}
              </View>
              {actions(r)}
            </View>
          </Pressable>
        ))}
      </View>
    )
  }

  /* Desktop: table (scrolls sideways when narrower than its columns, as the web's). */
  const headers = ['Number', 'Name', 'Date', 'Status', ...(showPayment ? ['Payment'] : []), 'Total', 'Actions']
  const W: Record<string, number> = { Number: 140, Date: 100, Status: 90, Payment: 100, Total: 110, Actions: 130 }
  const col = (h: string) => h === 'Name' ? { flex: 1, minWidth: 140 } : { width: W[h] }
  return (
    <View style={p.table}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ flexGrow: 1 }}>
        <View style={{ flex: 1, minWidth: 720 }}>
          <View style={[p.tr, { borderBottomColor: gray[100] }]}>
            {headers.map(h => <Text key={h} style={[p.th, col(h)]}>{h}</Text>)}
          </View>
          {data.map((r, i) => (
            <Pressable key={r.id} onPress={() => onView?.(r)}
              style={({ pressed }) => [p.tr, i === data.length - 1 && { borderBottomWidth: 0 }, pressed && { backgroundColor: gray[50] }]}>
              <View style={[p.td, col('Number')]}><Text style={[p.num, { fontSize: 12 }]} numberOfLines={1}>{r.num}</Text></View>
              <View style={[p.td, col('Name')]}><Text style={{ fontSize: 14, color: gray[800] }} numberOfLines={1}>{r.party}</Text></View>
              <View style={[p.td, col('Date')]}><Text style={{ fontSize: 12, color: gray[500] }} numberOfLines={1}>{r.date}</Text></View>
              <View style={[p.td, col('Status')]}><Badge variant={statusBadgeVariant(r.status)}>{r.status}</Badge></View>
              {showPayment && <View style={[p.td, col('Payment')]}>{r.pay ? payPill(r.pay) : null}</View>}
              <View style={[p.td, col('Total')]}><Text style={{ fontSize: 14, fontWeight: '600', color: gray[800] }} numberOfLines={1}>{r.total}</Text></View>
              <View style={[p.td, col('Actions')]} onStartShouldSetResponder={() => true}>{actions(r)}</View>
            </Pressable>
          ))}
        </View>
      </ScrollView>
    </View>
  )
}

// Left accent-rail colour keyed to document status (mobile cards).
function statusRailColor(status: string): string {
  const s = (status || '').toLowerCase()
  if (s === 'paid' || s === 'cash' || s === 'approved' || s === 'completed') return '#22c55e'
  if (s === 'draft') return '#cbd5e1'
  if (s === 'unpaid' || s === 'overdue' || s === 'rejected') return '#f97316'
  if (s === 'partial' || s === 'pending' || s === 'sent') return '#eab308'
  return '#3b82f6'
}

function ActionBtn({ icon: Icon, onClick, title, danger }: { icon: LucideIcon; onClick: () => void; title?: string; danger?: boolean }) {
  return (
    <Pressable onPress={onClick} accessibilityLabel={title} hitSlop={4}
      style={({ pressed }) => [p.action, pressed && { backgroundColor: danger ? '#fef2f2' : gray[100] }]}>
      <Icon size={14} color={danger ? '#f87171' : gray[400]} strokeWidth={2} />
    </Pressable>
  )
}

// ─── Shared tab props for copy-to support ────────────────────────────────────

interface TabCopyProps {
  onCopyTo: (tab: string, raw: any) => void
  copyPayload: any
  onCopyConsumed: () => void
}

const curOf = (settings: any) => CURRENCY_SYMBOLS[settings?.currency ?? 'RM'] ?? settings?.currency ?? 'RM'

// ─── INVOICE TAB ──────────────────────────────────────────────────────────────

function InvoicesTab({ tenantId, onCopyTo, copyPayload, onCopyConsumed }: { tenantId: string } & TabCopyProps) {
  const qc = useQueryClient()
  void qc
  const [search, setSearch]   = useState('')
  const [editing, setEditing] = useState<any>(null)
  const [viewing, setViewing] = useState<any>(null)

  // If we received a copyPayload from another tab, open it as a new doc
  useEffect(() => {
    if (copyPayload) { setEditing(copyPayload); onCopyConsumed() }
  }, [copyPayload])
  const { data: invoices = [], isLoading } = useInvoices(tenantId, search)
  const { data: settings } = useSettings(tenantId)
  const create = useCreateInvoice()
  const update = useUpdateInvoice()
  const del    = useDeleteInvoice()

  const handleDelete = async (id: string, num: string) => {
    if (!(await ask(`Delete ${num}?`))) return
    await del.mutateAsync(id)
  }

  return (
    <View>
      <ListHeader search={search} onSearch={setSearch} onNew={() => setEditing({})}
        placeholder="Search by name, phone, date, number…" newLabel="New Invoice" count={invoices.length} />
      {isLoading ? <Spinner /> : (
        <BillingTable
          data={invoices.map(i => ({ id: i.id, num: i.number, party: i.customer_name, date: i.date, status: i.status, pay: i.payment_status, total: `${curOf(settings)}${i.total?.toFixed(2)}`, raw: i }))}
          onView={r => setViewing(r.raw)}
          onEdit={r => setEditing(r.raw)}
          onCopyTo={onCopyTo}
          onDelete={handleDelete}
        />
      )}
      {editing !== null && (
        <DocFormModal
          tenantId={tenantId} docType="invoice" initial={editing}
          prefix={settings?.invoice_prefix ?? 'IV'}
          existingNumbers={invoices.map(i => i.number)}
          currency={curOf(settings)}
          taxRate={settings?.tax_rate ?? 0} taxName={(settings as any)?.tax_name ?? 'Tax'}
          numberFormat={getNumberFormat(settings, 'invoice')}
          onClose={() => setEditing(null)}
          onSave={async (payload) => {
            const prevPayStatus = editing?.payment_status
            if (payload.id) await update.mutateAsync({ id: payload.id, updates: payload, previousPayStatus: prevPayStatus, tenantId })
            else await create.mutateAsync({ ...payload, tenant_id: tenantId })
            setEditing(null)
          }}
        />
      )}
      {viewing && (
        <DocViewModal
          tenantId={tenantId} doc={viewing} docType="invoice"
          onClose={() => setViewing(null)}
          onEdit={() => { setEditing(viewing); setViewing(null) }}
        />
      )}
    </View>
  )
}

// ─── CASH BILLS TAB ───────────────────────────────────────────────────────────

function CashBillsTab({ tenantId, onCopyTo, copyPayload, onCopyConsumed }: { tenantId: string } & TabCopyProps) {
  const [search, setSearch]   = useState('')
  const [editing, setEditing] = useState<any>(null)
  const [viewing, setViewing] = useState<any>(null)
  const { data: docs = [], isLoading } = useCashBills(tenantId, search)
  const { data: settings } = useSettings(tenantId)
  const create = useCreateCashBill()
  const update = useUpdateCashBill()
  const del    = useDeleteCashBill()

  useEffect(() => { if (copyPayload) { setEditing(copyPayload); onCopyConsumed() } }, [copyPayload])

  return (
    <View>
      <ListHeader search={search} onSearch={setSearch} onNew={() => setEditing({})}
        placeholder="Search by name, phone, date, number…" newLabel="New Cash Bill" count={docs.length} />
      {isLoading ? <Spinner /> : (
        <BillingTable
          data={docs.map(i => ({ id: i.id, num: i.number, party: (i as any).customer_name, date: i.date, status: i.status, pay: (i as any).payment_status, total: `${curOf(settings)}${i.total?.toFixed(2)}`, raw: i }))}
          onView={r => setViewing(r.raw)} onEdit={r => setEditing(r.raw)}
          onCopyTo={onCopyTo}
          onDelete={async (id, num) => { if (!(await ask(`Delete ${num}?`))) return; await del.mutateAsync(id) }}
        />
      )}
      {editing !== null && (
        <DocFormModal tenantId={tenantId} docType="cashbill" initial={editing}
          prefix={settings?.cashbill_prefix ?? 'CB'} existingNumbers={docs.map(i => i.number)}
          currency={curOf(settings)} taxRate={settings?.tax_rate ?? 0} taxName={(settings as any)?.tax_name ?? 'Tax'}
          numberFormat={getNumberFormat(settings, 'cashbill')}
          onClose={() => setEditing(null)}
          onSave={async (payload) => {
            const prevPayStatus = editing?.payment_status
            if (payload.id) await update.mutateAsync({ id: payload.id, updates: payload, previousPayStatus: prevPayStatus, tenantId })
            else await create.mutateAsync({ ...payload, tenant_id: tenantId })
            setEditing(null)
          }}
        />
      )}
      {viewing && (
        <DocViewModal tenantId={tenantId} doc={viewing} docType="cashbill"
          onClose={() => setViewing(null)} onEdit={() => { setEditing(viewing); setViewing(null) }} />
      )}
    </View>
  )
}

// ─── REFUNDS TAB ──────────────────────────────────────────────────────────────
// Auto-generated refund records (document_type 'refund_note') — created by the
// mark-refund / delete / customer-cancel flows when Settings → Billing →
// "Auto-generate Refund billing" is ON. View/delete only; never authored
// or edited by hand, so there's no New button, no edit, no copy-to.

function RefundsTab({ tenantId }: { tenantId: string }) {
  const md = useWindowDimensions().width >= 768
  const [search, setSearch]   = useState('')
  const [viewing, setViewing] = useState<any>(null)
  const { data: docs = [], isLoading } = useRefundNotes(tenantId, search)
  const { data: settings } = useSettings(tenantId)
  const del = useDeleteRefundNote()

  const handleDelete = async (id: string, num: string) => {
    if (!(await ask(`Delete ${num}?`))) return
    await del.mutateAsync(id)
  }

  return (
    <View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', marginBottom: 16, columnGap: 12, rowGap: 8 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minWidth: 0, flex: 1, flexBasis: md ? 'auto' : '100%' }}>
          <SearchBox placeholder="Search by name, phone, date, number…" value={search} onChange={setSearch}
            style={{ flex: 1, minWidth: 0, maxWidth: 288 }} />
          <CountPill count={docs.length} />
        </View>
        <Text style={{ fontSize: 12, color: gray[400], flexBasis: md ? 'auto' : '100%' }}>Auto-generated on refund / delete / customer cancel</Text>
      </View>
      {isLoading ? <Spinner /> : (
        <BillingTable
          data={docs.map((d: any) => ({ id: d.id, num: d.number, party: d.customer_name, date: d.date, status: d.status, pay: d.payment_status, total: `${curOf(settings)}${Number(d.total ?? 0).toFixed(2)}`, raw: d }))}
          onView={r => setViewing(r.raw)}
          onDelete={handleDelete}
        />
      )}
      {viewing && (
        <DocViewModal
          tenantId={tenantId} doc={viewing} docType="refund"
          onClose={() => setViewing(null)}
          onEdit={() => {}}
        />
      )}
    </View>
  )
}

// ─── QUOTATIONS TAB ───────────────────────────────────────────────────────────

function QuotationsTab({ tenantId, onCopyTo, copyPayload, onCopyConsumed }: { tenantId: string } & TabCopyProps) {
  const [search, setSearch]   = useState('')
  const [editing, setEditing] = useState<any>(null)
  const [viewing, setViewing] = useState<any>(null)
  const { data: docs = [], isLoading } = useQuotations(tenantId, search)
  const { data: settings } = useSettings(tenantId)
  const create = useCreateQuotation()
  const update = useUpdateQuotation()
  const del    = useDeleteQuotation()

  useEffect(() => { if (copyPayload) { setEditing(copyPayload); onCopyConsumed() } }, [copyPayload])

  return (
    <View>
      <ListHeader search={search} onSearch={setSearch} onNew={() => setEditing({})}
        placeholder="Search by name, phone, date, number…" newLabel="New Quotation" count={docs.length} />
      {isLoading ? <Spinner /> : (
        <BillingTable showPayment={false}
          data={docs.map(i => ({ id: i.id, num: i.number, party: (i as any).customer_name, date: i.date, status: i.status, total: `${curOf(settings)}${i.total?.toFixed(2)}`, raw: i }))}
          onView={r => setViewing(r.raw)} onEdit={r => setEditing(r.raw)}
          onCopyTo={onCopyTo}
          onDelete={async (id, num) => { if (!(await ask(`Delete ${num}?`))) return; await del.mutateAsync(id) }}
        />
      )}
      {editing !== null && (
        <DocFormModal tenantId={tenantId} docType="quotation" initial={editing}
          prefix={settings?.quotation_prefix ?? 'QO'} existingNumbers={docs.map(d => d.number)}
          currency={curOf(settings)} taxRate={settings?.tax_rate ?? 0} taxName={(settings as any)?.tax_name ?? 'Tax'}
          numberFormat={getNumberFormat(settings, 'quotation')}
          onClose={() => setEditing(null)}
          onSave={async (payload) => {
            if (payload.id) await update.mutateAsync({ id: payload.id, updates: payload })
            else await create.mutateAsync({ ...payload, tenant_id: tenantId })
            setEditing(null)
          }}
        />
      )}
      {viewing && (
        <DocViewModal tenantId={tenantId} doc={viewing} docType="quotation"
          onClose={() => setViewing(null)} onEdit={() => { setEditing(viewing); setViewing(null) }}
        />
      )}
    </View>
  )
}

// ─── PAY VOUCHERS TAB ─────────────────────────────────────────────────────────

function PayVouchersTab({ tenantId, onCopyTo, copyPayload, onCopyConsumed }: { tenantId: string } & TabCopyProps) {
  const [search, setSearch]   = useState('')
  const [editing, setEditing] = useState<any>(null)
  const [viewing, setViewing] = useState<any>(null)
  const { data: docs = [], isLoading } = usePaymentVouchers(tenantId, search)
  const { data: settings } = useSettings(tenantId)
  const create = useCreatePaymentVoucher()
  const update = useUpdatePaymentVoucher()
  const del    = useDeletePaymentVoucher()

  useEffect(() => { if (copyPayload) { setEditing(copyPayload); onCopyConsumed() } }, [copyPayload])

  return (
    <View>
      <ListHeader search={search} onSearch={setSearch} onNew={() => setEditing({})}
        placeholder="Search by name, phone, date, number…" newLabel="New Voucher" count={docs.length} />
      {isLoading ? <Spinner /> : (
        <BillingTable
          data={docs.map(i => ({ id: i.id, num: i.number, party: (i as any).payee_name, date: i.date, status: i.status, pay: (i as any).payment_status, total: `${curOf(settings)}${i.total?.toFixed(2)}`, raw: i }))}
          onView={r => setViewing(r.raw)} onEdit={r => setEditing(r.raw)}
          onCopyTo={onCopyTo}
          onDelete={async (id, num) => { if (!(await ask(`Delete ${num}?`))) return; await del.mutateAsync(id) }}
        />
      )}
      {editing !== null && (
        <DocFormModal tenantId={tenantId} docType="payvoucher" initial={editing}
          prefix={settings?.voucher_prefix ?? 'PV'} existingNumbers={docs.map(d => d.number)}
          currency={curOf(settings)} taxRate={settings?.tax_rate ?? 0} taxName={(settings as any)?.tax_name ?? 'Tax'}
          numberFormat={getNumberFormat(settings, 'payvoucher')}
          onClose={() => setEditing(null)}
          onSave={async (payload) => {
            if (payload.id) await update.mutateAsync({ id: payload.id, updates: payload })
            else await create.mutateAsync({ ...payload, tenant_id: tenantId })
            setEditing(null)
          }}
        />
      )}
      {viewing && (
        <DocViewModal tenantId={tenantId} doc={viewing} docType="payvoucher"
          onClose={() => setViewing(null)} onEdit={() => { setEditing(viewing); setViewing(null) }}
        />
      )}
    </View>
  )
}

// ─── SALARY SLIPS TAB ─────────────────────────────────────────────────────────

function SalarySlipsTab({ tenantId, onCopyTo, copyPayload, onCopyConsumed }: { tenantId: string } & TabCopyProps) {
  const [search, setSearch]   = useState('')
  const [editing, setEditing] = useState<any>(null)
  const [viewing, setViewing] = useState<any>(null)
  const { data: docs = [], isLoading } = useSalarySlips(tenantId, search)
  const { data: settings } = useSettings(tenantId)
  const create = useCreateSalarySlip()
  const update = useUpdateSalarySlip()
  const del    = useDeleteSalarySlip()

  useEffect(() => { if (copyPayload) { setEditing(copyPayload); onCopyConsumed() } }, [copyPayload])

  return (
    <View>
      <ListHeader search={search} onSearch={setSearch} onNew={() => setEditing({})}
        placeholder="Search by name, phone, date, number…" newLabel="New Salary Slip" count={docs.length} />
      {isLoading ? <Spinner /> : (
        <BillingTable showPayment={false}
          data={docs.map(i => ({ id: i.id, num: i.number, party: i.employee_name, date: i.date, status: i.status, total: `${curOf(settings)}${i.total?.toFixed(2)}`, raw: i }))}
          onView={r => setViewing(r.raw)} onEdit={r => setEditing(r.raw)}
          onCopyTo={onCopyTo}
          onDelete={async (id, num) => { if (!(await ask(`Delete ${num}?`))) return; await del.mutateAsync(id) }}
        />
      )}
      {editing !== null && (
        <SalarySlipFormModal
          tenantId={tenantId} initial={editing}
          prefix={settings?.salary_prefix ?? 'SS'} existingNumbers={docs.map(d => d.number)}
          currency={curOf(settings)}
          numberFormat={getNumberFormat(settings, 'salaryslip')}
          onClose={() => setEditing(null)}
          onSave={async (payload) => {
            if (payload.id) await update.mutateAsync({ id: payload.id, updates: payload })
            else await create.mutateAsync({ ...payload, tenant_id: tenantId })
            setEditing(null)
          }}
        />
      )}
      {viewing && (
        <DocViewModal tenantId={tenantId} doc={viewing} docType="salaryslip"
          onClose={() => setViewing(null)} onEdit={() => { setEditing(viewing); setViewing(null) }}
        />
      )}
    </View>
  )
}

const p = StyleSheet.create({
  strip: { height: 56, backgroundColor: '#fff', borderBottomWidth: 1, borderBottomColor: gray[100], flexDirection: 'row', alignItems: 'stretch' },
  stripTab: { paddingHorizontal: 14, flexDirection: 'row', alignItems: 'center', gap: 8, borderBottomWidth: 2 },
  mobileHead: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12, paddingVertical: 8, backgroundColor: '#fff', borderBottomWidth: 1, borderBottomColor: gray[100], zIndex: 20, elevation: 20 },
  picker: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, borderRadius: 12, borderWidth: 1, borderColor: gray[200], backgroundColor: gray[50], paddingHorizontal: 12, paddingVertical: 8 },
  pickerIcon: { width: 24, height: 24, borderRadius: 8, backgroundColor: '#eff6ff', alignItems: 'center', justifyContent: 'center' },
  tabMenu: { position: 'absolute', left: 12, right: 12, top: '100%', marginTop: 6, backgroundColor: '#fff', borderRadius: 16, borderWidth: 1, borderColor: gray[100], padding: 8, flexDirection: 'row', flexWrap: 'wrap', gap: 6, elevation: 30, zIndex: 30, shadowColor: '#000', shadowOpacity: 0.15, shadowRadius: 20, shadowOffset: { width: 0, height: 10 } },
  tabItem: { width: '48.5%', flexGrow: 1, flexBasis: '45%', flexDirection: 'row', alignItems: 'center', gap: 8, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10, borderWidth: 1, borderColor: 'transparent', backgroundColor: '#fff' },
  count: { backgroundColor: gray[100], borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4, flexShrink: 0 },
  empty: { backgroundColor: '#fff', borderWidth: 1, borderColor: gray[100], borderRadius: 12, alignItems: 'center', paddingVertical: 48 },
  card: { backgroundColor: '#fff', borderWidth: 1, borderColor: gray[100], borderRadius: 12, padding: 14, paddingLeft: 16, overflow: 'hidden', shadowColor: '#000', shadowOpacity: 0.05, shadowRadius: 2, shadowOffset: { width: 0, height: 1 }, elevation: 1 },
  rail: { position: 'absolute', left: 0, top: 0, bottom: 0, width: 4 },
  cardIcon: { width: 36, height: 36, borderRadius: 8, backgroundColor: '#eff6ff', alignItems: 'center', justifyContent: 'center' },
  num: { fontFamily: MONO, fontWeight: '600', fontSize: 13, color: gray[900] },
  action: { padding: 6, borderRadius: 4 },
  copyMenu: { position: 'absolute', width: 160, backgroundColor: '#fff', borderWidth: 1, borderColor: gray[200], borderRadius: 12, overflow: 'hidden', elevation: 12, shadowColor: '#000', shadowOpacity: 0.15, shadowRadius: 20, shadowOffset: { width: 0, height: 10 } },
  copyHead: { paddingHorizontal: 12, paddingVertical: 6, fontSize: 10, fontWeight: '600', color: gray[400], letterSpacing: 0.5, borderBottomWidth: 1, borderBottomColor: gray[100] },
  table: { backgroundColor: '#fff', borderWidth: 1, borderColor: gray[100], borderRadius: 12, overflow: 'hidden' },
  tr: { flexDirection: 'row', alignItems: 'center', borderBottomWidth: 1, borderBottomColor: gray[50] },
  th: { fontSize: 12, fontWeight: '500', color: gray[500], paddingHorizontal: 16, paddingVertical: 12 },
  td: { paddingHorizontal: 16, paddingVertical: 12 },
});

const ROW_STEP = 25
const RowLimitCtx = createContext(ROW_STEP)
