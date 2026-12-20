// Settings → Team dialogs, as the web's StaffEditModal, DeleteStaffModal and
// LeaverJobsModal: edit a member (photo, names, phone, ID, vehicle, role,
// rank, documents, last working day, new PIN, remove), the delete check that
// blocks anyone with jobs on record, and the jobs after a leaver's last day
// (dry-run reassignment per day through admin-reassign-day, then move).
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { format, parseISO } from 'date-fns';
import { Image } from 'expo-image';
import { ChevronLeft, ChevronRight, KeyRound, Trash2, X } from 'lucide-react-native';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { KeyboardAvoidingView, Linking, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Input, Select } from '../../form';
import { supabase } from '../../supabase';
import { blue, gray, useKeyboardHeight } from '../../ui';
import type { StaffMember } from '../../web/types';
import { Button, Spinner } from './common';
import { StaffDocsEditor } from './StaffDocs';

const ROLE_OPTS = [{ value: 'cleaner', label: 'Team' }, { value: 'driver', label: 'Driver' }]
const RANK_OPTS = [{ value: 'senior', label: 'Senior' }, { value: 'junior', label: 'Junior' }]

/** The web's fixed max-w-md dialog: header, scrolling body, footer. */
function Dialog({ header, onClose, children, footer, after }: { header: ReactNode; onClose: () => void; children: ReactNode; footer: ReactNode; after?: ReactNode }) {
  const insets = useSafeAreaInsets()
  const kb = useKeyboardHeight()
  return (
    <Modal transparent animationType="fade" visible onRequestClose={onClose}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1, paddingBottom: Platform.OS === 'android' ? kb : 0 }}>
        <View style={[m.dim, { paddingTop: insets.top + 16, paddingBottom: insets.bottom + 16 }]}>
          <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
          <View style={m.box}>
            <View style={m.head}>
              <View style={{ flex: 1, minWidth: 0 }}>{header}</View>
              <Pressable onPress={onClose} hitSlop={8} style={{ padding: 6 }} accessibilityLabel="Close"><X size={16} color={gray[400]} /></Pressable>
            </View>
            <ScrollView style={{ flexShrink: 1 }} contentContainerStyle={{ paddingHorizontal: 20, paddingVertical: 16, gap: 12 }} keyboardShouldPersistTaps="handled">
              {children}
            </ScrollView>
            <View style={m.foot}>{footer}</View>
            {after}
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  )
}

const keyOf = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

/** The web's StopDateCalendar with allowToday / pickedLabel / emptyLabel (the
 *  app's Shell copy has only the Stop-bookings wording, so a local copy). */
function StopDateCalendar({ value, todayKey, onPick, allowToday = false, pickedLabel, emptyLabel }: {
  value: string; todayKey: string; onPick: (key: string) => void
  allowToday?: boolean; pickedLabel?: (day: string) => ReactNode; emptyLabel?: string
}) {
  const [month, setMonth] = useState(() => {
    const base = value ? new Date(`${value}T00:00:00`) : new Date()
    return new Date(base.getFullYear(), base.getMonth(), 1)
  })
  const thisMonth = (() => { const t = new Date(); return new Date(t.getFullYear(), t.getMonth(), 1) })()
  const canPrev = month > thisMonth
  const first = month.getDay()
  const daysIn = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate()
  const cells: Array<Date | null> = [
    ...Array.from({ length: first }, () => null),
    ...Array.from({ length: daysIn }, (_, i) => new Date(month.getFullYear(), month.getMonth(), i + 1)),
  ]
  while (cells.length % 7) cells.push(null)
  const step = (n: number) => setMonth(mm => new Date(mm.getFullYear(), mm.getMonth() + n, 1))
  const picked = value ? new Date(`${value}T00:00:00`) : null
  const dayText = picked ? picked.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }) : ''
  return (
    <View style={m.cal}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
        <Pressable disabled={!canPrev} onPress={() => step(-1)} style={[m.calNav, !canPrev && { opacity: 0.3 }]} accessibilityLabel="Previous month"><ChevronLeft size={16} color={gray[600]} /></Pressable>
        <Text style={{ fontSize: 14, fontWeight: '600', color: gray[900] }}>{month.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })}</Text>
        <Pressable onPress={() => step(1)} style={m.calNav} accessibilityLabel="Next month"><ChevronRight size={16} color={gray[600]} /></Pressable>
      </View>
      <View style={{ flexDirection: 'row' }}>
        {['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((d, i) => <Text key={i} style={m.calHead}>{d}</Text>)}
      </View>
      {Array.from({ length: cells.length / 7 }, (_, r) => (
        <View key={r} style={{ flexDirection: 'row' }}>
          {cells.slice(r * 7, r * 7 + 7).map((d, i) => {
            if (!d) return <View key={i} style={{ flex: 1, height: 36 }} />
            const k = keyOf(d)
            const off = allowToday ? k < todayKey : k <= todayKey
            const on = k === value
            const isToday = k === todayKey
            return (
              <Pressable key={i} disabled={off} onPress={() => onPick(k)} style={{ flex: 1, height: 36, alignItems: 'center', justifyContent: 'center' }}>
                <View style={[m.calDay, on && { backgroundColor: blue }, isToday && !on && { borderWidth: 1, borderColor: gray[300] }]}>
                  <Text style={{ fontSize: 13, color: on ? '#fff' : off ? gray[300] : gray[800], fontWeight: on ? '600' : '400' }}>{d.getDate()}</Text>
                </View>
              </Pressable>
            )
          })}
        </View>
      ))}
      <View style={{ marginTop: 8, paddingTop: 8, borderTopWidth: 1, borderTopColor: gray[100] }}>
        <Text style={{ fontSize: 12.5, textAlign: 'center', color: picked ? gray[700] : gray[400] }}>
          {picked
            ? (pickedLabel ? pickedLabel(dayText) : <>Customers can book from <Text style={{ fontWeight: '700', color: gray[900] }}>{dayText}</Text></>)
            : (emptyLabel ?? 'Pick the first date customers can book')}
        </Text>
      </View>
    </View>
  )
}

