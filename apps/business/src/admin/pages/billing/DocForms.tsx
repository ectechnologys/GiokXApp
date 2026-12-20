// The web Billing page's editors (pages/BillingPage.tsx): document numbering,
// the line-item and salary-item editors (drag a row by its grip to reorder),
// the Invoice / Cash Bill / Quotation / Payment Voucher form and the Salary
// Slip form. Logic, texts and the saved payload are the web's.
import { format } from 'date-fns';
import { FileText, GripVertical, Plus, Receipt, X } from 'lucide-react-native';
import { useEffect, useMemo, useRef, useState } from 'react';
import { PanResponder, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View, useWindowDimensions, type LayoutChangeEvent, type TextInputProps } from 'react-native';
import { tell } from '../../dialogs';
import { DateField, Select } from '../../form';
import { supabase } from '../../supabase';
import { blue, gray } from '../../ui';
import { extractBookingUuid, formatBookingId, stripBookingNote } from '../../web/bookingId';
import { splitPhone } from '../../web/phone';
import type { BillingLineItem, SalarySlipItem } from '../../web/types';
import { Button, k, Modal } from './kit';

// Web font-mono: Menlo on iPhone (no 'monospace' font there), monospace on Android.
const MONO = Platform.OS === 'ios' ? 'Menlo' : 'monospace'

// ─── SHARED UTILITIES ─────────────────────────────────────────────────────────

export interface NumberFormat {
  prefix?: string
  separator?: '' | '-' | '/'
  padding?: number
  include_year?: boolean
  year_format?: 'full' | 'short' | 'short-k'
}

export function nextNumber(prefix: string, existing: string[], fmt?: NumberFormat): string {
  const sep     = fmt?.separator    ?? ''
  const padding = fmt?.padding      ?? 4
  const inclYr  = fmt?.include_year ?? true     // default: year included (matches Settings UI)
  const yrFmt   = fmt?.year_format  ?? 'short-k'
  const pfx     = fmt?.prefix ?? prefix

  const yearStr = (() => {
    if (!inclYr) return ''
    const y = new Date().getFullYear()
    if (yrFmt === 'full')  return String(y)
    if (yrFmt === 'short') return String(y).slice(2)
    return String(y).slice(0, 1) + 'K' + String(y).slice(2)
  })()

  // Build the static prefix portion (everything before the sequence number)
  const staticPrefix = `${pfx}${sep}${yearStr}${sep}`

  // Strip the prefix+year portion from existing numbers to isolate the sequence
  const nums = existing
    .map(n => {
      // Try to strip the current static prefix first
      let tail = n
      if (tail.startsWith(staticPrefix)) {
        tail = tail.slice(staticPrefix.length)
      } else {
        // Fallback: strip known prefix (with or without separator/year variants)
        // Remove leading letters/dashes, then any separator+year combos
        tail = tail.replace(/^[A-Za-z\-]+/, '')       // strip alpha prefix
        tail = tail.replace(/^[\-\/]/, '')             // strip separator
        tail = tail.replace(/^\d{0,1}K?\d{2,4}/, '')  // strip year (2K26, 2026, 26)
        tail = tail.replace(/^[\-\/]/, '')             // strip trailing separator
      }
      return parseInt(tail, 10)
    })
    .filter(n => !isNaN(n) && n > 0)
  const next = nums.length ? Math.max(...nums) + 1 : 1

  return `${staticPrefix}${String(next).padStart(padding, '0')}`
}

const DOC_PREFIX_KEY: Record<string, string> = {
  invoice: 'invoice_prefix', cashbill: 'cashbill_prefix',
  quotation: 'quotation_prefix', payvoucher: 'voucher_prefix',
  salaryslip: 'salary_prefix',
}
const DOC_PREFIX_DEFAULT: Record<string, string> = {
  invoice: 'IV', cashbill: 'CB', quotation: 'QO', payvoucher: 'PV', salaryslip: 'SS',
}

export function getNumberFormat(settings: any, docType: string): NumberFormat {
  const saved = settings?.pdf_template_config?.number_format?.[docType]
  const legacyPrefix = settings?.[DOC_PREFIX_KEY[docType]] ?? DOC_PREFIX_DEFAULT[docType] ?? 'IV'
  return {
    prefix:       saved?.prefix       ?? legacyPrefix,
    separator:    saved?.separator    ?? '',
    padding:      saved?.padding      ?? 4,
    include_year: saved?.include_year ?? true,
    year_format:  saved?.year_format  ?? 'short-k',
  }
}

