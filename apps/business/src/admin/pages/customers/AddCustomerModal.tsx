// The web Customers page's "Add Customer" dialog (pages/CustomersPage.tsx
// AddCustomerModal): name, phone with prefix and duplicate check, email,
// unit, the Google address search, postcode, city, the pin map with lobby
// notes and the coverage warning.
import { useQueryClient } from '@tanstack/react-query'
import { X } from 'lucide-react-native'
import { useEffect, useRef, useState } from 'react'
import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { AddressSearch } from '../../AddressSearch'
import { AdminCoverageNote, confirmCoverage } from '../../CoverageNote'
import { tell } from '../../dialogs'
import { Select } from '../../form'
import { PinMap } from '../../PinMap'
import { geocodeCached, HAS_MAP } from '../../places'
import { supabase } from '../../supabase'
import { gray, useKeyboardHeight } from '../../ui'
import { cleanEmail, cleanPhone, nameFromText, stripSpaces, useCreateCustomer } from '../../web/customersExtra'
import { e164FromParts, splitPhone } from '../../web/phone'
import type { CustomerAddress } from '../../web/types'
import { autoDetectCountryCode, Btn, COUNTRY_CODES_FULL, cs, Field, uid } from './shared'

export function AddCustomerModal({ tenantId, onClose }: { tenantId: string; onClose: () => void }) {
  const insets = useSafeAreaInsets()
  const kb = useKeyboardHeight()
  const qc = useQueryClient()
  const createCustomer = useCreateCustomer()
  const [form, setForm] = useState({
    name: '', email: '', phone: '', phone_country_code: '+60',
    unit_number: '', address: '', postcode: '', city: '', lobby_note: '',
  })
  const [coords, setCoords] = useState<{ lat: number; lng: number } | null>(null)
  const [saving, setSaving] = useState(false)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const set = (k: string, v: string) => setForm(f => ({ ...f, [k]: v }))
  const phoneCheckDebounce = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const geocodeDebounce = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => { clearTimeout(phoneCheckDebounce.current); clearTimeout(geocodeDebounce.current) }, [])

  const checkPhoneDuplicate = (phone: string) => {
    clearTimeout(phoneCheckDebounce.current)
    setErrors(e => { const { phone: _, ...rest } = e; return rest })
    const digits = phone.replace(/\D/g, '')
    if (digits.length < 6) return
    phoneCheckDebounce.current = setTimeout(async () => {
      const { data } = await supabase
        .from('customers')
        .select('id,name')
        .eq('tenant_id', tenantId)
        .ilike('phone', `%${digits.slice(-8)}%`)
        .limit(1)
        .maybeSingle()
      if (data) setErrors(e => ({ ...e, phone: `This number is already registered to "${(data as any).name}"` }))
    }, 400)
  }

  const geocodeWithUnit = (unit: string, addrOverride?: string, postcodeOverride?: string, cityOverride?: string) => {
    const addr = addrOverride ?? form.address
    if (!addr || !HAS_MAP) return
    clearTimeout(geocodeDebounce.current)
    geocodeDebounce.current = setTimeout(async () => {
      const query = [unit.trim(), addr, postcodeOverride ?? form.postcode, cityOverride ?? form.city, 'Malaysia'].filter(Boolean).join(', ')
      const loc = await geocodeCached(query).catch(() => null)
      if (loc) setCoords({ lat: loc.lat, lng: loc.lng })
    }, 700)
  }

  const handleCreate = async () => {
    const e: Record<string, string> = {}
    if (!form.name.trim())  e.name  = 'Required'
    if (!form.phone.trim()) e.phone = 'Required'
    setErrors(e)
    if (Object.keys(e).length > 0) return
    // Out-of-area address: warning under the map, then this pop-up.
    if (!(await confirmCoverage(qc, tenantId, [{ label: 'This address', coords }], { action: 'Add customer' }))) return
    setSaving(true)

    // Check if phone number already exists
    const fullPhone = form.phone.trim()
    const { data: existing } = await supabase
      .from('customers')
      .select('id,name')
      .eq('tenant_id', tenantId)
      .or(`phone_e164.like.*${fullPhone.replace(/\D/g, '').slice(-8)},phone.ilike.*${fullPhone.replace(/\D/g, '').slice(-8)}*`)
      .limit(1)
      .maybeSingle()
    if (existing) {
      setErrors({ phone: `This number is already registered to "${(existing as any).name}"` })
      setSaving(false)
      return
    }
    try {
      const addr: CustomerAddress = {
        id: uid(),
        unit_number: form.unit_number.trim(),
        city:        form.city.trim(),
        postcode:    form.postcode.trim(),
        address:     form.address.trim(),
        lat: coords?.lat ?? null, lng: coords?.lng ?? null,
        lobby_note: form.lobby_note.trim(),
      }
      // Strip country code prefix from phone if user typed it
      let cleanPhoneV = form.phone.trim()
      if (cleanPhoneV.startsWith(form.phone_country_code)) cleanPhoneV = cleanPhoneV.slice(form.phone_country_code.length).trim()
      if (cleanPhoneV.startsWith('+')) cleanPhoneV = splitPhone(cleanPhoneV).national

      await createCustomer.mutateAsync({
        tenant_id:          tenantId,
        name:               form.name.trim(),
        email:              cleanEmail(form.email) ?? undefined,
        phone:              cleanPhoneV,
        phone_country_code: form.phone_country_code,
        phone_e164:         e164FromParts(form.phone_country_code, cleanPhoneV) ?? undefined,
        unit_number:        addr.unit_number || undefined,
        address:            addr.address || undefined,
        postcode:           addr.postcode || undefined,
        city:               addr.city || undefined,
        lat:                coords?.lat ?? undefined,
        lng:                coords?.lng ?? undefined,
        lobby_note:         addr.lobby_note || undefined,
        addresses:          [addr],
        status:             'active',
        c_coins:            0,
      })
      onClose()
    } catch (err: any) {
      if (err?.code === '23505') { setErrors({ phone: 'This number is already registered to another customer' }); return }
      void tell(err?.message ?? 'Failed to create customer')
    } finally {
      setSaving(false)
    }
  }

  const codeOpts = COUNTRY_CODES_FULL.map(c => ({ value: c.code, label: c.label }))
  const half = { flexGrow: 1, flexBasis: '45%', minWidth: 220 } as const

  return (
    <Modal transparent animationType="fade" visible onRequestClose={onClose}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1, paddingBottom: Platform.OS === 'android' ? kb : 0 }}>
      <View style={[a.dim, { paddingTop: insets.top + 16, paddingBottom: insets.bottom + 16 }]}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
        <View style={a.box}>
          <View style={a.head}>
            <View style={{ flex: 1 }}>
              <Text style={a.title}>Add Customer</Text>
              <Text style={a.sub}>Create a new customer account</Text>
            </View>
            <Pressable onPress={onClose} hitSlop={10} accessibilityLabel="Close" style={{ padding: 4 }}>
              <X size={20} color={gray[400]} strokeWidth={2} />
            </Pressable>
          </View>

          <ScrollView style={{ flexShrink: 1 }} contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 16, gap: 16 }} keyboardShouldPersistTaps="handled">
            {/* Customer Name — first letter of each word capitalised; pasted names fully tidied */}
            <View>
              <Text style={cs.label}>Customer Name <Text style={cs.req}>*</Text></Text>
              <Field value={form.name} onChangeText={v => set('name', nameFromText(v, form.name))} autoCorrect={false}
                placeholder="e.g. Ahmad Razif" />
              {!!errors.name && <Text style={cs.err}>{errors.name}</Text>}
            </View>

            {/* Phone with country prefix + Email */}
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: 12, rowGap: 16 }}>
              <View style={half}>
                <Text style={cs.label}>Phone <Text style={cs.req}>*</Text></Text>
                <View style={{ flexDirection: 'row', gap: 6 }}>
                  <Select compact title="COUNTRY CODE" value={form.phone_country_code} options={codeOpts}
                    onChange={v => set('phone_country_code', v)} />
                  <Field keyboardType="phone-pad" value={form.phone}
                    onChangeText={t => { const v = cleanPhone(t); autoDetectCountryCode(v, set); checkPhoneDuplicate(splitPhone(v).national) }}
                    placeholder="1155630500" style={{ flex: 1, minWidth: 0 }} />
                </View>
                {!!errors.phone && <Text style={cs.err}>{errors.phone}</Text>}
              </View>
              <View style={half}>
                <Text style={cs.label}>Email</Text>
                <Field keyboardType="email-address" autoCapitalize="none" autoCorrect={false}
                  value={form.email} onChangeText={v => set('email', stripSpaces(v))} placeholder="email@example.com" />
              </View>
            </View>

            {/* Unit / House No. */}
            <View>
              <Text style={cs.label}>Unit / House No. <Text style={cs.req}>*</Text></Text>
              <Field value={form.unit_number} onChangeText={v => { set('unit_number', v); geocodeWithUnit(v) }}
                placeholder="#12-34 or House 5" />
            </View>

            {/* Address — with Google Places Autocomplete */}
            <AddressSearch value={form.address} onChangeText={v => set('address', v)} noKeyPlaceholder="Street address"
              onPick={p => {
                setForm(f => ({ ...f, address: p.address, postcode: p.postcode, city: p.city }))
                setCoords({ lat: p.lat, lng: p.lng })
                if (form.unit_number.trim()) geocodeWithUnit(form.unit_number, p.address, p.postcode, p.city)
              }} />

            {/* Postcode + City */}
            <View style={{ flexDirection: 'row', gap: 12 }}>
              <View style={{ flex: 1 }}>
                <Text style={cs.label}>Postcode</Text>
                <Field value={form.postcode} onChangeText={v => set('postcode', v)} placeholder="50460" keyboardType="number-pad" />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={cs.label}>City</Text>
                <Field value={form.city} onChangeText={v => set('city', v)} placeholder="Kuala Lumpur" />
              </View>
            </View>

            {/* Map + lobby notes */}
            {coords && HAS_MAP && (
              <PinMap coords={coords} onCoordsChange={setCoords}>
                <View style={cs.lobbyRow}>
                  <Text style={cs.lobbyLabel}>Lobby / guard notes <Text style={{ fontWeight: '400', color: gray[400] }}>(optional)</Text></Text>
                  <TextInput placeholder="e.g. Main entrance at Block B..." placeholderTextColor={gray[300]}
                    value={form.lobby_note} onChangeText={v => set('lobby_note', v)} style={cs.lobbyInput} />
                </View>
              </PinMap>
            )}
            {/* Coverage — a warning only; the team may serve an address out of area. */}
            <AdminCoverageNote tenantId={tenantId} coords={coords} />
          </ScrollView>

          <View style={a.foot}>
            <Btn size="sm" onPress={onClose}>Cancel</Btn>
            <Btn variant="primary" size="sm" loading={saving} onPress={handleCreate}>Add Customer</Btn>
          </View>
        </View>
      </View>
      </KeyboardAvoidingView>
    </Modal>
  )
}

const a = StyleSheet.create({
  dim: { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', paddingHorizontal: 16, alignItems: 'center', justifyContent: 'center' },
  box: {
    width: '100%', maxWidth: 448, maxHeight: '100%', backgroundColor: '#fff', borderRadius: 16, overflow: 'hidden',
    shadowColor: '#000', shadowOpacity: 0.25, shadowRadius: 24, shadowOffset: { width: 0, height: 12 }, elevation: 12,
  },
  head: { flexDirection: 'row', alignItems: 'flex-start', paddingHorizontal: 20, paddingTop: 20, paddingBottom: 16, gap: 8 },
  title: { fontSize: 18, fontWeight: '700', color: gray[900] },
  sub: { fontSize: 14, color: gray[400], marginTop: 2 },
  foot: { flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: 20, paddingVertical: 14, borderTopWidth: 1, borderTopColor: gray[100] },
})