const Link = ({ onPress, children, color = blue }: { onPress: () => void; children: ReactNode; color?: string }) => (
  <Pressable onPress={onPress} hitSlop={6}><Text style={{ fontSize: 12, fontWeight: '600', color }}>{children}</Text></Pressable>
)

// ─── STAFF EDIT MODAL ─────────────────────────────────────────────────────────
// Edit an existing team member's details (full name, nickname, phone, ID, role).
// The nickname (`full_name`) is the display key used across the app, so it stays
// required; everything else is optional.
export function StaffEditModal({ member, saving, todayKey, onSave, onClose, onRegeneratePin, onRemove }: {
  member: StaffMember
  saving: boolean
  todayKey: string
  /** Sets a fresh 6-digit login PIN and resolves with it. */
  onRegeneratePin?: () => Promise<string>
  /** Opens the delete dialog (which blocks anyone with jobs on record). */
  onRemove?: () => void
  onSave: (updates: Partial<StaffMember>) => Promise<void>
  onClose: () => void
}) {
  const [d, setD] = useState({
    legal_name: member.legal_name ?? '',
    full_name: member.full_name ?? '',
    phone: member.phone ?? '',
    ic_number: member.ic_number ?? '',
    vehicle_number: member.vehicle_number ?? '',
    role: member.role,
    seniority: member.seniority === 'junior' ? 'junior' as const : 'senior' as const,
  })
  // Last working day (notice period). '' = not leaving.
  const [lastDay, setLastDay] = useState(member.last_working_date ?? '')
  const [pickingDay, setPickingDay] = useState(false)
  // Their profile photo (set in the staff app / staff page). Admin can only
  // take it off; it goes on Save.
  const [photoGone, setPhotoGone] = useState(false)
  const [photoBroken, setPhotoBroken] = useState(false)
  const photo = !photoGone && !photoBroken ? member.avatar_url || null : null
  const [pin, setPin] = useState(member.login_pin ?? '')
  const [pinBusy, setPinBusy] = useState(false)
  const [pinNew, setPinNew] = useState(false)
  const newPin = async () => {
    if (!onRegeneratePin || pinBusy) return
    setPinBusy(true)
    try { setPin(await onRegeneratePin()); setPinNew(true) } catch { /* alerted */ } finally { setPinBusy(false) }
  }
  const save = () => {
    const nickname = d.full_name.trim() || d.legal_name.trim()
    if (!nickname) return
    onSave({
      full_name: nickname,
      legal_name: d.legal_name.trim() || undefined,
      phone: d.phone.trim() || undefined,
      ic_number: d.ic_number.trim() || undefined,
      // Vehicle number only for drivers; cleared when switched to Team.
      vehicle_number: d.role === 'driver' ? (d.vehicle_number.trim() || null) : null,
      role: d.role,
      // Rank follows the role.
      seniority: d.role === 'cleaner' ? d.seniority : 'senior',
      last_working_date: lastDay || null,
      ...(photoGone ? { avatar_url: null } : {}),
    } as Partial<StaffMember>).catch(() => { /* alerted */ })
  }
  const lastDayLabel = (k: string) => format(parseISO(k), 'EEE, d MMM yyyy')
  return (
    <Dialog onClose={onClose}
      header={<Text style={{ fontWeight: '700', fontSize: 14, color: gray[900] }}>Edit staff</Text>}
      footer={<>
        {onRegeneratePin && (
          <Pressable onPress={newPin} disabled={pinBusy} accessibilityLabel="Regenerate PIN" hitSlop={4} style={{ padding: 6, opacity: pinBusy ? 0.5 : 1 }}>
            <KeyRound size={16} color={gray[500]} strokeWidth={2} />
          </Pressable>
        )}
        {onRemove && (
          <Pressable onPress={onRemove} accessibilityLabel="Remove" hitSlop={4} style={{ padding: 6 }}>
            <Trash2 size={16} color={gray[400]} strokeWidth={2} />
          </Pressable>
        )}
        {pinNew && (
          <Text style={{ fontSize: 11.5, color: gray[500] }} numberOfLines={1}>
            New PIN <Text style={{ fontWeight: '700', letterSpacing: 2, color: gray[800], fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace' }}>{pin}</Text>
          </Text>
        )}
        <View style={{ flex: 1 }} />
        <Button variant="secondary" size="sm" onPress={onClose}>Cancel</Button>
        <Button variant="primary" size="sm" onPress={save} loading={saving}>Save</Button>
      </>}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        {photo ? (
          <Pressable onPress={() => Linking.openURL(photo)} accessibilityLabel="Open full size">
            <Image source={{ uri: photo }} onError={() => setPhotoBroken(true)}
              style={{ width: 56, height: 56, borderRadius: 28, borderWidth: 1, borderColor: gray[200] }} contentFit="cover" />
          </Pressable>
        ) : (
          <View style={{ width: 56, height: 56, borderRadius: 28, backgroundColor: gray[100], alignItems: 'center', justifyContent: 'center' }}>
            <Text style={{ fontSize: 18, fontWeight: '700', color: gray[500] }}>{(d.full_name.trim() || d.legal_name.trim() || '?').slice(0, 1).toUpperCase()}</Text>
          </View>
        )}
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={{ fontSize: 12, fontWeight: '600', color: gray[700] }}>Profile photo</Text>
          {photo ? (
            <Link onPress={() => setPhotoGone(true)} color="#ef4444">Remove photo</Link>
          ) : photoGone ? (
            <Text style={{ fontSize: 11.5, color: gray[500] }}>
              Removed when you save.{' '}
              <Text onPress={() => setPhotoGone(false)} style={{ fontSize: 12, fontWeight: '600', color: blue }}>Undo</Text>
            </Text>
          ) : (
            <Text style={{ fontSize: 11.5, color: gray[500] }}>None yet. They can add one by tapping their picture in the staff app.</Text>
          )}
        </View>
      </View>
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <Input label="Full name" value={d.legal_name} onChangeText={t => setD(v => ({ ...v, legal_name: t }))} />
        <Input label="Nickname" value={d.full_name} onChangeText={t => setD(v => ({ ...v, full_name: t }))} />
      </View>
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <Input label="Phone" value={d.phone} keyboardType="phone-pad" onChangeText={t => setD(v => ({ ...v, phone: t }))} />
        <Input label="ID" value={d.ic_number} onChangeText={t => setD(v => ({ ...v, ic_number: t }))} />
      </View>
      {d.role === 'driver' && (
        <View style={{ flexDirection: 'row' }}>
          <Input label="Vehicle number" value={d.vehicle_number} onChangeText={t => setD(v => ({ ...v, vehicle_number: t }))} />
        </View>
      )}
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <Select label="Role" title="ROLE" value={d.role} options={ROLE_OPTS} onChange={v => setD(x => ({ ...x, role: v as StaffMember['role'] }))} />
        {d.role === 'cleaner' && (
          <Select label="Rank" title="RANK" value={d.seniority} options={RANK_OPTS} onChange={v => setD(x => ({ ...x, seniority: v as 'senior' | 'junior' }))} />
        )}
      </View>
      <StaffDocsEditor memberId={member.id} />
      {member.is_active !== false && (
        <View style={{ paddingTop: 8, borderTopWidth: 1, borderTopColor: gray[100] }}>
          <Text style={{ fontSize: 12, fontWeight: '600', color: gray[700], marginBottom: 4 }}>Resigning</Text>
          {lastDay && !pickingDay ? (
            <View style={{ borderRadius: 12, backgroundColor: '#fef2f2', paddingHorizontal: 12, paddingVertical: 10 }}>
              <Text style={{ fontSize: 13, color: gray[800] }}>Last working day: <Text style={{ fontWeight: '700' }}>{lastDayLabel(lastDay)}</Text></Text>
              <Text style={{ fontSize: 11.5, color: gray[500], marginTop: 2 }}>
                After this day they aren't counted in the team, so customers can't book more than the rest of the team can cover. The night after, their account turns off.
              </Text>
              <View style={{ flexDirection: 'row', gap: 12, marginTop: 6 }}>
                <Link onPress={() => setPickingDay(true)}>Change date</Link>
                <Link onPress={() => setLastDay('')} color={gray[500]}>Not leaving any more</Link>
              </View>
            </View>
          ) : pickingDay ? (
            <View>
              <StopDateCalendar value={lastDay} todayKey={todayKey} allowToday
                onPick={k => { setLastDay(k); setPickingDay(false) }}
                emptyLabel="Pick their last day at work"
                pickedLabel={day => <>Last day at work: <Text style={{ fontWeight: '700', color: gray[900] }}>{day}</Text></>} />
              <View style={{ marginTop: 6 }}><Link onPress={() => setPickingDay(false)} color={gray[500]}>Cancel</Link></View>
            </View>
          ) : (
            <Link onPress={() => setPickingDay(true)}>Set last working day…</Link>
          )}
        </View>
      )}
    </Dialog>
  )
}

// ─── DELETE STAFF ─────────────────────────────────────────────────────────────
// Deleting a member cascades away every booking_assignments row she is on —
// past, completed jobs included — so an old job card would show no cleaner.
// Anyone who has ever been on a job can therefore only be switched to
// Inactive; Delete is for someone added by mistake who never did a job.
export function DeleteStaffModal({ tenantId, member, onClose, onDelete, onDeactivate }: {
  tenantId: string; member: StaffMember
  onClose: () => void; onDelete: () => Promise<void>; onDeactivate: () => Promise<void>
}) {
  const { data: jobCount, isLoading, error } = useQuery({
    queryKey: ['staff-job-count', tenantId, member.id],
    queryFn: async () => {
      const ids = [member.id]
      const [a, b, c] = await Promise.all([
        supabase.from('booking_assignments').select('id', { count: 'exact', head: true }).eq('tenant_id', tenantId).in('team_member_id', ids),
        supabase.from('booking_assignments').select('id', { count: 'exact', head: true }).eq('tenant_id', tenantId).in('pickup_driver_id', ids),
        supabase.from('booking_assignments').select('id', { count: 'exact', head: true }).eq('tenant_id', tenantId).in('send_driver_id', ids),
      ])
      const err = a.error ?? b.error ?? c.error
      if (err) throw err
      return (a.count ?? 0) + (b.count ?? 0) + (c.count ?? 0)
    },
    staleTime: 0,
  })
  const [busy, setBusy] = useState(false)
  const blocked = (jobCount ?? 0) > 0
  const act = async (fn: () => Promise<void>) => { setBusy(true); try { await fn() } catch { /* alerted */ } finally { setBusy(false) } }
  const P = ({ children }: { children: ReactNode }) => <Text style={{ fontSize: 13, color: gray[700], lineHeight: 18 }}>{children}</Text>
  const Li = ({ children }: { children: ReactNode }) => (
    <View style={{ flexDirection: 'row', gap: 8, paddingLeft: 6 }}><Text style={{ fontSize: 13, color: gray[700] }}>•</Text><Text style={{ flex: 1, fontSize: 13, color: gray[700], lineHeight: 18 }}>{children}</Text></View>
  )
  const Bd = ({ children }: { children: ReactNode }) => <Text style={{ fontWeight: '700' }}>{children}</Text>

  return (
    <Dialog onClose={onClose}
      header={<Text style={{ fontWeight: '700', fontSize: 14, color: gray[900] }} numberOfLines={2}>Delete {member.full_name}?</Text>}
      footer={<>
        <View style={{ flex: 1 }} />
        <Button variant="secondary" size="sm" onPress={onClose}>Cancel</Button>
        {blocked || error ? (
          member.is_active !== false && !error && (
            <Button variant="primary" size="sm" loading={busy} onPress={() => act(onDeactivate)}>Switch to Inactive</Button>
          )
        ) : (
          <Button variant="danger" size="sm" loading={busy} disabled={isLoading} onPress={() => act(onDelete)}>Delete</Button>
        )}
      </>}>
      {isLoading ? (
        <View style={{ alignItems: 'center', paddingVertical: 16 }}><Spinner size={20} /></View>
      ) : error ? (
        <Text style={m.redBox}>Couldn't check {member.full_name}'s jobs, so deleting is blocked for now. Try again.</Text>
      ) : blocked ? (
        <View style={[m.redBoxV]}>
          <Text style={{ fontSize: 13, fontWeight: '600', color: '#b91c1c' }}>Can't delete — {member.full_name} has {jobCount} job{jobCount === 1 ? '' : 's'} on record.</Text>
          <Text style={{ fontSize: 13, color: '#b91c1c', marginTop: 2 }}>{member.is_active !== false ? 'Switch them to Inactive instead.' : 'They are already Inactive, which keeps their job history.'}</Text>
        </View>
      ) : null}
      <View style={{ borderRadius: 12, borderWidth: 1, borderColor: gray[200], paddingHorizontal: 12, paddingVertical: 10, gap: 8 }}>
        <Text style={{ fontSize: 12, fontWeight: '600', color: gray[900] }}>Please note</Text>
        <P>Deleting wipes their link to every job, including past completed ones.</P>
        <View style={{ gap: 4 }}>
          <Li><Bd>Job cards:</Bd> their name is removed from every booking they were on, past and future, done or not. An old completed job will then show no cleaner assigned, as if nobody did it.</Li>
          <Li><Bd>Driver routing:</Bd> if they were a driver, the record of which driver picked up or dropped off the team is cleared.</Li>
          <Li><Bd>What stays:</Bd> their chat messages, which keep their name; the booking itself, its photos, cash bills and invoices.</Li>
          <Li><Bd>This can't be undone.</Bd> Adding them back creates a new person with no history.</Li>
        </View>
        <Text style={{ fontSize: 13, color: gray[500], lineHeight: 18 }}>Use <Text style={{ fontWeight: '700', color: gray[700] }}>Inactive</Text> for anyone who leaves. Keep Delete for someone added by mistake who never did a job.</Text>
      </View>
    </Dialog>
  )
}

// ─── LEAVER JOBS ──────────────────────────────────────────────────────────────
// Jobs a resigning member is still on AFTER her last working day. Cleaners:
// each day is dry-run through admin-reassign-day in its narrow mode (only her
// jobs get a new crew, everyone else's stays), so the office sees who would
// take over — or that the rest of the team can't cover the day — before
// anything moves. Drivers aren't engine-assigned, so theirs are only listed.
type LeaverJob = { appointment_id: string; date: string; time: string; customer: string; kind: string }
type DayPlan = { covered: boolean; jobs: Array<{ appointment_id: string; after: string[]; covered: boolean }>; error?: string }

async function invokeReassign(body: Record<string, unknown>): Promise<any> {
  const { data, error } = await supabase.functions.invoke('admin-reassign-day', { body })
  if (!error) return data
  // A 409 still carries the plan: read it off the response.
  try { const j = await (error as any).context?.json?.(); if (j) return { ...j, failed: true } } catch { /* fall through */ }
  return { error: error.message, failed: true }
}

export function LeaverJobsModal({ tenantId, member, lastDay, onClose }: {
  tenantId: string; member: StaffMember; lastDay: string; onClose: () => void
}) {
  const qc = useQueryClient()
  const isDriver = member.role === 'driver'
  const { data: jobs, isLoading, refetch } = useQuery({
    queryKey: ['leaver-jobs', tenantId, member.id, lastDay],
    queryFn: async (): Promise<LeaverJob[]> => {
      const { data: rows, error } = await supabase
        .from('booking_assignments')
        .select('appointment_id, kind, job_status, appt:appointments!inner(appointment_date)')
        .eq('tenant_id', tenantId).eq('team_member_id', member.id)
        .gt('appt.appointment_date', lastDay)
      if (error) throw error
      const open = (rows ?? []).filter((r: any) => r.job_status !== 'done')
      const ids = [...new Set(open.map((r: any) => r.appointment_id as string))]
      if (!ids.length) return []
      const { data: bk, error: bErr } = await supabase.from('bookings')
        .select('id, booking_date, start_time, customer_name, status')
        .eq('tenant_id', tenantId).in('id', ids)
      if (bErr) throw bErr
      const byId = new Map((bk ?? []).map((b: any) => [b.id as string, b]))
      return open
        .map((r: any) => ({ r, b: byId.get(r.appointment_id) }))
        .filter(({ b }) => b && !['cancelled', 'refunded'].includes(String(b.status)))
        .map(({ r, b }: any) => ({
          appointment_id: r.appointment_id, kind: r.kind,
          date: String(b.booking_date), time: String(b.start_time ?? '').slice(0, 5), customer: b.customer_name ?? '',
        }))
        .sort((a, c) => (a.date + a.time).localeCompare(c.date + c.time))
    },
  })
  const dates = useMemo(() => [...new Set((jobs ?? []).map(j => j.date))], [jobs])
  const [plans, setPlans] = useState<Record<string, DayPlan>>({})
  const [moving, setMoving] = useState(false)
  const [moved, setMoved] = useState(0)

  // Dry runs, one per day, as soon as the list is in.
  useEffect(() => {
    if (isDriver || !dates.length) return
    let gone = false
    void Promise.all(dates.map(async date => {
      const r = await invokeReassign({ tenantId, date, memberId: member.id })
      const plan: DayPlan = r?.plan
        ? { covered: !r.summary?.uncovered, jobs: r.plan }
        : { covered: false, jobs: [], error: r?.error ?? 'Could not check this day' }
      if (!gone) setPlans(p => ({ ...p, [date]: plan }))
    }))
    return () => { gone = true }
  }, [dates.join('|'), isDriver, member.id, tenantId]) // eslint-disable-line react-hooks/exhaustive-deps

  const coverable = dates.filter(d => plans[d]?.covered)
  const uncovered = dates.filter(d => plans[d] && !plans[d].covered)
  const checking = !isDriver && dates.some(d => !plans[d])

  const moveAll = async () => {
    setMoving(true)
    let n = 0
    for (const date of coverable) {
      const r = await invokeReassign({ tenantId, date, memberId: member.id, apply: true })
      if (r?.applied) n += r.summary?.jobs ?? 0
    }
    setMoved(mv => mv + n)
    setPlans({})
    qc.invalidateQueries({ queryKey: ['assignments'] })
    await refetch()
    setMoving(false)
  }

  const fmtDay = (k: string) => format(parseISO(k), 'EEE, d MMM yyyy')
  const fmtTime = (t: string) => {
    const [h, mm] = t.split(':').map(Number)
    if (!Number.isFinite(h)) return ''
    return `${h % 12 || 12}${mm ? ':' + String(mm).padStart(2, '0') : ''}${h >= 12 ? 'pm' : 'am'}`
  }

  return (
    <Dialog onClose={onClose}
      header={<>
        <Text style={{ fontWeight: '700', fontSize: 14, color: gray[900] }}>{member.full_name}'s jobs after the last day</Text>
        <Text style={{ fontSize: 11.5, color: gray[500] }}>Last working day {fmtDay(lastDay)}</Text>
      </>}
      footer={<>
        <View style={{ flex: 1 }} />
        <Button variant="secondary" size="sm" onPress={onClose}>Close</Button>
        {!isDriver && !!jobs?.length && (
          <Button variant="primary" size="sm" onPress={moveAll} loading={moving}
            disabled={checking || moving || !coverable.length} style={{ flexShrink: 1 }}>
            {checking ? 'Checking…' : coverable.length
              ? `Move ${coverable.length === dates.length ? 'all' : coverable.length + ' day' + (coverable.length === 1 ? '' : 's')} to other staff`
              : 'Nothing can be moved'}
          </Button>
        )}
      </>}
      after={!isDriver && uncovered.length > 0 && coverable.length > 0 ? (
        <Text style={{ paddingHorizontal: 20, paddingBottom: 12, marginTop: -8, fontSize: 11, color: gray[500], textAlign: 'right' }}>Days marked “Not enough team” stay as they are.</Text>
      ) : undefined}>
      {moved > 0 && (
        <Text style={{ borderRadius: 12, backgroundColor: '#f0fdf4', color: '#15803d', fontSize: 13, paddingHorizontal: 12, paddingVertical: 8, overflow: 'hidden' }}>
          Moved {moved} job{moved === 1 ? '' : 's'} to other staff.
        </Text>
      )}
      {isLoading ? (
        <View style={{ alignItems: 'center', paddingVertical: 24 }}><Spinner size={22} /></View>
      ) : !jobs?.length ? (
        <Text style={{ fontSize: 13, color: gray[600], paddingVertical: 8 }}>
          Nothing to sort out — {member.full_name} has no jobs after {fmtDay(lastDay)}. New bookings after that day won't count them.
        </Text>
      ) : (
        <>
          <Text style={{ fontSize: 12.5, color: gray[600] }}>
            {isDriver
              ? 'Drivers are picked by hand: open each booking and choose another driver.'
              : 'Only these jobs get a new crew — everyone else keeps theirs.'}
          </Text>
          {dates.map(date => {
            const plan = plans[date]
            const dayJobs = (jobs ?? []).filter(j => j.date === date)
            return (
              <View key={date} style={{ borderRadius: 12, borderWidth: 1, paddingHorizontal: 12, paddingVertical: 10, borderColor: plan && !plan.covered ? '#fecaca' : gray[200], backgroundColor: plan && !plan.covered ? '#fef2f2' : '#fff' }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                  <Text style={{ fontSize: 13, fontWeight: '600', color: gray[900] }}>{fmtDay(date)}</Text>
                  {!isDriver && (
                    !plan ? <Spinner size={14} />
                      : plan.covered ? <Text style={{ fontSize: 11, fontWeight: '600', color: '#15803d' }}>Can be covered</Text>
                      : <Text style={{ fontSize: 11, fontWeight: '600', color: '#dc2626' }}>Not enough team</Text>
                  )}
                </View>
                <View style={{ marginTop: 4, gap: 2 }}>
                  {dayJobs.map(j => {
                    const after = plan?.jobs.find(p => p.appointment_id === j.appointment_id)
                    return (
                      <View key={j.appointment_id + j.kind} style={{ flexDirection: 'row', gap: 8 }}>
                        <Text style={{ fontSize: 12.5, color: gray[500], width: 48 }}>{fmtTime(j.time)}</Text>
                        <Text style={{ flex: 1, fontSize: 12.5, color: gray[700] }} numberOfLines={1}>{j.customer}</Text>
                        {after?.covered && <Text style={{ fontSize: 12.5, color: gray[500], flexShrink: 1 }} numberOfLines={1}>→ {after.after.join(' + ')}</Text>}
                      </View>
                    )
                  })}
                </View>
                {plan && !plan.covered && (
                  <Text style={{ fontSize: 11.5, color: '#dc2626', marginTop: 4 }}>
                    {plan.error ?? 'The rest of the team is already full this day. Move a booking, add cover, or contact the customer.'}
                  </Text>
                )}
              </View>
            )
          })}
        </>
      )}
    </Dialog>
  )
}

const m = StyleSheet.create({
  dim: { flex: 1, backgroundColor: 'rgba(0,0,0,0.4)', paddingHorizontal: 16, alignItems: 'center', justifyContent: 'center' },
  box: { width: '100%', maxWidth: 448, maxHeight: '100%', backgroundColor: '#fff', borderRadius: 16, overflow: 'hidden' },
  head: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 20, paddingVertical: 14, borderBottomWidth: 1, borderBottomColor: gray[100] },
  foot: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 20, paddingVertical: 14, borderTopWidth: 1, borderTopColor: gray[100] },
  redBox: { borderRadius: 12, backgroundColor: '#fef2f2', color: '#b91c1c', fontSize: 13, paddingHorizontal: 12, paddingVertical: 8, overflow: 'hidden' },
  redBoxV: { borderRadius: 12, backgroundColor: '#fef2f2', paddingHorizontal: 12, paddingVertical: 10 },
  cal: { marginTop: 8, borderRadius: 12, borderWidth: 1, borderColor: gray[200], backgroundColor: '#fff', padding: 12 },
  calNav: { width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  calHead: { flex: 1, textAlign: 'center', fontSize: 11, fontWeight: '500', color: gray[400], paddingVertical: 4 },
  calDay: { width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center' },
});