// ─── LINE ITEMS EDITOR ────────────────────────────────────────────────────────

// Drag a row by its grip to reorder (web 2026-12-12). `sameGroup` limits where
// a row may land (salary slips: earnings stay with earnings). Rows report
// where they sit; the grip follows the finger and the list reorders as it
// passes over another row.
type Drag = { begin: (i: number) => void; move: (dy: number) => void; end: () => void }
function useRowDrag<T>(items: T[], onChange: (items: T[]) => void, sameGroup?: (a: T, b: T) => boolean) {
  const layouts = useRef<({ y: number; h: number } | undefined)[]>([])
  const itemsRef = useRef(items); itemsRef.current = items
  const changeRef = useRef(onChange); changeRef.current = onChange
  const groupRef = useRef(sameGroup); groupRef.current = sameGroup
  const [dragIdx, setDragIdx] = useState<number | null>(null)
  const rowLayout = (i: number) => (e: LayoutChangeEvent) => {
    layouts.current[i] = { y: e.nativeEvent.layout.y, h: e.nativeEvent.layout.height }
  }
  const drag = useMemo<Drag>(() => {
    let cur = -1
    let startY = 0
    return {
      begin: (i) => {
        cur = i
        const l = layouts.current[i]
        startY = l ? l.y + l.h / 2 : 0
        setDragIdx(i)
      },
      move: (dy) => {
        if (cur < 0) return
        const y = startY + dy
        const list = itemsRef.current
        let target = cur
        layouts.current.forEach((l, idx) => {
          if (!l || idx >= list.length) return
          if (groupRef.current && !groupRef.current(list[cur], list[idx])) return
          if (y >= l.y && y < l.y + l.h) target = idx
        })
        if (target === cur) return
        const next = [...list]
        const [moved] = next.splice(cur, 1)
        next.splice(target, 0, moved)
        itemsRef.current = next
        cur = target
        setDragIdx(target)
        changeRef.current(next)
      },
      end: () => { cur = -1; setDragIdx(null) },
    }
  }, [])
  return { rowLayout, drag, dragIdx }
}

function DragGrip({ index, drag }: { index: number; drag: Drag }) {
  const idx = useRef(index); idx.current = index
  const pan = useMemo(() => PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onMoveShouldSetPanResponder: () => true,
    onPanResponderTerminationRequest: () => false,
    onPanResponderGrant: () => drag.begin(idx.current),
    onPanResponderMove: (_e, g) => drag.move(g.dy),
    onPanResponderRelease: () => drag.end(),
    onPanResponderTerminate: () => drag.end(),
  }), [drag])
  return (
    <View {...pan.panHandlers} accessibilityLabel="Drag to reorder" hitSlop={6}
      style={{ alignItems: 'center', justifyContent: 'center', alignSelf: 'stretch' }}>
      <GripVertical size={16} color={gray[300]} strokeWidth={2} />
    </View>
  )
}

/** A web <input type="number">: keeps what is typed ("1.", "") on screen
 *  while handing the number (+value, as the web's +e.target.value) back. */
function NumInput({ value, onChange, style, ...rest }: { value: number; onChange: (n: number) => void } & Omit<TextInputProps, 'value' | 'onChange'>) {
  const [text, setText] = useState(String(value))
  const [focus, setFocus] = useState(false)
  useEffect(() => { if (Number(text) !== Number(value)) setText(String(value)) }, [value])
  return (
    <TextInput {...rest} value={text} keyboardType="decimal-pad"
      onFocus={() => setFocus(true)} onBlur={() => setFocus(false)}
      onChangeText={t => { setText(t); onChange(+t) }}
      style={[st.cell, focus && k.focus, style]} />
  )
}

function TextCell({ style, ...props }: TextInputProps) {
  const [focus, setFocus] = useState(false)
  return (
    <TextInput placeholderTextColor={gray[400]} {...props}
      onFocus={() => setFocus(true)} onBlur={() => setFocus(false)}
      style={[st.cell, focus && k.focus, style]} />
  )
}

