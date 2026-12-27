// Settings → Team, as the web's TeamSettings: Team & Driver switch, collect
// payment on-site (with bank details / QR), late job alerts, Complete button
// wait, arrival photo, Customer Chat, the staff dashboard address, and the
// team list (add, edit, Active / Inactive, PINs, delete, leavers).
import { format, parseISO } from 'date-fns';
import { Camera, Check, Copy, MessageSquare, Pencil, Plus, Timer } from 'lucide-react-native';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Linking, Platform, Pressable, Text, View } from 'react-native';
import { tell } from '../../dialogs';
import { Input, Label, Select } from '../../form';
import { supabase } from '../../supabase';
import { blue, gray } from '../../ui';
import { useSettings, useTenant, useUpdateSettings } from '../../web/data';
import { prefetchStaffDocs } from '../../web/settingsStaffDocs';
import { useCreateStaff, useDeactivateStaff, useDeleteStaff, useSetStaffPin, useStaff, useTenantDomains, useUpdateStaff } from '../../web/settingsData';
import type { StaffMember } from '../../web/types';
import { CollectPaymentBank } from './CollectPaymentBank';
import { Button, c, copyText, Field, Loading, SectionColumn, SettingCard, Spinner, Toggle } from './common';
import { DeleteStaffModal, LeaverJobsModal, StaffEditModal } from './TeamModals';

// The platform's own domain (web lib/tenantHost PLATFORM_BASE_DOMAIN).
const PLATFORM_BASE_DOMAIN = 'giokx.com'

/** Drop the www. form when its root is also present — they serve the same site,
 *  so listing both is noise. */
function canonicalDomains(list: string[]): string[] {
  return list.filter(d => !(d.startsWith('www.') && list.includes(d.slice(4))))
}

const ROLE_OPTS = [{ value: 'cleaner', label: 'Team' }, { value: 'driver', label: 'Driver' }]
const RANK_OPTS = [{ value: 'senior', label: 'Senior' }, { value: 'junior', label: 'Junior' }]
const MONO = Platform.OS === 'ios' ? 'Menlo' : 'monospace'

const Title = ({ children }: { children: ReactNode }) => <Text style={{ fontSize: 14, fontWeight: '500', color: gray[800] }}>{children}</Text>;
const Hint = ({ children, style }: { children: ReactNode; style?: any }) => <Text style={[c.hint, style]}>{children}</Text>;

/** A label + description on the left and a switch on the right (web flex row). */
function AlertRow({ title, desc, on, onChange, first }: { title: string; desc: string; on: boolean; onChange: (v: boolean) => void; first?: boolean }) {
  return (
    <View style={[{ flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12, paddingVertical: 4 },
      !first && { marginTop: 12, paddingTop: 12, borderTopWidth: 1, borderTopColor: gray[100] }]}>
      <View style={{ flex: 1 }}>
        <Title>{title}</Title>
        <Hint style={{ marginTop: 2 }}>{desc}</Hint>
      </View>
      <Toggle on={on} onChange={onChange} />
    </View>
  )
}

