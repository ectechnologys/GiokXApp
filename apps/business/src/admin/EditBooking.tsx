// The web admin's "Edit Appointment" window (AppointmentsPage.tsx
// EditBookingModal): the same fields, order summary and save — service and
// add-ons, date and time, customer search, phone and email, the customer's
// saved addresses, notes, payment status and the reschedule email.
/* eslint-disable */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { format } from 'date-fns';
import { Check, CheckCircle2, Coins, Pencil, Plus, X } from 'lucide-react-native';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { isMemberOnDate, priceMemberAddonSet, resolveSlotPrice } from './calendar';
import { AddressSearch } from './AddressSearch';
import { AdminCoverageNote, confirmCoverage } from './CoverageNote';
import { tell } from './dialogs';
import { DateField, Input, Label, Select } from './form';
import { PinMap } from './PinMap';
import { geocodeCached, HAS_MAP } from './places';
import { supabase } from './supabase';
import { blue, gray, useIsMobile, useKeyboardHeight } from './ui';
import { useUpdateBooking } from './web/billing';
import { accountAddrCoverageItems, BOOKING_COUNTRY_CODES, bookingTimeOptions } from './web/bookingForm';
import { pinKey } from './web/coverage';
import { useAddons, usePeakPricingRules, useServices, useSettings } from './web/data';
import { notifyBooking } from './web/notify';
import { applyPeak, peakServiceMember, resolvePeak, type PeakRule } from './web/peakPricing';
import { splitPhone } from './web/phone';
import { serviceSlotMinutes } from './web/serviceDuration';
import { readSpecialDiscount, specialDiscountFor, specialDiscountLabel } from './web/specialDiscount';
import { computeTax, type TaxMode } from './web/tax';
import { nameFromText } from './web/customersExtra';
import type { Booking, PaymentStatus } from './web/types';

const uuid = () => 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
  const r = (Math.random() * 16) | 0; return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
});
// web lib/noSpace.ts: stripSpaces (also zero-width characters) for the email,
// cleanPhone (digits with a single leading "+") for the phone.
const scrubSpaces = (v: string) => v.replace(/[\s\u200B-\u200D\uFEFF]+/g, '');
const scrubPhoneText = (v: string) => { const s = scrubSpaces(v); return (s.startsWith('+') ? '+' : '') + s.replace(/\D/g, '') };

