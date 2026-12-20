// Settings → Assignment, as the web's AssignmentSettings + CrewLimitsCard:
// auto-assign, how far ahead staff see, when customers see their crew,
// Senior / Junior ranks, most crews per day, customer team-member choice
// (who can choose) and hiding the second team member.
import { CalendarDays, Eye, EyeOff, UserCheck } from 'lucide-react-native';
import { useMemo, useRef, useState, type ReactNode } from 'react';
import { Pressable, Text, View } from 'react-native';
import { tell } from '../../dialogs';
import { Label } from '../../form';
import { blue, gray } from '../../ui';
import { useServices, useSettings, useUpdateSettings } from '../../web/data';
import { useStaff } from '../../web/settingsData';
import { maxFullDays, rulesFor, type Slot as EngineSlot } from '../../web/slotEngineV2';
import type { TenantSettings } from '../../web/types';
import { c, Field, Loading, SectionColumn, SettingCard, Toggle } from './common';

const B = ({ children }: { children: ReactNode }) => <Text style={{ fontWeight: '500', color: gray[700] }}>{children}</Text>;
const T = ({ children, style }: { children: ReactNode; style?: any }) => <Text style={[c.hint, style]}>{children}</Text>;
const Title = ({ children }: { children: ReactNode }) => <Text style={{ fontSize: 14, fontWeight: '500', color: gray[800] }}>{children}</Text>;

/** A number box with a note to its right (web: w-28 input + text-sm span). */
function NumberRow({ value, onChange, note }: { value: string; onChange: (v: string) => void; note: string }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      <Field value={value} onChangeText={onChange} keyboardType="number-pad" style={{ width: 112 }} />
      <Text style={{ fontSize: 14, color: gray[500], flexShrink: 1 }}>{note}</Text>
    </View>
  );
}

