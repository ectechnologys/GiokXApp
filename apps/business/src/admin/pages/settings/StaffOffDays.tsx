// Settings → Team Off-Days, as the web's StaffOffDaysSettings: pick days on
// the month calendar, pick staff, apply; this month's off-days and public
// holidays listed beside it. Needs Team & Driver Assignment on.
import { useQueryClient } from '@tanstack/react-query';
import { addMonths, eachDayOfInterval, endOfMonth, format, getDay, isSameDay, parseISO, startOfMonth } from 'date-fns';
import { Check, ChevronLeft, ChevronRight, X } from 'lucide-react-native';
import { useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView, Text, useWindowDimensions, View } from 'react-native';
import { ask, tell } from '../../dialogs';
import { Input } from '../../form';
import { supabase } from '../../supabase';
import { blue, gray } from '../../ui';
import { usePublicHolidays, useSettings } from '../../web/data';
import { useAddStaffOffDays, useDeleteStaffOffDay, useStaff, useStaffOffDays } from '../../web/settingsData';
import { Button, Loading, SettingCard } from './common';

export function StaffOffDaysSettings({ tenantId }: { tenantId: string }) {
  const { data: tenantSettings } = useSettings(tenantId)
  const enabled = !!tenantSettings?.team_driver_enabled
  const { data: staff = [] } = useStaff(tenantId)
  const { width } = useWindowDimensions()
  const twoCol = width >= 700 // web md:grid-cols-2
  // The Apply picker leaves out people who are switched off or whose last
  // working day has passed (2026-12-05). Someone still serving notice stays.
  // Their off-days are hidden too (2026-12-08): all of them once the account
  // is switched off, and any after the last working day. Rows stay in the DB.
  const pickable = useMemo(() => {
    const today = format(new Date(), 'yyyy-MM-dd')
    return staff.filter(s => s.is_active !== false && !(s.last_working_date && s.last_working_date < today))
  }, [staff])
  // Calendar pivot (first of the shown month)
  const [cursor, setCursor] = useState(() => startOfMonth(new Date()))
  // Loaded window: last month to a year ahead, widened to the whole calendar
  // year of the shown month once the calendar is paged outside it.
  const cy = cursor.getFullYear()
  const range = useMemo(() => {
    const today = new Date()
    const baseStart = format(addMonths(today, -1), 'yyyy-MM-dd')
    const baseEnd = format(addMonths(today, 12), 'yyyy-MM-dd')
    const yStart = `${cy}-01-01`, yEnd = `${cy}-12-31`
    return { start: yStart < baseStart ? yStart : baseStart, end: yEnd > baseEnd ? yEnd : baseEnd }
  }, [cy])
  const offQ = useStaffOffDays(tenantId, range.start, range.end)
  // Keep the last window's rows on screen while a new one loads, so paging
  // into another year doesn't blank the page to a spinner.
  const lastOff = useRef<typeof offQ.data>(undefined)
  if (offQ.data) lastOff.current = offQ.data
  const offDays = offQ.data ?? lastOff.current ?? []
  const isLoading = offQ.isLoading && !lastOff.current
  // The tenant's own public holidays (Settings → Public Holidays, enabled ones),
  // so leave can be planned around them (2026-12-05).
  const { data: holidays = [] } = usePublicHolidays(tenantId, range.start, range.end)
  const holidayOn = useMemo(() => {
    const m = new Map<string, string>()
    for (const h of holidays) m.set(h.holiday_date, m.has(h.holiday_date) ? `${m.get(h.holiday_date)} · ${h.name}` : h.name)
    return m
  }, [holidays])
  const addOff  = useAddStaffOffDays()
  const delOff  = useDeleteStaffOffDay()

  // Multi-day selection set (yyyy-MM-dd strings)
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [pickedStaff, setPickedStaff] = useState<Set<string>>(new Set())
  const [note, setNote] = useState('')

  // Pre-index off days by date → list of {id, memberName}
  type OffEntry = { id: string; memberId: string; memberName: string }
  const byDate = useMemo(() => {
    const byId = new Map(staff.map(s => [s.id, s]))
    const nameOf = (id: string) => byId.get(id)?.full_name ?? '—'
    const m = new Map<string, OffEntry[]>()
    for (const r of offDays) {
      const who = byId.get(r.team_member_id)
      if (who && (who.is_active === false || (who.last_working_date && r.off_date > who.last_working_date))) continue
      const list = m.get(r.off_date) ?? []
      list.push({ id: r.id, memberId: r.team_member_id, memberName: nameOf(r.team_member_id) })
      m.set(r.off_date, list)
    }
    return m
  }, [offDays, staff])

  const monthDays = useMemo(() => eachDayOfInterval({ start: startOfMonth(cursor), end: endOfMonth(cursor) }), [cursor])
  const leadingPad = getDay(startOfMonth(cursor))
  const monthKey = format(cursor, 'yyyy-MM')
  const upcomingMonth = useMemo(() => {
    return Array.from(byDate.entries())
      .filter(([d]) => d.startsWith(monthKey))
      .sort(([a], [b]) => a.localeCompare(b))
  }, [byDate, monthKey])
  const holidaysMonth = useMemo(() =>
    Array.from(holidayOn.entries()).filter(([d]) => d.startsWith(monthKey)).sort(([a], [b]) => a.localeCompare(b)),
  [holidayOn, monthKey])

  const togglePick = (k: string) => setPicked(s => {
    const next = new Set(s)
    if (next.has(k)) next.delete(k); else next.add(k)
    return next
  })
  const toggleStaff = (id: string) => setPickedStaff(s => {
    const next = new Set(s)
    if (next.has(id)) next.delete(id); else next.add(id)
    return next
  })

  const qc = useQueryClient()
  const onApply = async () => {
    if (!picked.size || !pickedStaff.size) return
    const memberIds = Array.from(pickedStaff)
    const dates = Array.from(picked).sort()
    // An off-day takes the person off that day's jobs they were already given
    // (database trigger staff_off_days_unassign, 2026-11-28): only jobs not
    // yet started, today or later. Say which before doing it.
    const today = format(new Date(), 'yyyy-MM-dd')
    const future = dates.filter(d => d >= today)
    if (future.length) {
      const { data: hit, error } = await supabase.from('booking_assignments')
        .select('team_member_id, appointments!inner(appointment_date)')
        .eq('tenant_id', tenantId)
        .eq('job_status', 'pending')
        .in('team_member_id', memberIds)
        .in('appointments.appointment_date', future)
      if (!error && hit?.length) {
        const nameOf = (id: string) => staff.find(s => s.id === id)?.full_name ?? 'Staff'
        const lines = new Map<string, number>()
        for (const r of hit as any[]) {
          const d = Array.isArray(r.appointments) ? r.appointments[0]?.appointment_date : r.appointments?.appointment_date
          const k = `${nameOf(r.team_member_id)} · ${d ? format(new Date(`${d}T00:00:00`), 'd MMM') : ''}`
          lines.set(k, (lines.get(k) ?? 0) + 1)
        }
        const list = [...lines].map(([k, n]) => `• ${k}: ${n} job${n > 1 ? 's' : ''}`).join('\n')
        if (!(await ask(`Already assigned on these days:\n${list}\n\nThey will be taken off these jobs. The jobs stay booked; reassign them from the calendar.\n\nApply the off-days?`))) return
      }
    }
    await addOff.mutateAsync({ tenantId, memberIds, dates, note: note.trim() || undefined })
    // The calendar's cards drop the person now, not on its next refresh.
    void qc.invalidateQueries({ queryKey: ['assignments'] })
    setPicked(new Set()); setPickedStaff(new Set()); setNote('')
  }

  // Feature isn't visible until the admin enables Team & Driver.
  if (!enabled) {
    return (
      <View style={{ width: '100%', maxWidth: 576 }}>
        <SettingCard plan="team_driver" title="Staff Off-Days" subtitle="Mark days when specific team members or drivers are unavailable.">
          <View style={{ backgroundColor: '#fffbeb', borderWidth: 1, borderColor: '#fde68a', borderRadius: 12, paddingHorizontal: 16, paddingVertical: 12 }}>
            <Text style={{ fontSize: 14, color: '#92400e' }}>
              Enable <Text style={{ fontWeight: '700' }}>Team & Driver Assignment</Text> first under Settings → Team to manage off-days for individual staff.
            </Text>
          </View>
        </SettingCard>
      </View>
    )
  }

  if (isLoading) return <Loading />

  const cellPct = `${100 / 7}%` as const

  return (
    <View style={{ width: '100%', maxWidth: 768 }}>
      {/* ── Mini calendar + this-month list ──────────────────────────────────── */}
      <SettingCard plan="team_driver" title="Staff Off-Days" subtitle="Tap calendar days to pick, then pick staff and apply. Off-days grey out the staff dashboard and the admin calendar.">
        <View style={{ flexDirection: twoCol ? 'row' : 'column', gap: 20 }}>
          {/* Calendar with multi-select */}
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
                const entries = byDate.get(k) ?? []
                const hasOff = entries.length > 0
                const isPicked = picked.has(k)
                const isToday = isSameDay(d, new Date())
                const hol = holidayOn.get(k)
                const box = isPicked ? { bg: blue, fg: '#fff', ring: 'rgba(31,128,255,0.2)', bold: true }
                  : hasOff ? { bg: '#fffbeb', fg: '#b45309', ring: '#fde68a', bold: true }
                  : hol ? { bg: '#fef2f2', fg: '#dc2626', ring: '#fecaca', bold: true }
                  : isToday ? { bg: '#eff6ff', fg: '#1d4ed8', ring: '#bfdbfe', bold: true }
                  : { bg: 'transparent', fg: gray[700], ring: 'transparent', bold: false }
                return (
                  <Pressable key={k} onPress={() => togglePick(k)} style={{ width: cellPct, padding: 2 }}
                    onLongPress={() => {
                      const t = [hol ? `Public holiday: ${hol}` : '', hasOff ? entries.map(e => e.memberName).join(', ') : ''].filter(Boolean).join('\n')
                      if (t) void tell(t)
                    }}>
                    <View style={{ aspectRatio: 1, borderRadius: 8, alignItems: 'center', justifyContent: 'center', backgroundColor: box.bg, borderWidth: isPicked ? 2 : 1, borderColor: box.ring }}>
                      {!!hol && (hasOff || isPicked) && (
                        <View style={{ position: 'absolute', top: 3, right: 3, width: 6, height: 6, borderRadius: 3, backgroundColor: '#ef4444' }} />
                      )}
                      <Text style={{ fontSize: 12, color: box.fg, fontWeight: box.bold ? '600' : '400', lineHeight: 14 }}>{format(d, 'd')}</Text>
                      {!!hol && !hasOff && !isPicked && <Text style={{ fontSize: 8, color: box.fg, marginTop: 1, lineHeight: 9 }}>PH</Text>}
                      {hasOff && !isPicked && <Text style={{ fontSize: 8, color: box.fg, marginTop: 1, lineHeight: 9 }}>{entries.length}</Text>}
                    </View>
                  </Pressable>
                )
              })}
            </View>
            {picked.size > 0 && (
              <View style={{ marginTop: 12, alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: '#eff6ff', borderWidth: 1, borderColor: '#bfdbfe', borderRadius: 8, paddingHorizontal: 8, paddingVertical: 4 }}>
                <Check size={12} color="#1d4ed8" strokeWidth={2.5} />
                <Text style={{ fontSize: 11, color: '#1d4ed8' }}>{picked.size} date{picked.size > 1 ? 's' : ''} selected</Text>
                <Pressable onPress={() => setPicked(new Set())} hitSlop={8} style={{ marginLeft: 4 }} accessibilityLabel="Clear selection">
                  <Text style={{ fontSize: 14, color: '#1d4ed8' }}>×</Text>
                </Pressable>
              </View>
            )}
          </View>

          {/* Side list — off-days in the visible month */}
          <View style={{ flex: twoCol ? 1 : undefined }}>
            {holidaysMonth.length > 0 && (
              <View style={{ marginBottom: 12 }}>
                <Text style={{ fontSize: 12, fontWeight: '600', color: gray[500], letterSpacing: 0.5, marginBottom: 6 }}>PUBLIC HOLIDAYS</Text>
                <View style={{ gap: 4 }}>
                  {holidaysMonth.map(([d, name]) => (
                    <View key={d} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: '#fef2f2', borderWidth: 1, borderColor: '#fecaca', borderRadius: 8, paddingHorizontal: 10, paddingVertical: 4 }}>
                      <Text style={{ fontSize: 10, fontWeight: '700', letterSpacing: 0.8, color: '#b91c1c' }}>{format(parseISO(d), 'EEE, MMM d').toUpperCase()}</Text>
                      <Text style={{ flex: 1, fontSize: 11, color: '#b91c1c' }} numberOfLines={1}>{name}</Text>
                    </View>
                  ))}
                </View>
              </View>
            )}
            <Text style={{ fontSize: 12, fontWeight: '600', color: gray[500], letterSpacing: 0.5, marginBottom: 8 }}>
              {`OFF-DAYS IN ${format(cursor, 'MMMM yyyy').toUpperCase()}`}
              <Text style={{ color: gray[400], fontWeight: '400', letterSpacing: 0 }}>{` (${upcomingMonth.reduce((s, [, l]) => s + l.length, 0)})`}</Text>
            </Text>
            {upcomingMonth.length === 0 ? (
              <Text style={{ fontSize: 12, color: gray[400] }}>No off-days this month yet. Tap calendar dates + pick staff below to add some.</Text>
            ) : (
              <ScrollView style={{ maxHeight: 288 }} nestedScrollEnabled contentContainerStyle={{ gap: 8 }}>
                {upcomingMonth.map(([d, list]) => (
                  <View key={d} style={{ backgroundColor: gray[50], borderRadius: 8, paddingHorizontal: 10, paddingVertical: 6 }}>
                    <Text style={{ fontSize: 10, fontWeight: '700', color: gray[500], letterSpacing: 0.8, marginBottom: 4 }}>{format(parseISO(d), 'EEE, MMM d').toUpperCase()}</Text>
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 4 }}>
                      {list.map(e => (
                        <View key={e.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: '#fef3c7', borderWidth: 1, borderColor: '#fde68a', borderRadius: 999, paddingLeft: 8, paddingRight: 4, paddingVertical: 2 }}>
                          <Text style={{ fontSize: 11, fontWeight: '500', color: '#92400e' }}>{e.memberName}</Text>
                          <Pressable onPress={() => delOff.mutate({ tenantId, id: e.id })} hitSlop={8} accessibilityLabel="Remove">
                            <X size={12} color="#b45309" strokeWidth={2.5} />
                          </Pressable>
                        </View>
                      ))}
                    </View>
                  </View>
                ))}
              </ScrollView>
            )}
          </View>
        </View>
      </SettingCard>

      {/* ── Staff picker + apply ─────────────────────────────────────────────── */}
      <SettingCard plan="team_driver" title="Apply off-days" subtitle="Pick which staff to mark as off on the selected dates.">
        <View style={{ gap: 12 }}>
          <View>
            <Text style={{ fontSize: 11, fontWeight: '600', color: gray[500], letterSpacing: 0.5, marginBottom: 6 }}>STAFF</Text>
            {pickable.length === 0 ? (
              <Text style={{ fontSize: 12, color: gray[400] }}>No staff yet. Add team members under Settings → Team first.</Text>
            ) : (
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                {pickable.map(s => {
                  const on = pickedStaff.has(s.id)
                  return (
                    <Pressable key={s.id} onPress={() => toggleStaff(s.id)}
                      style={{ paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999, borderWidth: 1, borderColor: on ? blue : gray[200], backgroundColor: on ? blue : '#fff' }}>
                      <Text style={{ fontSize: 12, fontWeight: '500', color: on ? '#fff' : gray[600] }}>
                        {s.full_name}
                        {s.role === 'driver' && <Text style={{ fontSize: 9, opacity: 0.7 }}> (D)</Text>}
                      </Text>
                    </Pressable>
                  )
                })}
              </View>
            )}
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 8 }}>
            <View style={{ flex: 1 }}>
              <Input label="Reason (optional)" value={note} onChangeText={setNote} placeholder="e.g. Annual leave, MC" />
            </View>
            <Button variant="primary" size="sm" icon={Check} onPress={onApply} loading={addOff.isPending}
              disabled={!picked.size || !pickedStaff.size} style={{ paddingVertical: 10 }}>
              {`Apply (${picked.size}×${pickedStaff.size})`}
            </Button>
          </View>
        </View>
      </SettingCard>
    </View>
  )
}