export function LineItemsEditor({
  items, onChange, currency = 'RM',
}: {
  items: BillingLineItem[]
  onChange: (items: BillingLineItem[]) => void
  currency?: string
}) {
  // Web: grid 16/1fr/40/58/58/24 on a phone, 18/1fr/60/80/80/32 from md up.
  const md = useWindowDimensions().width >= 768
  const cols = md ? [18, 60, 80, 80, 32] : [16, 40, 58, 58, 24]
  const addRow = () => onChange([...items, { description: '', quantity: 1, unit_price: 0, amount: 0 }])
  const removeRow = (i: number) => onChange(items.filter((_, idx) => idx !== i))
  const { rowLayout, drag, dragIdx } = useRowDrag(items, onChange)
  const update = (i: number, field: keyof BillingLineItem, val: string | number) => {
    const updated = items.map((item, idx) => {
      if (idx !== i) return item
      const next = { ...item, [field]: val }
      if (field === 'quantity' || field === 'unit_price') {
        next.amount = Number(next.quantity) * Number(next.unit_price)
      }
      return next
    })
    onChange(updated)
  }

  return (
    <View>
      <View style={[st.row, { marginBottom: 6, paddingHorizontal: 4 }]}>
        {['', 'Description', 'Qty', 'Unit Price', 'Amount', ''].map((h, i) => (
          <Text key={i} numberOfLines={1} style={[st.head, i === 1 ? { flex: 1, minWidth: 0 } : { width: cols[i === 0 ? 0 : i - 1] }]}>{h.toUpperCase()}</Text>
        ))}
      </View>
      <View>
        {items.map((item, i) => (
          <View key={i} onLayout={rowLayout(i)}
            style={[st.row, { marginBottom: 6, borderRadius: 4 }, dragIdx === i && st.dragging]}>
            <View style={{ width: cols[0] }}><DragGrip index={i} drag={drag} /></View>
            <TextCell value={item.description} onChangeText={v => update(i, 'description', v)}
              placeholder="Description" style={{ flex: 1, minWidth: 0 }} />
            <NumInput value={item.quantity} onChange={n => update(i, 'quantity', n)}
              style={{ width: cols[1], textAlign: 'center', paddingHorizontal: md ? 8 : 4 }} />
            <NumInput value={item.unit_price} onChange={n => update(i, 'unit_price', n)}
              style={{ width: cols[2], textAlign: 'right', paddingHorizontal: md ? 8 : 4 }} />
            <View style={[st.amount, { width: cols[3], paddingHorizontal: md ? 8 : 4 }]}>
              <Text numberOfLines={1} style={{ fontSize: md ? 14 : 12, color: gray[600], textAlign: 'right' }}>
                {currency}{item.amount.toFixed(2)}
              </Text>
            </View>
            <Pressable onPress={() => removeRow(i)} hitSlop={4} accessibilityLabel="Remove line"
              style={{ width: cols[4], alignItems: 'center', justifyContent: 'center' }}>
              <X size={16} color={gray[300]} strokeWidth={2} />
            </Pressable>
          </View>
        ))}
      </View>
      <Pressable onPress={addRow} style={[st.row, { gap: 4, marginTop: 4, alignSelf: 'flex-start' }]} hitSlop={6}>
        <Plus size={14} color={blue} strokeWidth={2} />
        <Text style={{ fontSize: 12, color: blue }}>Add line</Text>
      </Pressable>
    </View>
  )
}

// ─── SALARY ITEMS EDITOR ──────────────────────────────────────────────────────

