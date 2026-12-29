// The web Customers page's "Customer Details" dialog (pages/CustomersPage.tsx
// CustomerDetailModal): Account Info, Membership, Points, Packages and
// Appointments tabs, with the same saves, checks and texts as the web.
/* eslint-disable */
import { useQuery, useQueryClient as useQC } from '@tanstack/react-query'
import * as Clipboard from 'expo-clipboard'
import {
  Award, CalendarDays, Check, CheckCircle2, ChevronDown, ChevronRight, Clock, Download, KeyRound, Minus,
  Package, Percent, Plus, RefreshCw, Share2, Trash2, TrendingUp, User, X, XCircle,
} from 'lucide-react-native'
import { BookingDetailsHost } from '../../BookingDetailsHost'
import { useEffect, useRef, useState } from 'react'
import {
  Image, KeyboardAvoidingView, Linking, Modal, Platform, Pressable, ScrollView, Share, StyleSheet, Text, View,
  type HostInstance, type ScrollViewInstance,
} from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { confirmCoverage } from '../../CoverageNote'
import { Greyed } from '../../Greyed'
import { ask, tell } from '../../dialogs'
import { DateField, Select } from '../../form'
import { supabase } from '../../supabase'
import { blue, gray, useKeyboardHeight } from '../../ui'
import { pinKey, pinOf } from '../../web/coverage'
import { broadcastCustomerChanged } from '../../web/customerRealtime'
import {
  cleanEmail, cleanPhone, phoneKey, RACE_OPTIONS, stripSpaces, usePlan,
  useAdjustCoins, useCoinTransactions, useCustomerPackages, useDeleteCustomer, useDeleteCustomerPackage,
  useTickPackage, useUpdateCustomer,
} from '../../web/customersExtra'
import { useBookings, useSettings } from '../../web/data'
import { e164FromParts, splitPhone } from '../../web/phone'
import { FEATURE_TIER, tierLabel, type Feature } from '../../web/plans'
import type { Customer, CustomerAddress } from '../../web/types'
import { AddressCard } from './AddressCard'
import {
  ADDRESS_LABELS, addDays, autoDetectCountryCode, Badge, Btn, COUNTRY_CODES_FULL, cs, expiryFromStart, Field,
  fmtBookingDate, fmtDate, fmtDMY, fmtTime, InlineDatePicker, PlanBadge, todayISO, uid,
} from './shared'
import { format } from 'date-fns'

// Web font-mono: Menlo on iPhone (no 'monospace' font there), monospace on Android.
const MONO = Platform.OS === 'ios' ? 'Menlo' : 'monospace'

type Tab = 'account' | 'membership' | 'points' | 'packages' | 'appointments'

export function blankAddress(): CustomerAddress {
  return { id: uid(), unit_number: '', city: '', postcode: '', address: '', lat: null, lng: null, lobby_note: '' }
}

function initAddresses(c: Customer): CustomerAddress[] {
  const stored = c.addresses
  if (Array.isArray(stored) && stored.length > 0) return stored
  return [{
    id: uid(),
    unit_number: c.unit_number ?? '',
    city:        c.city ?? '',
    postcode:    c.postcode ?? '',
    address:     c.address ?? '',
    lat:         c.lat ?? null,
    lng:         c.lng ?? null,
    lobby_note:  c.lobby_note ?? '',
  }]
}

/**
 * Freeze a membership period onto the bookings that lived inside it.
 *
 * A customer record holds ONE membership window, so restarting a lapsed
 * membership from today erases the old period. Stamping the old window onto
 * the unpaid past bookings first keeps their crown, price and invoice for good.
 *
 * Only bookings BEFORE today are stamped: today and later belong to the new
 * period. Failure is non-fatal; the membership change still saves.
 */
async function freezeMemberHistory(
  tenantId: string, customerId: string, phone: string, from: string, to: string,
) {
  try {
    const today = todayISO()
    const end = to < today ? to : addDays(today, -1)
    if (!from || end < from) return
    const { data } = await supabase.from('appointments')
      .select('id, customer_id, guest_phone')
      .eq('tenant_id', tenantId)
      .gte('appointment_date', from)
      .lte('appointment_date', end)
      .is('member_at_booking', null)
    const tail = (v: unknown) => String(v ?? '').replace(/\D/g, '').slice(-8)
    const mine = tail(phone)
    const ids = (data ?? [])
      .filter((r: any) => r.customer_id === customerId || (!!mine && tail(r.guest_phone) === mine))
      .map((r: any) => r.id)
    if (!ids.length) return
    await supabase.from('appointments').update({ member_at_booking: true }).in('id', ids)
  } catch { /* history freezing is best-effort */ }
}

