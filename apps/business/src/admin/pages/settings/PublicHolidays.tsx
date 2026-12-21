// Settings → Public Holidays, as the web's PublicHolidaysSettings: the
// booking-on-holidays switch, the month calendar with that month's holidays,
// the country importer and the custom-holiday form.
import { addMonths, eachDayOfInterval, endOfMonth, format, getDay, isSameDay, parseISO, startOfMonth } from 'date-fns';
import { Check, ChevronLeft, ChevronRight, Download, Plus, Trash2 } from 'lucide-react-native';
import { useMemo, useState } from 'react';
import { Platform, Pressable, ScrollView, Text, useWindowDimensions, View } from 'react-native';
import { tell } from '../../dialogs';
import { DateField, Input, Select } from '../../form';
import { gray } from '../../ui';
import { useSettings, useUpdateSettings } from '../../web/data';
import { COUNTRIES, getHolidaysFor, type CountryCode } from '../../web/publicHolidaysData';
import {
  useAddPublicHoliday, useAllPublicHolidays, useDeletePublicHoliday, useImportPublicHolidays, useUpdatePublicHoliday,
} from '../../web/settingsData';
import { Button, Loading, SettingCard, Toggle } from './common';

export function PublicHolidaysSettings({ tenantId }: { tenantId: string }) {
  const { data: holidays = [], isLoading } = useAllPublicHolidays(tenantId)
  const { data: appSettings } = useSettings(tenantId)
  const updateSettings = useUpdateSettings()
  const add    = useAddPublicHoliday()
  const update = useUpdatePublicHoliday()
  const del    = useDeletePublicHoliday()
  const importHols = useImportPublicHolidays()
  const { width } = useWindowDimensions()
  const twoCol = width >= 700 // web md:grid-cols-2

  // Default: allow booking on holidays (matches prior behaviour where the
  // calendar just showed a red dot but didn't block).
  const allowHolidayBooking = appSettings?.allow_booking_on_holidays !== false
  const setAllowHolidayBooking = (v: boolean) =>
    updateSettings.mutateAsync({ tenantId, updates: { allow_booking_on_holidays: v } })
      .catch((e: any) => { void tell(e?.message ?? 'Failed to save setting') })

  // Calendar pivot date — drives the mini-calendar grid AND highlights upcoming
  // holidays in the side list.
  const [cursor, setCursor] = useState(() => startOfMonth(new Date()))

  // Importer state
  const thisYear = new Date().getFullYear()
  const [country, setCountry] = useState<CountryCode>('MY')
  const [state, setState]     = useState<string>('FT')
  const [year, setYear]       = useState<number>(thisYear)
  const countryDef = COUNTRIES.find(c => c.code === country)!
  const preview = useMemo(() => getHolidaysFor(country, year, countryDef.states.length ? state : undefined),
    [country, year, state, countryDef.states.length])
  const [importStatus, setImportStatus] = useState('')

  // Manual add form
  const [manualDate, setManualDate] = useState('')
  const [manualName, setManualName] = useState('')

  // Pre-index holidays for O(1) lookup when rendering the calendar grid.
  type HolidayRow = { id: string; holiday_date: string; name: string; is_enabled: boolean }
  const byDate = useMemo(() => {
    const m = new Map<string, HolidayRow[]>()
    for (const h of holidays) {
      const k = h.holiday_date
      const list = m.get(k) ?? []
      list.push(h); m.set(k, list)
    }
    return m
  }, [holidays])

  const monthDays = useMemo(() => eachDayOfInterval({ start: startOfMonth(cursor), end: endOfMonth(cursor) }), [cursor])
  // Padding leading days so the 1st aligns to its weekday column.
  const leadingPad = getDay(startOfMonth(cursor))   // 0=Sun..6=Sat
  const monthKey = format(cursor, 'yyyy-MM')
  const monthHolidays = holidays.filter(h => h.holiday_date.startsWith(monthKey))

  const onImport = async () => {
    setImportStatus('')
    try {
      const res = await importHols.mutateAsync({
        tenantId,
        rows: preview.map(p => ({ holiday_date: p.date, name: p.name })),
      })
      setImportStatus(res.inserted === 0
        ? `All ${res.skipped} holidays already imported.`
        : `Imported ${res.inserted} new holidays (${res.skipped} already existed).`)
    } catch (e: any) {
      setImportStatus(`Failed: ${e?.message ?? 'unknown error'}`)
    }
  }

  const onManualAdd = async () => {
    if (!manualDate || !manualName.trim()) return
    await add.mutateAsync({ tenantId, holiday_date: manualDate, name: manualName.trim() })
    setManualDate(''); setManualName('')
  }

  if (isLoading) return <Loading />

  const cellPct = `${100 / 7}%` as const
  const mono = Platform.OS === 'ios' ? 'Menlo' : 'monospace'

  return (
    <View style={{ width: '100%', maxWidth: 768 }}>
      {/* ── Booking-on-holidays toggle ─────────────────────────────────────────── */}
      <SettingCard title="Customer bookings on public holidays" subtitle="Choose whether customers are allowed to book on dates you've marked as public holidays."
        action={<Toggle on={allowHolidayBooking} onChange={setAllowHolidayBooking} />}>
        <View>
          <Text style={{ fontSize: 14, fontWeight: '500', color: gray[800] }}>Allow booking on public holidays</Text>
          <Text style={{ fontSize: 12, color: gray[500], marginTop: 2 }}>
            When off, holiday dates in the customer booking calendar are disabled — the red dot + tooltip still show so customers know why.
          </Text>
        </View>
      </SettingCard>

      {/* ── Calendar + month holiday list ─────────────────────────────────────── */}
      <SettingCard title="Public Holidays" subtitle="Holidays you've imported or added show up here and grey out the calendar grid on those days.">
        <View style={{ flexDirection: twoCol ? 'row' : 'column', gap: 20 }}>
          {/* Mini calendar */}
          <View style={{ flex: twoCol ? 1 : undefined }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
              <Pressable onPress={() => setCursor(c => addMonths(c, -1))} hitSlop={6} style={{ padding: 6, borderRadius: 8 }} accessibilityLabel="Previous month">
                <ChevronLeft size={16} color={gray[400]} strokeWidth={2} />
              </Pressable>
              <Text style={{ fontSize: 14, fontWeight: '600', color: gray[800] }}>{format(cursor, 'MMMM yyyy')}</Text>
              <Pressable onPress={() => setCursor(c => addMonths(c, 1))} hitSlop={6} style={{ padding: 6, borderRadius: 8 }} accessibilityLabel="Next month">
                <ChevronRight size={16} color={gray[400]} strokeWidth={2} />
              </Pressable>
            </View>
            <View style={{ flexDirection: 'row', marginBottom: 4 }}>
              {['S','M','T','W','T','F','S'].map((d, i) => (
                <Text key={i} style={{ width: cellPct, textAlign: 'center', fontSize: 10, fontWeight: '500', color: gray[400] }}>{d}</Text>
              ))}
            </View>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
              {Array.from({ length: leadingPad }).map((_, i) => <View key={`pad-${i}`} style={{ width: cellPct }} />)}
              {monthDays.map(d => {
                const k = format(d, 'yyyy-MM-dd')
                const hols = byDate.get(k) ?? []
                const isHol = hols.length > 0
                const enabled = hols.some(h => h.is_enabled)
                const isToday = isSameDay(d, new Date())
                const box = isHol
                  ? (enabled ? { bg: '#fef2f2', fg: '#b91c1c', ring: '#fecaca', bold: true } : { bg: gray[50], fg: gray[400], ring: 'transparent', bold: false })
                  : isToday ? { bg: '#eff6ff', fg: '#1d4ed8', ring: '#bfdbfe', bold: true }
                  : { bg: 'transparent', fg: gray[700], ring: 'transparent', bold: false }
                return (
                  <Pressable key={k} style={{ width: cellPct, padding: 2 }} disabled={!isHol}
                    onPress={() => { void tell(hols.map(h => h.name).join(', ')) }}>
                    <View style={{ aspectRatio: 1, borderRadius: 8, alignItems: 'center', justifyContent: 'center', backgroundColor: box.bg, borderWidth: 1, borderColor: box.ring }}>
                      <Text style={{ fontSize: 12, color: box.fg, fontWeight: box.bold ? '600' : '400' }}>{format(d, 'd')}</Text>
                    </View>
                  </Pressable>
                )
              })}
            </View>
          </View>

          {/* Side list — holidays in the visible month */}
          <View style={{ flex: twoCol ? 1 : undefined }}>
            <Text style={{ fontSize: 12, fontWeight: '600', color: gray[500], letterSpacing: 0.5, marginBottom: 8 }}>
              {`HOLIDAYS IN ${format(cursor, 'MMMM yyyy').toUpperCase()}`}
              <Text style={{ color: gray[400], fontWeight: '400', letterSpacing: 0 }}>{` (${monthHolidays.length})`}</Text>
            </Text>
            {monthHolidays.length === 0 ? (
              <Text style={{ fontSize: 12, color: gray[400] }}>No holidays this month. Import from the country list below, or add one manually.</Text>
            ) : (
              <View style={{ gap: 6 }}>
                {monthHolidays.map(h => (
                  <View key={h.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: gray[50], borderRadius: 8, paddingHorizontal: 10, paddingVertical: 6 }}>
                    <View style={{ width: 44, borderRadius: 6, paddingVertical: 2, backgroundColor: h.is_enabled ? '#fee2e2' : gray[200] }}>
                      <Text style={{ fontSize: 10, fontWeight: '700', textAlign: 'center', color: h.is_enabled ? '#b91c1c' : gray[500] }}>
                        {format(parseISO(h.holiday_date), 'MMM d').toUpperCase()}
                      </Text>
                    </View>
                    <Text style={{ flex: 1, fontSize: 12, color: gray[700] }} numberOfLines={1}>{h.name}</Text>
                    <Toggle on={h.is_enabled} size="sm"
                      onChange={v => update.mutate({ tenantId, id: h.id, updates: { is_enabled: v } })} />
                    <Pressable onPress={() => del.mutate({ tenantId, id: h.id })} hitSlop={6} style={{ padding: 4 }} accessibilityLabel="Delete">
                      <Trash2 size={14} color={gray[400]} strokeWidth={2} />
                    </Pressable>
                  </View>
                ))}
              </View>
            )}
          </View>
        </View>
      </SettingCard>

      {/* ── Importer ────────────────────────────────────────────────────────── */}
      <SettingCard title="Import by country" subtitle="Pre-loaded calendars for Malaysia, Singapore, and Thailand. Existing dates aren't duplicated.">
        {/* Two set rows, not one wrapping row: a wrapped row's second line was
            measured short and Year / Import slid down over the list below. */}
        <View style={{ gap: 8, marginBottom: 12 }}>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <View style={{ flex: 1 }}>
              <Select label="Country" title="COUNTRY" value={country} options={COUNTRIES.map(c => ({ value: c.code, label: c.name }))}
                onChange={v => {
                  const c = v as CountryCode
                  setCountry(c)
                  const def = COUNTRIES.find(co => co.code === c)
                  setState(def?.states[0]?.code ?? '')
                }} />
            </View>
            {countryDef.states.length > 0 && (
              <View style={{ flex: 1 }}>
                <Select label="State" title="STATE" value={state} onChange={setState}
                  options={countryDef.states.map(s => ({ value: s.code, label: s.name }))} />
              </View>
            )}
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 8 }}>
            <View style={{ width: 96 }}>
              <Select label="Year" title="YEAR" value={String(year)} onChange={v => setYear(parseInt(v))}
                options={[thisYear - 1, thisYear, thisYear + 1].map(y => ({ value: String(y), label: String(y) }))} />
            </View>
            <Button variant="primary" size="sm" icon={Download} onPress={onImport} loading={importHols.isPending}
              disabled={preview.length === 0} style={{ paddingVertical: 10 }}>
              {`Import ${preview.length}`}
            </Button>
          </View>
        </View>
        {!!importStatus && (
          <View style={{ backgroundColor: gray[50], borderWidth: 1, borderColor: gray[200], borderRadius: 8, paddingHorizontal: 12, paddingVertical: 8, marginBottom: 12 }}>
            <Text style={{ fontSize: 12, color: gray[600] }}>{importStatus}</Text>
          </View>
        )}
        {preview.length === 0 ? (
          <Text style={{ fontSize: 12, color: gray[400] }}>No pre-loaded data for this combination yet. Add manually below.</Text>
        ) : (
          <View style={{ borderWidth: 1, borderColor: gray[100], borderRadius: 12, maxHeight: 224, overflow: 'hidden' }}>
            <ScrollView nestedScrollEnabled>
              {preview.map((p, i) => {
                const exists = holidays.some(h => h.holiday_date === p.date && h.name === p.name)
                return (
                  <View key={`${p.date}-${p.name}`} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12, paddingVertical: 6, borderTopWidth: i ? 1 : 0, borderTopColor: gray[100] }}>
                    <Text style={{ fontFamily: mono, fontSize: 12, color: gray[500], width: 84 }}>{p.date}</Text>
                    <Text style={{ flex: 1, fontSize: 12, color: gray[700] }} numberOfLines={1}>{p.name}</Text>
                    {/* A lunar or Islamic date not yet gazetted for this year. */}
                    {p.provisional && <Text style={{ fontSize: 10, fontWeight: '600', color: '#d97706' }}>to confirm</Text>}
                    {exists && (
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 2 }}>
                        <Check size={12} color="#059669" strokeWidth={2.5} />
                        <Text style={{ fontSize: 10, fontWeight: '600', color: '#059669' }}>Added</Text>
                      </View>
                    )}
                  </View>
                )
              })}
            </ScrollView>
          </View>
        )}
        {preview.some(p => p.provisional) && (
          <Text style={{ fontSize: 12, color: '#b45309', marginTop: 8, lineHeight: 17 }}>
            Dates marked <Text style={{ fontWeight: '600' }}>to confirm</Text> follow the lunar or
            Islamic calendar and have not been gazetted for {year} yet. They are the best
            available estimate — check them against the official {countryDef.name} list
            once it is published, and edit any that moved.
          </Text>
        )}
      </SettingCard>

      {/* ── Manual add ──────────────────────────────────────────────────────── */}
      <SettingCard title="Add a custom holiday" subtitle="For company-specific or local holidays not in the standard country lists.">
        {/* Set rows (a wrapping row was measured short, as in the importer). */}
        <View style={{ flexDirection: twoCol ? 'row' : 'column', alignItems: twoCol ? 'flex-end' : 'stretch', gap: 8 }}>
          <View style={twoCol ? { width: 200 } : undefined}>
            <DateField label="Date" value={manualDate} onChange={setManualDate} />
          </View>
          <View style={{ flex: twoCol ? 1 : undefined, flexDirection: 'row', alignItems: 'flex-end', gap: 8 }}>
            <View style={{ flex: 1 }}>
              <Input label="Name" value={manualName} onChangeText={setManualName} placeholder="e.g. Company anniversary" />
            </View>
            <Button variant="primary" size="sm" icon={Plus} onPress={onManualAdd} loading={add.isPending}
              disabled={!manualDate || !manualName.trim()} style={{ paddingVertical: 10 }}>
              Add
            </Button>
          </View>
        </View>
      </SettingCard>
    </View>
  )
}