export function SalaryItemsEditor({
  items, onChange, currency = 'RM',
}: {
  items: SalarySlipItem[]
  onChange: (items: SalarySlipItem[]) => void
  currency?: string
}) {
  const addRow = (type: 'earning' | 'deduction') =>
    onChange([...items, { type, description: '', amount: 0 }])
  const removeRow = (i: number) => onChange(items.filter((_, idx) => idx !== i))
  const update = (i: number, field: keyof SalarySlipItem, val: string | number) => {
    onChange(items.map((item, idx) => idx !== i ? item : { ...item, [field]: val }))
  }
  const { rowLayout, drag, dragIdx } = useRowDrag(items, onChange, (a, b) => a.type === b.type)

  const earnings   = items.filter(i => i.type === 'earning')
  const deductions = items.filter(i => i.type === 'deduction')
  const earningsTotal   = earnings.reduce((s, i) => s + Number(i.amount), 0)
  const deductionsTotal = deductions.reduce((s, i) => s + Number(i.amount), 0)

  const renderGroup = (type: 'earning' | 'deduction') => {
    const group = items.map((item, idx) => ({ item, idx })).filter(e => e.item.type === type)
    const color = type === 'earning' ? '#16a34a' : '#ef4444'
    const label = type === 'earning' ? 'Earnings' : 'Deductions'
    return (
      <View style={{ marginBottom: 12 }}>
        <Text style={{ fontSize: 12, fontWeight: '600', letterSpacing: 0.5, marginBottom: 6, color }}>{label.toUpperCase()}</Text>
        <View>
          {group.map(({ item, idx }) => (
            <View key={idx} onLayout={rowLayout(idx)}
              style={[st.row, { marginBottom: 6, borderRadius: 4 }, dragIdx === idx && st.dragging]}>
              <View style={{ width: 18 }}><DragGrip index={idx} drag={drag} /></View>
              <TextCell value={item.description} onChangeText={v => update(idx, 'description', v)}
                placeholder="Description" style={{ flex: 1, minWidth: 0 }} />
              <NumInput value={item.amount} onChange={n => update(idx, 'amount', n)}
                style={{ width: 100, textAlign: 'right' }} />
              <Pressable onPress={() => removeRow(idx)} hitSlop={4} accessibilityLabel="Remove"
                style={{ width: 32, alignItems: 'center', justifyContent: 'center' }}>
                <X size={16} color={gray[300]} strokeWidth={2} />
              </Pressable>
            </View>
          ))}
        </View>
        <Pressable onPress={() => addRow(type)} style={[st.row, { gap: 4, alignSelf: 'flex-start' }]} hitSlop={6}>
          <Plus size={14} color={blue} strokeWidth={2} />
          <Text style={{ fontSize: 12, color: blue }}>Add {type}</Text>
        </Pressable>
      </View>
    )
  }

  return (
    <View>
      {renderGroup('earning')}
      {renderGroup('deduction')}
      <View style={{ marginTop: 8, paddingTop: 8, borderTopWidth: 1, borderTopColor: gray[100], flexDirection: 'row', justifyContent: 'space-between' }}>
        <Text style={{ fontSize: 14, fontWeight: '600', color: gray[600] }}>Net Pay</Text>
        <Text style={{ fontSize: 14, fontWeight: '600', color: blue }}>{currency}{(earningsTotal - deductionsTotal).toFixed(2)}</Text>
      </View>
    </View>
  )
}

// ─── DOCUMENT FORM MODAL (Invoice / CashBill / Quotation / PayVoucher) ────────

const DOC_STATUS_OPTIONS: Record<string, string[]> = {
  invoice:    ['draft','sent'],
  cashbill:   ['draft','sent'],
  quotation:  ['draft','sent'],
  payvoucher: ['draft','sent'],
}
const PAY_STATUS_OPTIONS = ['unpaid','paid','cash','redemption','refund','package']
export const DOC_TITLES_MAP: Record<string, string> = {
  invoice: 'Invoice', cashbill: 'Cash Bill', quotation: 'Quotation', payvoucher: 'Payment Voucher',
}

function Field({ label, children, style }: { label: string; children: React.ReactNode; style?: any }) {
  return (
    <View style={[{ minWidth: 0 }, style]}>
      <Text style={k.label}>{label}</Text>
      {children}
    </View>
  )
}

function FormInput({ style, ...props }: TextInputProps) {
  const [focus, setFocus] = useState(false)
  return (
    <TextInput placeholderTextColor={gray[400]} {...props}
      onFocus={(e) => { setFocus(true); props.onFocus?.(e) }}
      onBlur={(e) => { setFocus(false); props.onBlur?.(e) }}
      style={[k.input, focus && k.focus, props.multiline && { minHeight: 60, textAlignVertical: 'top' }, style]} />
  )
}

