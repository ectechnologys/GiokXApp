// The web admin's "New Booking" window (AppointmentsPage.tsx NewBookingModal):
// service and add-ons, date and time plus extra visits, customer search or a
// new customer, phone and email, addresses, order summary, payment (paid, cash,
// redemption, package) and the bill it makes — the same logic, copied over.
/* eslint-disable */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { format } from 'date-fns';
import { Calendar, Check, CheckCircle2, ChevronDown, Coins, Gift, Package, Plus, UserPlus, X } from 'lucide-react-native';
import { useEffect, useRef, useState, type RefObject } from 'react';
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
import { useCreateCashBill, useCreateInvoice } from './web/billing';
import { formatBookingId } from './web/bookingId';
import { accountAddrCoverageItems, BOOKING_COUNTRY_CODES, bookingAutoDetectCC, bookingTimeOptions, cleanEmail, cleanPhone, emailRequirement } from './web/bookingForm';
import { broadcastCustomerChanged } from './web/customerRealtime';
import { useAddons, usePeakPricingRules, useServices, useSettings } from './web/data';
import { notifyBooking } from './web/notify';
import { applyPeak, peakServiceMember, resolvePeak, type PeakRule } from './web/peakPricing';
import { e164FromParts, normalisePhone, splitE164, splitPhone } from './web/phone';
import { serviceSlotMinutes } from './web/serviceDuration';
import { computeSpecialDiscount, readSpecialDiscount, specialDiscountFor, specialDiscountLabel, type CustomerSpecialDiscountOverride } from './web/specialDiscount';
import { computeTax, type TaxMode } from './web/tax';
import type { PaymentStatus } from './web/types';

const uuid = () => 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
  const r = (Math.random() * 16) | 0; return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
});
// Web lib/nameCase.ts: capitalise each word as typed; pasted text is tidied.
const capWords = (s: string) => s.replace(/\b\w/g, c => c.toUpperCase())
const properName = (s: string) => capWords(s.replace(/\s+/g, ' ').trim().toLowerCase())
const stripSpaces = (v: string) => v.replace(/[\s​-‍﻿]+/g, '')