export function CustomerDetailModal({
  customer, tenantId, onClose, onOpenCustomer,
}: { customer: Customer; tenantId: string; onClose: () => void
  /** Open another customer's details in place of this one. */
  onOpenCustomer?: (id: string) => void }) {
  const insets = useSafeAreaInsets()
  const kb = useKeyboardHeight()

  const [tab, setTab] = useState<Tab>('account')
  // View details on the Appointments tab: that booking's Appointment Details, over this dialog.
  const [openBookingId, setOpenBookingId] = useState<string | null>(null)
  const [form, setForm] = useState({
    name:                customer.name ?? '',
    race:                (customer as any).race ?? '',
    email:               customer.email ?? '',
    phone:               (() => {
      const p = customer.phone ?? ''
      const cc = customer.phone_country_code ?? '+60'
      if (p.startsWith(cc)) return p.slice(cc.length).trim()
      if (p.startsWith('+')) return splitPhone(p).national
      return p
    })(),
    phone_country_code:  customer.phone_country_code ?? '+60',
    is_member:           customer.is_member ?? false,
    is_restricted:       customer.is_restricted ?? false,
    has_special_discount: customer.has_special_discount ?? false,
    special_discount_value:      (customer.special_discount_value ?? null) as number | '' | null,
    special_discount_type:       customer.special_discount_type ?? null,
    special_discount_applies_to: customer.special_discount_applies_to ?? null,
    restricted_from:     customer.restricted_from ?? '',
    restricted_release:  customer.restricted_release ?? '',
    c_coins:             customer.c_coins ?? 0,
    c_coins_start:       customer.c_coins_start ?? '',
    c_coins_expires:     customer.c_coins_expires ?? '',
    preferred_staff:     customer.preferred_staff ?? '',
    alternative_cleaner: customer.alternative_cleaner ?? '',
    free_provide:        customer.free_provide ?? '',
    notes:               customer.notes ?? '',
  })
  const [addresses, setAddresses] = useState<CustomerAddress[]>(() => initAddresses(customer))
  const [saving, setSaving]     = useState(false)
  const [deleting, setDeleting] = useState(false)
  // Reset Password — state for the optimistic clear + brief success pill.
  const [resettingPw, setResettingPw] = useState(false)
  const [resetPwMsg, setResetPwMsg]   = useState<string | null>(null)
  const [removingPhoto, setRemovingPhoto] = useState(false)

  // Points tab state
  const [coinAction, setCoinAction] = useState<'add' | 'deduct'>('add')
  const [coinAmount, setCoinAmount] = useState('0.00')
  const [coinReason, setCoinReason] = useState('')
  const [adjusting, setAdjusting]   = useState(false)

  // Packages state
  const [tickDates, setTickDates]   = useState<Record<string, string>>({})
  const [ticking, setTicking]       = useState<Record<string, boolean>>({})
  // Per-package open state for completed packages — collapsed by default.
  const [openDonePkg, setOpenDonePkg] = useState<Record<string, boolean>>({})

  // Keep the displayed balance live: the booking flow's points redemption
  // (and admin actions elsewhere) change c_coins server-side while this dialog
  // is open; without this sync Save wrote back the STALE balance.
  useEffect(() => {
    setForm(f => (f.c_coins === (customer.c_coins ?? 0) ? f : { ...f, c_coins: customer.c_coins ?? 0 }))
  }, [customer.c_coins])

  const set = (k: string, v: any) => setForm(f => ({ ...f, [k]: v }))
  // The new phone number already belongs to another customer (one account per
  // number). Shown under the phone field with a link to that customer.
  const [phoneClash, setPhoneClash] = useState<{ id: string; name: string } | null>(null)
  const scrollRef = useRef<ScrollViewInstance>(null)
  const contentRef = useRef<HostInstance>(null)
  const phoneFieldRef = useRef<HostInstance>(null)
  useEffect(() => { setPhoneClash(null) }, [form.phone, form.phone_country_code])
  const findPhoneOwner = async (e164: string | null | undefined) => {
    if (!e164) return null
    const { data } = await supabase.from('customers').select('id, name')
      .eq('tenant_id', tenantId).eq('phone_e164', e164).neq('id', customer.id).limit(1).maybeSingle()
    return data ? { id: String((data as any).id), name: String((data as any).name || 'another customer') } : null
  }
  const showPhoneClash = (owner: { id: string; name: string }) => {
    setTab('account')
    setPhoneClash(owner)
    requestAnimationFrame(() => {
      const target = contentRef.current
      if (!phoneFieldRef.current || !target) return
      phoneFieldRef.current.measureLayout(target, (_x: number, y: number) => {
        scrollRef.current?.scrollTo({ y: Math.max(0, y - 120), animated: true })
      }, () => {})
    })
  }
  const updateAddr = (i: number, d: CustomerAddress) => setAddresses(a => a.map((x, j) => j === i ? d : x))
  const addAddr    = () => { if (addresses.length < 3) setAddresses(a => [...a, blankAddress()]) }
  const removeAddr = (i: number) => setAddresses(a => a.filter((_, j) => j !== i))

  const { data: settings } = useSettings(tenantId)
  // Settings → Points → Points Display Name.
  const pointsName = (settings as any)?.points_display_name || 'C Coins'
  // Settings → General → Customer Race. Off means the field is gone.
  const raceEnabled = (settings as any)?.race_enabled === true
  const memberValidDays      = settings?.membership_valid_days ?? 365
  const restrictedPeriodDays = settings?.restricted_period_days ?? 180

  const updateCustomer = useUpdateCustomer()
  const deleteCustomer = useDeleteCustomer()
  const adjustCoins    = useAdjustCoins()
  const tickPackageMut = useTickPackage()
  const deletePkgMut   = useDeleteCustomerPackage()

  const { data: allBookings = [] } = useBookings(tenantId, {})
  // A booking is this customer's when it is linked to them or carries the
  // same phone (compared digit-for-digit). Email is deliberately NOT a match key.
  const custKey = customer.phone_e164
    ? phoneKey(customer.phone_e164)
    : phoneKey(customer.phone, customer.phone_country_code)
  const custBookings = allBookings
    .filter(b =>
      b.customer_id === customer.id ||
      (!!custKey && phoneKey(b.customer_phone, customer.phone_country_code) === custKey)
    )
    .sort((a, b) => (b.booking_date + b.start_time).localeCompare(a.booking_date + a.start_time))

  const qc = useQC()
  const { data: coinTxns = [], error: coinTxnsError } = useCoinTransactions(customer.id)
  const { data: packages = [] }  = useCustomerPackages(customer.id, tenantId)
  const [showAddPkg, setShowAddPkg] = useState(false)
  const [newPkgService, setNewPkgService] = useState('')
  const [newPkgSessions, setNewPkgSessions] = useState(10)
  const [newPkgNote, setNewPkgNote] = useState('')
  const [addingPkg, setAddingPkg] = useState(false)
  const { data: pkgServices = [] } = useQuery({
    queryKey: ['services-for-pkg', tenantId],
    queryFn: async () => {
      const { data } = await supabase.from('services').select('id,name').eq('tenant_id', tenantId).order('name')
      return data ?? []
    },
    enabled: showAddPkg,
  })

  const handleAddPackage = async () => {
    if (!newPkgService) return void tell('Select a service')
    setAddingPkg(true)
    try {
      const { error } = await supabase.from('customer_packages').insert({
        tenant_id: tenantId,
        customer_id: customer.id,
        service_id: newPkgService,
        total_sessions: newPkgSessions,
        used_sessions: 0,
        notes: newPkgNote.trim() || null,
      })
      if (error) throw error
      await qc.invalidateQueries({ queryKey: ['customer-packages'] })
      // Push the change to the customer's open tab.
      broadcastCustomerChanged(customer.id)
      setShowAddPkg(false)
      setNewPkgService('')
      setNewPkgSessions(10)
      setNewPkgNote('')
    } catch (e: any) {
      void tell(e?.message ?? 'Failed to add package')
    } finally {
      setAddingPkg(false)
    }
  }

  const handleSave = async () => {
    // Out-of-area address: only new or re-pinned addresses are asked about.
    {
      const known = new Set(initAddresses(customer).map(a => pinOf(a)).filter(Boolean).map(p => pinKey(p!)))
      const ok = await confirmCoverage(qc, tenantId, addresses
        .map((a, idx) => ({ label: ADDRESS_LABELS[idx] ?? `Address ${idx + 1}`, coords: pinOf(a) }))
        .filter(it => it.coords && !known.has(pinKey(it.coords))), { action: 'Save' })
      if (!ok) return
    }
    setSaving(true)
    try {
      // One account per phone number: say whose it is before writing anything.
      {
        let p = form.phone.trim()
        if (p.startsWith(form.phone_country_code)) p = p.slice(form.phone_country_code.length).trim()
        if (p.startsWith('+')) p = splitPhone(p).national
        const e164 = e164FromParts(form.phone_country_code, p)
        if (e164 && e164 !== customer.phone_e164) {
          const owner = await findPhoneOwner(e164)
          if (owner) { showPhoneClash(owner); return }
        }
      }
      // Membership restarted (new start date later than the old one): keep the
      // period that just ended on the bookings that happened inside it.
      const oldStart = String(customer.c_coins_start ?? '').slice(0, 10)
      const oldEnd   = String(customer.c_coins_expires ?? '').slice(0, 10)
      const newStart = String(form.c_coins_start ?? '').slice(0, 10)
      if (oldStart && oldEnd && newStart && newStart > oldStart) {
        await freezeMemberHistory(tenantId, customer.id, `${form.phone_country_code}${form.phone}`, oldStart, oldEnd)
      }
      const primary = addresses[0] ?? blankAddress()
      // Strip country code prefix from phone if user typed it
      let cleanPhoneV = form.phone.trim()
      if (cleanPhoneV.startsWith(form.phone_country_code)) cleanPhoneV = cleanPhoneV.slice(form.phone_country_code.length).trim()
      if (cleanPhoneV.startsWith('+')) cleanPhoneV = splitPhone(cleanPhoneV).national

      const baseUpdates: Record<string, any> = {
        name:                form.name,
        email:               cleanEmail(form.email),
        phone:               cleanPhoneV,
        phone_country_code:  form.phone_country_code,
        phone_e164:          e164FromParts(form.phone_country_code, cleanPhoneV),
        is_member:           form.is_member,
        is_restricted:       form.is_restricted,
        has_special_discount: form.has_special_discount,
        // Override columns: NULL = tenant default. Cleared whenever the mark is off.
        special_discount_value:      form.has_special_discount
          ? Math.max(0, Number(form.special_discount_value === '' || form.special_discount_value == null ? 0 : form.special_discount_value) || 0) : null,
        special_discount_type:       form.has_special_discount ? (form.special_discount_type ?? 'percentage') : null,
        special_discount_applies_to: form.has_special_discount ? (form.special_discount_applies_to ?? 'total') : null,
        c_coins:             form.c_coins,
        c_coins_start:       form.c_coins_start   || null,
        c_coins_expires:     form.c_coins_expires  || null,
        preferred_staff:     form.preferred_staff,
        alternative_cleaner: form.alternative_cleaner,
        free_provide:        form.free_provide,
        notes:               form.notes,
        unit_number: primary.unit_number || null,
        city:        primary.city || null,
        postcode:    primary.postcode || null,
        address:     primary.address || null,
        lat:         primary.lat ?? null,
        lng:         primary.lng ?? null,
        lobby_note:  primary.lobby_note || null,
        // Only written while the field is on screen.
        ...(raceEnabled ? { race: form.race || null } : {}),
        addresses,
      }

      // Step 1: save everything except restricted date columns (always succeeds)
      await updateCustomer.mutateAsync({ id: customer.id, updates: baseUpdates as any })

      // Step 2: persist restricted dates if columns exist
      if (form.restricted_from || form.restricted_release) {
        const { error: datesErr } = await supabase
          .from('customers')
          .update({
            restricted_from:    form.restricted_from    || null,
            restricted_release: form.restricted_release || null,
          })
          .eq('id', customer.id)

        if (datesErr) {
          // Columns not yet in DB — prompt migration and close anyway
          onClose()
          void tell(
            'Restricted period dates were not saved.\n\n' +
            'Run this SQL in your Supabase SQL Editor:\n\n' +
            'ALTER TABLE customers\n' +
            '  ADD COLUMN IF NOT EXISTS restricted_from date,\n' +
            '  ADD COLUMN IF NOT EXISTS restricted_release date;'
          )
          return
        }
      }

      // Final ping after BOTH writes land.
      broadcastCustomerChanged(customer.id)
      onClose()
    } catch (e: any) {
      // Taken between the check above and the save (or missed by it).
      if (e?.code === '23505' && /phone/i.test(String(e?.message ?? ''))) {
        let p = form.phone.trim()
        if (p.startsWith(form.phone_country_code)) p = p.slice(form.phone_country_code.length).trim()
        if (p.startsWith('+')) p = splitPhone(p).national
        const owner = await findPhoneOwner(e164FromParts(form.phone_country_code, p))
        showPhoneClash(owner ?? { id: '', name: 'another customer' })
        return
      }
      void tell(e?.message ?? 'Failed to save')
    } finally {
      setSaving(false)
    }
  }

  // Remove photo — clears avatar_url only.
  const handleRemovePhoto = async () => {
    if (!(await ask(`Remove ${customer.name}'s profile photo? Their initials will show instead.`))) return
    setRemovingPhoto(true)
    try {
      const { error } = await supabase
        .from('customers').update({ avatar_url: null }).eq('id', customer.id)
      if (error) throw error
      await qc.invalidateQueries({ queryKey: ['customers'] })
    } catch (e: any) {
      void tell(e?.message ?? 'Failed to remove photo')
    } finally {
      setRemovingPhoto(false)
    }
  }

  const handleDelete = async () => {
    if (!(await ask(`Delete ${customer.name}? This cannot be undone.`))) return
    setDeleting(true)
    try {
      await deleteCustomer.mutateAsync(customer.id)
      onClose()
    } catch (e: any) {
      void tell(e?.message ?? 'Failed to delete')
    } finally {
      setDeleting(false)
    }
  }

  // Reset Password — clears the customer's password_hash; the customer
  // verifies a one-time code and picks a new password on their next sign-in.
  const handleResetPassword = async () => {
    if (!(await ask(`Clear ${customer.name}'s password? They'll be asked to verify a one-time code and pick a new password on their next sign-in.`))) return
    setResettingPw(true); setResetPwMsg(null)
    try {
      const { error } = await supabase
        .from('customers').update({ password_hash: null }).eq('id', customer.id)
      if (error) throw error
      setResetPwMsg('Password cleared')
      setTimeout(() => setResetPwMsg(null), 4000)
    } catch (e: any) {
      void tell(e?.message ?? 'Failed to clear password')
    } finally {
      setResettingPw(false)
    }
  }

  const handleAdjustCoins = async () => {
    const amount = parseFloat(coinAmount)
    if (isNaN(amount) || amount <= 0) return void tell('Enter a valid amount greater than 0')
    setAdjusting(true)
    try {
      const newBalance = await adjustCoins.mutateAsync({
        customerId: customer.id,
        tenantId,
        amount,
        type: coinAction === 'add' ? 'adjusted' : 'deducted',
        description: coinAction === 'add'
          ? `Manual addition of ${amount} ${pointsName}`
          : `Manual deduction of ${amount} ${pointsName}`,
        reason: coinReason || undefined,
        currentCoins: form.c_coins,
      })
      setForm(f => ({ ...f, c_coins: newBalance }))
      setCoinAmount('0.00')
      setCoinReason('')
    } catch (e: any) {
      void tell(e?.message ?? 'Failed to adjust coins')
    } finally {
      setAdjusting(false)
    }
  }

  const handleTick = async (pkgId: string) => {
    const date = tickDates[pkgId]
    if (!date) return void tell('Select a date first')
    setTicking(t => ({ ...t, [pkgId]: true }))
    try {
      await tickPackageMut.mutateAsync({ packageId: pkgId, tenantId, tickDate: date })
      setTickDates(d => ({ ...d, [pkgId]: '' }))
    } catch (e: any) {
      void tell(e?.message ?? 'Failed to tick package')
    } finally {
      setTicking(t => ({ ...t, [pkgId]: false }))
    }
  }

  const handleDeletePackage = async (pkgId: string) => {
    if (!(await ask('Delete this package? All usage history will be lost.'))) return
    try {
      await deletePkgMut.mutateAsync(pkgId)
    } catch (e: any) {
      void tell(e?.message ?? 'Failed to delete package')
    }
  }

  const { allows: planAllows } = usePlan(tenantId)
  const tabPlan: Feature | null = tab === 'membership' ? 'membership' : tab === 'points' ? 'points' : tab === 'packages' ? 'packages' : null
  const tabLocked = !!tabPlan && !planAllows(tabPlan)
  const tabLabelOf = (f: Feature) => (f === 'membership' ? 'Membership' : f === 'points' ? 'Points' : 'Packages')
  const TABS: { key: Tab; label: string }[] = [
    { key: 'account',      label: 'Account Info' },
    { key: 'membership',   label: 'Membership' },
    { key: 'points',       label: 'Points' },
    { key: 'packages',     label: 'Packages' },
    { key: 'appointments', label: `Appointments (${custBookings.length})` },
  ]

  const codeOpts = COUNTRY_CODES_FULL.map(c => ({ value: c.code, label: c.label }))
  // Two columns on a wide dialog; one on a narrow phone (the phone field with
  // its prefix menu needs the full row there).
  const half = { flexGrow: 1, flexBasis: '45%', minWidth: 220 } as const

  // Pill toggle (Member / Restricted / Special Discount)
  const pill = (on: boolean, onBg: string) => [m.pill, on ? { backgroundColor: onBg, borderColor: onBg } : m.pillOff]

  return (
    <Modal transparent animationType="fade" visible onRequestClose={onClose}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1, paddingBottom: Platform.OS === 'android' ? kb : 0 }}>
      <View style={[m.dim, { paddingTop: insets.top + 16, paddingBottom: insets.bottom + 16 }]}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
        <View style={m.box}>

          {/* Header */}
          <View style={m.head}>
            <View style={{ flex: 1 }}>
              <Text style={m.title}>Customer Details</Text>
              <Text style={m.sub}>View and update customer account information</Text>
            </View>
            <Pressable onPress={onClose} hitSlop={10} accessibilityLabel="Close" style={{ padding: 4 }}>
              <X size={20} color={gray[400]} strokeWidth={2} />
            </Pressable>
          </View>

          {/* Tab bar */}
          <View style={{ paddingHorizontal: 20, paddingBottom: 12 }}>
            <View style={m.tabs}>
              {TABS.map(t => (
                <Pressable key={t.key} onPress={() => setTab(t.key)} style={[m.tab, tab === t.key && m.tabOn]}>
                  <Text style={[m.tabText, tab === t.key && { color: gray[900] }]}>{t.label}</Text>
                </Pressable>
              ))}
            </View>
          </View>

          {/* Scrollable content */}
          <ScrollView ref={scrollRef} style={{ flexShrink: 1 }} contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 8 }} keyboardShouldPersistTaps="handled">
          <View ref={contentRef} collapsable={false}>
            {/* A tab whose feature this plan lacks shows its content greyed out
                and unclickable, with the upgrade note. */}
            {tabPlan && !planAllows(tabPlan) && (
              <View style={m.planNote}>
                <PlanBadge feature={tabPlan} />
                <Text style={{ flex: 1, fontSize: 12, fontWeight: '500', color: '#4338ca' }}>
                  {tabLabelOf(tabPlan)} is on the {tierLabel(FEATURE_TIER[tabPlan])} plan. Contact us to upgrade.
                </Text>
              </View>
            )}
            <Greyed locked={tabLocked}>

            {/* ── ACCOUNT INFO ── */}
            {tab === 'account' && (
              <View style={{ gap: 16, paddingVertical: 8 }}>
                {/* Profile photo, uploaded by the customer from the app. */}
                {!!customer.avatar_url && (
                  <View style={[cs.row, { gap: 12 }]}>
                    <Pressable onPress={() => { void Linking.openURL(customer.avatar_url!) }} accessibilityLabel="Open full size">
                      <Image source={{ uri: customer.avatar_url }} style={m.avatar} />
                    </Pressable>
                    <Pressable onPress={handleRemovePhoto} disabled={removingPhoto}
                      style={[m.outlineBtn, { borderColor: '#fecaca', paddingHorizontal: 12, paddingVertical: 6 }, removingPhoto && { opacity: 0.5 }]}>
                      <Trash2 size={14} color="#dc2626" strokeWidth={2} />
                      <Text style={{ fontSize: 12, color: '#dc2626' }}>{removingPhoto ? 'Removing…' : 'Remove photo'}</Text>
                    </Pressable>
                  </View>
                )}
                {!!customer.created_at && (
                  <Text style={{ fontSize: 12, color: gray[500] }}>
                    Registered <Text style={{ fontWeight: '500', color: gray[700] }}>{fmtDMY(customer.created_at)}</Text>
                  </Text>
                )}
                <View>
                  <Text style={cs.label}>Full Name <Text style={cs.req}>*</Text></Text>
                  <Field value={form.name} onChangeText={v => set('name', v)} />
                </View>

                <View style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: 12, rowGap: 16 }}>
                  <View ref={phoneFieldRef} collapsable={false} style={phoneClash ? { flexBasis: '100%' } : half}>
                    <Text style={cs.label}>Phone <Text style={cs.req}>*</Text></Text>
                    <View style={{ flexDirection: 'row', gap: 6 }}>
                      <Select compact value={form.phone_country_code} options={codeOpts}
                        onChange={v => set('phone_country_code', v)} />
                      <Field keyboardType="phone-pad" value={form.phone}
                        onChangeText={v => autoDetectCountryCode(cleanPhone(v), set)}
                        placeholder="1155630500" style={[{ flex: 1, minWidth: 0 }, phoneClash && { borderColor: '#f87171' }]} />
                    </View>
                    {phoneClash && (
                      <View style={m.clash}>
                        <Text style={{ fontSize: 12, color: '#dc2626' }}>
                          This number already belongs to <Text style={{ fontWeight: '700' }}>{phoneClash.name}</Text>. One phone number can only be on one customer account.
                          {!!phoneClash.id && !!onOpenCustomer && (
                            <Text onPress={() => onOpenCustomer(phoneClash.id)} style={{ fontWeight: '600', color: '#b91c1c', textDecorationLine: 'underline' }}>
                              {' '}Open {phoneClash.name}
                            </Text>
                          )}
                        </Text>
                      </View>
                    )}
                  </View>
                  {/* The customer chose this at sign-up and cannot change it —
                      this dialog is the only place it can be corrected. */}
                  {raceEnabled && (
                    <View style={half}>
                      <Select label="Race" value={form.race}
                        options={[{ value: '', label: 'Not recorded' }, ...RACE_OPTIONS.map(r => ({ value: r, label: r }))]}
                        onChange={v => set('race', v)} />
                    </View>
                  )}
                  <View style={half}>
                    <Text style={cs.label}>Email</Text>
                    <Field keyboardType="email-address" autoCapitalize="none" autoCorrect={false}
                      value={form.email} onChangeText={v => set('email', stripSpaces(v))} />
                  </View>
                </View>

                {addresses.map((addr, idx) => (
                  <View key={addr.id} style={idx > 0 ? { paddingTop: 16, borderTopWidth: 1, borderTopColor: gray[100] } : undefined}>
                    <AddressCard
                      data={addr}
                      label={ADDRESS_LABELS[idx]}
                      tenantId={tenantId}
                      onChange={d => updateAddr(idx, d)}
                      onRemove={idx > 0 ? () => removeAddr(idx) : undefined}
                    />
                  </View>
                ))}

                {addresses.length < 3 && (
                  <Pressable onPress={addAddr} style={m.dashedBtn}>
                    <Plus size={16} color={gray[600]} strokeWidth={2} />
                    <Text style={{ fontSize: 14, color: gray[600] }}>
                      {addresses.length === 1 ? 'Add Secondary Address' : 'Add Third Address'}
                    </Text>
                  </Pressable>
                )}

                <View style={{ paddingTop: 4 }}>
                  <Text style={{ fontSize: 14, fontWeight: '600', color: gray[800], marginBottom: 12 }}>Account Actions</Text>
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
                    {/* Reset Password only when the tenant uses password sign-in. */}
                    {settings?.customer_login_method === 'password' && (
                      <Pressable onPress={handleResetPassword} disabled={resettingPw} style={[m.outlineBtn, resettingPw && { opacity: 0.5 }]}>
                        <KeyRound size={16} color={gray[700]} strokeWidth={2} />
                        <Text style={{ fontSize: 14, color: gray[700] }}>{resettingPw ? 'Clearing…' : 'Reset Password'}</Text>
                      </Pressable>
                    )}
                    <Pressable onPress={handleDelete} disabled={deleting} style={[m.outlineBtn, { borderColor: '#fecaca' }, deleting && { opacity: 0.5 }]}>
                      <Trash2 size={16} color="#dc2626" strokeWidth={2} />
                      <Text style={{ fontSize: 14, color: '#dc2626' }}>{deleting ? 'Deleting…' : 'Delete Account'}</Text>
                    </Pressable>
                    {resetPwMsg && (
                      <View style={m.okPill}>
                        <Check size={12} color="#047857" strokeWidth={3} />
                        <Text style={{ fontSize: 12, color: '#047857' }}>{resetPwMsg}</Text>
                      </View>
                    )}
                  </View>
                  {settings?.customer_login_method === 'password' && (
                    <Text style={{ fontSize: 11, color: gray[400], marginTop: 8 }}>
                      Clearing the password forces the customer to verify a one-time code and pick a new password on their next sign-in.
                    </Text>
                  )}
                </View>
              </View>
            )}

            {/* ── MEMBERSHIP ── */}
            {tab === 'membership' && (
              <View style={{ gap: 16, paddingVertical: 8 }}>
                {(() => {
                  const today = todayISO()
                  const start = form.c_coins_start ? String(form.c_coins_start).slice(0, 10) : ''
                  // A start date in the future is a membership BOOKED AHEAD.
                  const startsLater = !!form.is_member && !!start && today < start
                  const memberActive = !!form.is_member
                    && (!form.c_coins_expires || today <= String(form.c_coins_expires).slice(0, 10))
                  const sdOn = (settings as any)?.special_discount_enabled === true
                  // The web's hover title on the Member pill. No hover on a phone:
                  // a long press on the pill shows it instead.
                  const memberHint = form.is_member && !memberActive ? 'Membership window has ended — tap to remove the flag, or extend the expiry'
                    : startsLater ? 'Membership starts later — member pricing applies from the start date' : undefined
                  return (
                    <View>
                      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                        <Pressable onPress={() => {
                          if (!form.is_member) {
                            const start = todayISO()
                            setForm(f => ({
                              ...f,
                              is_member: true,
                              c_coins_start:   start,
                              c_coins_expires: expiryFromStart(start, memberValidDays),
                            }))
                          } else {
                            set('is_member', false)
                          }
                        }} style={pill(memberActive, '#22c55e')}
                          onLongPress={memberHint ? () => { void tell(memberHint) } : undefined}
                          accessibilityHint={memberHint}>
                          <User size={16} color={memberActive ? '#fff' : gray[400]} strokeWidth={2} />
                          <Text style={[m.pillText, { color: memberActive ? '#fff' : gray[400] }]}>Member</Text>
                        </Pressable>
                        <Pressable onPress={() => {
                          if (!form.is_restricted) {
                            const from = todayISO()
                            setForm(f => ({
                              ...f,
                              is_restricted:     true,
                              restricted_from:   from,
                              restricted_release: expiryFromStart(from, restrictedPeriodDays),
                            }))
                          } else {
                            set('is_restricted', false)
                          }
                        }} style={pill(form.is_restricted, '#ef4444')}>
                          <XCircle size={16} color={form.is_restricted ? '#fff' : gray[400]} strokeWidth={2} />
                          <Text style={[m.pillText, { color: form.is_restricted ? '#fff' : gray[400] }]}>Restricted</Text>
                        </Pressable>
                        {/* Special Discount — hidden while the feature is off in Settings → Bookings. */}
                        {sdOn && (
                          <Pressable onPress={() => set('has_special_discount', !form.has_special_discount)}
                            onLongPress={() => { void tell('Gives this customer their own Special Discount, on top of any member pricing') }}
                            accessibilityHint="Gives this customer their own Special Discount, on top of any member pricing"
                            style={pill(form.has_special_discount, blue)}>
                            <Percent size={16} color={form.has_special_discount ? '#fff' : gray[400]} strokeWidth={2} />
                            <Text style={[m.pillText, { color: form.has_special_discount ? '#fff' : gray[400] }]} numberOfLines={1}>Special Discount</Text>
                          </Pressable>
                        )}
                      </View>
                      {startsLater && (
                        <Text style={{ fontSize: 11, color: '#d97706', marginTop: 8 }}>
                          Membership starts {fmtDate(form.c_coins_start)} — member pricing applies from that date.
                        </Text>
                      )}
                      {/* The customer's own figure. */}
                      {form.has_special_discount && sdOn && (() => {
                        const curSym = settings?.currency === 'MYR' ? 'RM' : (settings?.currency ?? 'RM')
                        const type = form.special_discount_type ?? 'percentage'
                        const applies = form.special_discount_applies_to ?? 'total'
                        const value = form.special_discount_value == null ? '' : form.special_discount_value
                        const num = Math.max(0, Number(value) || 0)
                        const Seg = ({ active, label, onPress }: { active: boolean; label: string; onPress: () => void }) => (
                          <Pressable onPress={onPress} style={[m.seg, active && { backgroundColor: blue, borderColor: blue }]}>
                            <Text style={{ fontSize: 12, fontWeight: '500', color: active ? '#fff' : gray[700] }}>{label}</Text>
                          </Pressable>
                        )
                        return (
                          <View style={m.sdBox}>
                            <Text style={{ fontSize: 12, fontWeight: '600', color: gray[700] }}>Discount for this customer</Text>
                            <View style={{ flexDirection: 'row', gap: 8 }}>
                              {([{ val: 'amount', label: 'Amount' }, { val: 'percentage', label: 'Percentage' }] as const).map(o => (
                                <Seg key={o.val} active={type === o.val} label={o.label} onPress={() => set('special_discount_type', o.val)} />
                              ))}
                            </View>
                            <View style={[cs.row, { gap: 8 }]}>
                              {type === 'amount' && <Text style={{ fontSize: 14, color: gray[500] }}>{curSym}</Text>}
                              <Field keyboardType="decimal-pad"
                                value={value === '' ? '' : String(value)}
                                onChangeText={t => {
                                  if (t === '') return set('special_discount_value', '')
                                  // Keep "12." / "12.50" as typed while editing; Save reads Number().
                                  set('special_discount_value', /^\d+\.\d*$/.test(t) ? (t as any) : Math.max(0, +t || 0))
                                }}
                                style={{ width: 128, paddingVertical: 6 }} />
                              {type === 'percentage' && <Text style={{ fontSize: 14, color: gray[500] }}>%</Text>}
                            </View>
                            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                              {([{ val: 'total', label: 'Whole booking' }, { val: 'services', label: 'Services only' }, { val: 'addons', label: 'Add-ons only' }] as const).map(o => (
                                <Seg key={o.val} active={applies === o.val} label={o.label} onPress={() => set('special_discount_applies_to', o.val)} />
                              ))}
                            </View>
                            <Text style={{ fontSize: 11, color: gray[500] }}>
                              This customer gets {type === 'percentage' ? `${num}%` : `${curSym}${num.toFixed(2)}`}
                              {applies === 'services' ? ' on services' : applies === 'addons' ? ' on add-ons' : ' on the whole booking'}.
                              Applies to new bookings only.
                            </Text>
                          </View>
                        )
                      })()}
                    </View>
                  )
                })()}

                {/* C Coins card — only when member */}
                {form.is_member && (
                  <View style={m.card}>
                    <View style={[cs.row, { justifyContent: 'space-between', marginBottom: 12 }]}>
                      <View style={[cs.row, { gap: 8 }]}>
                        <Award size={16} color={gray[500]} strokeWidth={2} />
                        <Text style={{ fontSize: 14, fontWeight: '600', color: gray[700] }}>{pointsName}</Text>
                      </View>
                      <Pressable
                        onPress={() => {
                          if (memberValidDays <= 0) return // lifetime — no extension needed
                          // Still inside the window → stack another period onto the
                          // current expiry; already lapsed → restart from today.
                          const today = todayISO()
                          const exp = form.c_coins_expires ? String(form.c_coins_expires).slice(0, 10) : ''
                          const active = !!exp && exp >= today
                          setForm(f => active
                            ? { ...f, c_coins_expires: addDays(exp, memberValidDays) }
                            : { ...f, c_coins_start: today, c_coins_expires: expiryFromStart(today, memberValidDays) })
                        }}
                        style={[m.outlineBtn, { paddingHorizontal: 12, paddingVertical: 6 }]}>
                        <RefreshCw size={14} color={gray[600]} strokeWidth={2} />
                        <Text style={{ fontSize: 12, color: gray[600] }}>Extend</Text>
                      </Pressable>
                    </View>
                    <Text style={{ fontSize: 30, fontWeight: '700', color: gray[900], marginBottom: 12 }}>
                      {(form.c_coins ?? 0).toFixed(2)}
                    </Text>
                    <View style={{ gap: 6 }}>
                      <View style={[cs.row, { gap: 8 }]}>
                        <CalendarDays size={14} color={gray[400]} strokeWidth={2} />
                        <Text style={{ fontSize: 12, color: gray[400] }}>Start:</Text>
                        <InlineDatePicker
                          value={form.c_coins_start}
                          onChange={start => setForm(f => ({
                            ...f,
                            c_coins_start:   start,
                            c_coins_expires: start && memberValidDays > 0
                              ? expiryFromStart(start, memberValidDays)
                              : f.c_coins_expires,
                          }))}
                        />
                      </View>
                      <Text style={{ fontSize: 12, color: gray[400], paddingLeft: 22 }}>
                        Expires: {form.c_coins_expires ? fmtDate(form.c_coins_expires) : '—'}
                        {(() => {
                          // Days-remaining for the set expiry, or "Expired" once past.
                          const exp = form.c_coins_expires ? String(form.c_coins_expires).slice(0, 10) : ''
                          if (!exp) {
                            return memberValidDays > 0
                              ? <Text style={{ color: gray[300] }}> ({memberValidDays}-day period)</Text>
                              : null
                          }
                          const today = todayISO()
                          if (exp < today) return <Text style={{ color: '#ef4444' }}> (Expired)</Text>
                          const msPerDay = 86_400_000
                          const dayGap = (from: string, to: string) =>
                            Math.round((new Date(to).getTime() - new Date(from).getTime()) / msPerDay)
                          const start = form.c_coins_start ? String(form.c_coins_start).slice(0, 10) : ''
                          // A membership that hasn't started yet: show how long it will run.
                          if (start && start > today) {
                            const span = dayGap(start, exp) + 1   // both end days count
                            return <Text style={{ color: gray[300] }}> ({span} {span === 1 ? 'day' : 'days'} long)</Text>
                          }
                          const daysLeft = dayGap(today, exp)
                          if (daysLeft === 0) return <Text style={{ color: gray[300] }}> (last day)</Text>
                          return <Text style={{ color: gray[300] }}> ({daysLeft} {daysLeft === 1 ? 'day' : 'days'} left)</Text>
                        })()}
                      </Text>
                    </View>
                  </View>
                )}

                {/* Restricted Period card — only shown when restricted */}
                {form.is_restricted && (
                  <View style={[m.card, { backgroundColor: '#fff1f2', borderColor: '#fecdd3' }]}>
                    <View style={[cs.row, { gap: 8, marginBottom: 12 }]}>
                      <XCircle size={16} color="#b91c1c" strokeWidth={2} />
                      <Text style={{ fontWeight: '600', color: '#b91c1c', fontSize: 14 }}>Restricted Period</Text>
                    </View>
                    <View style={{ gap: 6 }}>
                      <View style={[cs.row, { gap: 8 }]}>
                        <CalendarDays size={14} color="#b91c1c" strokeWidth={2} />
                        <Text style={{ fontSize: 12, color: '#b91c1c' }}>From:</Text>
                        <InlineDatePicker
                          value={form.restricted_from}
                          textColor="#b91c1c"
                          iconColor="#b91c1c"
                          onChange={from => setForm(f => ({
                            ...f,
                            restricted_from:    from,
                            restricted_release: from && restrictedPeriodDays > 0
                              ? addDays(from, restrictedPeriodDays)
                              : f.restricted_release,
                          }))}
                        />
                      </View>
                      <Text style={{ fontSize: 12, color: '#b91c1c', paddingLeft: 22 }}>
                        Release: {form.restricted_release ? fmtDate(form.restricted_release) : '—'}
                        {restrictedPeriodDays > 0 && ` (${restrictedPeriodDays} days)`}
                      </Text>
                    </View>
                  </View>
                )}

                {/* Preferences — only when member */}
                {form.is_member && (
                  <View>
                    <Text style={{ fontSize: 14, fontWeight: '600', color: gray[900], marginBottom: 12 }}>Preferences</Text>
                    <View style={{ gap: 12 }}>
                      <View style={{ flexDirection: 'row', gap: 12 }}>
                        <View style={{ flex: 1 }}>
                          <Text style={cs.smallLabel}>Prefer Team Member</Text>
                          <Field value={form.preferred_staff} onChangeText={v => set('preferred_staff', v)} />
                        </View>
                        <View style={{ flex: 1 }}>
                          <Text style={cs.smallLabel}>Alternative Team Member</Text>
                          <Field value={form.alternative_cleaner} onChangeText={v => set('alternative_cleaner', v)} />
                        </View>
                      </View>
                      <View>
                        <Text style={cs.smallLabel}>Free Provide</Text>
                        <Field value={form.free_provide} onChangeText={v => set('free_provide', v)} />
                      </View>
                    </View>
                  </View>
                )}
              </View>
            )}

            {/* ── POINTS ── */}
            {tab === 'points' && (
              <View style={{ gap: 20, paddingVertical: 8 }}>
                {/* Current Balance card */}
                <View style={[m.card, cs.row, { justifyContent: 'space-between', paddingVertical: 14 }]}>
                  <View style={[cs.row, { gap: 8 }]}>
                    <Award size={16} color={gray[500]} strokeWidth={2} />
                    <Text style={{ fontSize: 14, fontWeight: '500', color: gray[700] }}>Current Balance</Text>
                  </View>
                  <Text style={{ fontSize: 24, fontWeight: '700', color: gray[900] }}>{(form.c_coins ?? 0).toFixed(2)}</Text>
                </View>

                {/* Adjust C Coins */}
                <View>
                  <View style={[cs.row, { gap: 8, marginBottom: 12 }]}>
                    <Award size={16} color={gray[500]} strokeWidth={2} />
                    <Text style={{ fontSize: 14, fontWeight: '600', color: gray[800] }}>Adjust {pointsName}</Text>
                  </View>

                  {/* Add / Deduct toggle */}
                  <View style={{ flexDirection: 'row', gap: 8, marginBottom: 12 }}>
                    <Pressable onPress={() => setCoinAction('add')}
                      style={[m.bigToggle, coinAction === 'add' ? { backgroundColor: '#16a34a', borderColor: '#16a34a' } : null]}>
                      <Plus size={16} color={coinAction === 'add' ? '#fff' : gray[600]} strokeWidth={2.5} />
                      <Text style={[m.pillText, { color: coinAction === 'add' ? '#fff' : gray[600] }]}>Add</Text>
                    </Pressable>
                    <Pressable onPress={() => setCoinAction('deduct')}
                      style={[m.bigToggle, coinAction === 'deduct' ? { backgroundColor: '#ef4444', borderColor: '#ef4444' } : null]}>
                      <Minus size={16} color={coinAction === 'deduct' ? '#fff' : gray[600]} strokeWidth={2.5} />
                      <Text style={[m.pillText, { color: coinAction === 'deduct' ? '#fff' : gray[600] }]}>Deduct</Text>
                    </Pressable>
                  </View>

                  {/* Amount + Reason */}
                  <View style={{ flexDirection: 'row', gap: 12, marginBottom: 12 }}>
                    <View style={{ flex: 1 }}>
                      <Text style={[cs.label, { fontWeight: '400', color: gray[600] }]} numberOfLines={1}>Amount ({pointsName})</Text>
                      <Field keyboardType="decimal-pad" value={coinAmount} onChangeText={setCoinAmount}
                        style={{ textAlign: 'right' }} />
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={[cs.label, { fontWeight: '400', color: gray[600] }]} numberOfLines={1}>Reason (optional)</Text>
                      <Field value={coinReason} onChangeText={setCoinReason} placeholder="Enter reason..." />
                    </View>
                  </View>

                  {/* Submit */}
                  <Pressable onPress={handleAdjustCoins} disabled={adjusting}
                    style={({ pressed }) => [m.confirm, pressed && { backgroundColor: gray[800] }, adjusting && { opacity: 0.5 }]}>
                    <Text style={{ color: '#fff', fontSize: 14, fontWeight: '600' }}>{adjusting ? 'Processing…' : 'Confirm'}</Text>
                  </Pressable>
                </View>

                {/* C Coins History */}
                <View>
                  <View style={[cs.row, { justifyContent: 'space-between', marginBottom: 12 }]}>
                    <View style={[cs.row, { gap: 8 }]}>
                      <Clock size={16} color={gray[500]} strokeWidth={2} />
                      <Text style={{ fontSize: 14, fontWeight: '600', color: gray[800] }}>{pointsName} History</Text>
                    </View>
                    {/* The web's Export button has no action either. */}
                    <Pressable style={[m.outlineBtn, { paddingHorizontal: 12, paddingVertical: 6 }]}>
                      <Download size={14} color={gray[600]} strokeWidth={2} />
                      <Text style={{ fontSize: 12, color: gray[600] }}>Export</Text>
                    </Pressable>
                  </View>

                  {coinTxnsError ? (
                    <Text style={{ fontSize: 14, color: '#ef4444', textAlign: 'center', paddingVertical: 24 }}>{(coinTxnsError as any)?.message ?? 'Failed to load transactions'}</Text>
                  ) : coinTxns.length === 0 ? (
                    <Text style={{ fontSize: 14, color: gray[400], textAlign: 'center', paddingVertical: 24 }}>No transactions yet</Text>
                  ) : (
                    <View style={{ gap: 8 }}>
                      {coinTxns.map(tx => (
                        <View key={tx.id} style={[m.card, { padding: 12, borderColor: gray[100] }]}>
                          <View style={{ flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', marginBottom: 4 }}>
                            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap', flex: 1 }}>
                              <TrendingUp size={16} color={tx.amount > 0 ? '#22c55e' : '#ef4444'} strokeWidth={2} />
                              <Badge variant={tx.amount > 0 ? 'green' : 'red'}>{tx.amount > 0 ? 'Earned' : 'Deducted'}</Badge>
                              <Text style={{ fontSize: 11, color: gray[400] }}>
                                {format(new Date(tx.created_at), 'MMM d, yyyy')} at {format(new Date(tx.created_at), 'h:mm a')}
                              </Text>
                            </View>
                            <Text style={{ fontSize: 14, fontWeight: '700', marginLeft: 8, color: tx.amount > 0 ? '#16a34a' : '#dc2626' }}>
                              {tx.amount > 0 ? '+' : ''}{tx.amount.toFixed(2)}
                            </Text>
                          </View>
                          {!!tx.description && (
                            <Text style={{ fontSize: 12, color: gray[500], paddingLeft: 24 }}>{(tx.description ?? '').replace(/\s*\[[a-f0-9-]+\]/g, '')}</Text>
                          )}
                        </View>
                      ))}
                    </View>
                  )}
                </View>
              </View>
            )}

            {/* ── PACKAGES ── */}
            {tab === 'packages' && (
              <View style={{ gap: 16, paddingVertical: 8 }}>
                {packages.length === 0 && !showAddPkg && (
                  <View style={{ alignItems: 'center', paddingVertical: 24 }}>
                    <Package size={40} color={gray[300]} strokeWidth={1.5} style={{ marginBottom: 12 }} />
                    <Text style={{ fontSize: 14, color: gray[400] }}>No packages yet</Text>
                  </View>
                )}
                {packages.map(pkg => {
                  const remaining = pkg.total_sessions - pkg.used_sessions
                  const pct = pkg.total_sessions > 0
                    ? Math.round((pkg.used_sessions / pkg.total_sessions) * 100)
                    : 0
                  const isComplete = remaining <= 0
                  const sortedUsages = [...(pkg.usages ?? [])].sort((a, b) =>
                    (a.used_date ?? a.created_at ?? '').localeCompare(b.used_date ?? b.created_at ?? ''))
                  const tickDate = tickDates[pkg.id] ?? ''
                  const dDate = (u: { used_date?: string; used_at?: string }) => u.used_date
                    ? format(new Date(u.used_date + 'T00:00:00'), 'dd MMM yyyy')
                    : u.used_at ? format(new Date(u.used_at), 'dd MMM yyyy') : '—'
                  const dTime = (u: { used_at?: string; is_manual: boolean }) => !u.is_manual && u.used_at ? format(new Date(u.used_at), 'HH:mm') : null

                  const shareUsageHistory = () => {
                    const note = (pkg as any).notes
                    const lines = [
                      `Created: ${fmtDate(pkg.created_at)}`,
                      `Used: ${pkg.used_sessions}/${pkg.total_sessions} sessions`,
                      `Customer: ${customer.name}`,
                      ...(note ? [`Note: ${note}`] : []),
                      '',
                      ...sortedUsages.map((u, i) => {
                        const d = dDate(u)
                        const t = dTime(u)
                        return `  #${i + 1}  ${d}${t ? ` at ${t}` : ''}${u.is_manual ? ' (Manual)' : ''}`
                      }),
                      '',
                      `${remaining} session${remaining !== 1 ? 's' : ''} remaining`,
                    ]
                    const text = lines.join('\n')
                    // Web: navigator.share, else copy + "copied" alert. A share sheet
                    // that fails to open falls back to the clipboard the same way.
                    Share.share({ title: `${pkg.service_name} Package`, message: text }).catch(async () => {
                      try { await Clipboard.setStringAsync(text); tell('Usage history copied to clipboard!') } catch { /* nothing to do */ }
                    })
                  }

                  // Completed packages render the header alone by default.
                  const showDetails = !isComplete || !!openDonePkg[pkg.id]
                  return (
                    <View key={pkg.id} style={m.pkg}>
                      {/* ── Header ── */}
                      <Pressable disabled={!isComplete}
                        onPress={() => setOpenDonePkg(s => ({ ...s, [pkg.id]: !s[pkg.id] }))}
                        style={({ pressed }) => [{ paddingHorizontal: 16, paddingTop: 16, paddingBottom: 12 }, pressed && isComplete && { backgroundColor: gray[50] }]}>
                        <View style={{ flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12 }}>
                          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1, minWidth: 0 }}>
                            <View style={[m.pkgIcon, { backgroundColor: isComplete ? '#ecfdf5' : '#eff6ff' }]}>
                              <Package size={18} color={isComplete ? '#10b981' : '#3b82f6'} strokeWidth={2} />
                            </View>
                            <View style={{ flex: 1, minWidth: 0 }}>
                              <Text style={{ fontWeight: '600', fontSize: 14, color: gray[900] }} numberOfLines={1}>{pkg.service_name}</Text>
                              <Text style={{ fontSize: 11, color: gray[400], marginTop: 2 }}>Created {fmtDate(pkg.created_at)}</Text>
                              {!!(pkg as any).notes && (
                                <Text style={{ fontSize: 11, color: gray[500], marginTop: 2, fontStyle: 'italic' }}>{(pkg as any).notes}</Text>
                              )}
                            </View>
                          </View>
                          <View style={[cs.row, { gap: 4 }]}>
                            <Text style={[m.pkgPill, isComplete ? { backgroundColor: '#d1fae5', color: '#047857' } : { backgroundColor: '#dbeafe', color: '#1d4ed8' }]}>
                              {isComplete ? 'Complete' : `${remaining} left`}
                            </Text>
                            <Pressable onPress={shareUsageHistory} hitSlop={4} style={m.iconBtn} accessibilityLabel="Share usage history">
                              <Share2 size={14} color={gray[400]} strokeWidth={2} />
                            </Pressable>
                            <Pressable onPress={() => handleDeletePackage(pkg.id)} hitSlop={4} style={m.iconBtn} accessibilityLabel="Delete package">
                              <Trash2 size={14} color={gray[300]} strokeWidth={2} />
                            </Pressable>
                            {isComplete && (
                              <ChevronDown size={16} color={gray[400]} strokeWidth={2.5}
                                style={{ transform: [{ rotate: openDonePkg[pkg.id] ? '180deg' : '0deg' }] }} />
                            )}
                          </View>
                        </View>

                        {/* ── Progress bar ── */}
                        {showDetails && (
                          <View style={{ marginTop: 12 }}>
                            <View style={[cs.row, { justifyContent: 'space-between', marginBottom: 6 }]}>
                              <Text style={{ fontSize: 11, color: gray[500] }}>{pkg.used_sessions} of {pkg.total_sessions} sessions</Text>
                              <Text style={{ fontSize: 11, fontWeight: '600', color: gray[600] }}>{pct}%</Text>
                            </View>
                            <View style={{ height: 8, backgroundColor: gray[100], borderRadius: 999, overflow: 'hidden' }}>
                              <View style={{ height: '100%', borderRadius: 999, width: `${pct}%`, backgroundColor: isComplete ? '#10b981' : '#3b82f6' }} />
                            </View>
                          </View>
                        )}
                      </Pressable>

                      {/* ── Tick session ── */}
                      {!isComplete && (
                        <View style={{ paddingHorizontal: 16, paddingVertical: 12, borderTopWidth: 1, borderTopColor: gray[50], backgroundColor: 'rgba(249,250,251,0.5)' }}>
                          <View style={{ flexDirection: 'row', gap: 8, alignItems: 'flex-start' }}>
                            <DateField value={tickDate} placeholder="dd/mm/yyyy"
                              onChange={v => setTickDates(d => ({ ...d, [pkg.id]: v }))} />
                            <Pressable onPress={() => handleTick(pkg.id)} disabled={!tickDate || ticking[pkg.id]}
                              style={[m.tickBtn, (!tickDate || ticking[pkg.id]) && { opacity: 0.4 }]}>
                              <CalendarDays size={14} color="#fff" strokeWidth={2} />
                              <Text style={{ color: '#fff', fontSize: 14, fontWeight: '500' }}>{ticking[pkg.id] ? '...' : 'Tick'}</Text>
                            </Pressable>
                          </View>
                        </View>
                      )}

                      {/* ── Usage History ── */}
                      {showDetails && sortedUsages.length > 0 && (
                        <View style={{ paddingHorizontal: 16, paddingVertical: 12, borderTopWidth: 1, borderTopColor: gray[100] }}>
                          <Text style={{ fontSize: 10, fontWeight: '600', color: gray[400], letterSpacing: 0.5, marginBottom: 8 }}>USAGE HISTORY</Text>
                          <View style={{ gap: 4 }}>
                            {sortedUsages.map((usage, i) => {
                              const displayDate = dDate(usage)
                              const displayTime = dTime(usage)
                              return (
                                <View key={usage.id} style={[cs.row, { gap: 8, paddingVertical: 4 }]}>
                                  <CheckCircle2 size={14} color="#10b981" strokeWidth={2} />
                                  <Text style={{ fontSize: 11, color: gray[400], width: 22, fontFamily: MONO }}>#{i + 1}</Text>
                                  <Text style={{ fontSize: 12, color: gray[700] }}>{displayDate}</Text>
                                  {displayTime && <Text style={{ fontSize: 11, color: gray[400] }}>{displayTime}</Text>}
                                  {usage.is_manual && (
                                    <Text style={m.manual}>Manual</Text>
                                  )}
                                </View>
                              )
                            })}
                          </View>
                        </View>
                      )}
                    </View>
                  )
                })}

                {/* Add Package */}
                {showAddPkg ? (
                  <View style={[m.pkg, { borderColor: '#bfdbfe', padding: 16, gap: 12 }]}>
                    <Text style={{ fontSize: 14, fontWeight: '600', color: gray[800] }}>New Package</Text>
                    <Select value={newPkgService} placeholder="Select a service"
                      options={(pkgServices as any[]).map((s: any) => ({ value: s.id, label: s.name }))}
                      onChange={setNewPkgService} />
                    <View>
                      <Text style={[cs.smallLabel, { color: gray[500] }]}>Total Sessions</Text>
                      <Field keyboardType="number-pad" value={String(newPkgSessions)}
                        onChangeText={t => setNewPkgSessions(Math.max(1, +t.replace(/\D/g, '') || 1))}
                        style={{ width: 96 }} />
                    </View>
                    <View>
                      <Text style={[cs.smallLabel, { color: gray[500] }]}>Note <Text style={{ color: gray[300] }}>(optional)</Text></Text>
                      <Field multiline value={newPkgNote} onChangeText={setNewPkgNote}
                        placeholder="e.g. Purchased on promotion, valid until Dec 2026"
                        style={{ minHeight: 56, textAlignVertical: 'top' }} />
                    </View>
                    <View style={{ flexDirection: 'row', gap: 8 }}>
                      <Pressable onPress={handleAddPackage} disabled={addingPkg || !newPkgService}
                        style={[m.tickBtn, { paddingHorizontal: 16 }, (addingPkg || !newPkgService) && { opacity: 0.4 }]}>
                        <Text style={{ color: '#fff', fontSize: 14, fontWeight: '500' }}>{addingPkg ? '...' : 'Create'}</Text>
                      </Pressable>
                      <Pressable onPress={() => { setShowAddPkg(false); setNewPkgService('') }} style={{ paddingHorizontal: 16, paddingVertical: 7 }}>
                        <Text style={{ fontSize: 14, color: gray[500] }}>Cancel</Text>
                      </Pressable>
                    </View>
                  </View>
                ) : (
                  <Pressable onPress={() => setShowAddPkg(true)} style={m.addPkg}>
                    <Plus size={16} color={gray[400]} strokeWidth={2} />
                    <Text style={{ fontSize: 14, fontWeight: '500', color: gray[400] }}>Add Package</Text>
                  </Pressable>
                )}
              </View>
            )}

            {/* ── APPOINTMENTS ── */}
            {tab === 'appointments' && (
              <View style={{ gap: 8, paddingVertical: 8 }}>
                {custBookings.length === 0 ? (
                  <View style={{ alignItems: 'center', paddingVertical: 40 }}>
                    <CalendarDays size={40} color={gray[300]} strokeWidth={1.5} style={{ marginBottom: 12 }} />
                    <Text style={{ fontSize: 14, color: gray[400] }}>No appointments found</Text>
                  </View>
                ) : custBookings.map(b => {
                  const bookingStatus = b.status as string
                  const payStatus = (b.payment_status as string) ?? 'unpaid'
                  const statusColor = bookingStatus === 'confirmed' || bookingStatus === 'completed'
                    ? '#22c55e' : gray[400]

                  const payBadge: 'green' | 'orange' | 'yellow' | 'gray' =
                    payStatus === 'paid' || payStatus === 'cash' ? 'green'
                    : payStatus === 'unpaid' ? 'orange'
                    : payStatus === 'partial' ? 'yellow'
                    : 'gray'

                  return (
                    <View key={b.id} style={[m.card, { borderColor: gray[100], paddingHorizontal: 14, paddingVertical: 12, gap: 6 }]}>
                      {/* Line 1: name + badges */}
                      <View style={[cs.row, { justifyContent: 'space-between', gap: 8 }]}>
                        <View style={[cs.row, { gap: 6, flex: 1, minWidth: 0 }]}>
                          <CheckCircle2 size={14} color={statusColor} strokeWidth={2} />
                          <Text style={{ fontWeight: '500', fontSize: 14, color: gray[800], flexShrink: 1 }} numberOfLines={1}>{b.service_name}</Text>
                        </View>
                        <View style={{ flexDirection: 'row', gap: 6 }}>
                          <Badge variant="green">{bookingStatus.charAt(0).toUpperCase() + bookingStatus.slice(1)}</Badge>
                          <Badge variant={payBadge}>{payStatus.charAt(0).toUpperCase() + payStatus.slice(1)}</Badge>
                        </View>
                      </View>
                      {/* Line 2: date + time */}
                      <View style={[cs.row, { gap: 8 }]}>
                        <View style={[cs.row, { gap: 4 }]}>
                          <CalendarDays size={12} color={gray[400]} strokeWidth={2} />
                          <Text style={{ fontSize: 12, color: gray[400] }}>{b.booking_date ? fmtBookingDate(b.booking_date) : '—'}</Text>
                        </View>
                        <View style={[cs.row, { gap: 4 }]}>
                          <Clock size={12} color={gray[400]} strokeWidth={2} />
                          <Text style={{ fontSize: 12, color: gray[400] }}>{fmtTime(b.start_time ?? '', settings?.time_format ?? '12h')}</Text>
                        </View>
                        {/* Shortcut: this booking's Appointment Details, over this dialog (BookingDetailsHost, as the web).
                            Not for cancelled ones: the calendar leaves them out, and the
                            details dialog has no Cancelled status (it would read Pending). */}
                        {bookingStatus !== 'cancelled' && (
                          <Pressable onPress={() => setOpenBookingId(b.id)} hitSlop={8} accessibilityRole="button"
                            style={[cs.row, { gap: 2, marginLeft: 'auto' }]}>
                            <Text style={{ fontSize: 12, fontWeight: '500', color: '#3b82f6' }}>View details</Text>
                            <ChevronRight size={14} color="#3b82f6" strokeWidth={2} />
                          </Pressable>
                        )}
                      </View>
                    </View>
                  )
                })}
              </View>
            )}

            </Greyed>
          </View>
          </ScrollView>

          {/* Footer */}
          <View style={m.foot}>
            <Btn size="sm" onPress={onClose}>Cancel</Btn>
            <Btn variant="primary" size="sm" loading={saving} onPress={handleSave}>Save Changes</Btn>
          </View>
        </View>
      </View>
      </KeyboardAvoidingView>
      {openBookingId && <BookingDetailsHost bookingId={openBookingId} onDone={() => setOpenBookingId(null)} />}
    </Modal>
  )
}