export function TeamSettings({ tenantId }: { tenantId: string }) {
  const { data: s, isLoading } = useSettings(tenantId)
  const update = useUpdateSettings()
  const { data: members = [], isLoading: membersLoading } = useStaff(tenantId)
  // Everyone's documents (and pictures) ready before an Edit staff opens.
  const qcDocs = useQueryClient()
  const memberIdsKey = members.map(m => m.id).join(',')
  useEffect(() => { if (memberIdsKey) prefetchStaffDocs(qcDocs, memberIdsKey.split(',')) }, [memberIdsKey, qcDocs])
  const { data: tenant } = useTenant(tenantId)
  const { data: customDomains = [] } = useTenantDomains(tenantId)
  const createStaff = useCreateStaff()
  const updateStaff = useUpdateStaff()
  const deactivateStaff = useDeactivateStaff()
  const deleteStaff = useDeleteStaff()
  const setPin = useSetStaffPin()
  // Complete lock minutes: typed into, saved on a pause (as "Days ahead").
  const [lockMin, setLockMin] = useState<string | null>(null)
  const lockTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const saveLockMin = (raw: string) => {
    setLockMin(raw)
    if (lockTimer.current) clearTimeout(lockTimer.current)
    lockTimer.current = setTimeout(() => {
      const n = Math.min(480, Math.max(1, Math.floor(Number(raw) || 0)))
      update.mutateAsync({ tenantId, updates: { complete_lock_minutes: n } })
        .catch((e: any) => { void tell(e?.message ?? 'Failed to save') })
    }, 600)
  }

  const [draft, setDraft] = useState<{ legal_name: string; full_name: string; phone: string; ic_number: string; vehicle_number: string; role: StaffMember['role']; seniority: 'senior' | 'junior' }>({ legal_name: '', full_name: '', phone: '', ic_number: '', vehicle_number: '', role: 'cleaner', seniority: 'senior' })
  const [copied, setCopied] = useState<string | null>(null)
  const [editing, setEditing] = useState<StaffMember | null>(null)
  // The member whose jobs after her last working day are being checked.
  const [leaving, setLeaving] = useState<StaffMember | null>(null)
  // The member the bin was tapped on (delete dialog).
  const [removing, setRemoving] = useState<StaffMember | null>(null)
  const tz = s?.booking_timezone || 'Asia/Kuala_Lumpur'
  const todayKey = new Date().toLocaleDateString('en-CA', { timeZone: tz })

  const enabled = s?.team_driver_enabled ?? false

  // The staff URLs to display: the built-in subdomain and each custom domain.
  const staffUrls = (() => {
    const list: { label: string; url: string }[] = []
    if (tenant?.subdomain) {
      list.push({ label: 'Subdomain', url: `https://${tenant.subdomain}.${PLATFORM_BASE_DOMAIN}/staff` })
    }
    for (const d of canonicalDomains(customDomains)) list.push({ label: 'Custom domain', url: `https://${d}/staff` })
    return list
  })()

  const copyUrl = async (url: string) => {
    try { await copyText(url); setCopied(url); setTimeout(() => setCopied(null), 1500) }
    catch { /* clipboard blocked — ignore */ }
  }

  const addMember = async () => {
    // The nickname is the display key (shown everywhere). Fall back to the full
    // name if only that was filled, so a member never lands without a name.
    const nickname = draft.full_name.trim() || draft.legal_name.trim()
    if (!nickname) return
    await createStaff.mutateAsync({
      tenant_id: tenantId,
      full_name: nickname,
      legal_name: draft.legal_name.trim() || undefined,
      phone: draft.phone.trim() || undefined,
      ic_number: draft.ic_number.trim() || undefined,
      // Vehicle number only applies to drivers.
      vehicle_number: draft.role === 'driver' ? (draft.vehicle_number.trim() || undefined) : undefined,
      role: draft.role,
      // Rank is a cleaner thing — drivers are never half of a cleaning pair.
      seniority: draft.role === 'cleaner' ? draft.seniority : undefined,
      is_active: true,
    }).catch((e: any) => { void tell(e?.message ?? 'Failed to add member') })
    setDraft({ legal_name: '', full_name: '', phone: '', ic_number: '', vehicle_number: '', role: 'cleaner', seniority: 'senior' })
  }

  const toggleActive = async (m: StaffMember) => {
    // Re-activating is a plain flag flip.
    if (!m.is_active) {
      // Taken back on after leaving: a last day already behind us would only
      // switch her off again tonight, so it goes.
      const lapsed = !!m.last_working_date && m.last_working_date < todayKey
      await updateStaff.mutateAsync({ id: m.id, updates: { is_active: true, ...(lapsed ? { last_working_date: null } : {}) } })
        .catch((e: any) => { void tell(e?.message ?? 'Failed to update') })
      return
    }
    // Switching OFF (resigned / fired): flip the flag AND detach them from all
    // upcoming, not-yet-completed jobs — past / finished jobs stay for the record.
    const tz = s?.booking_timezone || 'Asia/Kuala_Lumpur'
    const today = new Date().toLocaleDateString('en-CA', { timeZone: tz })
    await deactivateStaff.mutateAsync({ tenantId, staffId: m.id, today })
      .catch((e: any) => { void tell(e?.message ?? 'Failed to update'); throw e })
    // Push an instant logout to their live dashboard via their personal topic.
    // The server's per-request is_active re-check is the fallback if offline.
    const ch = supabase.channel(`tenant-${tenantId}-staff-${m.id}`)
    ch.subscribe(status => {
      if (status !== 'SUBSCRIBED') return
      ch.send({ type: 'broadcast', event: 'force_logout', payload: {} })
        .finally(() => { supabase.removeChannel(ch) })
    })
  }

  const regeneratePin = async (m: StaffMember) => {
    // Always exactly 6 digits, leading zeros preserved (e.g. 013839).
    const pin = String(Math.floor(Math.random() * 1_000_000)).padStart(6, '0')
    await setPin.mutateAsync({ memberId: m.id, pin }).catch((e: any) => { void tell(e?.message ?? 'Failed to set PIN'); throw e })
    return pin
  }

  if (isLoading) return <Loading />

  const row = (m: StaffMember) => (
    <View key={m.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10, borderTopWidth: 1, borderTopColor: gray[100] }}>
      <View style={{ flex: 1, minWidth: 0 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          <Text style={{ fontSize: 14, fontWeight: '500', color: gray[800], flexShrink: 1 }} numberOfLines={1}>{m.full_name}</Text>
          {m.role === 'cleaner' && (
            <Text style={{ fontSize: 10, fontWeight: '600', paddingHorizontal: 6, paddingVertical: 2, borderRadius: 999, overflow: 'hidden',
              backgroundColor: m.seniority === 'junior' ? '#fef3c7' : '#f1f5f9', color: m.seniority === 'junior' ? '#b45309' : '#475569' }}>
              {m.seniority === 'junior' ? 'Junior' : 'Senior'}
            </Text>
          )}
          {m.is_active !== false && m.last_working_date && m.last_working_date >= todayKey && (
            <Pressable onPress={() => setLeaving(m)} accessibilityLabel="Check their jobs after the last day">
              <Text style={{ fontSize: 10, fontWeight: '600', paddingHorizontal: 6, paddingVertical: 2, borderRadius: 999, overflow: 'hidden', backgroundColor: '#fef2f2', color: '#dc2626' }}>
                Leaving · last day {format(parseISO(m.last_working_date), 'd MMM yyyy')}
              </Text>
            </Pressable>
          )}
        </View>
        <Text style={{ fontSize: 12, color: gray[500] }} numberOfLines={1}>{[m.legal_name, m.ic_number, m.vehicle_number, m.phone].filter(Boolean).join(' · ')}</Text>
      </View>
      <Text style={{ fontSize: 12, fontFamily: MONO, fontWeight: '600', letterSpacing: 2, color: gray[700], backgroundColor: gray[100], borderRadius: 4, paddingHorizontal: 6, paddingVertical: 2, overflow: 'hidden' }}
        accessibilityLabel="Login PIN">
        {m.login_pin || '— — — — — —'}
      </Text>
      <Pressable onPress={() => { void toggleActive(m).catch(() => {}) }} hitSlop={4}>
        <Text style={{ fontSize: 11, fontWeight: '600', paddingHorizontal: 8, paddingVertical: 2, borderRadius: 999, overflow: 'hidden',
          backgroundColor: m.is_active ? '#dcfce7' : gray[100], color: m.is_active ? '#15803d' : gray[500] }}>
          {m.is_active ? 'Active' : 'Inactive'}
        </Text>
      </Pressable>
      <Pressable onPress={() => setEditing(m)} accessibilityLabel="Edit" hitSlop={4} style={{ padding: 6, borderRadius: 8 }}>
        <Pencil size={16} color={gray[500]} strokeWidth={2} />
      </Pressable>
    </View>
  )
  const sectionHeader = (label: string, count: number, first: boolean) => (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingTop: first ? 0 : 12, paddingBottom: 6 }}>
      <Text style={{ fontSize: 10, fontWeight: '700', letterSpacing: 1, color: gray[400] }}>{label.toUpperCase()}</Text>
      <Text style={{ fontSize: 10, fontWeight: '600', color: gray[400], backgroundColor: gray[100], borderRadius: 999, paddingHorizontal: 6, overflow: 'hidden' }}>{count}</Text>
    </View>
  )

  return (
    <SectionColumn>
      <SettingCard plan="team_driver" title="Team & Driver Assignment" subtitle="Assign team members and drivers to jobs on the calendar Day view, and let them log in to a staff dashboard with a PIN"
        action={<Toggle on={enabled} onChange={v => update.mutateAsync({ tenantId, updates: { team_driver_enabled: v } })} />}>
        <View>
          <Text style={c.rowLabel}>Enable Team & Driver features</Text>
          <Hint style={{ marginTop: 2 }}>When off, the calendar and cards stay exactly as they are now.</Hint>
        </View>
      </SettingCard>

      {enabled && (
        <>
          <SettingCard plan="staff_collect" title="Collect payment on-site" subtitle="Let assigned staff take a balance-due payment from the staff dashboard — Cash (with a photo) or bank transfer. Recorded through the same billing as the admin."
            action={<Toggle on={(s as any)?.staff_collect_payment ?? false} onChange={v => update.mutateAsync({ tenantId, updates: { staff_collect_payment: v } as any })} />}>
            <View>
              <Title>Enable staff payment collection</Title>
              <Hint style={{ marginTop: 2 }}>Shows a “Collect payment” button on any job card with a balance due.</Hint>
            </View>
            {(s as any)?.staff_collect_payment && <CollectPaymentBank tenantId={tenantId} s={s} update={update} />}
          </SettingCard>

          <SettingCard plan="overdue_alerts" title="Late job alerts" subtitle="Alert the assigned team member when a job has not been started or finished on time. Sent to their phone — on the lock screen too, once they allow notifications.">
            <AlertRow first title="Job not started"
              desc="Once the team has tapped Arrived, alerts at the booking start time, then 5 and 10 minutes after, until they tap Start Job."
              on={s?.job_alert_start ?? true} onChange={v => update.mutateAsync({ tenantId, updates: { job_alert_start: v } })} />
            <AlertRow title="Job not finished"
              desc="Same three alerts, counted from when they tap Start Job plus the job length, until they tap Complete."
              on={s?.job_alert_finish ?? true} onChange={v => update.mutateAsync({ tenantId, updates: { job_alert_finish: v } })} />
            <AlertRow title="Ready for pick-up"
              desc="When the whole team taps Complete, alerts the pick-up driver every 5 minutes, up to 3 times, until they tap OK on the pop-up or tap On the way. A driver already on the way is alerted once; one already arrived, up to 3 times until they tap OK."
              on={s?.job_alert_pickup ?? true} onChange={v => update.mutateAsync({ tenantId, updates: { job_alert_pickup: v } })} />
            <AlertRow title="Driver has arrived"
              desc="After the team taps Complete, when the pick-up driver taps Arrived, alerts every team member on the job every 5 minutes, up to 3 times, until one of them taps OK."
              on={s?.job_alert_driver_arrived ?? true} onChange={v => update.mutateAsync({ tenantId, updates: { job_alert_driver_arrived: v } })} />
          </SettingCard>

          <SettingCard icon={Timer} plan="team_driver" title="Complete button wait" subtitle="Stop a job being marked Complete too soon after Start Job — usually a mis-tap or a shortcut."
            action={<Toggle on={s?.complete_lock_enabled ?? true} onChange={v => update.mutateAsync({ tenantId, updates: { complete_lock_enabled: v } })} />}>
            <View>
              <Title>Wait before Complete</Title>
              <Hint style={{ marginTop: 2 }}>
                The team's Complete button stays locked for this long after they tap Start Job, on the staff page and in the GiokX Business app. Turn off to allow Complete at any time.
              </Hint>
              {(s?.complete_lock_enabled ?? true) && (
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 12 }}>
                  <Field keyboardType="number-pad" value={lockMin ?? String(s?.complete_lock_minutes ?? 60)} onChangeText={saveLockMin} style={{ width: 112 }} />
                  <Text style={{ fontSize: 14, color: gray[500], flexShrink: 1 }}>minutes after Start Job</Text>
                </View>
              )}
            </View>
          </SettingCard>

          <SettingCard icon={Camera} plan="team_driver" title="Arrival photo" subtitle="Ask the team for a photo when they arrive, sent to the booking chat"
            action={<Toggle on={s?.arrive_photo_enabled ?? false} onChange={v => update.mutateAsync({ tenantId, updates: { arrive_photo_enabled: v } })} />}>
            <View>
              <Title>Photo on Arrived</Title>
              <Hint style={{ marginTop: 2 }}>
                In the GiokX Business app, the team member who taps Arrived first confirms and takes a photo. Arrived goes through once the photo is sent to the booking chat, and the rest of the team moves to Arrived with them, so only one photo is sent. Needs Customer Chat on.
              </Hint>
            </View>
          </SettingCard>

          <SettingCard icon={MessageSquare} plan="chat" title="Customer Chat" subtitle="Let the customer and the assigned staff message each other while a job is active"
            action={<Toggle on={s?.chat_enabled ?? false} onChange={v => update.mutateAsync({ tenantId, updates: { chat_enabled: v } })} />}>
            <View>
              <Title>Enable customer chat</Title>
              <Hint style={{ marginTop: 2 }}>
                A chat opens on a booking once the assigned staff taps arrive / on-the-way, and
                becomes read-only when the job is completed. Appears on the staff card, the
                customer's My Appointments, and the admin booking dialog.
              </Hint>
            </View>
            {(s?.chat_enabled ?? false) && (
              <View style={{ marginTop: 16, paddingTop: 16, borderTopWidth: 1, borderTopColor: gray[100] }}>
                <View style={{ maxWidth: 256 }}>
                  <Select label="Who can chat with the customer" title="WHO CAN CHAT" compact
                    value={s?.chat_mode ?? 'both'}
                    options={[
                      { value: 'team', label: 'Team members only' },
                      { value: 'driver', label: 'Drivers only' },
                      { value: 'both', label: 'Team members and drivers' },
                    ]}
                    onChange={v => update.mutateAsync({ tenantId, updates: { chat_mode: v as 'team' | 'driver' | 'both' } })} />
                </View>
                <Text style={[c.small, { marginTop: 8, fontSize: 12 }]}>Only staff in the selected role(s) get a chat with the customer for their jobs.</Text>

                <View style={{ maxWidth: 256, marginTop: 16 }}>
                  <Select label="Open the chat early" title="OPEN THE CHAT EARLY" compact
                    value={String(s?.chat_open_before_min ?? 0)}
                    options={[
                      { value: '0', label: 'Only when staff taps arrive / on-the-way' },
                      { value: '30', label: '30 minutes before the booking' },
                      { value: '60', label: '1 hour before the booking' },
                      { value: '120', label: '2 hours before the booking' },
                      { value: '180', label: '3 hours before the booking' },
                    ]}
                    onChange={v => update.mutateAsync({ tenantId, updates: { chat_open_before_min: Number(v) } })} />
                </View>
                <Text style={[c.small, { marginTop: 8, fontSize: 12 }]}>Choose to open the chat ahead of time so customers can message before the crew engages. It still becomes read-only once the job is completed.</Text>

                <View style={{ maxWidth: 256, marginTop: 16 }}>
                  <Select label="When the chat closes" title="WHEN THE CHAT CLOSES" compact
                    value={s?.chat_close_mode ?? 'on_complete'}
                    options={[
                      { value: 'on_complete', label: 'When staff mark the job complete' },
                      { value: 'after_end_3h', label: '3 hours after the booking ends' },
                      { value: 'end_of_day', label: 'At the end of the day (midnight)' },
                    ]}
                    onChange={v => update.mutateAsync({ tenantId, updates: { chat_close_mode: v as 'on_complete' | 'after_end_3h' | 'end_of_day' } })} />
                </View>
                <Text style={[c.small, { marginTop: 8, fontSize: 12 }]}>Controls when the chat stops being sendable and drops out of the admin “Active” list. The two timed options run on the booking’s schedule, so a chat still closes even if staff forget to mark the job done.</Text>

                <View style={{ marginTop: 16 }}>
                  <Label>Admin label</Label>
                  <Field maxLength={30} defaultValue={s?.chat_admin_label ?? 'Support'} placeholder="Support" style={{ maxWidth: 256 }}
                    onEndEditing={e => update.mutateAsync({ tenantId, updates: { chat_admin_label: (e.nativeEvent.text ?? '').trim() || 'Support' } })} />
                </View>
                <Text style={[c.small, { marginTop: 8, fontSize: 12 }]}>How your messages appear to the customer and staff when you reply from the admin dashboard (e.g. "Support", "Office", your business name).</Text>
              </View>
            )}
          </SettingCard>

          {/* Staff Dashboard URL — only useful once Team & Driver features are on. */}
          <SettingCard plan="team_driver" title="Staff Dashboard URL" subtitle="Share this link with your team so they can sign in with their PIN">
            {staffUrls.length === 0 ? (
              <Text style={[c.small, { fontSize: 12 }]}>No subdomain set on this tenant yet.</Text>
            ) : (
              <View style={{ gap: 8 }}>
                {staffUrls.map(u => (
                  <View key={u.url} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: gray[50], borderWidth: 1, borderColor: gray[200], borderRadius: 8, paddingHorizontal: 12, paddingVertical: 8 }}>
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text style={{ fontSize: 10, letterSpacing: 0.5, color: gray[400], fontWeight: '600', marginBottom: 2 }}>{u.label.toUpperCase()}</Text>
                      <Text onPress={() => Linking.openURL(u.url)} style={{ fontFamily: MONO, fontSize: 12, color: blue }} numberOfLines={1}>{u.url}</Text>
                    </View>
                    <Pressable onPress={() => copyUrl(u.url)} hitSlop={6} style={{ flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 8, paddingVertical: 4 }}>
                      {copied === u.url
                        ? <><Check size={14} color={gray[600]} strokeWidth={2.5} /><Text style={{ fontSize: 12, fontWeight: '500', color: gray[600] }}>Copied</Text></>
                        : <><Copy size={14} color={gray[600]} strokeWidth={2} /><Text style={{ fontSize: 12, fontWeight: '500', color: gray[600] }}>Copy</Text></>}
                    </Pressable>
                  </View>
                ))}
              </View>
            )}
          </SettingCard>

          <SettingCard plan="team_driver" title="Team Members & Drivers" subtitle="Add staff, set their role, and manage their login PIN">
            {/* Add rows — Full name + Nickname, then Phone + ID, then Role + add. */}
            <View style={{ gap: 8, marginBottom: 16 }}>
              <View style={{ flexDirection: 'row', gap: 8 }}>
                <Input label="Full name" value={draft.legal_name} onChangeText={t => setDraft(d => ({ ...d, legal_name: t }))} />
                <Input label="Nickname" value={draft.full_name} onChangeText={t => setDraft(d => ({ ...d, full_name: t }))} />
              </View>
              <View style={{ flexDirection: 'row', gap: 8 }}>
                <Input label="Phone" value={draft.phone} keyboardType="phone-pad" onChangeText={t => setDraft(d => ({ ...d, phone: t }))} />
                <Input label="ID" value={draft.ic_number} onChangeText={t => setDraft(d => ({ ...d, ic_number: t }))} />
              </View>
              {/* Vehicle number — drivers only, shown above Role. */}
              {draft.role === 'driver' && (
                <View style={{ flexDirection: 'row' }}>
                  <Input label="Vehicle number" value={draft.vehicle_number} onChangeText={t => setDraft(d => ({ ...d, vehicle_number: t }))} />
                </View>
              )}
              <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 8 }}>
                <Select label="Role" title="ROLE" value={draft.role} options={ROLE_OPTS} onChange={v => setDraft(d => ({ ...d, role: v as StaffMember['role'] }))} />
                {draft.role === 'cleaner' && (
                  <Select label="Rank" title="RANK" value={draft.seniority} options={RANK_OPTS} onChange={v => setDraft(d => ({ ...d, seniority: v as 'senior' | 'junior' }))} />
                )}
                <Button variant="primary" size="sm" onPress={addMember} loading={createStaff.isPending} style={{ height: 40, marginBottom: 2 }}>
                  {!createStaff.isPending && <Plus size={16} color="#fff" strokeWidth={2} />}
                </Button>
              </View>
            </View>

            {membersLoading ? (
              <View style={{ alignItems: 'center', paddingVertical: 24 }}><Spinner size={22} /></View>
            ) : members.length === 0 ? (
              <Text style={{ fontSize: 14, color: gray[400], paddingVertical: 16, textAlign: 'center' }}>No team members yet.</Text>
            ) : (() => {
              // Active staff group by role; turned-off (resigned / fired) staff
              // move into their own Inactive section at the bottom regardless of role.
              const active     = members.filter(m => m.is_active !== false)
              const teamList   = active.filter(m => m.role === 'cleaner')
              const driverList = active.filter(m => m.role === 'driver')
              const inactiveList = members.filter(m => m.is_active === false)
              return (
                <View>
                  {teamList.length > 0 && (
                    <>
                      {sectionHeader('Team', teamList.length, true)}
                      <View style={{ marginTop: -1 }}>{teamList.map(row)}</View>
                    </>
                  )}
                  {driverList.length > 0 && (
                    <>
                      {sectionHeader('Driver', driverList.length, teamList.length === 0)}
                      <View style={{ marginTop: -1 }}>{driverList.map(row)}</View>
                    </>
                  )}
                  {inactiveList.length > 0 && (
                    <>
                      {sectionHeader('Inactive', inactiveList.length, teamList.length === 0 && driverList.length === 0)}
                      <View style={{ marginTop: -1, opacity: 0.6 }}>{inactiveList.map(row)}</View>
                    </>
                  )}
                </View>
              )
            })()}
          </SettingCard>
        </>
      )}

      {editing && (
        <StaffEditModal
          member={editing}
          saving={updateStaff.isPending}
          todayKey={todayKey}
          onRegeneratePin={() => regeneratePin(editing)}
          onRemove={() => { const m = editing; setEditing(null); setRemoving(m) }}
          onClose={() => setEditing(null)}
          onSave={async (updates) => {
            await updateStaff.mutateAsync({ id: editing.id, updates })
              .catch((e: any) => { void tell(e?.message ?? 'Failed to save'); throw e })
            const day = updates.last_working_date
            // A new or moved last day: straight on to the jobs that fall after it.
            if (day && day !== editing.last_working_date) setLeaving({ ...editing, ...updates } as StaffMember)
            setEditing(null)
          }}
        />
      )}
      {removing && (
        <DeleteStaffModal tenantId={tenantId} member={removing}
          onClose={() => setRemoving(null)}
          onDelete={async () => {
            await deleteStaff.mutateAsync(removing.id).catch((e: any) => { void tell(e?.message ?? 'Failed to delete'); throw e })
            setRemoving(null)
          }}
          onDeactivate={async () => {
            await toggleActive(removing)
            setRemoving(null)
          }} />
      )}
      {leaving?.last_working_date && (
        <LeaverJobsModal tenantId={tenantId} member={leaving} lastDay={leaving.last_working_date} onClose={() => setLeaving(null)} />
      )}
    </SectionColumn>
  )
}