export function NewBooking({ tenantId, initialDate, initialTime, prefill, onClose }: {
  tenantId: string
  initialDate?: string
  initialTime?: string
  prefill?: { phone?: string; name?: string }
  onClose: () => void
}) {
  const insets = useSafeAreaInsets()
  const isMobile = useIsMobile()
  // Web: clicking outside an add-on dropdown closes it — here opening one closes the other.
  const [openPicker, setOpenPicker] = useState<string | null>(null)
  // web: an add-on dropdown closes on a press anywhere outside it. The open
  // picker's box is measured at touch time; a touch outside it closes it and
  // still reaches whatever was tapped (as the web's mousedown listener does).
  const openPickerBox = useRef<any>(null)
  const closePickerIfOutside = (x: number, y: number) => {
    const box = openPickerBox.current
    if (!openPicker || !box) return
    box.measureInWindow((bx: number, by: number, bw: number, bh: number) => {
      if (x < bx || x > bx + bw || y < by || y > by + bh) setOpenPicker(null)
    })
  }
  const kb = useKeyboardHeight()
  const qc = useQueryClient()
  const createInvoice = useCreateInvoice()
  const createCashBill = useCreateCashBill()
  const { data: services = [] } = useServices(tenantId)
  const { data: allAddons = [] } = useAddons(tenantId)
  const { data: newBookingSettings } = useSettings(tenantId)
  const cur = newBookingSettings?.currency ?? 'RM'

  const [form, setForm] = useState({
    service_id: '', customer_name: '', customer_email: '', customer_phone: '',
    phone_country_code: '+60',
    booking_date: initialDate ?? format(new Date(), 'yyyy-MM-dd'),
    start_time: initialTime ?? '', unit_number: '', address: '', postcode: '', city: '',
    notes: '', lobby_note: '', admin_note: '',
  })
  const [selectedAddons, setSelectedAddons] = useState<Record<string, number>>({})
  const [paymentStatus, setPaymentStatus] = useState<PaymentStatus>('unpaid')
  // Extra visits beyond the main Date/Time — same service, customer and address;
  // each visit has its OWN date/time AND its own add-on set (seeded from the main
  // ADD-ONS selection when the row is added, then independently toggleable).
  // Max 10 visits total (1 main + 9 extra), matching the customer flow's cap.
  const [extraVisits, setExtraVisits] = useState<Array<{ date: string; time: string; addons: Record<string, number> }>>([])
  const MAX_VISITS = 10
  const [customerPackages, setCustomerPackages] = useState<any[]>([])
  const [selectedPackageId, setSelectedPackageId] = useState('')
  const [custStatus, setCustStatus] = useState<'idle' | 'found' | 'new'>('idle')
  const [foundCustomerId, setFoundCustomerId] = useState<string>()
  // The customer's saved default card: an unpaid booking for them is charged to
  // it automatically after the job (DB trigger appointments_flag_saved_card).
  const { data: savedCard } = useQuery({
    queryKey: ['customer-default-card', tenantId, foundCustomerId],
    queryFn: async () => {
      const { data } = await supabase.from('customer_cards').select('brand, last4')
        .eq('tenant_id', tenantId).eq('customer_id', foundCustomerId!).eq('status', 'active').eq('is_default', true).maybeSingle()
      return (data ?? null) as { brand: string | null; last4: string | null } | null
    },
    enabled: !!foundCustomerId,
    staleTime: 60_000,
  })
  const [foundCustomerCoins, setFoundCustomerCoins] = useState<number>(0)
  const [foundCustomerMembership, setFoundCustomerMembership] = useState<{ is_member?: boolean; c_coins_start?: string; c_coins_expires?: string }>({})
  // Special Discount mark on the matched customer (Settings → Bookings sets the
  // amount; the customer record decides who gets it). It REPLACES member pricing.
  const [foundCustomerSpecialDiscount, setFoundCustomerSpecialDiscount] = useState(false)
  const [foundCustomerSdOverride, setFoundCustomerSdOverride] = useState<CustomerSpecialDiscountOverride | null>(null)
  const [redeemPoints, setRedeemPoints] = useState<number>(0)
  const [foundCustomerPrefs, setFoundCustomerPrefs] = useState<{ preferred_staff?: string; alternative_cleaner?: string; free_provide?: string }>({})
  const [coords, setCoords] = useState<{ lat: number; lng: number } | null>(null)
  const [saving, setSaving] = useState(false)
  const [errors, setErrors] = useState<Record<string, string>>({})
  // Settings → General → Customer Email. Applies only when the phone matched no
  // existing customer, i.e. this booking creates the account. With 'warn', the
  // first Create press with no valid email sets emailWarned and stops; the
  // second press goes through. Editing the email clears it.
  const emailReq = emailRequirement(newBookingSettings?.customer_email_requirement)
  const [emailWarned, setEmailWarned] = useState(false)
  // Customer search dropdown
  const [custResults, setCustResults] = useState<any[]>([])
  const [showCustDrop, setShowCustDrop] = useState(false)
  const [custAddresses, setCustAddresses] = useState<any[]>([])
  const [selectedAddrIdx, setSelectedAddrIdx] = useState(0)
  const custSearchDebounce = useRef<any>(undefined)
  // Set true when applyAddress() writes an authoritative saved-customer pin (its
  // own lat/lng, possibly a manual drag). Suppresses ONE unit+address geocode
  // pass so a text-only guess doesn't overwrite that saved pin — same intent as
  // the customer profile editor's initial-address snapshot guard.
  const skipUnitGeocodeRef = useRef(false)

  const set = (k: string, v: string) => setForm(f => ({ ...f, [k]: v }))
  const setName  = (v: string) => set('customer_name',  v)
  const setEmail = (v: string) => { set('customer_email', v.toLowerCase()); setEmailWarned(false) }


  const searchCustomers = (q: string) => {
    clearTimeout(custSearchDebounce.current)
    if (!q.trim()) { setCustResults([]); setShowCustDrop(false); return }
    custSearchDebounce.current = setTimeout(async () => {
      const { data } = await supabase
        .from('customers')
        .select('id,name,phone,phone_country_code,email,unit_number,address,postcode,city,lat,lng,lobby_note,addresses,c_coins,is_member,c_coins_start,c_coins_expires,preferred_staff,alternative_cleaner,free_provide,has_special_discount,special_discount_value,special_discount_type,special_discount_applies_to')
        .eq('tenant_id', tenantId)
        .or(`name.ilike.%${q}%,phone.ilike.%${q}%`)
        .limit(8)
      setCustResults(data ?? [])
      setShowCustDrop(true) // always show — even 0 results shows "Create new customer account"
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
    // Pan/init the map to the customer's saved pin. Mark it authoritative so the
    // unit+address geocode effect doesn't overwrite it with a text guess.
    if (addr.lat && addr.lng) { skipUnitGeocodeRef.current = true; setCoords({ lat: addr.lat as number, lng: addr.lng as number }) }
  }

  // ── More than one address ────────────────────────────────────────────────
  // The customer's saved addresses (up to 3) plus any added here with
  // "+ Add address" (`_new`). The form fields always hold the SELECTED one,
  // which is where this booking goes. Create Booking writes the list back to
  // the customer's account — new addresses AND edits to saved ones (Edward:
  // edits here update the account) — but only when it differs from what was
  // loaded (addrSnapRef), so an untouched address never rewrites the row.
  const MAX_ADDRESSES = 3
  const addrSnapRef = useRef('[]')
  const addrKey = (list: any[]) => JSON.stringify(list
    .filter(a => !isBlankAddr(a))
    .map(a => [a.unit_number, a.address, a.postcode, a.city, a.lobby_note].map(v => String(v ?? '').trim())
      .concat([a.lat, a.lng].map(v => v == null || v === '' ? '' : Number(v).toFixed(6)))))
  const addrFromForm = () => ({
    unit_number: form.unit_number.trim(), address: form.address.trim(),
    postcode: form.postcode.trim(), city: form.city.trim(),
    lat: coords?.lat ?? null, lng: coords?.lng ?? null, lobby_note: form.lobby_note.trim(),
  })
  const isBlankAddr = (a: any) => !String(a?.unit_number ?? '').trim() && !String(a?.address ?? '').trim()
  /** The list with the SELECTED address refreshed from the form (saved or
   *  new). With no list yet, what is typed is the one (new) address. */
  const addrListNow = (): any[] => {
    if (!custAddresses.length) return isBlankAddr(addrFromForm()) ? [] : [{ id: uuid(), ...addrFromForm(), _new: true }]
    return custAddresses.map((a, i) => i === selectedAddrIdx ? { ...a, ...addrFromForm() } : a)
  }
  const showAddr = (a: any) => {
    applyAddress({ ...a, lobby_note: a.lobby_note ?? '' })
    if (!(a.lat && a.lng)) setCoords(null)
  }
  const selectAddr = (idx: number) => {
    const list = addrListNow()
    setCustAddresses(list)
    setSelectedAddrIdx(idx)
    if (list[idx]) showAddr(list[idx])
  }
  const addAddr = () => {
    const list = addrListNow()
    if (list.length >= MAX_ADDRESSES) return
    const next = [...list, { id: uuid(), unit_number: '', address: '', postcode: '', city: '', lat: null, lng: null, lobby_note: '', _new: true }]
    setCustAddresses(next)
    setSelectedAddrIdx(next.length - 1)
    showAddr(next[next.length - 1])
  }
  const removeAddr = (idx: number) => {
    const list = addrListNow().filter((_, i) => i !== idx)
    setCustAddresses(list)
    const sel = idx === selectedAddrIdx ? 0 : selectedAddrIdx > idx ? selectedAddrIdx - 1 : selectedAddrIdx
    setSelectedAddrIdx(sel)
    if (idx === selectedAddrIdx) showAddr(list[sel] ?? { unit_number: '', address: '', postcode: '', city: '', lobby_note: '' })
  }
  /** What goes into customers.addresses: blank new entries dropped, the
   *  dialog's own marker stripped, every entry with an id. */
  const addrListToSave = () => addrListNow()
    .filter(a => !(a._new && isBlankAddr(a)))
    .map(({ _new, ...a }: any) => ({
      id: a.id || uuid(),
      unit_number: a.unit_number ?? '', address: a.address ?? '', postcode: a.postcode ?? '', city: a.city ?? '',
      lat: a.lat ?? null, lng: a.lng ?? null, lobby_note: a.lobby_note ?? '',
    }))

  const pickCustomer = (c: any) => {
    setFoundCustomerId(c.id)
    setCustStatus('found')
    setFoundCustomerCoins(c.c_coins ?? 0)
    setFoundCustomerMembership({ is_member: c.is_member, c_coins_start: c.c_coins_start, c_coins_expires: c.c_coins_expires })
    setFoundCustomerSpecialDiscount(c.has_special_discount === true)
    setFoundCustomerSdOverride(c as any)
    setFoundCustomerPrefs({ preferred_staff: c.preferred_staff, alternative_cleaner: c.alternative_cleaner, free_provide: c.free_provide })
    // The account's OWN country code goes in the code box — it was left on
    // the form's default +60, so "+1 7813309307" in the list became
    // "+60 7813309307" once picked (and on the invoice). 2026-11-26.
    const sp = splitPhone(c.phone, c.phone_country_code ?? '+60')
    setForm(f => ({
      ...f,
      customer_name:  c.name  ?? '',
      phone_country_code: sp.dialCode,
      customer_phone: sp.national,
      customer_email: c.email ?? '',
    }))

    // Build address list — prefer JSONB array, fall back to flat fields
    const addrs: any[] = Array.isArray(c.addresses) && c.addresses.length > 0
      ? c.addresses
      : (c.address || c.unit_number || c.postcode || c.city)
        ? [{ unit_number: c.unit_number, address: c.address, postcode: c.postcode, city: c.city, lat: c.lat, lng: c.lng, lobby_note: c.lobby_note }]
        : []

    setCustAddresses(addrs)
    addrSnapRef.current = addrKey(addrs)
    setSelectedAddrIdx(0)
    if (addrs.length > 0) applyAddress(addrs[0])

    setShowCustDrop(false)
    setCustResults([])

    // Fetch customer packages
    supabase.from('customer_packages')
      .select('*, service:services(name)')
      .eq('customer_id', c.id).eq('tenant_id', tenantId)
      .then(({ data }) => {
        const pkgs = (data ?? []).filter((p: any) => p.used_sessions < p.total_sessions)
          .map((p: any) => ({ ...p, service_name: p.service_name ?? p.service?.name ?? 'Package' }))
        setCustomerPackages(pkgs)
      })
  }

  // Quick Book from a chat: find the account by its number and pick it, the
  // same as choosing it from the name search. The full number is tried first,
  // then the last 8 digits (rows typed by hand), oldest row first — the rule
  // the phone box uses. No account → the number and name go in as a new one.
  const prefillDone = useRef(false)
  useEffect(() => {
    if (prefillDone.current || !prefill) return
    prefillDone.current = true
    const digits = String(prefill.phone ?? '').replace(/\D/g, '')
    const name = String(prefill.name ?? '').trim()
    const asNew = () => {
      if (digits) bookingAutoDetectCC(digits.startsWith('0') ? digits : `+${digits}`, set)
      if (name) set('customer_name', name)
      if (digits) setCustStatus('new')
    }
    if (digits.length < 8) { asNew(); return }
    const last8 = digits.slice(-8)
    void (async () => {
      const { data } = await supabase
        .from('customers')
        .select('id,name,phone,phone_country_code,phone_e164,email,unit_number,address,postcode,city,lat,lng,lobby_note,addresses,c_coins,is_member,c_coins_start,c_coins_expires,preferred_staff,alternative_cleaner,free_provide,has_special_discount,special_discount_value,special_discount_type,special_discount_applies_to,created_at')
        .eq('tenant_id', tenantId)
        .or(`phone_e164.eq.+${digits},phone_e164.like.*${last8},phone.ilike.*${last8}*`)
        .order('created_at', { ascending: true }).limit(5)
      const rows = data ?? []
      const c = rows.find((r: any) => String(r.phone_e164 ?? '').replace(/\D/g, '') === digits) ?? rows[0]
      if (!c) { asNew(); return }
      pickCustomer(c)
      if ((c as any).phone_country_code) set('phone_country_code', (c as any).phone_country_code)
    })()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])




  // Re-geocode a precise pin from unit + street + postcode + city whenever any
  // of them changes (web: same effect). Debounced 700ms; a saved-customer pin
  // just applied skips one pass so a text guess doesn't overwrite it.
  useEffect(() => {
    if (!HAS_MAP) return
    if (skipUnitGeocodeRef.current) { skipUnitGeocodeRef.current = false; return }
    const unit = form.unit_number.trim()
    const addr = form.address.trim()
    if (!unit || !addr) return
    let live = true
    const h = setTimeout(async () => {
      const query = [unit, addr, form.postcode.trim(), form.city.trim(), 'Malaysia'].filter(Boolean).join(', ')
      const loc = await geocodeCached(query).catch(() => null)
      if (live && loc) setCoords(loc)
    }, 700)
    return () => { live = false; clearTimeout(h) }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form.unit_number, form.address, form.postcode, form.city])

  // Add-ons for selected service — admin sees all (no visibility filter)
  const serviceAddons = allAddons.filter(a =>
    form.service_id && a.addon_service_assignments?.some(s => s.service_id === form.service_id)
  )

  // Order summary — resolved slot price (member price if booking date is within membership period)
  const selectedSvc   = services.find(s => s.id === form.service_id)
  const sdCfgForm = specialDiscountFor(readSpecialDiscount(newBookingSettings as any), foundCustomerSdOverride)
  const hasSDForm = sdCfgForm.enabled && sdCfgForm.value > 0 && foundCustomerSpecialDiscount
  // The Special Discount does NOT change pricing — a marked customer keeps
  // member rates and free member-special add-ons; the discount comes off the
  // total below.
  const isMemberForForm = isMemberOnDate(foundCustomerMembership, form.booking_date)
  const { data: peakRules = [] } = usePeakPricingRules(tenantId)
  // Peak surcharge: normal (member-aware) slot price + any matching special-day
  // rule for the visit's DATE. Used for display AND the stored invoice line so
  // the admin sees and bills the same number. Members-exempt rules are skipped
  // for members inside resolvePeak.
  // `member` flips to non-member when a 'standard'-mode rule covers the date, so
  // both the base slot price AND the surcharge are priced as a non-member.
  const pricedSlot = (time: string, member: boolean, date: string) => {
    const em = peakServiceMember(date, form.service_id, member, peakRules as PeakRule[])
    // Base uses `em` (list price when 'standard' drops the discount); the surcharge
    // uses the ORIGINAL member so 'standard'/'exempt' members get no surcharge.
    return applyPeak(resolveSlotPrice(selectedSvc, time, em), date, form.service_id, member, peakRules as PeakRule[])
  }
  const slotPrice     = pricedSlot(form.start_time, isMemberForForm, form.booking_date)
  // Peak rule applied to the MAIN visit (drives the summary surcharge line).
  const emMain = peakServiceMember(form.booking_date, form.service_id, isMemberForForm, peakRules as PeakRule[])
  const peakMatch = resolvePeak(resolveSlotPrice(selectedSvc, form.start_time, emMain), form.booking_date, form.service_id, isMemberForForm, peakRules as PeakRule[])
  // Member-special add-on pricing, mode-aware — same rule as the customer flow and
  // the detail modal. A member on the booking date pays member_price for a "Member
  // special" add-on: 'all' = every special, 'single' = only the first-picked one.
  // Applied to the DISPLAY, total, summary and invoice so a member sees AND is
  // charged the special price instead of the standard one.
  const memberAddonMode = (newBookingSettings?.member_special_addon_mode ?? 'all') as 'single' | 'all'
  const selAddonMeta = (id: string) => serviceAddons.find(x => x.id === id) ?? allAddons.find(x => x.id === id)
  const selectedAddonEff = priceMemberAddonSet(
    Object.keys(selectedAddons).map(id => {
      const a = selAddonMeta(id)
      return { id, price: Number(a?.price ?? 0), is_member_special: a?.is_member_special === true, member_price: Number(a?.member_price ?? 0) }
    }),
    isMemberForForm, memberAddonMode,
  )
  // In 'single' mode the one member slot is spent once ANY member special is picked.
  const memberSlotUsed = isMemberForForm && memberAddonMode === 'single' &&
    Object.keys(selectedAddons).some(id => selAddonMeta(id)?.is_member_special)
  // Effective per-row price: a selected add-on keeps its locked-in price; an
  // unselected member special previews at member_price when the slot is free.
  const addonRowPrice = (a: { id: string; price?: number; is_member_special?: boolean; member_price?: number }) => {
    if (a.id in selectedAddons) return selectedAddonEff.get(a.id) ?? Number(a.price ?? 0)
    if (isMemberForForm && a.is_member_special && (memberAddonMode === 'all' || !memberSlotUsed)) return Number(a.member_price ?? 0)
    return Number(a.price ?? 0)
  }
  const addonTotal    = serviceAddons
    .filter(a => a.id in selectedAddons)
    .reduce((sum, a) => sum + (selectedAddonEff.get(a.id) ?? Number(a.price ?? 0)) * (selectedAddons[a.id] ?? 1), 0)
  // Every visit in the checkout: the main Date/Time (with the main ADD-ONS
  // selection) first, then the extras (each with its OWN add-on set). Each visit
  // is priced on ITS OWN date (member windows can start/expire mid-series),
  // exactly like the customer multi-booking flow prices per visit.
  const allVisits = [{ date: form.booking_date, time: form.start_time, addons: selectedAddons }, ...extraVisits]
  const visitTotal = (date: string, time: string, addons: Record<string, number>) => {
    const member = isMemberOnDate(foundCustomerMembership, date)
    const svcP = pricedSlot(time, member, date)
    const eff = priceMemberAddonSet(
      Object.keys(addons).map(aid => {
        const a = selAddonMeta(aid)
        return { id: aid, price: Number(a?.price ?? 0), is_member_special: a?.is_member_special === true, member_price: Number(a?.member_price ?? 0) }
      }),
      member, memberAddonMode,
    )
    const addonSum = Object.keys(addons)
      .reduce((s, aid) => s + (eff.get(aid) ?? Number(selAddonMeta(aid)?.price ?? 0)) * (addons[aid] ?? 1), 0)
    const sd = computeSpecialDiscount(sdCfgForm, hasSDForm, { servicePrice: svcP, addonsTotal: addonSum })
    return Math.max(0, Math.round((svcP + addonSum - sd) * 100) / 100)
  }
  /** The discount for one visit — stamped on its appointment so the booking
   *  records exactly what was quoted here. */
  const visitSpecialDiscount = (date: string, time: string, addons: Record<string, number>): number => {
    if (!hasSDForm) return 0
    const member = isMemberOnDate(foundCustomerMembership, date)
    const svcP = pricedSlot(time, member, date)
    const eff = priceMemberAddonSet(
      Object.keys(addons).map(aid => {
        const a = selAddonMeta(aid)
        return { id: aid, price: Number(a?.price ?? 0), is_member_special: a?.is_member_special === true, member_price: Number(a?.member_price ?? 0) }
      }),
      member, memberAddonMode,
    )
    const addonSum = Object.keys(addons)
      .reduce((s2, aid) => s2 + (eff.get(aid) ?? Number(selAddonMeta(aid)?.price ?? 0)) * (addons[aid] ?? 1), 0)
    return computeSpecialDiscount(sdCfgForm, true, { servicePrice: svcP, addonsTotal: addonSum })
  }
  // The discount across the whole order, for its own line on the summary — the
  // same numbers the totals below subtract, so the line and the total agree.
  const orderSpecialDiscount = !hasSDForm ? 0 : extraVisits.length === 0
    ? computeSpecialDiscount(sdCfgForm, true, { servicePrice: slotPrice, addonsTotal: addonTotal })
    : Math.round(allVisits.reduce((s, v) => s + (v.date && v.time ? visitSpecialDiscount(v.date, v.time, v.addons) : 0), 0) * 100) / 100
  const orderTotal    = extraVisits.length === 0
    ? Math.max(0, Math.round((slotPrice + addonTotal
        - computeSpecialDiscount(sdCfgForm, hasSDForm, { servicePrice: slotPrice, addonsTotal: addonTotal })) * 100) / 100)
    : Math.round(allVisits.reduce((s, v) => s + (v.date && v.time ? visitTotal(v.date, v.time, v.addons) : 0), 0) * 100) / 100
  // Tax on the order (matches the invoice this booking generates + the customer charge).
  const nbTaxRate = newBookingSettings?.tax_rate ?? 0
  const nbTaxMode = ((newBookingSettings as any)?.tax_mode ?? 'exclusive') as TaxMode
  const nbTaxName = ((newBookingSettings as any)?.tax_name as string) || 'Tax'
  const nbTaxRoundUp = (newBookingSettings as any)?.tax_round_up === true
  const { tax: nbTaxAmt, total: nbTaxedTotal, rounding: nbRoundAdj } = computeTax(orderTotal, nbTaxRate, nbTaxMode, nbTaxRoundUp)
  // Per-visit dropdown row price — the same member-special display rule as the
  // main ADD-ONS field (addonRowPrice), but gated on the VISIT's own date and
  // its own selection (mode 'single' spends the slot per visit independently).
  const visitAddonRowPrice = (visitDate: string, visitAddons: Record<string, number>, id: string) => {
    const member = isMemberOnDate(foundCustomerMembership, visitDate)
    const meta = selAddonMeta(id)
    const std = Number(meta?.price ?? 0)
    const special = meta?.is_member_special === true
    const memberPrice = Number(meta?.member_price ?? 0)
    if (id in visitAddons) {
      const eff = priceMemberAddonSet(
        Object.keys(visitAddons).map(aid => {
          const m = selAddonMeta(aid)
          return { id: aid, price: Number(m?.price ?? 0), is_member_special: m?.is_member_special === true, member_price: Number(m?.member_price ?? 0) }
        }),
        member, memberAddonMode,
      )
      return { eff: eff.get(id) ?? std, std }
    }
    const slotUsed = member && memberAddonMode === 'single' &&
      Object.keys(visitAddons).some(aid => selAddonMeta(aid)?.is_member_special)
    return { eff: member && special && (memberAddonMode === 'all' || !slotUsed) ? memberPrice : std, std }
  }
  const showSummary   = !!form.service_id && !!form.booking_date && !!form.start_time
  // Multi-visit checkouts settle as one combined bill — redemption and package
  // flows are per-booking constructs, so they're limited to single-visit here.
  const isMultiVisit  = extraVisits.length > 0

  // Phone blur → customer lookup
  const handlePhoneBlur = async () => {
    const phone = form.customer_phone.trim()
    if (!phone) { setCustStatus('idle'); return }
    const digits = phone.replace(/\D/g, '').slice(-8)
    const { data } = await supabase
      .from('customers').select('id,name,email,unit_number,address,postcode,city,lat,lng,lobby_note,addresses,c_coins,is_member,c_coins_start,c_coins_expires,preferred_staff,alternative_cleaner,free_provide,has_special_discount,special_discount_value,special_discount_type,special_discount_applies_to')
      .eq('tenant_id', tenantId)
      // Match the canonical column first, then the as-typed phone (admin-made
      // rows). Oldest row wins so a stray duplicate can't shadow the original.
      .or(`phone_e164.like.*${digits},phone.ilike.*${digits}*`)
      .order('created_at', { ascending: true }).limit(1).maybeSingle()
    if (data) {
      setFoundCustomerId(data.id)
      setCustStatus('found')
      setFoundCustomerCoins(data.c_coins ?? 0)
      setFoundCustomerMembership({ is_member: data.is_member, c_coins_start: data.c_coins_start, c_coins_expires: data.c_coins_expires })
      setFoundCustomerSpecialDiscount((data as any).has_special_discount === true)
      setFoundCustomerSdOverride(data as any)
      setFoundCustomerPrefs({ preferred_staff: data.preferred_staff, alternative_cleaner: data.alternative_cleaner, free_provide: data.free_provide })
      if (data.name) set('customer_name', data.name)
      if (data.email) set('customer_email', data.email)
      const addrs: any[] = Array.isArray(data.addresses) && data.addresses.length > 0
        ? data.addresses
        : (data.address || data.unit_number || data.postcode || data.city)
          ? [{ unit_number: data.unit_number, address: data.address, postcode: data.postcode, city: data.city, lat: data.lat, lng: data.lng, lobby_note: data.lobby_note }]
          : []
      // Same customer as already picked (the phone box was just tabbed
      // through): keep the address list as it is, including any address
      // added in this dialog, rather than resetting it to the saved ones.
      if (!(data.id === foundCustomerId && custAddresses.length > 0)) {
        setCustAddresses(addrs)
        addrSnapRef.current = addrKey(addrs)
        setSelectedAddrIdx(0)
        if (addrs.length > 0) applyAddress(addrs[0])
      }
      // Fetch packages
      supabase.from('customer_packages')
        .select('*, service:services(name)')
        .eq('customer_id', data.id).eq('tenant_id', tenantId)
        .then(({ data: pkgs }) => {
          setCustomerPackages((pkgs ?? []).filter((p: any) => p.used_sessions < p.total_sessions)
            .map((p: any) => ({ ...p, service_name: p.service_name ?? p.service?.name ?? 'Package' })))
        })
    } else {
      setFoundCustomerId(undefined)
      setCustStatus('new')
      setCustomerPackages([])
    }
  }

  const validate = () => {
    const e: Record<string, string> = {}
    if (!form.service_id)            e.service_id    = 'Select a service'
    if (!form.customer_name.trim())  e.customer_name  = 'Required'
    if (!form.customer_phone.trim()) e.customer_phone = 'Required'
    if (!form.booking_date)          e.booking_date   = 'Required'
    if (!form.start_time)            e.start_time     = 'Required'
    if (!form.unit_number.trim())    e.unit_number    = 'Unit / House No. is required'
    if (emailReq === 'required' && !foundCustomerId && !cleanEmail(form.customer_email)) {
      e.customer_email = form.customer_email.trim() ? 'Enter a valid email' : 'Email is required for a new customer'
    }
    extraVisits.forEach((v, i) => {
      if (!v.date || !v.time) e[`visit_${i}`] = 'Date and time are required'
    })
    setErrors(e)
    return Object.keys(e).length === 0
  }

  const handleCreate = async () => {
    if (!validate()) return
    if (emailReq === 'warn' && !foundCustomerId && !cleanEmail(form.customer_email) && !emailWarned) {
      setEmailWarned(true)
      return
    }
    // Out-of-area address: the warning under the map, then this pop-up — the
    // team may still go ahead.
    {
      const toAccount = addrListToSave()
      const savesList = toAccount.length > 0 && addrKey(toAccount) !== addrSnapRef.current
      const ok = await confirmCoverage(qc, tenantId, [
        { label: "This booking's address", coords, serviceIds: [form.service_id] },
        ...(savesList ? accountAddrCoverageItems(toAccount, addrSnapRef.current) : []),
      ], { action: 'Create booking', serviceName: id => services.find(s => s.id === id)?.name ?? '' })
      if (!ok) return
    }
    setSaving(true)
    try {
      const svc = services.find(s => s.id === form.service_id)!

      // Create permanent customer profile when "Create new customer account" was chosen
      let custId = foundCustomerId
      if (custStatus === 'new') {
        // Store the phone in the same three-column shape the customer sign-up
        // writes (national digits + dial code + E.164) so the sign-in lookup
        // finds this row instead of creating a second account.
        // The number is the country picker + the digits typed beside it —
        // "+1" + "7813309307", never the tenant's default code in front of
        // a foreign number (that stored "+607813309307" and WhatsApp bounced).
        const typed = form.customer_phone.trim()
        const e164  = typed.startsWith('+')
          ? normalisePhone(typed, { country: newBookingSettings?.customer_phone_country })
          : form.phone_country_code
            ? e164FromParts(form.phone_country_code, typed)
            : normalisePhone(typed, { country: newBookingSettings?.customer_phone_country })
        const parts = e164 ? splitE164(e164) : null
        // Every address typed in the dialog; the first is the account's main
        // one (the flat columns), the same shape the Customers page saves.
        const addrList = addrListToSave()
        const primary = addrList[0] ?? addrFromForm()
        const { data: nc, error: custErr } = await supabase.from('customers').insert({
          tenant_id:   tenantId,
          name:        form.customer_name.trim(),
          email:       cleanEmail(form.customer_email),
          phone:       parts?.national ?? (form.customer_phone.trim() || null),
          phone_country_code: parts?.dialCode ?? null,
          phone_e164:  e164,
          unit_number: primary.unit_number || null,
          address:     primary.address || null,
          postcode:    primary.postcode || null,
          city:        primary.city || null,
          lat:         primary.lat ?? null,
          lng:         primary.lng ?? null,
          lobby_note:  primary.lobby_note || null,
          ...(addrList.length ? { addresses: addrList } : {}),
          status:      'active',
          c_coins:     0,
        }).select('id').single()
        if (custErr && custErr.code === '23505' && e164) {
          // Unique (tenant, phone_e164) hit: the account already exists — use it.
          const { data: dup } = await supabase.from('customers').select('id')
            .eq('tenant_id', tenantId).eq('phone_e164', e164).limit(1).maybeSingle()
          custId = dup?.id
        } else if (custErr) console.warn('Customer profile save failed:', custErr.message)
        else custId = nc?.id
      } else if (foundCustomerId && addrListToSave().length && addrKey(addrListToSave()) !== addrSnapRef.current) {
        // An existing customer's addresses changed here (added, or a saved one
        // edited): write the list to their account, the first as the main
        // address (the flat columns), as the Customers page does.
        const addrList = addrListToSave()
        const primary = addrList[0]
        const { error: addrErr } = await supabase.from('customers').update({
          addresses: addrList,
          unit_number: primary.unit_number || null, address: primary.address || null,
          postcode: primary.postcode || null, city: primary.city || null,
          lat: primary.lat ?? null, lng: primary.lng ?? null, lobby_note: primary.lobby_note || null,
        }).eq('id', foundCustomerId).eq('tenant_id', tenantId)
        if (addrErr) void tell(`The booking will still be created, but the new address could not be saved to the customer's account: ${addrErr.message}`)
      }

      // One appointment per visit — the main Date/Time plus every extra visit
      // row, sharing service/add-ons/customer/address. Sequential so a failure
      // surfaces before later visits are created.
      const created: Array<{ id: string; date: string; time: string; addons: Record<string, number> }> = []
      for (const v of allVisits) {
        const vSpecialDiscount = visitSpecialDiscount(v.date, v.time, v.addons)
        const durationMins = serviceSlotMinutes(svc, v.time) || 60
        const { data: row, error: apptErr } = await supabase.from('appointments').insert({
          tenant_id:        tenantId,
          service_id:       form.service_id,
          // Link the booking to the customer account found/created above.
          // Without it the booking matched the account only by phone, and
          // anything keyed on customer_id — loyalty points on a repaired
          // invoice, the per-customer realtime ping — had nobody to act on.
          customer_id:      custId ?? null,
          guest_name:       form.customer_name.trim(),
          // NOT NULL column: no email is stored as '', the same as the
          // customer booking flow. null here failed every booking made
          // without an email.
          guest_email:      cleanEmail(form.customer_email) ?? '',
          // With the country picker's code ("+1 7813309307"), as Edit
          // Booking saves it. Bare digits were read back as +60 everywhere.
          guest_phone:      form.customer_phone.trim()
            ? (form.customer_phone.trim().startsWith('+') ? form.customer_phone.trim() : `${form.phone_country_code} ${form.customer_phone.trim()}`)
            : null,
          appointment_date: v.date,
          appointment_time: v.time + ':00',
          duration_minutes: durationMins,
          start_hour:       Number(v.time.split(':')[0]),
          duration_hrs:     Math.round(durationMins / 60),
          house_unit:       form.unit_number.trim(),
          address:          form.address.trim() || null,
          postcode:         form.postcode.trim() || null,
          city:             form.city.trim() || null,
          address_lat:      coords?.lat ?? null,
          address_lng:      coords?.lng ?? null,
          // Each visit carries ITS OWN add-on set (visit 1 = the main ADD-ONS
          // section; extras = their per-row chips).
          selected_addon_ids: Object.keys(v.addons),
          notes:            form.notes.trim() || null,
          lobby_note:       form.lobby_note.trim() || null,
          admin_notes:      form.admin_note.trim() || null,
          status:           'confirmed',
          payment_status:   paymentStatus,
          // Special Discount frozen per visit, exactly as quoted above. The
          // member flag is untouched: the discount is a deduction, not a
          // pricing mode.
          ...(vSpecialDiscount > 0 ? { special_discount_amount: vSpecialDiscount } : {}),
        }).select('id').single()
        if (apptErr) throw apptErr
        created.push({ id: row!.id as string, date: v.date, time: v.time, addons: v.addons })
      }
      const appt = created[0]

      // Deduct points if payment is redemption
      if (paymentStatus === 'redemption' && redeemPoints > 0 && foundCustomerId && appt) {
        const newBalance = Math.max(0, Math.round((foundCustomerCoins - redeemPoints) * 100) / 100)
        await supabase.from('customers').update({ c_coins: newBalance }).eq('id', foundCustomerId)
        await supabase.from('c_coins_transactions').insert({
          tenant_id: tenantId, customer_id: foundCustomerId,
          amount: -redeemPoints, type: 'deducted',
          description: `Points redeemed for booking (${format(new Date(form.booking_date + 'T00:00:00'), 'MMM d, yyyy')}) [${appt.id}]`,
        })
      }

      // Tick package session if payment is package
      if (paymentStatus === 'package' && selectedPackageId) {
        const { data: pkg } = await supabase.from('customer_packages')
          .select('used_sessions').eq('id', selectedPackageId).single()
        if (pkg) {
          await supabase.from('customer_package_usages').insert({
            package_id: selectedPackageId, tenant_id: tenantId,
            used_date: form.booking_date, is_manual: false,
          })
          await supabase.from('customer_packages')
            .update({ used_sessions: (pkg.used_sessions ?? 0) + 1 })
            .eq('id', selectedPackageId)
          qc.invalidateQueries({ queryKey: ['customer-packages'] })
        }
      }

      // Auto-generate billing for paid/cash/full-redemption bookings
      // (partial redemption waits until balance is marked paid/cash)
      const shouldGenerateBilling =
        paymentStatus === 'paid' || paymentStatus === 'cash' ||
        (paymentStatus === 'redemption' && redeemPoints > 0 && redeemPoints >= orderTotal)

      if (shouldGenerateBilling && appt) {
        // One block of lines per visit: `Service · date · BK-…` + that visit's
        // add-ons, each priced on ITS OWN date's member gate. Multi-visit lines
        // carry appointment_id (+ is_addon) so per-slot refund and billed-total
        // math attribute each slot's share of the combined bill — the same shape
        // the server's createCombinedInvoice writes.
        const svcItems = created.flatMap(c => {
          const member = isMemberOnDate(foundCustomerMembership, c.date)
          const visitSvcPrice = pricedSlot(c.time, member, c.date)
          const eff = priceMemberAddonSet(
            Object.keys(c.addons).map(aid => {
              const a = selAddonMeta(aid)
              return { id: aid, price: Number(a?.price ?? 0), is_member_special: a?.is_member_special === true, member_price: Number(a?.member_price ?? 0) }
            }),
            member, memberAddonMode,
          )
          const tag = isMultiVisit ? { appointment_id: c.id } : {}
          return [
            { description: [svc.name ?? 'Service', String(c.date ?? '').slice(0, 10), formatBookingId(c.id)].filter(Boolean).join(' · '), quantity: 1, unit_price: visitSvcPrice, amount: visitSvcPrice, ...tag },
            ...serviceAddons.filter(a => a.id in c.addons).map(a => ({
              description: a.name, quantity: c.addons[a.id] ?? 1,
              unit_price: eff.get(a.id) ?? a.price, amount: (eff.get(a.id) ?? a.price) * (c.addons[a.id] ?? 1),
              ...(isMultiVisit ? { appointment_id: c.id, is_addon: true } : {}),
            })),
          ]
        })

        // Total across every visit created here — orderTotal is already net of it.
        const sdForBill = Math.round(created.reduce((sum, c) =>
          sum + visitSpecialDiscount(c.date, c.time, c.addons), 0) * 100) / 100
        const isRedeem = paymentStatus === 'redemption'
        const billingItems = isRedeem
          ? [...svcItems, { description: 'Points Redeemed', quantity: 1, unit_price: -redeemPoints, amount: -redeemPoints }]
          : svcItems
        const billingTotal = isRedeem ? 0 : orderTotal
        const taxRate = newBookingSettings?.tax_rate ?? 0
        const { tax: taxAmt, total: totalWithTax } = computeTax(billingTotal, taxRate, nbTaxMode, nbTaxRoundUp)

        // Generate document number
        const isCash = paymentStatus === 'cash'
        const fmtKey = isCash ? 'cashbill' : 'invoice'
        const defaultPrefix = isCash ? (newBookingSettings?.cashbill_prefix ?? 'CB') : (newBookingSettings?.invoice_prefix ?? 'IV')
        const fmtCfg = newBookingSettings?.pdf_template_config?.number_format?.[fmtKey]
        const sep     = fmtCfg?.separator ?? ''
        const padding = fmtCfg?.padding   ?? 4
        const inclYr  = fmtCfg?.include_year ?? true
        const yrFmt   = fmtCfg?.year_format  ?? 'short-k'
        const pfx     = fmtCfg?.prefix ?? defaultPrefix
        const yearStr = (() => {
          if (!inclYr) return ''
          const y = new Date().getFullYear()
          if (yrFmt === 'full')  return String(y)
          if (yrFmt === 'short') return String(y).slice(2)
          return String(y).slice(0, 1) + 'K' + String(y).slice(2)
        })()
        const docType = isCash ? 'cash_bill' : 'invoice'
        const { data: existing } = await supabase
          .from('billing_documents').select('document_number')
          .eq('tenant_id', tenantId).eq('document_type', docType)
        const staticPrefix = `${pfx}${sep}${yearStr}${sep}`
        const nums = (existing ?? []).map((r: any) => {
          let tail = r.document_number
          if (tail.startsWith(staticPrefix)) tail = tail.slice(staticPrefix.length)
          else { tail = tail.replace(/^[A-Za-z\-]+/, '').replace(/^[\-\/]/, '').replace(/^\d{0,1}K?\d{2,4}/, '').replace(/^[\-\/]/, '') }
          return parseInt(tail, 10)
        }).filter((n: number) => !isNaN(n) && n > 0)
        const next = nums.length ? Math.max(...nums) + 1 : 1
        const docNumber = `${staticPrefix}${String(next).padStart(padding, '0')}`

        // Build full phone with country code + address
        const billingPhone = form.customer_phone.trim()
          ? `${form.phone_country_code} ${form.customer_phone.trim()}`
          : null
        const billingAddress = [form.unit_number, form.address, form.postcode, form.city]
          .map(s => s.trim()).filter(Boolean).join(', ')

        const billingPayload = {
          tenant_id: tenantId,
          number: docNumber,
          date: format(new Date(), 'yyyy-MM-dd'),
          customer_name: form.customer_name.trim(),
          customer_email: cleanEmail(form.customer_email),
          customer_phone: billingPhone,
          customer_address: billingAddress || null,
          notes: created.map(c => `booking:[${c.id}]`).join(' '),
          status: 'draft',
          payment_status: isRedeem ? 'redemption' : paymentStatus,
          items: billingItems,
          // Subtotal GROSS, discount on the document — Subtotal → Discount →
          // Total, matching the PDF's existing discount_amount row.
          subtotal: Math.round((billingTotal + sdForBill) * 100) / 100,
          ...(sdForBill > 0 ? { discount_amount: sdForBill, ...(sdCfgForm.type === 'percentage' && sdCfgForm.value > 0 ? { discount_rate: sdCfgForm.value } : {}) } : {}),
          tax_rate: taxRate,
          tax_amount: taxAmt,
          total: totalWithTax,
        } as any

        if (isCash) {
          await createCashBill.mutateAsync(billingPayload)
        } else {
          await createInvoice.mutateAsync(billingPayload)
        }
      }

      // Optimistically bump the sidebar's stats counter so the Total / Confirmed
      // numbers tick up the moment the modal closes, instead of waiting for the
      // bookings query to refetch and useBookingStats to recompute. New bookings
      // are always created with status 'confirmed', so we only bump total + confirmed.
      qc.setQueriesData<any>({ queryKey: ['booking-stats', tenantId] }, (old: any) => {
        if (!old) return old
        return {
          ...old,
          total:     (old.total     ?? 0) + created.length,
          confirmed: (old.confirmed ?? 0) + created.length,
        }
      })
      qc.invalidateQueries({ queryKey: ['bookings'] })
      qc.invalidateQueries({ queryKey: ['booking-stats'] })
      qc.invalidateQueries({ queryKey: ['customers'] })
      qc.invalidateQueries({ queryKey: ['customer-coins'] })
      qc.invalidateQueries({ queryKey: ['customer-prefs'] })
      qc.invalidateQueries({ queryKey: ['coin-transactions'] })
      qc.invalidateQueries({ queryKey: ['booking-redeem-map'] })
      qc.invalidateQueries({ queryKey: ['booking-billing-map'] })
      qc.invalidateQueries({ queryKey: ['booking-paid-snapshots'] })
      // Push to the customer's open /account tab — new booking lands in
      // My Appointments instantly, plus any redemption/package side
      // effects in C Credits / My Packages.
      if (foundCustomerId) broadcastCustomerChanged(foundCustomerId)
      // "New booking" email — the same event a customer booking sends, so the
      // customer (and the admin copy) hear about bookings made on the phone too.
      // Best-effort and honours Settings → Notifications; never blocks the save.
      void notifyBooking(tenantId, 'new_booking', appt.id, { bookingIds: created.map(c => c.id) })
      onClose()
    } catch (e: any) {
      void tell(e?.message ?? 'Failed to create booking')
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
  const ptsName = newBookingSettings?.points_display_name || 'C Coins'
  const matchingPkgs = customerPackages.filter((p: any) => p.service_id === form.service_id)
  // The web auto-selects the one matching package while rendering.
  useEffect(() => {
    if (paymentStatus === 'package' && matchingPkgs.length === 1 && !selectedPackageId) setSelectedPackageId(matchingPkgs[0].id)
  })
  const nameTyped = (v: string) => {
    const prev = form.customer_name
    return v.length - prev.length > 1 ? properName(v) : capWords(v)
  }

  return (
    <Modal transparent animationType="fade" visible onRequestClose={onClose}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1, paddingBottom: Platform.OS === 'android' ? kb : 0 }}>
      <View style={[n.dim, { paddingTop: insets.top + 16, paddingBottom: insets.bottom + 16 }]}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
        <View style={n.box}>
          <View style={n.head}>
            <View style={n.headIcon}><Calendar size={15} color={blue} strokeWidth={2} /></View>
            <Text style={n.title}>New Booking</Text>
            <Pressable onPress={onClose} hitSlop={10} style={{ marginLeft: 'auto' }} accessibilityLabel="Close"><Text style={{ fontSize: 20, lineHeight: 20, color: gray[400], paddingHorizontal: 4 }}>×</Text></Pressable>
          </View>
          <ScrollView contentContainerStyle={{ padding: 16, gap: 16 }} keyboardShouldPersistTaps="handled"
            onTouchStart={e => closePickerIfOutside(e.nativeEvent.pageX, e.nativeEvent.pageY)}>

            {/* Service */}
            <Select label="Service *" title="SERVICE" value={form.service_id} placeholder="Select a service" error={errors.service_id}
              options={services.filter(s => s.visible).map(s => ({ value: s.id, label: s.name }))}
              onChange={v => {
                set('service_id', v)
                setSelectedAddons({})
                setExtraVisits(list => list.map(x => ({ ...x, addons: {} })))
              }} />

            {/* Add-ons */}
            {serviceAddons.length > 0 && (
              <View>
                <Label>Add-ons</Label>
                <AddonPicker fullWidth showQty boxRef={openPicker === 'main' ? openPickerBox : undefined} open={openPicker === 'main'} onOpen={o => setOpenPicker(o ? 'main' : null)} cur={cur} value={selectedAddons} onChange={setSelectedAddons}
                  addons={serviceAddons.map(a => ({ id: a.id, name: a.name ?? 'Add-on', price: Number(a.price ?? 0), is_visible: (a as any).is_visible, allow_quantity: (a as any).allow_quantity }))}
                  priceFor={(id) => {
                    const a = selAddonMeta(id)
                    return {
                      eff: addonRowPrice({ id, price: Number(a?.price ?? 0), is_member_special: (a as any)?.is_member_special === true, member_price: Number((a as any)?.member_price ?? 0) }),
                      std: Number(a?.price ?? 0),
                    }
                  }} />
              </View>
            )}

            {/* Date + Time */}
            <View style={{ flexDirection: 'row', gap: 12 }}>
              <DateField display="EEE, d MMM yyyy" placeholder="Pick a date" label="Date *" value={form.booking_date} onChange={v => set('booking_date', v)} error={errors.booking_date} />
              <Select label="Time *" title="TIME" value={form.start_time} error={errors.start_time}
                options={bookingTimeOptions(newBookingSettings as any, form.start_time)} onChange={v => set('start_time', v)} />
            </View>

            {/* Extra visits */}
            {extraVisits.map((v, i) => (
              <View key={i}>
                <View style={{ flexDirection: 'row', gap: 12, alignItems: 'flex-end' }}>
                  <DateField display="EEE, d MMM yyyy" placeholder="Pick a date" label={`Visit ${i + 2} date *`} value={v.date}
                    onChange={d => setExtraVisits(list => list.map((x, xi) => xi === i ? { ...x, date: d } : x))} />
                  <Select label="Time *" title="TIME" value={v.time}
                    options={bookingTimeOptions(newBookingSettings as any, v.time)}
                    onChange={t => setExtraVisits(list => list.map((x, xi) => xi === i ? { ...x, time: t } : x))} />
                  <Pressable accessibilityLabel="Remove this visit" onPress={() => setExtraVisits(list => list.filter((_, xi) => xi !== i))}
                    style={({ pressed }) => [n.visitX, pressed && { borderColor: '#fca5a5' }]}>{({ pressed }) => <X size={16} color={pressed ? '#ef4444' : gray[400]} strokeWidth={2.5} />}</Pressable>
                </View>
                {serviceAddons.length > 0 && (
                  <View style={{ marginTop: 6, flexDirection: 'row' }}>
                    <AddonPicker boxRef={openPicker === `v${i}` ? openPickerBox : undefined} open={openPicker === `v${i}`} onOpen={o => setOpenPicker(o ? `v${i}` : null)} cur={cur} value={v.addons}
                      addons={serviceAddons.map(a => ({ id: a.id, name: a.name ?? 'Add-on', price: Number(a.price ?? 0), is_visible: (a as any).is_visible }))}
                      onChange={next => setExtraVisits(list => list.map((x, xi) => xi === i ? { ...x, addons: next } : x))}
                      priceFor={(id) => visitAddonRowPrice(v.date, v.addons, id)} />
                  </View>
                )}
                {!!errors[`visit_${i}`] && <Text style={n.err}>{errors[`visit_${i}`]}</Text>}
              </View>
            ))}
            {allVisits.length < MAX_VISITS && (
              <Pressable style={({ pressed }) => [n.addVisit, pressed && { borderColor: blue }]} onPress={() => {
                const last = extraVisits[extraVisits.length - 1] ?? { date: form.booking_date, time: form.start_time }
                let nextDate = ''
                if (last.date) {
                  const d = new Date(last.date + 'T00:00:00')
                  d.setDate(d.getDate() + 7)
                  nextDate = format(d, 'yyyy-MM-dd')
                }
                setExtraVisits(list => [...list, { date: nextDate, time: last.time || '', addons: { ...selectedAddons } }])
                if (paymentStatus === 'redemption' || paymentStatus === 'package') setPaymentStatus('unpaid')
              }}>
                {({ pressed }) => (<>
                  <Plus size={16} color={pressed ? blue : gray[500]} strokeWidth={2.5} />
                  <Text style={{ fontSize: 14, fontWeight: '500', color: pressed ? blue : gray[500] }}>Add another visit ({allVisits.length}/{MAX_VISITS})</Text>
                </>)}
              </Pressable>
            )}

            {/* Name — live customer search */}
            <View style={{ zIndex: 20, elevation: 20 }}>
              <Label>Customer Name *</Label>
              <TextInput value={form.customer_name}
                onChangeText={raw => {
                  const v = nameTyped(raw)
                  setName(v)
                  setCustStatus('idle')
                  setFoundCustomerId(undefined)
                  setFoundCustomerCoins(0)
                  setFoundCustomerMembership({})
                  setFoundCustomerSpecialDiscount(false); setFoundCustomerSdOverride(null)
                  setFoundCustomerPrefs({})
                  setCustAddresses([])
                  setCustomerPackages([])
                  searchCustomers(v)
                }}
                onFocus={() => { setOpenPicker(null); if (form.customer_name.trim()) setShowCustDrop(custResults.length > 0 || form.customer_name.length >= 2) }}
                onBlur={() => setShowCustDrop(false)}
                placeholder="Search by name or phone number..." placeholderTextColor={gray[400]}
                style={[n.input, !!errors.customer_name && { borderColor: '#f87171' }, custStatus !== 'idle' && { paddingRight: 110 }]} />
              {custStatus === 'found' && (
                <View style={n.badge} pointerEvents="none"><CheckCircle2 size={12} color="#16a34a" /><Text style={{ fontSize: 10, color: '#16a34a' }}>Existing customer</Text></View>
              )}
              {custStatus === 'new' && (
                <View style={n.badge} pointerEvents="none"><Text style={{ fontSize: 10, color: '#3b82f6' }}>New customer</Text></View>
              )}
              {!!errors.customer_name && <Text style={n.err}>{errors.customer_name}</Text>}
              {showCustDrop && (
                <View style={n.drop}>
                  {custResults.map(c => (
                    <Pressable key={c.id} onPress={() => pickCustomer(c)} style={({ pressed }) => [n.dropRow, pressed && { backgroundColor: gray[50] }]}>
                      <Text style={{ fontSize: 14, fontWeight: '500', color: gray[800] }}>{c.name}</Text>
                      <Text style={{ fontSize: 12, color: gray[400], marginTop: 2 }}>
                        {[c.phone ? `${c.phone_country_code ?? '+60'} ${splitPhone(c.phone).national}` : null, c.email].filter(Boolean).join(' · ')}
                      </Text>
                    </Pressable>
                  ))}
                  {custResults.length === 0 && (
                    <Text style={{ paddingHorizontal: 14, paddingVertical: 10, fontSize: 12, color: gray[400] }}>No matching customers found</Text>
                  )}
                  <Pressable onPress={() => { setCustStatus('new'); setShowCustDrop(false) }}
                    style={({ pressed }) => [n.dropNew, pressed && { backgroundColor: '#eff6ff' }]}>
                    <UserPlus size={16} color={blue} strokeWidth={2} />
                    <Text style={{ fontSize: 14, fontWeight: '500', color: blue }}>Create new customer account</Text>
                  </Pressable>
                </View>
              )}
            </View>

            {/* Member preference chips */}
            {custStatus === 'found' && !!(foundCustomerPrefs.preferred_staff || foundCustomerPrefs.alternative_cleaner || foundCustomerPrefs.free_provide) && (
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                {!!foundCustomerPrefs.preferred_staff && <Text style={n.chip}>Pref: {foundCustomerPrefs.preferred_staff}</Text>}
                {!!foundCustomerPrefs.alternative_cleaner && <Text style={n.chip}>Alt: {foundCustomerPrefs.alternative_cleaner}</Text>}
                {!!foundCustomerPrefs.free_provide && <Text style={n.chip}>Free: {foundCustomerPrefs.free_provide}</Text>}
              </View>
            )}

            {/* Phone + Email side by side (web grid-cols-2); stacked on a phone */}
            <View style={isMobile ? { gap: 16 } : { flexDirection: 'row', gap: 12 }}>
            <View style={isMobile ? undefined : { flex: 1, minWidth: 0 }}>
              <Label>Phone *</Label>
              <View style={{ flexDirection: 'row', gap: 6 }}>
                <Select compact title="COUNTRY CODE" value={form.phone_country_code} options={codeOpts} onChange={v => set('phone_country_code', v)} />
                <View style={{ flex: 1 }}>
                  <TextInput value={form.customer_phone} keyboardType="phone-pad"
                    onChangeText={v => { bookingAutoDetectCC(cleanPhone(v), set); setCustStatus('idle') }}
                    onBlur={handlePhoneBlur}
                    placeholder="e.g. 123456789" placeholderTextColor={gray[400]}
                    style={[n.input, !!errors.customer_phone && { borderColor: '#f87171' }]} />
                  {custStatus === 'found' && (
                    <View style={[n.badge, { top: 0, bottom: 0 }]} pointerEvents="none"><CheckCircle2 size={12} color="#16a34a" /><Text style={{ fontSize: 10, color: '#16a34a' }}>Existing</Text></View>
                  )}
                  {custStatus === 'new' && (
                    <View style={[n.badge, { top: 0, bottom: 0 }]} pointerEvents="none"><Text style={{ fontSize: 10, color: '#3b82f6' }}>New</Text></View>
                  )}
                </View>
              </View>
              {!!errors.customer_phone && <Text style={n.err}>{errors.customer_phone}</Text>}
            </View>

            {/* Email */}
            <View style={isMobile ? undefined : { flex: 1, minWidth: 0 }}>
              <Input label={emailReq === 'required' && !foundCustomerId ? 'Email *' : 'Email'} placeholder="email@example.com"
                value={form.customer_email} onChangeText={v => setEmail(stripSpaces(v))} error={errors.customer_email}
                keyboardType="email-address" autoCapitalize="none" autoCorrect={false} />
              {emailWarned && !foundCustomerId && !cleanEmail(form.customer_email) && (
                <Text style={n.warn}>No email for this new customer. They won't get booking emails. Press Create without email to continue.</Text>
              )}
            </View>
            </View>

            {/* Addresses */}
            {(custAddresses.length > 1 || custStatus !== 'idle') && (
              <View style={n.addrCard}>
                <Text style={{ fontSize: 12, fontWeight: '600', color: gray[500], marginBottom: 8 }}>
                  {custAddresses.length > 1 ? 'Select address for this booking' : 'Address'}
                </Text>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                  {custAddresses.length > 1 && custAddresses.map((addr, idx) => {
                    const isSelected = selectedAddrIdx === idx
                    const label = isSelected
                      ? ([form.unit_number, form.address].filter(s => s.trim()).join(', ') || (addr._new ? 'New address' : `Address ${idx + 1}`))
                      : ([addr.unit_number, addr.address].filter(Boolean).join(', ') || (addr._new ? 'New address' : `Address ${idx + 1}`))
                    return (
                      <View key={addr.id ?? idx} style={[n.addrChip, { flexDirection: 'row', alignItems: 'center', paddingRight: addr._new ? 6 : 12 }, isSelected && n.addrChipOn]}>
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
                  {Math.max(custAddresses.length, 1) < MAX_ADDRESSES && (
                    <Pressable onPress={addAddr} style={[n.addrChip, { flexDirection: 'row', gap: 4, alignItems: 'center', borderStyle: 'dashed', borderColor: 'rgba(31,128,255,0.5)' }]}>
                      <Plus size={12} color={blue} strokeWidth={2.5} />
                      <Text style={{ fontSize: 12, fontWeight: '500', color: blue }}>
                        {Math.max(custAddresses.length, 1) === 1 ? 'Add second address' : 'Add third address'}
                      </Text>
                    </Pressable>
                  )}
                </View>
                <Text style={{ fontSize: 11, color: gray[500], marginTop: 8 }}>
                  {custStatus === 'found'
                    ? "New addresses and changes are saved to the customer's account when you create the booking."
                    : "Addresses are saved to the new customer's account when you create the booking."}
                </Text>
              </View>
            )}

            <Input label="Unit / House No. *" placeholder="#12-34 or House 5" value={form.unit_number} onChangeText={v => set('unit_number', v)} error={errors.unit_number} />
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
            ) : coords ? (
              <Input label={<Text>Lobby / guard notes <Text style={{ color: gray[400], fontWeight: '400' }}>(optional)</Text></Text>}
                placeholder="e.g. Main entrance at Block B..." value={form.lobby_note} onChangeText={v => set('lobby_note', v)} />
            ) : null}

            <AdminCoverageNote tenantId={tenantId} coords={coords} serviceIds={[form.service_id]}
              serviceName={id => services.find(s => s.id === id)?.name ?? ''} />

            {/* Order Summary */}
            {showSummary && (
              <View style={n.summary}>
                <Text style={[n.cap, { color: '#1d4ed8' }]}>ORDER SUMMARY</Text>
                <View style={n.sumRow}>
                  <Text style={{ fontSize: 14, color: gray[600], flexShrink: 1 }}>{fmtLabel(form.booking_date)}{form.start_time ? timeLabel(form.start_time) : ''}</Text>
                  <Text style={{ fontSize: 14, fontWeight: '600', color: gray[800] }}>{cur}{slotPrice.toFixed(2)}</Text>
                </View>
                {selectedSvc && <Text style={n.sumSmall}>{selectedSvc.name}</Text>}
                {peakMatch.rule && <Text style={{ fontSize: 12, color: blue }}>Peak day · {peakMatch.rule.name}</Text>}
                {serviceAddons.filter(a => a.id in selectedAddons).map(a => (
                  <View key={a.id} style={n.sumRow}>
                    <Text style={n.sumSmall}>+ {a.name}{selectedAddons[a.id] > 1 ? ` ×${selectedAddons[a.id]}` : ''}</Text>
                    <Text style={n.sumSmall}>{cur}{((selectedAddonEff.get(a.id) ?? a.price) * (selectedAddons[a.id] ?? 1)).toFixed(2)}</Text>
                  </View>
                ))}
                {isMultiVisit && extraVisits.map((v, i) => (
                  <View key={`visit-${i}`} style={{ borderTopWidth: 1, borderTopColor: 'rgba(219,234,254,0.7)', paddingTop: 8 }}>
                    <View style={n.sumRow}>
                      <Text style={{ fontSize: 14, color: gray[600], flexShrink: 1 }}>{v.date ? fmtLabel(v.date) : `Visit ${i + 2}`}{v.time ? timeLabel(v.time) : ''}</Text>
                      <Text style={{ fontSize: 14, fontWeight: '600', color: gray[800] }}>{v.date && v.time ? `${cur}${visitTotal(v.date, v.time, v.addons).toFixed(2)}` : '—'}</Text>
                    </View>
                    {!!v.date && (() => {
                      const nm = resolvePeak(0, v.date, form.service_id, isMemberOnDate(foundCustomerMembership, v.date), peakRules as PeakRule[]).rule?.name
                      return nm ? <Text style={{ fontSize: 12, color: blue, marginTop: 2 }}>Peak day · {nm}</Text> : null
                    })()}
                    {Object.keys(v.addons).length > 0 && (
                      <Text style={[n.sumSmall, { marginTop: 2 }]}>
                        + {Object.keys(v.addons).map(aid => {
                          const a = selAddonMeta(aid)
                          const qty = v.addons[aid] ?? 1
                          return a ? `${a.name}${qty > 1 ? ` ×${qty}` : ''}` : null
                        }).filter(Boolean).join(', ')}
                      </Text>
                    )}
                  </View>
                ))}
                {orderSpecialDiscount > 0 && (
                  <View style={n.sumRow}><Text style={[n.sumSmall, { color: '#047857' }]}>{specialDiscountLabel(sdCfgForm)}</Text><Text style={[n.sumSmall, { color: '#047857' }]}>-{cur}{orderSpecialDiscount.toFixed(2)}</Text></View>
                )}
                {paymentStatus === 'redemption' && redeemPoints > 0 && (
                  <View style={n.sumRow}><Text style={[n.sumSmall, { color: '#9333ea' }]}>Points Redeemed ({redeemPoints.toFixed(2)})</Text><Text style={[n.sumSmall, { color: '#9333ea' }]}>-{cur}{redeemPoints.toFixed(2)}</Text></View>
                )}
                {paymentStatus === 'package' && (
                  <View style={n.sumRow}><Text style={[n.sumSmall, { color: '#2563eb' }]}>Package Applied</Text><Text style={[n.sumSmall, { color: '#2563eb' }]}>-{cur}{slotPrice.toFixed(2)}</Text></View>
                )}
                {nbTaxRate > 0 && (
                  <View style={n.sumRow}><Text style={n.sumSmall}>{nbTaxMode === 'inclusive' ? `Incl. ${nbTaxName}` : nbTaxName} ({nbTaxRate}%)</Text><Text style={n.sumSmall}>{cur}{nbTaxAmt.toFixed(2)}</Text></View>
                )}
                {nbRoundAdj > 0.001 && (
                  <View style={n.sumRow}><Text style={n.sumSmall}>Round up</Text><Text style={n.sumSmall}>{cur}{nbRoundAdj.toFixed(2)}</Text></View>
                )}
                <View style={[n.sumRow, { borderTopWidth: 1, borderTopColor: '#dbeafe', paddingTop: 8 }]}>
                  <Text style={{ fontSize: 14, fontWeight: '600', color: gray[700] }}>Grand Total</Text>
                  <Text style={{ fontSize: 14, fontWeight: '700', color: gray[900] }}>
                    {cur}{Math.max(0, nbTaxedTotal
                      - (paymentStatus === 'redemption' ? redeemPoints : 0)
                      - (paymentStatus === 'package' ? slotPrice : 0)
                    ).toFixed(2)}
                  </Text>
                </View>
                {paymentStatus === 'package' && !!selectedPackageId && (() => {
                  const pkg = customerPackages.find((p: any) => p.id === selectedPackageId)
                  if (!pkg) return null
                  return (
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                      <Package size={14} color="#2563eb" strokeWidth={2} />
                      <Text style={{ fontSize: 12, color: '#2563eb' }}>{pkg.service_name}: {pkg.used_sessions}/{pkg.total_sessions} used → {pkg.used_sessions + 1}/{pkg.total_sessions} after</Text>
                    </View>
                  )
                })()}
                {foundCustomerCoins > 0 && (
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                    <Coins size={14} color="#d97706" strokeWidth={2} />
                    <Text style={{ fontSize: 12, color: '#d97706' }}>Customer {ptsName}: <Text style={{ fontWeight: '600' }}>{foundCustomerCoins.toFixed(2)}</Text></Text>
                    {paymentStatus === 'redemption' && redeemPoints > 0 && (
                      <Text style={{ fontSize: 12, color: gray[400] }}>→ {Math.max(0, foundCustomerCoins - redeemPoints).toFixed(2)} after</Text>
                    )}
                  </View>
                )}
              </View>
            )}

            {/* Payment Status */}
            <View>
              <Select label="Payment Status" title="PAYMENT STATUS" value={paymentStatus} onChange={v => setPaymentStatus(v as PaymentStatus)}
                options={[
                  { value: 'unpaid', label: 'Unpaid' }, { value: 'paid', label: 'Paid' }, { value: 'cash', label: 'Cash' },
                  ...(!isMultiVisit && foundCustomerCoins > 0 ? [{ value: 'redemption', label: `Redemption (${foundCustomerCoins.toFixed(2)} ${ptsName} available)` }] : []),
                  ...(!isMultiVisit && customerPackages.length > 0 ? [{
                    value: 'package', disabled: matchingPkgs.length === 0,
                    label: `Package${matchingPkgs.length > 0 ? ` (${matchingPkgs.reduce((s: number, p: any) => s + (p.total_sessions - p.used_sessions), 0)} sessions)` : ' (no matching package)'}`,
                  }] : []),
                ]} />
              {isMultiVisit && (
                <Text style={{ fontSize: 11, color: gray[400], marginTop: 4 }}>Multiple visits are billed on one combined invoice — redemption / package aren't available here.</Text>
              )}
              {paymentStatus === 'unpaid' && savedCard && (
                <Text style={{ fontSize: 11, color: '#0369a1', marginTop: 4 }}>
                  {(savedCard.brand ?? 'Card').toUpperCase()} ••{savedCard.last4 ?? ''} on file — charged automatically when the job is done.
                </Text>
              )}
            </View>

            {/* Package selector */}
            {paymentStatus === 'package' && matchingPkgs.length > 0 && (
              <View style={[n.tint, { backgroundColor: '#eff6ff', borderColor: '#bfdbfe' }]}>
                <Select label={<Text style={{ color: '#1d4ed8' }}>Select Package</Text>} title="PACKAGE" value={selectedPackageId} placeholder="Choose a package" onChange={setSelectedPackageId}
                  options={matchingPkgs.map((p: any) => ({ value: p.id, label: `${p.service_name} — ${p.total_sessions - p.used_sessions} sessions left` }))} />
              </View>
            )}

            {/* Points to redeem */}
            {paymentStatus === 'redemption' && foundCustomerCoins > 0 && (
              <View style={[n.tint, { backgroundColor: '#faf5ff', borderColor: '#e9d5ff' }]}>
                <Text style={{ fontSize: 14, fontWeight: '500', color: '#7e22ce' }}>{ptsName} to Redeem</Text>
                <View style={{ flexDirection: 'row', gap: 8 }}>
                  <TextInput keyboardType="decimal-pad" value={redeemPoints ? String(redeemPoints) : ''}
                    onChangeText={t => setRedeemPoints(Math.min(Number(t) || 0, foundCustomerCoins, orderTotal))}
                    placeholder={`Max ${Math.min(foundCustomerCoins, orderTotal).toFixed(2)}`} placeholderTextColor={gray[400]}
                    style={[n.input, { flex: 1, borderColor: '#e9d5ff' }]} />
                  <Pressable onPress={() => setRedeemPoints(Math.min(foundCustomerCoins, orderTotal))} style={n.useMax}>
                    <Text style={{ fontSize: 12, fontWeight: '600', color: '#7e22ce' }}>Use Max</Text>
                  </Pressable>
                </View>
                <Text style={{ fontSize: 11, color: '#a855f7' }}>Available: {foundCustomerCoins.toFixed(2)} · After: {Math.max(0, foundCustomerCoins - redeemPoints).toFixed(2)}</Text>
              </View>
            )}

            <Input label="Notes" placeholder="Additional notes..." value={form.notes} onChangeText={v => set('notes', v)} multiline />
            <View>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 6 }}>
                <Text style={{ fontSize: 14, fontWeight: '500', color: gray[700] }}>Admin Note</Text>
                <Text style={n.internal}>Internal</Text>
              </View>
              <TextInput multiline placeholder="Internal note visible to admins only..." placeholderTextColor={gray[400]}
                value={form.admin_note} onChangeText={v => set('admin_note', v)}
                style={[n.input, { minHeight: 76, textAlignVertical: 'top', borderColor: '#fde047', backgroundColor: '#fefce8' }]} />
            </View>
          </ScrollView>
          <View style={n.foot}>
            <Pressable onPress={onClose} style={n.cancel}><Text style={{ fontSize: 14, color: gray[700], fontWeight: '500' }}>Cancel</Text></Pressable>
            <Pressable onPress={handleCreate} disabled={saving} style={[n.save, saving && { opacity: 0.6 }]}>
              {saving && <ActivityIndicator size="small" color="#fff" />}
              <Text style={{ fontSize: 14, color: '#fff', fontWeight: '600' }}>
                {emailWarned && !foundCustomerId && !cleanEmail(form.customer_email)
                  ? 'Create without email'
                  : isMultiVisit ? `Create ${allVisits.length} Bookings` : 'Create Booking'}
              </Text>
            </Pressable>
          </View>
        </View>
      </View>
      </KeyboardAvoidingView>
    </Modal>
  )
}

/** Web VisitAddonPicker: one button (selected names + count) that opens a
 *  checkbox list, with quantity steppers and member-special prices. */
function AddonPicker({ addons, value, cur, onChange, fullWidth, showQty, priceFor, open, onOpen, boxRef }: {
  addons: Array<{ id: string; name: string; price: number; is_visible?: boolean; allow_quantity?: boolean }>
  value: Record<string, number>
  cur: string
  onChange: (next: Record<string, number>) => void
  fullWidth?: boolean
  showQty?: boolean
  priceFor?: (id: string) => { eff: number; std: number }
  open: boolean
  onOpen: (open: boolean) => void
  boxRef?: RefObject<any>
}) {
  const setOpen = (fn: (o: boolean) => boolean) => onOpen(fn(open))
  const selectedNames = Object.keys(value).map(id => addons.find(a => a.id === id)?.name).filter(Boolean) as string[]
  const count = selectedNames.length
  const toggle = (id: string) => {
    const next = { ...value }
    if (id in next) delete next[id]
    else next[id] = 1
    onChange(next)
  }
  const setQty = (id: string, qty: number) => onChange({ ...value, [id]: Math.max(1, qty) })
  return (
    <View ref={boxRef} collapsable={false} style={fullWidth ? { width: '100%' } : { maxWidth: '100%' }}>
      <Pressable onPress={() => setOpen(o => !o)}
        style={[n.pickBtn, fullWidth ? { justifyContent: 'space-between', paddingHorizontal: 12, paddingVertical: 10 } : { paddingLeft: 10, paddingRight: 8, paddingVertical: 6 }]}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 1 }}>
          <Gift size={14} color={gray[400]} strokeWidth={2} />
          <Text numberOfLines={1} style={{ fontSize: fullWidth ? 14 : 12, fontWeight: '500', color: gray[600], flexShrink: 1 }}>
            {count === 0 ? (fullWidth ? 'Select add-ons' : 'Add-ons') : `${selectedNames.slice(0, 2).join(', ')}${count > 2 ? ` +${count - 2}` : ''}`}
          </Text>
          {count > 0 && <Text style={n.count}>{count}</Text>}
        </View>
        <ChevronDown size={14} color={gray[400]} strokeWidth={2.25} style={open ? { transform: [{ rotate: '180deg' }] } : undefined} />
      </Pressable>
      {open && (
        <View style={[n.pickList, fullWidth ? { width: '100%' } : { width: 288, maxWidth: '100%' }]}>
          <ScrollView style={{ maxHeight: 256 }} nestedScrollEnabled keyboardShouldPersistTaps="handled">
            {addons.map(a => {
              const on = a.id in value
              const qty = value[a.id] ?? 1
              const p = priceFor?.(a.id)
              return (
                <Pressable key={a.id} onPress={() => toggle(a.id)} style={[n.pickRow, on && { backgroundColor: '#eff6ff' }]}>
                  <View style={[n.check, on && { backgroundColor: blue, borderColor: blue }]}>{on && <Check size={12} color="#fff" strokeWidth={3} />}</View>
                  <View style={{ flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center' }}>
                    <Text numberOfLines={1} style={{ flexShrink: 1, fontSize: 14, color: gray[700] }}>{a.name}</Text>
                    {a.is_visible === false && <View style={{ marginLeft: 6, borderWidth: 1, borderColor: gray[200], borderRadius: 4, paddingHorizontal: 4 }}><Text style={{ fontSize: 10, color: gray[400] }}>hidden</Text></View>}
                    {!showQty && on && qty > 1 ? <Text numberOfLines={1} style={{ fontSize: 14, color: gray[700] }}>{` ×${qty}`}</Text> : null}
                  </View>
                  {showQty && on && a.allow_quantity && (
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                      <Pressable onPress={() => setQty(a.id, qty - 1)} hitSlop={6} style={n.qty}><Text style={{ color: gray[500] }}>−</Text></Pressable>
                      <Text style={{ width: 20, textAlign: 'center', fontSize: 14, fontWeight: '500' }}>{qty}</Text>
                      <Pressable onPress={() => setQty(a.id, qty + 1)} hitSlop={6} style={n.qty}><Text style={{ color: gray[500] }}>+</Text></Pressable>
                    </View>
                  )}
                  {p && p.eff < p.std ? (
                    <Text style={{ fontSize: 12 }}>
                      <Text style={{ color: gray[300], textDecorationLine: 'line-through' }}>{cur}{p.std.toFixed(2)}</Text>
                      <Text style={{ color: blue, fontWeight: '600' }}> {p.eff === 0 ? 'FREE' : `${cur}${p.eff.toFixed(2)}`}</Text>
                    </Text>
                  ) : <Text style={{ fontSize: 12, color: gray[400] }}>{cur}{(p?.eff ?? Number(a.price ?? 0)).toFixed(2)}</Text>}
                </Pressable>
              )
            })}
          </ScrollView>
        </View>
      )}
    </View>
  )
}

const n = StyleSheet.create({
  dim: { flex: 1, backgroundColor: 'rgba(0,0,0,0.4)', paddingHorizontal: 16, alignItems: 'center', justifyContent: 'center' },
  box: { width: '100%', maxWidth: 560, maxHeight: '100%', backgroundColor: '#fff', borderRadius: 20, overflow: 'hidden' },
  head: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16, paddingVertical: 14, borderBottomWidth: 1, borderBottomColor: gray[100] },
  headIcon: { width: 28, height: 28, borderRadius: 8, backgroundColor: '#eff6ff', alignItems: 'center', justifyContent: 'center' },
  title: { fontSize: 17, fontWeight: '600', color: gray[900] },
  cap: { fontSize: 11, fontWeight: '600', color: gray[400], letterSpacing: 0.5 },
  check: { width: 16, height: 16, borderRadius: 4, borderWidth: 1, borderColor: gray[300], backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center' },
  qty: { width: 22, height: 22, borderRadius: 4, borderWidth: 1, borderColor: gray[300], alignItems: 'center', justifyContent: 'center' },
  input: { borderWidth: 1, borderColor: gray[200], borderRadius: 8, paddingHorizontal: 12, paddingVertical: 9, fontSize: 14, color: gray[900], backgroundColor: '#fff' },
  err: { fontSize: 12, color: '#ef4444', marginTop: 4 },
  warn: { fontSize: 12, color: '#b45309', backgroundColor: '#fffbeb', borderWidth: 1, borderColor: '#fde68a', borderRadius: 8, paddingHorizontal: 10, paddingVertical: 6, marginTop: 6, overflow: 'hidden' },
  badge: { position: 'absolute', right: 10, top: 38, flexDirection: 'row', alignItems: 'center', gap: 4 },
  drop: { position: 'absolute', top: '100%', left: 0, right: 0, zIndex: 20, marginTop: 4, backgroundColor: '#fff', borderWidth: 1, borderColor: gray[200], borderRadius: 12, overflow: 'hidden', elevation: 6, shadowColor: '#000', shadowOpacity: 0.12, shadowRadius: 12, shadowOffset: { width: 0, height: 4 } },
  dropRow: { paddingHorizontal: 14, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: gray[100] },
  dropNew: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 14, paddingVertical: 10, borderTopWidth: 1, borderTopColor: gray[100] },
  chip: { fontSize: 12, color: gray[600], backgroundColor: gray[100], borderWidth: 1, borderColor: gray[200], borderRadius: 999, paddingHorizontal: 10, paddingVertical: 2, overflow: 'hidden' },
  visitX: { marginBottom: 2, padding: 9, borderRadius: 8, borderWidth: 1, borderColor: gray[200], backgroundColor: '#fff' },
  addVisit: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, borderWidth: 1, borderStyle: 'dashed', borderColor: gray[300], borderRadius: 8, paddingVertical: 9 },
  addrCard: { backgroundColor: '#eff6ff', borderWidth: 1, borderColor: '#dbeafe', borderRadius: 12, padding: 12 },
  addrChip: { maxWidth: 240, paddingHorizontal: 12, paddingVertical: 7, borderRadius: 8, borderWidth: 1, borderColor: gray[200], backgroundColor: '#fff' },
  addrChipOn: { backgroundColor: blue, borderColor: blue },
  summary: { borderRadius: 12, backgroundColor: 'rgba(239,246,255,0.6)', borderWidth: 1, borderColor: '#dbeafe', padding: 14, gap: 10 },
  sumRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  sumSmall: { fontSize: 12, color: gray[500] },
  tint: { borderWidth: 1, borderRadius: 12, padding: 12, gap: 8 },
  useMax: { paddingHorizontal: 12, justifyContent: 'center', borderRadius: 8, backgroundColor: '#f3e8ff' },
  internal: { fontSize: 12, color: '#a16207', backgroundColor: '#fef9c3', paddingHorizontal: 8, paddingVertical: 1, borderRadius: 999, overflow: 'hidden' },
  pickBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, borderWidth: 1, borderColor: gray[200], borderRadius: 8, backgroundColor: '#fff' },
  count: { fontSize: 10, fontWeight: '700', color: '#fff', backgroundColor: blue, borderRadius: 999, paddingHorizontal: 6, paddingVertical: 1, overflow: 'hidden' },
  pickList: { marginTop: 4, backgroundColor: '#fff', borderWidth: 1, borderColor: gray[200], borderRadius: 12, padding: 6, elevation: 4, shadowColor: '#000', shadowOpacity: 0.1, shadowRadius: 10, shadowOffset: { width: 0, height: 4 } },
  pickRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 8, paddingVertical: 8, borderRadius: 8 },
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
