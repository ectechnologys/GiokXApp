// The web Customers page's AddressCard (pages/CustomersPage.tsx): house unit,
// city, postcode, the Google address search, the drag-to-adjust pin map with
// the lobby / guard notes row, and the coverage warning under it.
import { X } from 'lucide-react-native'
import { useEffect, useMemo, useRef } from 'react'
import { Pressable, Text, TextInput, View } from 'react-native'
import { AddressSearch } from '../../AddressSearch'
import { AdminCoverageNote } from '../../CoverageNote'
import { PinMap } from '../../PinMap'
import { geocodeCached, HAS_MAP } from '../../places'
import { gray } from '../../ui'
import type { CustomerAddress } from '../../web/types'
import { cs, Field, KL_FALLBACK } from './shared'

export function AddressCard({
  data, label, tenantId, onChange, onRemove,
}: {
  data: CustomerAddress
  /** For the coverage warning under the map. */
  tenantId: string
  label: string
  onChange: (d: CustomerAddress) => void
  onRemove?: () => void
}) {
  const unitGeoDebounce = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const onChangeRef = useRef(onChange)
  const dataRef     = useRef(data)
  useEffect(() => { onChangeRef.current = onChange }, [onChange])
  useEffect(() => { dataRef.current = data }, [data])
  useEffect(() => () => clearTimeout(unitGeoDebounce.current), [])

  const set = (k: keyof CustomerAddress, v: any) =>
    onChange({ ...data, [k]: v })

  // Before the address has a pin the map shows KL, as the web does; dragging
  // reports the new centre back into the address.
  const hasPin = !!(data.lat && data.lng)
  // Kept stable between renders so the map only recentres when the pin moves.
  const pinCoords = useMemo(() => (hasPin ? { lat: data.lat as number, lng: data.lng as number } : KL_FALLBACK), [hasPin, data.lat, data.lng])

  const geocodeWithUnit = (unit: string, addrOverride?: string) => {
    clearTimeout(unitGeoDebounce.current)
    const addr = addrOverride ?? dataRef.current.address
    if (!addr.trim() || !HAS_MAP) return
    const query = unit.trim() ? `${unit.trim()}, ${addr}` : addr
    unitGeoDebounce.current = setTimeout(async () => {
      const loc = await geocodeCached(query).catch(() => null)
      if (!loc) return
      onChangeRef.current({ ...dataRef.current, lat: loc.lat, lng: loc.lng })
    }, 600)
  }

  const cell = { flexGrow: 1, flexBasis: '30%', minWidth: 130 } as const

  return (
    <View style={{ gap: 12 }}>
      <View style={[cs.row, { justifyContent: 'space-between' }]}>
        <Text style={{ fontSize: 14, fontWeight: '600', color: gray[800] }}>{label}</Text>
        {onRemove && (
          <Pressable onPress={onRemove} hitSlop={8} style={[cs.row, { gap: 4 }]}>
            <X size={12} color="#ef4444" strokeWidth={2} />
            <Text style={{ fontSize: 12, color: '#ef4444' }}>Remove</Text>
          </Pressable>
        )}
      </View>

      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        <View style={cell}>
          <Text style={cs.smallLabel}>House Unit</Text>
          <Field value={data.unit_number}
            onChangeText={v => { set('unit_number', v); geocodeWithUnit(v) }} />
        </View>
        <View style={cell}>
          <Text style={cs.smallLabel}>City</Text>
          <Field value={data.city} onChangeText={v => set('city', v)} />
        </View>
        <View style={cell}>
          <Text style={cs.smallLabel}>Postcode</Text>
          <Field value={data.postcode} onChangeText={v => set('postcode', v)} keyboardType="number-pad" />
        </View>
      </View>

      <AddressSearch value={data.address} onChangeText={v => set('address', v)}
        label={<Text style={cs.smallLabel}>Address</Text>} placeholder="Search address..." pinIcon
        onPick={p => {
          onChangeRef.current({ ...dataRef.current, address: p.address, postcode: p.postcode, city: p.city, lat: p.lat, lng: p.lng })
          const unit = dataRef.current.unit_number
          if (unit.trim()) geocodeWithUnit(unit, p.address)
        }} />

      {HAS_MAP ? (
        <PinMap coords={pinCoords} placeholder={!hasPin} onCoordsChange={c => onChangeRef.current({ ...dataRef.current, lat: c.lat, lng: c.lng })}>
          <View style={cs.lobbyRow}>
            <Text style={cs.lobbyLabel}>Lobby / guard notes <Text style={{ fontWeight: '400', color: gray[400] }}>(optional)</Text></Text>
            <TextInput placeholder="e.g. Main entrance at Block B..." placeholderTextColor={gray[300]}
              value={data.lobby_note} onChangeText={v => set('lobby_note', v)} style={cs.lobbyInput} />
          </View>
        </PinMap>
      ) : (
        <View>
          <Text style={cs.smallLabel}>Lobby / guard notes (optional)</Text>
          <Field placeholder="e.g. Main entrance at Block B..." value={data.lobby_note} onChangeText={v => set('lobby_note', v)} />
        </View>
      )}
      {/* Coverage — a warning only; the team may serve an address out of area. */}
      <AdminCoverageNote tenantId={tenantId} coords={hasPin ? pinCoords : null} />
    </View>
  )
}