export function AssignmentSettings({ tenantId }: { tenantId: string }) {
  const { data: s, isLoading } = useSettings(tenantId)
  const update = useUpdateSettings()
  // Typed into, so it saves on a pause rather than on every keystroke.
  const [windowDays, setWindowDays] = useState<string | null>(null)
  const windowTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const saveWindow = (raw: string) => {
    setWindowDays(raw)
    if (windowTimer.current) clearTimeout(windowTimer.current)
    windowTimer.current = setTimeout(() => {
      const n = Math.max(0, Math.floor(Number(raw) || 0))
      update.mutateAsync({ tenantId, updates: { staff_job_window_days: n } })
        .catch((e: any) => { void tell(e?.message ?? 'Failed to save') })
    }, 600)
  }
  // Same shape for the customer-side reveal: typed into, saved on a pause.
  const [revealHours, setRevealHours] = useState<string | null>(null)
  // "Hide the second team member" → shown from N hours before (default 24).
  const [partnerHours, setPartnerHours] = useState<string | null>(null)
  const partnerTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const savePartnerHours = (raw: string) => {
    setPartnerHours(raw)
    if (partnerTimer.current) clearTimeout(partnerTimer.current)
    partnerTimer.current = setTimeout(() => {
      const n = Math.max(0, Math.floor(Number(raw) || 0))
      update.mutateAsync({ tenantId, updates: { crew_hide_partner_hours: n } as any })
        .catch((e: any) => { void tell(e?.message ?? 'Failed to save') })
    }, 600)
  }
  const partnerHoursNow = Number(partnerHours ?? (s as any)?.crew_hide_partner_hours ?? 24)
  const revealTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const saveReveal = (raw: string) => {
    setRevealHours(raw)
    if (revealTimer.current) clearTimeout(revealTimer.current)
    revealTimer.current = setTimeout(() => {
      const n = Math.max(0, Math.floor(Number(raw) || 0))
      update.mutateAsync({ tenantId, updates: { crew_reveal_hours: n } })
        .catch((e: any) => { void tell(e?.message ?? 'Failed to save') })
    }, 600)
  }
  // The picker needs a crew to pick FROM: without Team & Driver nothing is
  // ever assigned, so the switch is shown but not operable, with the reason.
  const crewOn = s?.team_driver_enabled ?? false

  if (isLoading) return <Loading />

  return (
    <SectionColumn>
      {/* One notice for the tab, not one per card — everything here rests on
          the same prerequisite. */}
      {!crewOn && (
        <Text style={{ fontSize: 12, color: '#b45309', backgroundColor: '#fffbeb', borderWidth: 1, borderColor: '#fef3c7', borderRadius: 12, paddingHorizontal: 16, paddingVertical: 12, marginBottom: 16, overflow: 'hidden', lineHeight: 17 }}>
          Nothing on this tab applies yet. Turn on <Text style={{ fontWeight: '500' }}>Team &amp; Driver Assignment</Text> under Settings → Team — without a crew there is
          nobody to assign, and nobody for a customer to choose from.
        </Text>
      )}

      <SettingCard plan="auto_assign" title="Auto-assign team members" subtitle="Give each new customer booking its crew the moment it comes in, using the same arrangement rules the calendar assigns by."
        action={crewOn
          ? <Toggle on={s?.auto_assign_enabled ?? true} onChange={v => update.mutateAsync({ tenantId, updates: { auto_assign_enabled: v } })} />
          : undefined}>
        <View>
          <Title>Assign new bookings automatically</Title>
          <T style={{ marginTop: 2 }}>
            When off, bookings arrive unassigned and you pick the crew on the calendar
            — except where a customer asked for a particular team member, which is
            still honoured. Either way, who is already booked is what the next
            customer's available times are worked out from.
          </T>
        </View>
      </SettingCard>

      <SettingCard icon={CalendarDays} plan="team_driver" title="How far ahead staff can see" subtitle="Limit the assigned jobs a team member sees on their own dashboard after signing in.">
        <View>
          <Label>Days ahead</Label>
          <NumberRow value={windowDays ?? String(s?.staff_job_window_days ?? 0)} onChange={saveWindow}
            note={Number(windowDays ?? s?.staff_job_window_days ?? 0) > 0
              ? `today + ${Number(windowDays ?? s?.staff_job_window_days ?? 0)} day(s)`
              : 'no limit'} />
          <T style={{ marginTop: 8 }}>
            0 means no limit — they see everything assigned to them, as now. Set 1 and
            they see today and tomorrow only. Jobs already done stay visible either
            way; this is about how far forward they can look.
          </T>
        </View>
      </SettingCard>

      <SettingCard icon={Eye} plan="team_driver" title="When customers can see their crew" subtitle="How far before the booking the assigned team and driver appear on the customer's appointment card.">
        <View>
          <Label>Hours before the booking</Label>
          <NumberRow value={revealHours ?? String(s?.crew_reveal_hours ?? 0)} onChange={saveReveal}
            note={Number(revealHours ?? s?.crew_reveal_hours ?? 0) > 0
              ? `shown from ${Number(revealHours ?? s?.crew_reveal_hours ?? 0)} hour(s) before`
              : 'shown as soon as assigned'} />
          <T style={{ marginTop: 8 }}>
            0 shows the crew the moment they are assigned. Set 24 and a customer
            sees nobody until the day before — useful when crews are still being
            shuffled, so a name is not promised and then changed. Until then the
            card simply has no crew button; the chat and van tracking that depend
            on it appear at the same time.
          </T>
          <View style={{ marginTop: 16, paddingTop: 16, borderTopWidth: 1, borderTopColor: gray[100], flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 16 }}>
            <View style={{ flex: 1 }}>
              <Title>Members see their crew right away</Title>
              <T style={{ marginTop: 2 }}>
                A member's booking shows who is coming as soon as they are assigned,
                regardless of the hours above. Judged by their membership when the
                booking was made, so a membership that lapses afterwards does not
                take away a name they have already seen.
              </T>
            </View>
            <Toggle on={s?.crew_reveal_member_bypass ?? false} onChange={v => update.mutateAsync({ tenantId, updates: { crew_reveal_member_bypass: v } })} />
          </View>
        </View>
      </SettingCard>

      <SettingCard plan="seniority" title="Use Senior / Junior ranks" subtitle="Put an experienced team member with a newer one, and steer customers who choose towards the experienced ones."
        action={crewOn
          ? <Toggle on={s?.pair_senior_junior ?? false} onChange={v => update.mutateAsync({ tenantId, updates: { pair_senior_junior: v } })} />
          : undefined}>
        <View>
          <Title>Take ranks into account</Title>
          <T style={{ marginTop: 2 }}>
            <B>Who is sent together:</B> a senior
            with a junior first; two seniors when no junior is free; two juniors last.
            A preference, not a restriction — every booking still gets a crew and no
            times disappear.
          </T>
          <T style={{ marginTop: 6 }}>
            <B>Who customers may choose:</B> only
            seniors are offered, until none is free for that time — then juniors are.
          </T>
          <T style={{ marginTop: 6 }}>
            With this off, rank plays no part anywhere: crews are paired however
            they fit, and customers may choose a junior. Ranks are set on each
            team member under Settings → Team, and are never shown to customers.
          </T>
          <Text style={[c.hint, { color: gray[400], marginTop: 8 }]}>
            Crews are still filled up before a new one is started, either way — that is
            what keeps the most jobs in a day.
          </Text>
        </View>
      </SettingCard>

      <CrewLimitsCard tenantId={tenantId} s={s} />

      <SettingCard plan="maid_pick" title="Let customers choose their team member" subtitle="Shows who is free for the time they picked, so a customer can ask for the same person again. Leaving it on “Any available” books exactly as before."
        action={crewOn
          ? <Toggle on={s?.maid_picker_enabled ?? false} onChange={v => update.mutateAsync({ tenantId, updates: { maid_picker_enabled: v } })} />
          : undefined}>
        <View>
          <Title>Enable team member choice at booking</Title>
          <T style={{ marginTop: 2 }}>
            The customer picks one person, never a combination. On a two-person
            service she is the one promised and the second comes with her — named
            too where the pairing is already settled for that day. Whoever is
            chosen is held for that visit, and is never offered to anyone whose
            booking would clash with it.
          </T>
        </View>
      </SettingCard>

      {/* Who gets the choice. Only worth asking once the feature is on. */}
      {crewOn && s?.maid_picker_enabled && (
        <SettingCard icon={UserCheck} plan="maid_pick" title="Who can choose" subtitle="Offer the choice to everyone, or keep it as a membership perk">
          <View style={{ gap: 8 }}>
            {([
              { v: 'all',     label: 'Everyone',     desc: 'Any customer booking a one-person service can pick who comes.' },
              { v: 'members', label: 'Members only', desc: 'Only customers whose membership covers the booking date see the choice. Everyone else books as before, with no mention of it.' },
            ] as const).map(opt => {
              const active = (s?.maid_picker_audience ?? 'all') === opt.v
              return (
                <Pressable key={opt.v}
                  onPress={() => update.mutateAsync({ tenantId, updates: { maid_picker_audience: opt.v } })}
                  style={{ borderRadius: 12, borderWidth: 1, paddingHorizontal: 16, paddingVertical: 12, borderColor: active ? blue : gray[200], backgroundColor: active ? '#eff6ff' : '#fff' }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                    <Title>{opt.label}</Title>
                    <View style={{ width: 16, height: 16, borderRadius: 8, borderWidth: 2, borderColor: active ? blue : gray[300], backgroundColor: active ? blue : 'transparent' }} />
                  </View>
                  <T style={{ marginTop: 2 }}>{opt.desc}</T>
                </Pressable>
              )
            })}
            <T style={{ paddingTop: 4 }}>
              Membership is judged on the BOOKING date, the same way member pricing is —
              a membership that expires before the visit doesn't buy a choice the
              customer wouldn't get at checkout either.
            </T>
          </View>
        </SettingCard>
      )}

      {/* crew_hide_partner (default ON). Enforced on the server. */}
      {crewOn && s?.maid_picker_enabled && (
        <SettingCard icon={EyeOff} plan="maid_pick" title="Hide the second team member"
          subtitle="On a two-person service the customer chooses one person and the system adds the partner."
          action={<Toggle on={s?.crew_hide_partner !== false} onChange={v => update.mutateAsync({ tenantId, updates: { crew_hide_partner: v } })} />}>
          <View>
            <Title>Blur the partner on the customer's appointment card</Title>
            <T style={{ marginTop: 2 }}>
              The customer sees the person they chose by name; the second person shows
              blurred, with no name or ID, and is left out of the chat's crew list.
              Turn it off to show the whole crew, as for bookings where nobody was chosen.
            </T>
            {s?.crew_hide_partner !== false && (
              <View style={{ marginTop: 12 }}>
                <Label>Show the partner from</Label>
                <NumberRow value={partnerHours ?? String((s as any)?.crew_hide_partner_hours ?? 24)} onChange={savePartnerHours}
                  note={partnerHoursNow > 0 ? `hour(s) before the booking` : 'never — stays blurred'} />
                <T style={{ marginTop: 6 }}>
                  24 shows her name the day before, when the crew is settled. 0 keeps her blurred for good.
                </T>
              </View>
            )}
            <Text style={[c.hint, { color: gray[400], marginTop: 8 }]}>
              Only for bookings where the customer chose someone and that person is still
              on the crew — if you send someone else instead, the whole crew is shown.
              Applies to bookings made from 4 Dec 2026 on. Messages the partner writes in
              the chat still carry her name.
            </Text>
          </View>
        </SettingCard>
      )}
    </SectionColumn>
  )
}

// Settings → Assignment → Most crews per day. The two crew limits the slot
// engine applies, bounded by the team: never more solo cleaners than active
// cleaners, never more pairs than half of them. One plain line says what the
// team can run; a warning appears only when the service maxes, not the team,
// would leave a cleaner the limit allows without a full day.
function CrewLimitsCard({ tenantId, s }: { tenantId: string; s: TenantSettings | undefined }) {
  const update = useUpdateSettings()
  const { data: services = [] } = useServices(tenantId)
  const { data: staff = [] } = useStaff(tenantId)
  const cleaners = staff.filter(m => m.role === 'cleaner' && m.is_active).length
  const maxSolo = cleaners, maxPairs = Math.floor(cleaners / 2)
  const read = (v: unknown): number | null => {
    const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN
    return Number.isFinite(n) && n >= 0 ? Math.floor(n) : null
  }
  const solo = read(s?.crew_limit_solo), pairs = read(s?.crew_limit_pairs)
  const [draft, setDraft] = useState<{ solo?: string; pairs?: string }>({})
  const save = (key: 'crew_limit_solo' | 'crew_limit_pairs', raw: string) => {
    const top = key === 'crew_limit_solo' ? maxSolo : maxPairs
    const v = raw.trim() === '' ? '' : Math.min(top, Math.max(0, Math.floor(Number(raw) || 0)))
    update.mutateAsync({ tenantId, updates: { [key]: v } })
      .catch((e: any) => { void tell(e?.message ?? 'Failed to save') })
  }

  // What the service maxes can fill: the most full days at once, per kind.
  const capacity = useMemo(() => {
    const capMap: Record<string, number> = {}
    for (const svc of services as unknown as Array<{ pax: number; duration_minutes: number; is_active?: boolean; service_time_slots?: Array<{ available_time: string; max_bookings: number; duration_minutes: number }> }>) {
      if (svc.is_active === false) continue
      for (const slot of svc.service_time_slots ?? []) {
        const t = parseInt((slot.available_time ?? '').slice(0, 2), 10)
        const d = Math.round(((slot.duration_minutes ?? svc.duration_minutes) ?? 0) / 60)
        if (!isNaN(t) && d > 0 && (svc.pax === 1 || svc.pax === 2)) capMap[`${svc.pax}|${d}|${t}`] = Number(slot.max_bookings ?? 1)
      }
    }
    const catalogue: EngineSlot[] = Object.keys(capMap).map(k => { const [p, d, t] = k.split('|').map(Number); return { p: p as 1 | 2, d, t } })
    if (!catalogue.length) return null
    const getCap = (p: number, d: number, t: number) => capMap[`${p}|${d}|${t}`] ?? 0
    const r = rulesFor(catalogue, getCap)
    return { lock: r.dayLock, solo: maxFullDays(r, 1, getCap, 31), pairs: maxFullDays(r, 2, getCap, 16) }
  }, [services])

  // What can actually work: the limit, but never past the team.
  const soloCan = Math.min(solo ?? maxSolo, maxSolo)
  const pairsCan = Math.min(pairs ?? maxPairs, maxPairs)
  const teamLine = cleaners === 0
    ? 'You have no active cleaners yet, so no crew can work.'
    : `You have ${cleaners} active cleaner${cleaners === 1 ? '' : 's'}: up to ${maxSolo} can work solo, or up to ${maxPairs} pair${maxPairs === 1 ? '' : 's'}` +
      (cleaners % 2 === 1 && maxPairs > 0 ? ' with 1 solo' : '') + '.'
  const warnings: string[] = []
  if (capacity && soloCan > capacity.solo) warnings.push(
    `Your 1-maid maxes can fill only ${capacity.solo} full solo day${capacity.solo === 1 ? '' : 's'}, so ${soloCan - capacity.solo} solo cleaner${soloCan - capacity.solo === 1 ? '' : 's'} could be left without a full day. ` +
    'Raise a 1-maid max (for example 9 hr, or 4 hr at both times) or lower Solo cleaners.')
  if (capacity && pairsCan > capacity.pairs) warnings.push(
    `Your 2-maid maxes can fill only ${capacity.pairs} full pair day${capacity.pairs === 1 ? '' : 's'}, so ${pairsCan - capacity.pairs} pair${pairsCan - capacity.pairs === 1 ? '' : 's'} could be left without a full day. ` +
    'Raise a 2-maid max or lower Pairs.')

  const field = (key: 'crew_limit_solo' | 'crew_limit_pairs', label: string, value: number | null, top: number, d: string | undefined, setD: (v: string) => void) => (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      <Text style={{ width: 96, fontSize: 14, color: gray[700] }}>{label}</Text>
      <Field keyboardType="number-pad" placeholder={`Up to ${top}`}
        style={{ width: 96, paddingHorizontal: 8, paddingVertical: 6, textAlign: 'right' }}
        value={d ?? (value === null ? '' : String(Math.min(value, top)))}
        onChangeText={setD}
        onEndEditing={e => { save(key, e.nativeEvent.text ?? d ?? ''); setDraft({}) }} />
      <Text style={{ fontSize: 12, color: gray[400] }}>of {top}</Text>
    </View>
  )

  return (
    <SettingCard plan="crew_limits" title="Most crews per day" subtitle="How many solo cleaners and pairs may work in a day. First come, first served: once a limit is reached, times that would need a new crew are greyed out for customers.">
      <View style={{ gap: 12 }}>
        <Text style={{ fontSize: 14, color: gray[700] }}>{teamLine}</Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: 24, rowGap: 8 }}>
          {field('crew_limit_solo', 'Solo cleaners', solo, maxSolo, draft.solo, v => setDraft(x => ({ ...x, solo: v })))}
          {field('crew_limit_pairs', 'Pairs', pairs, maxPairs, draft.pairs, v => setDraft(x => ({ ...x, pairs: v })))}
        </View>
        <T>Leave a box empty to use your whole team. A crew already working keeps taking the jobs that finish its own day.</T>
        {warnings.map(w => (
          <Text key={w} style={{ fontSize: 12, borderRadius: 8, backgroundColor: '#fffbeb', color: '#92400e', paddingHorizontal: 12, paddingVertical: 8, overflow: 'hidden', lineHeight: 17 }}>{w}</Text>
        ))}
      </View>
    </SettingCard>
  )
}