export function DocFormModal({
  tenantId, docType, initial, prefix, existingNumbers, currency, taxRate, taxName = 'Tax', numberFormat, onClose, onSave,
}: {
  tenantId: string; docType: string; initial: any
  prefix: string; existingNumbers: string[]; currency: string; taxRate: number; taxName?: string
  numberFormat?: NumberFormat
  onClose: () => void; onSave: (payload: any) => Promise<void>
}) {
  const isNew = !initial?.id
  const sm = useWindowDimensions().width >= 640
  const [number]      = useState(isNew ? nextNumber(prefix, existingNumbers, numberFormat) : (initial.number ?? ''))
  const [date, setDate]         = useState(initial.date ?? format(new Date(), 'yyyy-MM-dd'))
  const [dueDate, setDueDate]   = useState(initial.due_date ?? '')
  const [customerName, setCN]   = useState(initial.customer_name ?? initial.payee_name ?? '')
  const [customerEmail, setCE]  = useState(initial.customer_email ?? '')
  const [customerPhone, setCP]  = useState(initial.customer_phone ?? '')
  const [customerAddr, setCA]   = useState(initial.customer_address ?? '')
  const [status, setStatus]     = useState<string>(initial.status ?? 'draft')
  const [payStatus, setPayStatus] = useState<string>(initial.payment_status ?? 'unpaid')
  const [items, setItems]       = useState<BillingLineItem[]>(initial.items ?? [{ description: '', quantity: 1, unit_price: 0, amount: 0 }])
  // Hide the internal `booking:[uuid]` marker from the editor, but preserve it on save
  // so the billing↔booking link (used for refunds & Booking ID display) survives edits.
  const bookingUuid = extractBookingUuid(initial.notes)
  const [notes, setNotes]       = useState(stripBookingNote(initial.notes))
  const [saving, setSaving]     = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)

  // ── Customer search ────────────────────────────────────────────────────────
  const [custResults, setCustResults] = useState<any[]>([])
  const [showCustDrop, setShowCustDrop] = useState(false)
  const custDebounce = useRef<ReturnType<typeof setTimeout>>(undefined)

  const searchCustomers = (q: string) => {
    clearTimeout(custDebounce.current)
    if (!q.trim()) { setCustResults([]); setShowCustDrop(false); return }
    custDebounce.current = setTimeout(async () => {
      const { data } = await supabase
        .from('customers')
        .select('id,name,phone,phone_country_code,email,address')
        .eq('tenant_id', tenantId)
        .or(`name.ilike.%${q}%,phone.ilike.%${q}%`)
        .limit(8)
      setCustResults(data ?? [])
      setShowCustDrop(true)
    }, 250)
  }

  const pickCustomer = (c: any) => {
    setCN(c.name ?? '')
    setCE(c.email ?? '')
    const cc = c.phone_country_code ?? '+60'
    const ph = splitPhone(c.phone).national
    setCP(ph ? `${cc} ${ph}` : '')
    setCA(c.address ?? '')
    setShowCustDrop(false)
  }

  const subtotal  = items.reduce((s, i) => s + i.amount, 0)
  const taxAmount = subtotal * (taxRate / 100)
  // A document-level discount (Special Discount) lives on the document, not in
  // the line items. Carried through the editor so opening and saving an invoice
  // cannot silently drop it and inflate the total.
  const discountAmount = Math.max(0, Number((initial as any)?.discount_amount ?? 0) || 0)
  const discountRate   = Math.max(0, Number((initial as any)?.discount_rate ?? 0) || 0)
  const total     = Math.max(0, subtotal + taxAmount - discountAmount)

  const handleSave = async () => {
    if (!customerName.trim()) return void tell('Name is required')
    setSaving(true)
    setSaveError(null)
    try {
      const nameField = docType === 'payvoucher' ? 'payee_name' : 'customer_name'
      await onSave({
        ...(initial.id ? { id: initial.id } : {}),
        number, date, due_date: dueDate || null,
        [nameField]: customerName,
        customer_email: customerEmail, customer_phone: customerPhone, customer_address: customerAddr,
        status, payment_status: docType !== 'quotation' ? payStatus : undefined,
        items, subtotal, tax_rate: taxRate, tax_amount: taxAmount, total,
        ...(discountAmount > 0 ? { discount_amount: discountAmount, ...(discountRate > 0 ? { discount_rate: discountRate } : {}) } : {}),
        notes: bookingUuid ? `booking:[${bookingUuid}]${notes ? `\n${notes}` : ''}` : notes,
      })
    } catch (err: any) {
      setSaveError(err?.message ?? 'Failed to save. Please try again.')
    } finally { setSaving(false) }
  }

  const title = `${isNew ? 'New' : 'Edit'} ${DOC_TITLES_MAP[docType] ?? docType}`
  const showPay = docType !== 'quotation'
  const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

  return (
    <Modal title={title} icon={FileText} wide onClose={onClose}
      footer={
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flex: 1, gap: 12 }}>
          {saveError
            ? <Text style={{ fontSize: 12, color: '#ef4444', flex: 1 }}>{saveError}</Text>
            : <View />}
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <Button variant="secondary" size="sm" onPress={onClose}>Cancel</Button>
            <Button variant="primary" size="sm" loading={saving} onPress={handleSave}>
              {isNew ? 'Create' : 'Save Changes'}
            </Button>
          </View>
        </View>
      }
    >
      <View style={{ gap: 16 }}>
        {/* Meta row */}
        <View style={{ flexDirection: sm ? 'row' : 'column', gap: 12 }}>
          <Field label="Number" style={sm && { flex: 1 }}>
            <View style={st.readonly}><Text style={st.mono}>{number}</Text></View>
          </Field>
          <Field label="Date" style={sm && { flex: 1 }}>
            <DateField value={date} onChange={setDate} />
          </Field>
          {docType === 'invoice' ? (
            <Field label="Due Date" style={sm && { flex: 1 }}>
              <DateField value={dueDate} onChange={setDueDate} />
            </Field>
          ) : sm ? <View style={{ flex: 1 }} /> : null}
        </View>

        {/* Customer info */}
        <View style={{ gap: 12, zIndex: 20 }}>
          <Field label={`${docType === 'payvoucher' ? 'Payee Name' : 'Customer Name'} *`} style={{ zIndex: 20 }}>
            {/* Web: the results float over the form under the box (absolute,
                max-h-64 = 256, scrolling) instead of pushing it down. */}
            <View style={{ zIndex: 20 }}>
            <FormInput value={customerName}
              onChangeText={v => { setCN(v); searchCustomers(v) }}
              onFocus={() => { if (customerName.trim().length >= 2) setShowCustDrop(custResults.length > 0 || true) }}
              onBlur={() => setShowCustDrop(false)}
              placeholder="Search by name or phone..." />
            {showCustDrop && (
              <View style={st.drop}>
                <ScrollView style={{ maxHeight: 256 }} nestedScrollEnabled keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
                {custResults.map((c, i) => (
                  <Pressable key={c.id} onPress={() => pickCustomer(c)}
                    style={({ pressed }) => [st.dropRow, i < custResults.length - 1 && { borderBottomWidth: 1, borderBottomColor: gray[100] }, pressed && { backgroundColor: gray[50] }]}>
                    <Text style={{ fontSize: 14, fontWeight: '500', color: gray[800] }}>{c.name}</Text>
                    <Text style={{ fontSize: 12, color: gray[400], marginTop: 2 }}>
                      {[c.phone ? `${c.phone_country_code ?? '+60'} ${splitPhone(c.phone).national}` : null, c.email].filter(Boolean).join(' · ')}
                    </Text>
                  </Pressable>
                ))}
                {custResults.length === 0 && (
                  <Text style={{ paddingHorizontal: 14, paddingVertical: 10, fontSize: 12, color: gray[400] }}>No matching customers found</Text>
                )}
                </ScrollView>
              </View>
            )}
            </View>
          </Field>
          <View style={{ flexDirection: 'row', gap: 12 }}>
            <Field label="Email" style={{ flex: 1 }}>
              <FormInput value={customerEmail} onChangeText={v => setCE(v.replace(/[\s​-‍﻿]+/g, ''))}
                keyboardType="email-address" autoCapitalize="none" autoCorrect={false} />
            </Field>
            <Field label="Phone" style={{ flex: 1 }}>
              <FormInput value={customerPhone} onChangeText={setCP} />
            </Field>
          </View>
          <Field label="Address">
            <FormInput value={customerAddr} onChangeText={setCA} />
          </Field>
        </View>

        {/* Status row */}
        <View style={{ flexDirection: 'row', gap: 12 }}>
          <Field label="Status" style={{ flex: 1 }}>
            <Select value={status} onChange={setStatus} title="STATUS"
              options={(DOC_STATUS_OPTIONS[docType] ?? ['draft','sent']).map(s => ({ value: s, label: cap(s) }))} />
          </Field>
          {showPay ? (
            <Field label="Payment" style={{ flex: 1 }}>
              <Select value={payStatus} onChange={setPayStatus} title="PAYMENT"
                options={PAY_STATUS_OPTIONS.map(s => ({ value: s, label: cap(s) }))} />
            </Field>
          ) : <View style={{ flex: 1 }} />}
        </View>

        {/* Line items */}
        <View>
          <Text style={[k.label, { marginBottom: 8 }]}>Line Items</Text>
          <LineItemsEditor items={items} onChange={setItems} currency={currency} />
        </View>

        {/* Totals summary */}
        <View style={{ alignItems: 'flex-end' }}>
          <View style={st.totals}>
            <View style={st.totRow}>
              <Text style={st.totText}>Subtotal</Text><Text style={st.totText}>{currency}{subtotal.toFixed(2)}</Text>
            </View>
            {taxRate > 0 && (
              <View style={st.totRow}>
                <Text style={st.totText}>{taxName} ({taxRate}%)</Text><Text style={st.totText}>{currency}{taxAmount.toFixed(2)}</Text>
              </View>
            )}
            {discountAmount > 0.001 && (
              <View style={st.totRow}>
                <Text style={[st.totText, { color: blue, fontWeight: '500' }]}>{discountRate > 0 ? `Discount (${discountRate}%)` : 'Discount'}</Text>
                <Text style={[st.totText, { color: blue, fontWeight: '500' }]}>− {currency}{discountAmount.toFixed(2)}</Text>
              </View>
            )}
            <View style={[st.totRow, { borderTopWidth: 1, borderTopColor: gray[200], paddingTop: 6 }]}>
              <Text style={{ fontSize: 16, fontWeight: '700', color: gray[900] }}>Total</Text>
              <Text style={{ fontSize: 16, fontWeight: '700', color: blue }}>{currency}{total.toFixed(2)}</Text>
            </View>
          </View>
        </View>

        {/* Linked Booking ID — read-only, link preserved on save */}
        {bookingUuid && (
          <Text style={{ fontSize: 12, color: gray[500] }}>
            <Text style={{ fontWeight: '500' }}>Booking ID: </Text>
            <Text style={{ fontFamily: MONO, color: gray[700] }}>{formatBookingId(bookingUuid)}</Text>
          </Text>
        )}

        {/* Notes */}
        <Field label="Notes / Terms">
          <FormInput value={notes} onChangeText={setNotes} multiline numberOfLines={2} />
        </Field>
      </View>
    </Modal>
  )
}