const m = StyleSheet.create({
  dim: { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', paddingHorizontal: 16, alignItems: 'center', justifyContent: 'center' },
  box: {
    width: '100%', maxWidth: 512, maxHeight: '100%', backgroundColor: '#fff', borderRadius: 16, overflow: 'hidden',
    shadowColor: '#000', shadowOpacity: 0.25, shadowRadius: 24, shadowOffset: { width: 0, height: 12 }, elevation: 12,
  },
  head: { flexDirection: 'row', alignItems: 'flex-start', paddingHorizontal: 20, paddingTop: 20, paddingBottom: 16, gap: 8 },
  title: { fontSize: 18, fontWeight: '700', color: gray[900] },
  sub: { fontSize: 14, color: gray[400], marginTop: 2 },
  tabs: { flexDirection: 'row', gap: 2, backgroundColor: gray[100], borderRadius: 12, padding: 4 },
  tab: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingVertical: 6, paddingHorizontal: 4, borderRadius: 8 },
  tabOn: { backgroundColor: '#fff', shadowColor: '#000', shadowOpacity: 0.06, shadowRadius: 2, shadowOffset: { width: 0, height: 1 }, elevation: 1 },
  tabText: { fontSize: 11, fontWeight: '500', color: gray[500], textAlign: 'center', lineHeight: 14 },
  planNote: { marginTop: 8, marginBottom: 12, flexDirection: 'row', alignItems: 'center', gap: 8, borderRadius: 8, backgroundColor: '#eef2ff', paddingHorizontal: 12, paddingVertical: 8 },
  avatar: { width: 56, height: 56, borderRadius: 28, backgroundColor: gray[100], borderWidth: 1, borderColor: 'rgba(0,0,0,0.05)' },
  outlineBtn: { flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 1, borderColor: gray[200], borderRadius: 8, paddingHorizontal: 16, paddingVertical: 8 },
  okPill: { flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: '#ecfdf5', borderWidth: 1, borderColor: '#d1fae5', borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4 },
  clash: { marginTop: 6, backgroundColor: '#fef2f2', borderWidth: 1, borderColor: '#fee2e2', borderRadius: 8, paddingHorizontal: 10, paddingVertical: 8 },
  dashedBtn: { flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 1, borderStyle: 'dashed', borderColor: gray[300], borderRadius: 8, paddingHorizontal: 16, paddingVertical: 10 },
  pill: { flexGrow: 1, flexBasis: 0, minWidth: 104, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 999, borderWidth: 2 },
  pillOff: { backgroundColor: '#fff', borderColor: gray[200] },
  pillText: { fontSize: 14, fontWeight: '600' },
  seg: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 8, borderWidth: 1, borderColor: gray[200], backgroundColor: '#fff' },
  sdBox: { marginTop: 12, borderWidth: 1, borderColor: '#dbeafe', backgroundColor: 'rgba(239,246,255,0.5)', borderRadius: 12, padding: 12, gap: 12 },
  card: { borderWidth: 1, borderColor: gray[200], borderRadius: 12, padding: 16 },
  bigToggle: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, paddingVertical: 10, borderRadius: 12, borderWidth: 1, borderColor: gray[200], backgroundColor: '#fff' },
  confirm: { width: '100%', paddingVertical: 12, backgroundColor: gray[700], borderRadius: 12, alignItems: 'center' },
  pkg: { backgroundColor: '#fff', borderWidth: 1, borderColor: gray[100], borderRadius: 16, overflow: 'hidden', shadowColor: '#000', shadowOpacity: 0.05, shadowRadius: 2, shadowOffset: { width: 0, height: 1 }, elevation: 1 },
  pkgIcon: { width: 36, height: 36, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  pkgPill: { fontSize: 12, fontWeight: '700', paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999, overflow: 'hidden' },
  iconBtn: { padding: 6, borderRadius: 8 },
  tickBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 14, paddingVertical: 10, backgroundColor: '#3b82f6', borderRadius: 8 },
  manual: { fontSize: 9, fontWeight: '600', color: gray[400], backgroundColor: gray[100], paddingHorizontal: 6, paddingVertical: 1, borderRadius: 4, overflow: 'hidden' },
  addPkg: { width: '100%', paddingVertical: 10, borderWidth: 2, borderStyle: 'dashed', borderColor: gray[200], borderRadius: 16, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 },
  foot: { flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: 20, paddingVertical: 14, borderTopWidth: 1, borderTopColor: gray[100] },
})