export function EditBooking({ booking, tenantId, initialBilledTaxRate, initialBilledTaxMode, onClose }: { booking: Booking; tenantId: string; initialBilledTaxRate?: number; initialBilledTaxMode?: 'inclusive' | 'exclusive'; onClose: () => void }) {
  const insets = useSafeAreaInsets()
  const kb = useKeyboardHeight()
  const isMobile = useIsMobile()
  const updateBooking = useUpdateBooking()
  const qc = useQueryClient()
  const { data: services = [] } = useServices(tenantId)
  const { data: allAddons = [] } = useAddons(tenantId)
  const { data: editBookingSettings } = useSettings(tenantId)
  const cur = editBookingSettings?.currency ?? 'RM'
  const b = booking as any

  const [form, setForm] = useState({
    service_id:     booking.service_id ?? '',
    customer_name:  booking.customer_name ?? '',
    customer_email: booking.customer_email ?? '',
    // Split the stored "+60 1110888288" into the prefix menu and the number,
    // the shape New Booking stores. A legacy value with no prefix — bare
    // digits — is read as +60 so that saving it writes the prefix back; that
    // is how the bare "1110888288" records get repaired, one save at a time.
    phone_country_code: splitPhone(booking.customer_phone).dialCode,
    customer_phone: splitPhone(booking.customer_phone).national,
    booking_date:   booking.booking_date ?? '',
    start_time:     booking.start_time?.slice(0, 5) ?? '',
    unit_number:    booking.unit_number ?? '',
    address:        booking.address ?? '',
    postcode:       booking.postcode ?? '',
    city:           booking.city ?? '',
    lobby_note:     b.lobby_note ?? '',
    notes:          booking.notes ?? '',
    admin_note:     b.admin_notes ?? '',
  })
  const [selectedAddons, setSelectedAddons] = useState<Record<string, number>>(
    () => Object.fromEntries((b.selected_addon_ids ?? []).map((id: string) => [id, 1]))
  )
  const [paymentStatus, setPaymentStatus] = useState<PaymentStatus>(booking.payment_status)
  const [coords, setCoords] = useState<{ lat: number; lng: number } | null>(
    b.address_lat && b.address_lng ? { lat: b.address_lat, lng: b.address_lng } : null
  )
  const [custPrefs, setCustPrefs] = useState<{
    preferred_staff?: string; alternative_cleaner?: string; free_provide?: string; c_coins?: number
  }>({})
  const [custAddresses, setCustAddresses] = useState<any[]>([])
  const [selectedAddrIdx, setSelectedAddrIdx] = useState(0)
  const [saving, setSaving] = useState(false)
  const [errors, setErrors] = useState<Record<string, string>>({})

  
  const set = (k: string, v: string) => setForm(f => ({ ...f, [k]: v }))

  // ── Customer search: move the booking to another customer ────────────────
  // Same live search as New Booking. Typing alone only edits the name on the
  // booking; PICKING a customer fills their name / phone / email / addresses
  // and links the booking to their account (customer_id) on save.
  const [custResults, setCustResults] = useState<any[]>([])
  const [showCustDrop, setShowCustDrop] = useState(false)
  const [pickedCustomerId, setPickedCustomerId] = useState<string | null>(null)
  const pickedRef = useRef<string | null>(null)
  const custSearchDebounce = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const searchCustomers = (q: string) => {
    clearTimeout(custSearchDebounce.current)
    if (q.trim().length < 2) { setCustResults([]); setShowCustDrop(false); return }
    custSearchDebounce.current = setTimeout(async () => {
      const { data } = await supabase.from('customers')
        .select('id,name,phone,phone_country_code,email,preferred_staff,alternative_cleaner,free_provide,c_coins,unit_number,address,postcode,city,lat,lng,lobby_note,addresses')
        .eq('tenant_id', tenantId)
        .or(`name.ilike.%${q.trim()}%,phone.ilike.%${q.trim()}%`)
        .limit(8)
      setCustResults(data ?? [])
      setShowCustDrop(true)
    }, 250)
  }

  const applyAddress = (addr: { unit_number?: string; address?: string; postcode?: string; city?: string; lat?: number | null; lng?: number | null; lobby_note?: string }) => {
    setForm(f => ({
      ...f,
      unit_number: addr.unit_number ?? '',
      address:     addr.address     ?? '',
      postcode:    addr.postcode    ?? '',
      city:        addr.city        ?? '',
      lobby_note:  addr.lobby_note  ?? f.lobby_note,
    }))
    if (addr.lat && addr.lng) setCoords({ lat: addr.lat as number, lng: addr.lng as number })
  }

  // Fetch customer preferences + coins + saved addresses (cached so repeat opens are instant).
  // The booking's own customer link first (the `bookings` view doesn't carry
  // customer_id, so read it off the appointment), then the phone's last 8
  // digits, as New Booking matches. The old exact phone match missed every
  // booking stored as "+60 …" against an account stored without the code.
  const CUST_COLS = 'id,phone_country_code,preferred_staff,alternative_cleaner,free_provide,c_coins,unit_number,address,postcode,city,lat,lng,lobby_note,addresses,special_discount_value,special_discount_type,special_discount_applies_to'
  const { data: custData } = useQuery({
    queryKey: ['customer-prefs', tenantId, 'booking', booking.id],
    queryFn: async () => {
      const { data: appt } = await supabase.from('appointments').select('customer_id').eq('id', booking.id).maybeSingle()
      if (appt?.customer_id) {
        const { data } = await supabase.from('customers').select(CUST_COLS)
          .eq('tenant_id', tenantId).eq('id', appt.customer_id).maybeSingle()
        if (data) return data
      }
      const digits = (booking.customer_phone ?? '').replace(/\D/g, '').slice(-8)
      if (digits.length < 6) return null
      const { data } = await supabase.from('customers').select(CUST_COLS)
        .eq('tenant_id', tenantId)
        .or(`phone_e164.like.*${digits},phone.ilike.*${digits}*`)
        .order('created_at', { ascending: true }).limit(1).maybeSingle()
      return data ?? null
    },
    enabled: !!booking.id,
    staleTime: 5 * 60 * 1000,
  })

  // ── The customer's addresses ─────────────────────────────────────────────
  // Same card as New Booking: saved addresses (up to 3), "+ Add address", and
  // Save Changes writes new addresses AND edits to saved ones back to the
  // customer's account when the list differs from what was loaded. The form
  // starts on THIS booking's address: the matching saved one is selected; if
  // none matches, a "This booking" chip (index -1) holds it, and editing it
  // stays on the booking unless "Save to account" turns it into a new address.
  const MAX_ADDRESSES = 3
  const isBlankAddr = (a: any) => !String(a?.unit_number ?? '').trim() && !String(a?.address ?? '').trim()
  const addrKey = (list: any[]) => JSON.stringify(list
    .filter(a => !isBlankAddr(a))
    .map(a => [a.unit_number, a.address, a.postcode, a.city, a.lobby_note].map(v => String(v ?? '').trim())
      .concat([a.lat, a.lng].map(v => v == null || v === '' ? '' : Number(v).toFixed(6)))))
  const addrSnapRef = useRef<string | null>(null)
  const ownAddrRef = useRef<any>({ unit_number: booking.unit_number ?? '', address: booking.address ?? '', postcode: booking.postcode ?? '', city: booking.city ?? '', lat: b.address_lat ?? null, lng: b.address_lng ?? null, lobby_note: b.lobby_note ?? '' })
  const [ownChip, setOwnChip] = useState(false)
  const phoneCodeSetRef = useRef(false)
  useEffect(() => {
    if (!custData) return
    // Another customer was picked from the search: their details stand.
    if (pickedRef.current) return
    setCustPrefs({ preferred_staff: custData.preferred_staff, alternative_cleaner: custData.alternative_cleaner, free_provide: custData.free_provide, c_coins: custData.c_coins })
    // A number stored without a code was opened as +60; the account knows
    // the real one ("+1" for 7813309307). Once, before any edit.
    if (!phoneCodeSetRef.current) {
      phoneCodeSetRef.current = true
      const raw = (booking.customer_phone ?? '').trim()
      if (raw && !raw.startsWith('+') && custData.phone_country_code) set('phone_country_code', custData.phone_country_code)
    }
    if (addrSnapRef.current !== null) return  // loaded once; a refetch must not reset what's being edited
    const addrs: any[] = Array.isArray(custData.addresses) && custData.addresses.length > 0
      ? custData.addresses
      : (custData.address || custData.unit_number)
        ? [{ unit_number: custData.unit_number, address: custData.address, postcode: custData.postcode, city: custData.city, lat: custData.lat, lng: custData.lng, lobby_note: custData.lobby_note }]
        : []
    setCustAddresses(addrs)
    const norm = (v: any) => String(v ?? '').trim().toLowerCase().replace(/\s+/g, ' ')
    const own = ownAddrRef.current
    const match = addrs.findIndex(a => norm(a.unit_number) === norm(own.unit_number) && norm(a.address) === norm(own.address))
    addrSnapRef.current = addrKey(addrs)
    // The form shows the matched address as the BOOKING has it (its pin or
    // lobby note may differ from the saved copy) — that is what counts as
    // "unedited" for it, so nothing of the booking's leaks into the account.
    shownRef.current = own
    if (match >= 0) setSelectedAddrIdx(match)
    else { setSelectedAddrIdx(-1); setOwnChip(!isBlankAddr(own)) }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [custData])
  const addrFromForm = () => ({
    unit_number: form.unit_number.trim(), address: form.address.trim(),
    postcode: form.postcode.trim(), city: form.city.trim(),
    lat: coords?.lat ?? null, lng: coords?.lng ?? null, lobby_note: form.lobby_note.trim(),
  })
  /** What the form showed when the selected address was picked: the selected
   *  address is taken from the form only once it has been EDITED away from it. */
  const shownRef = useRef<any>(null)
  /** The list with the selected address (saved or new) refreshed from the
   *  form if it was edited. On "This booking" (-1) the list is untouched. */
  const addrListNow = (): any[] => {
    const f = addrFromForm()
    const edited = !shownRef.current || addrKey([f]) !== addrKey([shownRef.current])
    return custAddresses.map((a, i) => i === selectedAddrIdx && (edited || a._new) ? { ...a, ...f } : a)
  }
  const showAddr = (a: any) => {
    applyAddress({ ...a, lobby_note: a.lobby_note ?? '' })
    if (!(a.lat && a.lng)) setCoords(null)
    shownRef.current = { ...a, lobby_note: a.lobby_note ?? '', ...(a.lat && a.lng ? {} : { lat: null, lng: null }) }
  }
  const leaveCurrent = () => {
    if (selectedAddrIdx === -1) ownAddrRef.current = addrFromForm()
    return addrListNow()
  }
  const selectAddr = (idx: number) => {
    const list = leaveCurrent()
    setCustAddresses(list)
    setSelectedAddrIdx(idx)
    showAddr(idx === -1 ? ownAddrRef.current : list[idx])
  }
  const addAddr = () => {
    const list = leaveCurrent()
    if (list.length >= MAX_ADDRESSES) return
    const next = [...list, { id: uuid(), unit_number: '', address: '', postcode: '', city: '', lat: null, lng: null, lobby_note: '', _new: true }]
    setCustAddresses(next)
    setSelectedAddrIdx(next.length - 1)
    showAddr(next[next.length - 1])
  }
  /** "This booking" address → a new address on the account (form unchanged). */
  const saveOwnToAccount = () => {
    if (custAddresses.length >= MAX_ADDRESSES) return
    const next = [...custAddresses, { id: uuid(), ...addrFromForm(), _new: true }]
    setCustAddresses(next)
    setSelectedAddrIdx(next.length - 1)
    setOwnChip(false)
    shownRef.current = null
  }
  const removeAddr = (idx: number) => {
    const list = leaveCurrent().filter((_, i) => i !== idx)
    setCustAddresses(list)
    if (idx === selectedAddrIdx) {
      const sel = ownChip ? -1 : (list.length ? 0 : -1)
      setSelectedAddrIdx(sel)
      showAddr(sel === -1 ? ownAddrRef.current : list[sel])
    } else if (selectedAddrIdx > idx) setSelectedAddrIdx(selectedAddrIdx - 1)
  }
  const pickCustomer = (c: any) => {
    pickedRef.current = c.id
    setPickedCustomerId(c.id)
    setForm(f => ({
      ...f,
      customer_name:      c.name ?? '',
      customer_email:     c.email ?? '',
      phone_country_code: splitPhone(c.phone, c.phone_country_code ?? '+60').dialCode,
      customer_phone:     splitPhone(c.phone, c.phone_country_code ?? '+60').national,
    }))
    setCustPrefs({ preferred_staff: c.preferred_staff, alternative_cleaner: c.alternative_cleaner, free_provide: c.free_provide, c_coins: c.c_coins })
    const addrs: any[] = Array.isArray(c.addresses) && c.addresses.length > 0
      ? c.addresses
      : (c.address || c.unit_number)
        ? [{ unit_number: c.unit_number, address: c.address, postcode: c.postcode, city: c.city, lat: c.lat, lng: c.lng, lobby_note: c.lobby_note }]
        : []
    setCustAddresses(addrs)
    addrSnapRef.current = addrKey(addrs)
    // The booking's own address stays one tap away as "This booking".
    setOwnChip(!isBlankAddr(ownAddrRef.current))
    if (addrs.length) { setSelectedAddrIdx(0); showAddr(addrs[0]) }
    else { setSelectedAddrIdx(-1); showAddr(ownAddrRef.current) }
    setShowCustDrop(false)
    setCustResults([])
  }
  const addrListToSave = () => addrListNow()
    .filter(a => !(a._new && isBlankAddr(a)))
    .map(({ _new, ...a }: any) => ({
      id: a.id || uuid(),
      unit_number: a.unit_number ?? '', address: a.address ?? '', postcode: a.postcode ?? '', city: a.city ?? '',
      lat: a.lat ?? null, lng: a.lng ?? null, lobby_note: a.lobby_note ?? '',
    }))

  // web geocodeWithUnit: typing a unit refines the pin from unit + address.
  const geocodeDebounce = useRef<ReturnType<typeof setTimeout>>(undefined)
  const geocodeWithUnit = (unit: string) => {
    if (!form.address || !HAS_MAP) return
    clearTimeout(geocodeDebounce.current)
    geocodeDebounce.current = setTimeout(async () => {
      const query = [unit.trim(), form.address, form.postcode, form.city, 'Malaysia'].filter(Boolean).join(', ')
      const loc = await geocodeCached(query).catch(() => null)
      if (loc) setCoords(loc)
    }, 700)
  }

  // Add-ons for selected service
  const serviceAddons = allAddons.filter(a =>
    form.service_id && a.addon_service_assignments?.some(s => s.service_id === form.service_id)
  )
  const toggleAddon = (id: string) =>
    setSelectedAddons(p => {
      if (id in p) { const n = { ...p }; delete n[id]; return n }
      return { ...p, [id]: 1 }
    })

  // Check if the customer is an active member for member pricing
  const [editCustMembership, setEditCustMembership] = useState<{ is_member?: boolean; c_coins_start?: string; c_coins_expires?: string }>({})
  useEffect(() => {
    const phone = form.customer_phone.trim()
    if (!phone) return
    supabase.from('customers').select('is_member,c_coins_start,c_coins_expires')
      .eq('tenant_id', tenantId).ilike('phone', `%${phone.replace(/\D/g, '').slice(-8)}%`)
      .limit(1).maybeSingle()
      .then(({ data }) => {
        setEditCustMembership({ is_member: data?.is_member, c_coins_start: data?.c_coins_start, c_coins_expires: data?.c_coins_expires })
      })
  }, [tenantId, form.customer_phone])

  // Order summary
  const selectedSvc = services.find(s => s.id === form.service_id)
  // Preserve the member status the booking was ACTUALLY made at (member_at_booking)
  // while its date is unchanged — otherwise a customer who became a member AFTER
  // this booking would make the Edit summary show member pricing it was never
  // booked at. Only when the admin changes the date do we re-evaluate against the
  // customer's current membership for that new date. Legacy bookings without the
  // flag fall back to the date-based check.
  const editDateUnchanged = form.booking_date === (booking.booking_date ?? '')
  const isMemberForForm = (editDateUnchanged && booking.member_at_booking != null)
    ? booking.member_at_booking
    : isMemberOnDate(editCustMembership, form.booking_date)
  const { data: peakRules = [] } = usePeakPricingRules(tenantId)
  const emEdit = peakServiceMember(form.booking_date, form.service_id, isMemberForForm, peakRules as PeakRule[])
  const peakMatch = resolvePeak(resolveSlotPrice(selectedSvc, form.start_time, emEdit), form.booking_date, form.service_id, isMemberForForm, peakRules as PeakRule[])
  const slotPrice   = applyPeak(resolveSlotPrice(selectedSvc, form.start_time, emEdit), form.booking_date, form.service_id, isMemberForForm, peakRules as PeakRule[])
  // Member-special add-on pricing, mode-aware — same rule as the New Booking form,
  // the customer flow and the detail modal. A member (live, on the booking date)
  // pays member_price for a "Member special" add-on: 'all' = every special,
  // 'single' = only the first-picked one. Drives the DISPLAY, total and summary.
  const memberAddonMode = (editBookingSettings?.member_special_addon_mode ?? 'all') as 'single' | 'all'
  const selAddonMeta = (id: string) => serviceAddons.find(x => x.id === id) ?? allAddons.find(x => x.id === id)
  const selectedAddonEff = priceMemberAddonSet(
    Object.keys(selectedAddons).map(id => {
      const a = selAddonMeta(id)
      return { id, price: Number(a?.price ?? 0), is_member_special: a?.is_member_special === true, member_price: Number(a?.member_price ?? 0) }
    }),
    isMemberForForm, memberAddonMode,
  )
  const memberSlotUsed = isMemberForForm && memberAddonMode === 'single' &&
    Object.keys(selectedAddons).some(id => selAddonMeta(id)?.is_member_special)
  const addonRowPrice = (a: { id: string; price?: number; is_member_special?: boolean; member_price?: number }) => {
    if (a.id in selectedAddons) return selectedAddonEff.get(a.id) ?? Number(a.price ?? 0)
    if (isMemberForForm && a.is_member_special && (memberAddonMode === 'all' || !memberSlotUsed)) return Number(a.member_price ?? 0)
    return Number(a.price ?? 0)
  }
  const addonTotal  = serviceAddons
    .filter(a => a.id in selectedAddons)
    .reduce((sum, a) => sum + (selectedAddonEff.get(a.id) ?? Number(a.price ?? 0)) * (selectedAddons[a.id] ?? 1), 0)
  // Special Discount frozen on the booking at creation. Subtracted, never
  // recomputed — the setting may have changed since, and the frozen amount is
  // what was (or will be) charged.
  const edSpecialDiscount = Math.max(0, Number((booking as any).special_discount_amount ?? 0) || 0)
  const edSdCfg = specialDiscountFor(readSpecialDiscount(editBookingSettings as any), custPrefs as any)
  const edSdBase = edSdCfg.appliesTo === 'services' ? slotPrice : edSdCfg.appliesTo === 'addons' ? addonTotal : slotPrice + addonTotal
  const edSdLabel = (edSdCfg.type === 'percentage' && edSdCfg.value > 0 && edSdBase > 0
    && Math.abs(edSpecialDiscount - edSdBase * edSdCfg.value / 100) < 0.02)
    ? specialDiscountLabel(edSdCfg) : 'Discount'
  const orderTotal  = Math.max(0, Math.round((slotPrice + addonTotal - edSpecialDiscount) * 100) / 100)
  // A PAID booking keeps the tax RATE + MODE it was actually billed at (from its
  // invoice) while its date is unchanged, so flipping the tenant's tax setting
  // later never re-prices it in the Edit summary. Unpaid bookings (and a changed
  // date) use the current setting — that's what a re-save will bill.
  const edIsPaid = booking.payment_status === 'paid' || booking.payment_status === 'cash'
  const edFreeze = edIsPaid && editDateUnchanged && initialBilledTaxRate != null
  const edTaxRate = edFreeze ? initialBilledTaxRate : (editBookingSettings?.tax_rate ?? 0)
  const edTaxMode = (edFreeze && initialBilledTaxMode ? initialBilledTaxMode : ((editBookingSettings as any)?.tax_mode ?? 'exclusive')) as TaxMode
  const edTaxName = ((editBookingSettings as any)?.tax_name as string) || 'Tax'
  const edTaxRoundUp = (editBookingSettings as any)?.tax_round_up === true
  const { tax: edTaxAmt, total: edTaxedTotal, rounding: edRoundAdj } = computeTax(orderTotal, edTaxRate, edTaxMode, edTaxRoundUp)
  const showSummary = !!form.service_id && !!form.booking_date && !!form.start_time

  const validate = () => {
    const e: Record<string, string> = {}
    if (!form.service_id)           e.service_id   = 'Select a service'
    if (!form.customer_name.trim()) e.customer_name = 'Required'
    if (!form.booking_date)         e.booking_date  = 'Required'
    if (!form.start_time)           e.start_time    = 'Required'
    setErrors(e)
    return Object.keys(e).length === 0
  }

  const handleSave = async () => {
    if (!validate()) return
    // Out-of-area address: asked only when the pin or the service changed (or
    // a new address goes to the account), so an unrelated edit of a known
    // out-of-area booking doesn't ask every time.
    {
      const orig = b.address_lat && b.address_lng ? { lat: Number(b.address_lat), lng: Number(b.address_lng) } : null
      const pinChanged = !!coords && (!orig || pinKey(coords) !== pinKey(orig))
      const svcChanged = form.service_id !== (booking.service_id ?? '')
      const toAccount = addrListToSave()
      const savesList = toAccount.length > 0 && addrSnapRef.current !== null && addrKey(toAccount) !== addrSnapRef.current
      const ok = await confirmCoverage(qc, tenantId, [
        ...(pinChanged || svcChanged ? [{ label: "This booking's address", coords, serviceIds: [form.service_id] }] : []),
        ...(savesList ? accountAddrCoverageItems(toAccount, addrSnapRef.current) : []),
      ], { action: 'Save', serviceName: id => services.find(s => s.id === id)?.name ?? '' })
      if (!ok) return
    }
    setSaving(true)
    // Capture the pre-edit date/time so a reschedule email can show old → new.
    const prevDate = booking.booking_date ?? ''
    const prevTime = String(booking.start_time ?? '').slice(0, 5)
    const rescheduled = (form.booking_date !== prevDate) || (form.start_time !== prevTime)
    try {
      const [h, m] = form.start_time.split(':').map(Number)
      const svc = services.find(s => s.id === form.service_id)
      const durationMins = serviceSlotMinutes(svc, form.start_time) || b.service_duration_minutes || 60
      const tot = h * 60 + m + durationMins
      const pad = (n: number) => String(n).padStart(2, '0')

      await updateBooking.mutateAsync({
        id: booking.id,
        updates: {
          service_id:          form.service_id,
          customer_name:       form.customer_name.trim(),
          customer_email:      form.customer_email.trim() || undefined,
          // Prefix and number together, the way New Booking stores it. Saving
          // the raw field used to write whatever was typed, and a number
          // typed without its country code went into the record that way —
          // which is where a "+1110888288" came from downstream.
          customer_phone:      form.customer_phone.trim() ? `${form.phone_country_code} ${form.customer_phone.trim()}` : undefined,
          booking_date:        form.booking_date,
          start_time:          form.start_time + ':00',
          start_hour:          h,
          // The length follows the service and time, as New Booking sets it.
          // It used to be left as it was, so changing "2 Maid 4 Hour" to "2
          // Maid 3 Hour" kept 4 hours: the driver's pick-up came an hour late
          // and the calendar held the crew an hour too long (2026-11-23).
          duration_minutes:    durationMins,
          duration_hrs:        Math.round(durationMins / 60),
          unit_number:         form.unit_number.trim(),
          address:             form.address.trim() || undefined,
          postcode:            form.postcode.trim() || undefined,
          city:                form.city.trim() || undefined,
          address_lat:         coords?.lat ?? undefined,
          address_lng:         coords?.lng ?? undefined,
          selected_addon_ids:  Object.keys(selectedAddons),
          lobby_note:          form.lobby_note.trim() || undefined,
          notes:               form.notes.trim() || undefined,
          admin_note:          form.admin_note.trim() || undefined,
          payment_status:      paymentStatus,
          // Picked from the customer search: the booking now belongs to them.
          ...(pickedCustomerId ? { customer_id: pickedCustomerId } : {}),
        } as any,
      })
      // Address changes made here → the customer's account (see the card).
      const custId = (pickedCustomerId ?? (custData as any)?.id) as string | undefined
      const addrList = addrListToSave()
      if (custId && addrList.length && addrSnapRef.current !== null && addrKey(addrList) !== addrSnapRef.current) {
        const primary = addrList[0]
        const { error: addrErr } = await supabase.from('customers').update({
          addresses: addrList,
          unit_number: primary.unit_number || null, address: primary.address || null,
          postcode: primary.postcode || null, city: primary.city || null,
          lat: primary.lat ?? null, lng: primary.lng ?? null, lobby_note: primary.lobby_note || null,
        }).eq('id', custId).eq('tenant_id', tenantId)
        if (addrErr) void tell(`The booking was saved, but the address could not be saved to the customer's account: ${addrErr.message}`)
        else { qc.invalidateQueries({ queryKey: ['customers'] }); qc.invalidateQueries({ queryKey: ['customer-prefs'] }) }
      }
      // Reschedule email (best-effort) — pass the old date/time as extra vars.
      if (rescheduled) {
        const fmt = (d: string) => d ? new Date(`${d}T00:00:00`).toLocaleDateString('en-GB', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' }) : ''
        void notifyBooking(tenantId, 'booking_rescheduled', booking.id, { extraVars: { old_date: fmt(prevDate), old_time: String(prevTime || '').slice(0, 5) } })
      }
      onClose()
    } catch (e: any) {
      void tell(e?.message ?? 'Failed to save')
    } finally {
      setSaving(false)
    }
  }


  const fmtLabel = (d: string) => { try { return format(new Date(d + 'T00:00:00'), 'd MMM yyyy') } catch { return d } }
  const timeLabel = (t: string) => {
    const [hh, mm] = t.split(':').map(Number)
    const h12 = hh === 0 ? 12 : hh > 12 ? hh - 12 : hh
    return ` · ${h12}:${String(mm).padStart(2, '0')} ${hh >= 12 ? 'PM' : 'AM'}`
  }
  const codeOpts = [
    ...(!BOOKING_COUNTRY_CODES.some(c => c.code === form.phone_country_code) && form.phone_country_code ? [{ value: form.phone_country_code, label: form.phone_country_code }] : []),
    ...BOOKING_COUNTRY_CODES.map(c => ({ value: c.code, label: c.label })),
  ]
  const ptsName = editBookingSettings?.points_display_name || 'C Coins'

  return (
    <Modal transparent animationType="fade" visible onRequestClose={onClose}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1, paddingBottom: Platform.OS === 'android' ? kb : 0 }}>
      <View style={[e.dim, { paddingTop: insets.top + 16, paddingBottom: insets.bottom + 16 }]}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
        <View style={e.box}>
          <View style={e.head}>
            <View style={e.headIcon}><Pencil size={15} color={blue} strokeWidth={2} /></View>
            <Text style={e.title}>Edit Appointment</Text>
            <Pressable onPress={onClose} hitSlop={10} style={{ marginLeft: 'auto' }} accessibilityLabel="Close"><Text style={{ fontSize: 20, lineHeight: 20, color: gray[400], paddingHorizontal: 4 }}>×</Text></Pressable>
          </View>
          <ScrollView contentContainerStyle={{ padding: 16, gap: 16 }} keyboardShouldPersistTaps="handled">

            {/* Service */}
            <Select label="Service *" title="SERVICE" value={form.service_id} placeholder="Select a service" error={errors.service_id}
              options={services.filter(s => s.visible).map(s => ({ value: s.id, label: s.name }))}
              onChange={v => { set('service_id', v); setSelectedAddons({}) }} />

            {/* Add-ons */}
            {serviceAddons.length > 0 && (
              <View style={e.addons}>
                <Text style={e.cap}>ADD-ONS</Text>
                {serviceAddons.map(a => {
                  const checked = a.id in selectedAddons
                  const qty = selectedAddons[a.id] ?? 1
                  const eff = addonRowPrice(a as any)
                  const std = Number(a.price ?? 0)
                  return (
                    <View key={a.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                      <Pressable onPress={() => toggleAddon(a.id)} hitSlop={8}
                        style={[e.check, checked && { backgroundColor: blue, borderColor: blue }]}>
                        {checked && <Check size={12} color="#fff" strokeWidth={3} />}
                      </Pressable>
                      <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap' }}>
                        <Text style={{ fontSize: 14, color: gray[800] }}>{a.name}</Text>
                        {!(a as any).is_visible ? <View style={{ marginLeft: 6, borderWidth: 1, borderColor: gray[200], borderRadius: 4, paddingHorizontal: 4 }}><Text style={{ fontSize: 10, color: gray[400] }}>hidden</Text></View> : null}
                      </View>
                      {isMemberForForm && (a as any).is_member_special && eff < std ? (
                        <Text style={{ fontSize: 14 }}>
                          <Text style={{ color: gray[300], textDecorationLine: 'line-through' }}>{cur}{std.toFixed(2)}</Text>
                          <Text style={{ color: blue, fontWeight: '600' }}>  {eff === 0 ? 'FREE' : `${cur}${eff.toFixed(2)}`}</Text>
                        </Text>
                      ) : <Text style={{ fontSize: 14, color: gray[500] }}>{cur}{eff.toFixed(2)}</Text>}
                      {checked && (a as any).allow_quantity && (
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                          <Pressable onPress={() => setSelectedAddons(p => ({ ...p, [a.id]: Math.max(1, qty - 1) }))} style={e.qty}><Text style={{ color: gray[500] }}>−</Text></Pressable>
                          <Text style={{ width: 20, textAlign: 'center', fontSize: 14, fontWeight: '500' }}>{qty}</Text>
                          <Pressable onPress={() => setSelectedAddons(p => ({ ...p, [a.id]: qty + 1 }))} style={e.qty}><Text style={{ color: gray[500] }}>+</Text></Pressable>
                        </View>
                      )}
                    </View>
                  )
                })}
              </View>
            )}

            {/* Date + Time */}
            <View style={{ flexDirection: 'row', gap: 12 }}>
              <DateField display="EEE, d MMM yyyy" placeholder="Pick a date" label="Date *" value={form.booking_date} onChange={v => set('booking_date', v)} error={errors.booking_date} />
              <Select label="Time *" title="TIME" value={form.start_time} error={errors.start_time}
                options={bookingTimeOptions(editBookingSettings as any, form.start_time)} onChange={v => set('start_time', v)} />
            </View>

            {/* Customer Name — type to edit, or pick another customer */}
            <View style={{ zIndex: 20, elevation: 20 }}>
              <Label>Customer Name *</Label>
              <TextInput value={form.customer_name}
                onChangeText={raw => { const v = nameFromText(raw, form.customer_name); set('customer_name', v); searchCustomers(v) }}
                onFocus={() => { if (custResults.length) setShowCustDrop(true) }}
                // web: a mousedown outside the field closes the list.
                onBlur={() => setTimeout(() => setShowCustDrop(false), 150)}
                placeholder="Search by name or phone number..." placeholderTextColor={gray[400]}
                style={[e.input, !!errors.customer_name && { borderColor: '#f87171' }]} />
              {pickedCustomerId && (
                <View style={{ position: 'absolute', right: 10, top: 38, flexDirection: 'row', alignItems: 'center', gap: 4 }} pointerEvents="none">
                  <CheckCircle2 size={12} color="#16a34a" /><Text style={{ fontSize: 10, color: '#16a34a' }}>Linked on save</Text>
                </View>
              )}
              {!!errors.customer_name && <Text style={e.err}>{errors.customer_name}</Text>}
              {showCustDrop && (
                <View style={e.drop}>
                  {custResults.map(c => (
                    <Pressable key={c.id} onPress={() => pickCustomer(c)} style={({ pressed }) => [e.dropRow, pressed && { backgroundColor: gray[50] }]}>
                      <Text style={{ fontSize: 14, fontWeight: '500', color: gray[800] }}>{c.name}</Text>
                      <Text style={{ fontSize: 12, color: gray[400], marginTop: 2 }}>
                        {[c.phone ? `${c.phone_country_code ?? '+60'} ${splitPhone(c.phone).national}` : null, c.email].filter(Boolean).join(' · ')}
                      </Text>
                    </Pressable>
                  ))}
                  {custResults.length === 0 && (
                    <Text style={{ paddingHorizontal: 14, paddingVertical: 10, fontSize: 12, color: gray[400] }}>No matching customers found. The name you type is kept on this booking.</Text>
                  )}
                </View>
              )}
            </View>

            {/* Preference chips */}
            {!!(custPrefs.preferred_staff || custPrefs.alternative_cleaner || custPrefs.free_provide) && (
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                {!!custPrefs.preferred_staff && <Text style={e.chip}>Pref: {custPrefs.preferred_staff}</Text>}
                {!!custPrefs.alternative_cleaner && <Text style={e.chip}>Alt: {custPrefs.alternative_cleaner}</Text>}
                {!!custPrefs.free_provide && <Text style={e.chip}>Free: {custPrefs.free_provide}</Text>}
              </View>
            )}

            {/* Phone + Email side by side (web grid-cols-2); stacked on a phone */}
            <View style={isMobile ? { gap: 16 } : { flexDirection: 'row', gap: 12 }}>
            <View style={isMobile ? undefined : { flex: 1, minWidth: 0 }}>
              <Label>Phone</Label>
              <View style={{ flexDirection: 'row', gap: 6 }}>
                <Select compact title="COUNTRY CODE" value={form.phone_country_code} options={codeOpts} onChange={v => set('phone_country_code', v)} />
                <TextInput value={form.customer_phone} onChangeText={v => set('customer_phone', scrubPhoneText(v))} keyboardType="phone-pad"
                  placeholder="e.g. 123456789" placeholderTextColor={gray[400]} style={[e.input, { flex: 1 }]} />
              </View>
            </View>
            <View style={isMobile ? undefined : { flex: 1, minWidth: 0 }}>
            <Input label="Email" value={form.customer_email} onChangeText={v => set('customer_email', scrubSpaces(v).toLowerCase())}
              keyboardType="email-address" autoCapitalize="none" autoCorrect={false} />
            </View>
            </View>

            {/* The customer's addresses */}
            {custData && (
              <View style={e.addrCard}>
                <Text style={{ fontSize: 12, fontWeight: '600', color: gray[500], marginBottom: 8 }}>
                  {custAddresses.length + (ownChip ? 1 : 0) > 1 ? 'Select address for this booking' : 'Address'}
                </Text>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                  {ownChip && (custAddresses.length > 0 || selectedAddrIdx !== -1) && (() => {
                    const isSelected = selectedAddrIdx === -1
                    const src: any = isSelected ? form : ownAddrRef.current
                    const label = [src.unit_number, src.address].filter((v: string) => String(v ?? '').trim()).join(', ') || 'This booking'
                    return (
                      <Pressable onPress={() => selectAddr(-1)} style={[e.addrChip, isSelected && e.addrChipOn]}>
                        <Text numberOfLines={1} style={{ fontSize: 12, fontWeight: '500', color: isSelected ? '#fff' : gray[700] }}>
                          <Text style={{ fontWeight: '600', color: isSelected ? 'rgba(255,255,255,0.8)' : gray[400] }}>This booking · </Text>{label}
                        </Text>
                      </Pressable>
                    )
                  })()}
                  {custAddresses.map((addr, idx) => {
                    const isSelected = selectedAddrIdx === idx
                    const label = isSelected
                      ? ([form.unit_number, form.address].filter(v => v.trim()).join(', ') || (addr._new ? 'New address' : `Address ${idx + 1}`))
                      : ([addr.unit_number, addr.address].filter(Boolean).join(', ') || (addr._new ? 'New address' : `Address ${idx + 1}`))
                    return (
                      <View key={addr.id ?? idx} style={[e.addrChip, { flexDirection: 'row', alignItems: 'center', paddingRight: addr._new ? 6 : 12 }, isSelected && e.addrChipOn]}>
                        <Pressable onPress={() => selectAddr(idx)} style={{ flexShrink: 1 }}>
                          <Text numberOfLines={1} style={{ fontSize: 12, fontWeight: '500', color: isSelected ? '#fff' : gray[700] }}>
                            {addr._new && <Text style={{ fontWeight: '600', color: isSelected ? 'rgba(255,255,255,0.8)' : blue }}>New · </Text>}{label}
                          </Text>
                        </Pressable>
                        {addr._new && (
                          <Pressable onPress={() => removeAddr(idx)} hitSlop={8} accessibilityLabel="Remove this new address" style={{ paddingLeft: 4 }}>
                            <X size={12} color={isSelected ? 'rgba(255,255,255,0.8)' : gray[400]} strokeWidth={2.5} />
                          </Pressable>
                        )}
                      </View>
                    )
                  })}
                  {selectedAddrIdx === -1 && ownChip && custAddresses.length < MAX_ADDRESSES && (
                    <Pressable onPress={saveOwnToAccount} style={[e.addrChip, { flexDirection: 'row', gap: 4, alignItems: 'center', borderColor: 'rgba(31,128,255,0.5)' }]}>
                      <Check size={12} color={blue} strokeWidth={2.5} /><Text style={{ fontSize: 12, fontWeight: '500', color: blue }}>Save this address to account</Text>
                    </Pressable>
                  )}
                  {custAddresses.length < MAX_ADDRESSES && (
                    <Pressable onPress={addAddr} style={[e.addrChip, { flexDirection: 'row', gap: 4, alignItems: 'center', borderStyle: 'dashed', borderColor: 'rgba(31,128,255,0.5)' }]}>
                      <Plus size={12} color={blue} strokeWidth={2.5} />
                      <Text style={{ fontSize: 12, fontWeight: '500', color: blue }}>
                        {custAddresses.length === 0 ? 'Add address' : custAddresses.length === 1 ? 'Add second address' : 'Add third address'}
                      </Text>
                    </Pressable>
                  )}
                </View>
                <Text style={{ fontSize: 11, color: gray[500], marginTop: 8 }}>
                  {selectedAddrIdx === -1
                    ? "This booking's address isn't saved on the customer's account — changes here stay on this booking."
                    : "New addresses and changes are saved to the customer's account when you save."}
                </Text>
              </View>
            )}

            <Input label="Unit / House No. *" placeholder="#12-34 or House 5" value={form.unit_number} onChangeText={v => { set('unit_number', v); geocodeWithUnit(v) }} error={errors.unit_number} />
            <AddressSearch value={form.address} onChangeText={v => set('address', v)}
              onPick={p => { setForm(f => ({ ...f, address: p.address, postcode: p.postcode, city: p.city })); setCoords({ lat: p.lat, lng: p.lng }) }} />
            <View style={{ flexDirection: 'row', gap: 12 }}>
              <Input label="Postcode" placeholder="50480" value={form.postcode} onChangeText={v => set('postcode', v)} keyboardType="number-pad" />
              <Input label="City" placeholder="Kuala Lumpur" value={form.city} onChangeText={v => set('city', v)} />
            </View>
            {/* Pin map — appears after an address is picked; dragging the map moves the pin */}
            {coords && HAS_MAP ? (
              <PinMap coords={coords} onCoordsChange={setCoords}>
                <View style={pm.lobbyRow}>
                  <Text style={pm.lobbyLabel}>Lobby / guard notes <Text style={{ fontWeight: '400', color: gray[400] }}>(optional)</Text></Text>
                  <TextInput placeholder="e.g. Main entrance at Block B..." placeholderTextColor={gray[300]}
                    value={form.lobby_note} onChangeText={v => set('lobby_note', v)} style={pm.lobbyInput} />
                </View>
              </PinMap>
            ) : (
              <Input label={<Text>Lobby / guard notes <Text style={{ color: gray[400], fontWeight: '400' }}>(optional)</Text></Text>}
                placeholder="e.g. Main entrance at Block B..." value={form.lobby_note} onChangeText={v => set('lobby_note', v)} />
            )}

            <AdminCoverageNote tenantId={tenantId} coords={coords} serviceIds={[form.service_id]}
              serviceName={id => services.find(s => s.id === id)?.name ?? ''} />

            {/* Order Summary */}
            {showSummary && (
              <View style={e.summary}>
                <Text style={[e.cap, { color: '#1d4ed8' }]}>ORDER SUMMARY</Text>
                <View style={e.sumRow}>
                  <Text style={{ fontSize: 14, color: gray[600] }}>{fmtLabel(form.booking_date)}{form.start_time ? timeLabel(form.start_time) : ''}</Text>
                  <Text style={{ fontSize: 14, fontWeight: '600', color: gray[800] }}>{cur}{slotPrice.toFixed(2)}</Text>
                </View>
                {selectedSvc && <Text style={{ fontSize: 12, color: gray[500] }}>{selectedSvc.name}</Text>}
                {peakMatch.rule && <Text style={{ fontSize: 12, color: blue }}>Peak day · {peakMatch.rule.name}</Text>}
                {serviceAddons.filter(a => a.id in selectedAddons).map(a => (
                  <View key={a.id} style={e.sumRow}>
                    <Text style={e.sumSmall}>+ {a.name}{selectedAddons[a.id] > 1 ? ` ×${selectedAddons[a.id]}` : ''}</Text>
                    <Text style={e.sumSmall}>{cur}{((selectedAddonEff.get(a.id) ?? a.price) * (selectedAddons[a.id] ?? 1)).toFixed(2)}</Text>
                  </View>
                ))}
                {edSpecialDiscount > 0.001 && (
                  <View style={e.sumRow}><Text style={[e.sumSmall, { color: '#047857' }]}>{edSdLabel}</Text><Text style={[e.sumSmall, { color: '#047857' }]}>-{cur}{edSpecialDiscount.toFixed(2)}</Text></View>
                )}
                {paymentStatus === 'package' && (
                  <View style={e.sumRow}><Text style={[e.sumSmall, { color: '#2563eb' }]}>Package Applied</Text><Text style={[e.sumSmall, { color: '#2563eb' }]}>-{cur}{slotPrice.toFixed(2)}</Text></View>
                )}
                {edTaxRate > 0 && (
                  <View style={e.sumRow}><Text style={e.sumSmall}>{edTaxMode === 'inclusive' ? `Incl. ${edTaxName}` : edTaxName} ({edTaxRate}%)</Text><Text style={e.sumSmall}>{cur}{edTaxAmt.toFixed(2)}</Text></View>
                )}
                {edRoundAdj > 0.001 && (
                  <View style={e.sumRow}><Text style={e.sumSmall}>Round up</Text><Text style={e.sumSmall}>{cur}{edRoundAdj.toFixed(2)}</Text></View>
                )}
                <View style={[e.sumRow, { borderTopWidth: 1, borderTopColor: '#dbeafe', paddingTop: 8 }]}>
                  <Text style={{ fontSize: 14, fontWeight: '600', color: gray[700] }}>Grand Total</Text>
                  <Text style={{ fontSize: 14, fontWeight: '700', color: gray[900] }}>{cur}{Math.max(0, edTaxedTotal - (paymentStatus === 'package' ? slotPrice : 0)).toFixed(2)}</Text>
                </View>
                {custPrefs.c_coins != null && custPrefs.c_coins > 0 && (
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                    <Coins size={14} color="#d97706" strokeWidth={2} />
                    <Text style={{ fontSize: 12, color: '#d97706' }}>Customer {ptsName}: <Text style={{ fontWeight: '600' }}>{custPrefs.c_coins.toFixed(2)}</Text></Text>
                  </View>
                )}
              </View>
            )}

            {/* Payment Status */}
            <Select label="Payment Status" title="PAYMENT STATUS" value={paymentStatus} onChange={v => setPaymentStatus(v as PaymentStatus)}
              options={[
                { value: 'unpaid', label: 'Unpaid' }, { value: 'paid', label: 'Paid' }, { value: 'cash', label: 'Cash' },
                ...(custPrefs.c_coins != null && custPrefs.c_coins > 0 ? [{ value: 'redemption', label: `Redemption (${custPrefs.c_coins.toFixed(2)} ${ptsName} available)` }] : []),
                { value: 'package', label: 'Package', disabled: paymentStatus !== 'package' },
                { value: 'refund', label: 'Refund' },
              ]} />

            <Input label="Notes" placeholder="Additional notes..." value={form.notes} onChangeText={v => set('notes', v)} multiline />
            <View>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 6 }}>
                <Text style={{ fontSize: 14, fontWeight: '500', color: gray[700] }}>Admin Note</Text>
                <Text style={e.internal}>Internal</Text>
              </View>
              <TextInput multiline placeholder="Internal note visible to admins only..." placeholderTextColor={gray[400]}
                value={form.admin_note} onChangeText={v => set('admin_note', v)}
                style={[e.input, { minHeight: 76, textAlignVertical: 'top', borderColor: '#fde047', backgroundColor: '#fefce8' }]} />
            </View>
          </ScrollView>
          <View style={e.foot}>
            <Pressable onPress={onClose} style={e.cancel}><Text style={{ fontSize: 14, color: gray[700], fontWeight: '500' }}>Cancel</Text></Pressable>
            <Pressable onPress={handleSave} disabled={saving} style={[e.save, saving && { opacity: 0.6 }]}>
              {saving && <ActivityIndicator size="small" color="#fff" />}
              <Text style={{ fontSize: 14, color: '#fff', fontWeight: '600' }}>Save Changes</Text>
            </Pressable>
          </View>
        </View>
      </View>
      </KeyboardAvoidingView>
    </Modal>
  )
}