// ─── SALARY SLIP FORM MODAL ───────────────────────────────────────────────────

export function SalarySlipFormModal({
  tenantId, initial, prefix, existingNumbers, currency, numberFormat, onClose, onSave,
}: {
  tenantId: string; initial: any; prefix: string; existingNumbers: string[]
  currency: string; numberFormat?: NumberFormat
  onClose: () => void; onSave: (payload: any) => Promise<void>
}) {
  void tenantId
  const isNew = !initial?.id
  const [number]          = useState(isNew ? nextNumber(prefix, existingNumbers, numberFormat) : (initial.number ?? ''))
  const [date, setDate]   = useState(initial.date ?? format(new Date(), 'yyyy-MM-dd'))
  const [employeeName, setEN]  = useState(initial.employee_name ?? '')
  const [position, setPos]     = useState(initial.position ?? '')
  const [status, setStatus]    = useState<string>(initial.status ?? 'draft')
  const [items, setItems]      = useState<SalarySlipItem[]>(initial.items ?? [
    { type: 'earning', description: 'Basic Salary', amount: 0 },
  ])
  const [notes, setNotes]  = useState(initial.notes ?? '')
  const [saving, setSaving] = useState(false)

  const earnings   = items.filter(i => i.type === 'earning').reduce((s, i) => s + Number(i.amount), 0)
  const deductions = items.filter(i => i.type === 'deduction').reduce((s, i) => s + Number(i.amount), 0)
  const total      = earnings - deductions

  const handleSave = async () => {
    if (!employeeName.trim()) return void tell('Employee name is required')
    setSaving(true)
    try {
      await onSave({
        ...(initial.id ? { id: initial.id } : {}),
        number, date, employee_name: employeeName, position,
        status, items, total, notes,
      })
    } finally { setSaving(false) }
  }

  return (
    <Modal title={`${isNew ? 'New' : 'Edit'} Salary Slip`} icon={Receipt} wide onClose={onClose}
      footer={
        <>
          <Button variant="secondary" size="sm" onPress={onClose}>Cancel</Button>
          <Button variant="primary" size="sm" loading={saving} onPress={handleSave}>
            {isNew ? 'Create' : 'Save Changes'}
          </Button>
        </>
      }
    >
      <View style={{ gap: 16 }}>
        {/* Web: grid-cols-2 — five fields, so Status sits alone in the left half. */}
        <View style={{ gap: 12 }}>
          <View style={st.pair}>
            <Field label="Number" style={st.half}>
              <View style={st.readonly}><Text style={st.mono}>{number}</Text></View>
            </Field>
            <Field label="Period (Date)" style={st.half}>
              <DateField value={date} onChange={setDate} />
            </Field>
          </View>
          <View style={st.pair}>
            <Field label="Employee Name *" style={st.half}>
              <FormInput value={employeeName} onChangeText={setEN} />
            </Field>
            <Field label="Position / Role" style={st.half}>
              <FormInput value={position} onChangeText={setPos} />
            </Field>
          </View>
          <View style={st.pair}>
            <Field label="Status" style={st.half}>
              <Select value={status} onChange={setStatus} title="STATUS"
                options={[{ value: 'draft', label: 'Draft' }, { value: 'sent', label: 'Sent' }]} />
            </Field>
            <View style={st.half} />
          </View>
        </View>

        <View>
          <Text style={[k.label, { marginBottom: 8 }]}>Pay Items</Text>
          <SalaryItemsEditor items={items} onChange={setItems} currency={currency} />
        </View>

        <Field label="Notes">
          <FormInput value={notes} onChangeText={setNotes} multiline numberOfLines={2} />
        </Field>
      </View>
    </Modal>
  )
}