const e = StyleSheet.create({
  dim: { flex: 1, backgroundColor: 'rgba(0,0,0,0.4)', paddingHorizontal: 16, alignItems: 'center', justifyContent: 'center' },
  box: { width: '100%', maxWidth: 560, maxHeight: '100%', backgroundColor: '#fff', borderRadius: 20, overflow: 'hidden' },
  head: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16, paddingVertical: 14, borderBottomWidth: 1, borderBottomColor: gray[100] },
  headIcon: { width: 28, height: 28, borderRadius: 8, backgroundColor: '#eff6ff', alignItems: 'center', justifyContent: 'center' },
  title: { fontSize: 17, fontWeight: '600', color: gray[900] },
  cap: { fontSize: 11, fontWeight: '600', color: gray[400], letterSpacing: 0.5 },
  addons: { borderWidth: 1, borderColor: gray[100], borderRadius: 12, padding: 12, backgroundColor: 'rgba(249,250,251,0.5)', gap: 10 },
  check: { width: 20, height: 20, borderRadius: 4, borderWidth: 1, borderColor: gray[300], backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center' },
  qty: { width: 22, height: 22, borderRadius: 4, borderWidth: 1, borderColor: gray[300], alignItems: 'center', justifyContent: 'center' },
  input: { borderWidth: 1, borderColor: gray[200], borderRadius: 8, paddingHorizontal: 12, paddingVertical: 9, fontSize: 14, color: gray[900], backgroundColor: '#fff' },
  err: { fontSize: 12, color: '#ef4444', marginTop: 4 },
  drop: { position: 'absolute', top: '100%', left: 0, right: 0, zIndex: 20, marginTop: 4, backgroundColor: '#fff', borderWidth: 1, borderColor: gray[200], borderRadius: 12, overflow: 'hidden', elevation: 6, shadowColor: '#000', shadowOpacity: 0.12, shadowRadius: 12, shadowOffset: { width: 0, height: 4 } },
  dropRow: { paddingHorizontal: 14, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: gray[100] },
  chip: { fontSize: 12, color: gray[600], backgroundColor: gray[100], borderWidth: 1, borderColor: gray[200], borderRadius: 999, paddingHorizontal: 10, paddingVertical: 2, overflow: 'hidden' },
  addrCard: { backgroundColor: '#eff6ff', borderWidth: 1, borderColor: '#dbeafe', borderRadius: 12, padding: 12 },
  addrChip: { maxWidth: 240, paddingHorizontal: 12, paddingVertical: 7, borderRadius: 8, borderWidth: 1, borderColor: gray[200], backgroundColor: '#fff' },
  addrChipOn: { backgroundColor: blue, borderColor: blue },
  summary: { borderRadius: 12, backgroundColor: 'rgba(239,246,255,0.6)', borderWidth: 1, borderColor: '#dbeafe', padding: 14, gap: 10 },
  sumRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  sumSmall: { fontSize: 12, color: gray[500] },
  internal: { fontSize: 12, color: '#a16207', backgroundColor: '#fef9c3', paddingHorizontal: 8, paddingVertical: 1, borderRadius: 999, overflow: 'hidden' },
  foot: { flexDirection: 'row', justifyContent: 'flex-end', gap: 8, padding: 12, borderTopWidth: 1, borderTopColor: gray[100] },
  cancel: { paddingHorizontal: 16, paddingVertical: 9, borderRadius: 8, backgroundColor: gray[100] },
  save: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 16, paddingVertical: 9, borderRadius: 8, backgroundColor: blue },
});

// Pin map's lobby row (web: the strip under the coordinates).
const pm = StyleSheet.create({
  lobbyRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12, paddingVertical: 4, borderTopWidth: 1, borderTopColor: gray[100], backgroundColor: '#fff' },
  lobbyLabel: { fontSize: 12, fontWeight: '500', color: gray[500], flexShrink: 0 },
  lobbyInput: { flex: 1, minWidth: 0, fontSize: 14, color: gray[700], paddingVertical: 6 },
});