const st = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  head: { fontSize: 10, fontWeight: '600', color: gray[400], letterSpacing: 0.5 },
  cell: { borderWidth: 1, borderColor: gray[200], borderRadius: 4, paddingHorizontal: 8, paddingVertical: 6, fontSize: 14, color: gray[900], backgroundColor: '#fff' },
  amount: { borderWidth: 1, borderColor: gray[100], backgroundColor: gray[50], borderRadius: 4, paddingVertical: 7, justifyContent: 'center' },
  dragging: { backgroundColor: 'rgba(239,246,255,0.4)', outlineWidth: 2, outlineStyle: 'solid', outlineColor: 'rgba(31,128,255,0.5)' },
  readonly: { borderWidth: 1, borderColor: gray[100], backgroundColor: gray[50], borderRadius: 8, paddingHorizontal: 12, paddingVertical: 9 },
  mono: { fontSize: 14, fontFamily: MONO, color: gray[900] },
  drop: { position: 'absolute', top: '100%', left: 0, right: 0, zIndex: 50, marginTop: 4, maxHeight: 256, backgroundColor: '#fff', borderWidth: 1, borderColor: gray[200], borderRadius: 12, overflow: 'hidden', elevation: 6, shadowColor: '#000', shadowOpacity: 0.12, shadowRadius: 12, shadowOffset: { width: 0, height: 4 } },
  dropRow: { paddingHorizontal: 14, paddingVertical: 10 },
  totals: { backgroundColor: gray[50], borderRadius: 12, paddingHorizontal: 16, paddingVertical: 12, gap: 6, width: 224 },
  totRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 8 },
  totText: { fontSize: 14, color: gray[500] },
  pair: { flexDirection: 'row', gap: 12 },
  half: { flex: 1, minWidth: 0 },
});
