// Team & Driver on the calendar, as the web's (pages/AppointmentsPage.tsx):
// the assignee strip on a Day-view card (team left, drivers right, coloured
// by job status) and the "Assign Team & Driver" dialog — cleaners, send and
// pickup drivers (up to 3 each), who-drops / who-picks-up routing, saved
// through the same useSaveAssignments as the web.
import { useMemo, useState } from 'react';
import { ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Crown } from 'lucide-react-native';
import { blue, gray } from '../ui';
import { useStaffOffDays } from '../web/data';
import { useSaveAssignments, type AssignmentWithMember } from '../web/assignments';
import type { Booking, StaffMember } from '../web/types';

// Card fills by the team's job status (web admin-theme.css --cal-*-bg, light theme).
export const CAL_BG = {
  pending: '#ffffff',             // solid white — OPAQUE so grid lines don't show through
  arrived: 'rgb(242,243,245)',    // gray-70
  inprogress: 'rgb(255,252,225)', // amber-50
  done: 'rgb(238,254,243)',       // green-50
  buffer: '#ffffff',
};

// Small initials chips shown in the buffer strip (team left, drivers right).
export function AssigneeChips({ items, align, driver, cardBg }: { items: (AssignmentWithMember & { tag?: string })[]; align: 'left' | 'right'; driver?: boolean; cardBg?: string }) {
  if (!items.length) return <View style={{ flex: 1 }} />;
  // Team chips mirror the card's job-status colour, so a pill reads its
  // member's status at a glance. Driver chips keep their own blue/green scheme.
  const teamStatusBg = (js?: string) =>
      js === 'arrived'     ? CAL_BG.arrived
    : js === 'in_progress' ? CAL_BG.inprogress
    : js === 'done'        ? CAL_BG.done
    :                        CAL_BG.pending;   // pending / unset → white
  const chipStyleFor = (a: AssignmentWithMember): { bg: string; fg: string; ring: string } => {
    if (!driver) return { bg: teamStatusBg(a.job_status), fg: '#4b5563', ring: '#d1d5db' };
    if (a.job_status === 'in_progress') return { bg: '#eff6ff', fg: '#1d4ed8', ring: '#93c5fd' };
    if (a.job_status === 'done')        return { bg: '#ecfdf5', fg: '#047857', ring: '#6ee7b7' };
    // driver still pending (hasn't changed status) → follow the booking card
    // colour so the pill blends into the card until it goes blue/green. Falls
    // back to solid white if no card colour was passed.
    return { bg: cardBg || CAL_BG.pending, fg: '#4b5563', ring: '#d1d5db' };
  };
  return (
    <View style={{ flex: 1, flexDirection: 'row', flexWrap: 'wrap', alignContent: 'flex-start', gap: 2, justifyContent: align === 'right' ? 'flex-end' : 'flex-start' }}>
      {items.map((a) => {
        const cs = chipStyleFor(a);
        return (
          <View key={a.id}
            accessibilityLabel={`${a.member_name}${a.tag ? ` (${a.tag === 'S' ? 'Send' : 'Pickup'})` : ''}${a.chosen ? ' — chosen by the customer' : ''}`}
            style={[t.chip, { backgroundColor: cs.bg, borderColor: cs.ring }]}>
            {/* The customer's own pick gets a star; the other chip is the
                partner the system added. No special colour. */}
            <Text style={[t.chipText, { color: cs.fg, flexShrink: 1 }]} numberOfLines={1}>
              {a.tag ? <Text style={{ fontWeight: '700' }}>{a.tag} </Text> : null}
              {a.chosen ? '★ ' : ''}
              {a.member_name}
            </Text>
          </View>
        );
      })}
    </View>
  );
}

export function TeamAssignmentModal({ tenantId, booking, staff, group, custMem, isActiveMember, onClose }: {
  tenantId: string
  booking: Booking
  staff: StaffMember[]
  group?: { team: AssignmentWithMember[]; send: AssignmentWithMember[]; pickup: AssignmentWithMember[] }
  custMem?: { preferred_staff?: string; alternative_cleaner?: string; free_provide?: string }
  isActiveMember?: boolean
  onClose: () => void
}) {
  const insets = useSafeAreaInsets();
  const save = useSaveAssignments();
  // Off-day filter — anyone scheduled off on the booking date is hidden from
  // both picker lists so the admin can't accidentally assign them. They CAN
  // still appear in "selected" state if they were already on the assignment
  // before being marked off (we don't auto-remove existing rows — that would
  // surprise the admin); they just don't reappear as a choice to add.
  const { data: offRows = [] } = useStaffOffDays(tenantId, booking.booking_date, booking.booking_date);
  const offIds = useMemo(() => new Set(offRows.map((o) => o.team_member_id)), [offRows]);
  // Staff already on THIS booking's assignment — they stay pickable even if
  // turned off / off-day, so an existing assignment still renders (and can be
  // removed) and past-booking history is never silently altered.
  const assignedIds = useMemo(() => new Set([
    ...(group?.team ?? []), ...(group?.send ?? []), ...(group?.pickup ?? []),
  ].map((a) => a.team_member_id)), [group]);
  // Turned-off staff (resigned / fired) drop out of the picker so they can't be
  // assigned to new jobs. Their name still shows on any booking they were
  // already assigned to — nothing is deleted, only hidden from new choices.
  // Likewise anyone whose last working day is before this booking's date.
  const isPickable = (s: StaffMember) =>
    !offIds.has(s.id) && (
      (s.is_active !== false && !(s.last_working_date && s.last_working_date < booking.booking_date))
      || assignedIds.has(s.id));
  const cleaners = staff.filter((s) => s.role !== 'driver' && isPickable(s));
  const drivers = staff.filter((s) => s.role === 'driver' && isPickable(s));

  const [team, setTeam] = useState<string[]>((group?.team ?? []).map((a) => a.team_member_id));
  const [send, setSend] = useState<string[]>((group?.send ?? []).map((a) => a.team_member_id));
  const [pickup, setPickup] = useState<string[]>((group?.pickup ?? []).map((a) => a.team_member_id));
  // Which pickup / send driver handles each team member. Only meaningful with >1
  // pickup / >1 send driver respectively. Empty Record<> = "no routing specified;
  // the sole driver covers everyone".
  const [pickupBy, setPickupBy] = useState<Record<string, string>>(() => {
    const m: Record<string, string> = {};
    for (const a of (group?.team ?? [])) if (a.pickup_driver_id) m[a.team_member_id] = a.pickup_driver_id;
    return m;
  });
  const [sendBy, setSendBy] = useState<Record<string, string>>(() => {
    const m: Record<string, string> = {};
    for (const a of (group?.team ?? [])) if (a.send_driver_id) m[a.team_member_id] = a.send_driver_id;
    return m;
  });

  const toggle = (arr: string[], id: string, max = Infinity) =>
    arr.includes(id) ? arr.filter((x) => x !== id) : (arr.length < max ? [...arr, id] : arr);

  const onSave = async () => {
    // Per team member, who picks them up / drops them off. Explicit choice with >1
    // driver on that leg; the sole driver otherwise; null if no driver on that leg.
    const pickupFor = (memberId: string): string | null =>
      pickup.length > 1 ? (pickup.includes(pickupBy[memberId]) ? pickupBy[memberId] : null)
        : (pickup.length === 1 ? pickup[0] : null);
    const sendFor = (memberId: string): string | null =>
      send.length > 1 ? (send.includes(sendBy[memberId]) ? sendBy[memberId] : null)
        : (send.length === 1 ? send[0] : null);
    // The crew is drawn on the calendar straight away (useSaveAssignments'
    // onMutate) and the dialog closes; the save finishes behind it. If it
    // fails, the calendar goes back to what is stored and says so.
    const people: Record<string, { name: string; role: string }> = {};
    for (const s of staff) people[s.id] = { name: s.full_name ?? '', role: s.role ?? '' };
    save.mutate({
      tenantId, appointmentId: booking.id,
      team: team.map((id) => ({ id, pickupDriverId: pickupFor(id), sendDriverId: sendFor(id) })),
      send,
      pickup,
      optimistic: { date: booking.booking_date, people },
    });
    onClose();
  };

  const chip = (key: string, active: boolean, onPress: () => void, label?: string) => (
    <Pressable key={key} onPress={onPress} style={[t.pick, active ? t.pickOn : t.pickOff]}>
      <Text style={{ fontSize: 12, fontWeight: '500', color: active ? '#fff' : gray[600] }}>{label}</Text>
    </Pressable>
  );
  const routing = (title: string, legs: string[], by: Record<string, string>, setBy: (f: (m: Record<string, string>) => Record<string, string>) => void) => (
    <View>
      <Text style={t.section}>{title}</Text>
      <View style={{ gap: 8 }}>
        {team.map((memberId) => {
          const member = cleaners.find((c) => c.id === memberId);
          if (!member) return null;
          return (
            <View key={memberId} style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Text style={{ fontSize: 12, color: gray[700], width: 96 }} numberOfLines={1}>{member.full_name}</Text>
              <View style={{ flex: 1, flexDirection: 'row', flexWrap: 'wrap', gap: 4 }}>
                {legs.map((drvId) => {
                  const drv = drivers.find((d) => d.id === drvId);
                  return chip(drvId, by[memberId] === drvId, () => setBy((m) => ({ ...m, [memberId]: drvId })), drv?.full_name);
                })}
              </View>
            </View>
          );
        })}
      </View>
    </View>
  );

  return (
    <Modal transparent animationType="fade" visible onRequestClose={onClose} statusBarTranslucent navigationBarTranslucent>
      <Pressable style={[t.dim, { paddingTop: insets.top + 16, paddingBottom: insets.bottom + 16 }]} onPress={onClose}>
        <Pressable style={t.box} onPress={() => {}}>
          {/* The whole dialog scrolls as one, header and buttons included (web: max-h-[85vh] overflow-auto). */}
          <ScrollView bounces={false} showsVerticalScrollIndicator={false}>
          <View style={t.head}>
            <Text style={{ fontSize: 16, fontWeight: '700', color: gray[900] }}>Assign Team & Driver</Text>
            {/* Customer name + Crown + preference chips, all inline at the same size.
                Prefs are membership-only perks — same date-gated isActiveMember
                flag controls both the crown and the chip row. */}
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 6, rowGap: 4, marginTop: 2 }}>
              {isActiveMember && <Crown size={12} color="#facc15" strokeWidth={2} />}
              <Text style={{ fontSize: 12, color: gray[500] }} numberOfLines={1}>{booking.customer_name}</Text>
              {isActiveMember && !!custMem?.preferred_staff && <Text style={t.pref}>Pref: {custMem.preferred_staff}</Text>}
              {isActiveMember && !!custMem?.alternative_cleaner && <Text style={t.pref}>Alt: {custMem.alternative_cleaner}</Text>}
              {isActiveMember && !!custMem?.free_provide && <Text style={t.pref}>Free: {custMem.free_provide}</Text>}
            </View>
          </View>

          <View style={{ padding: 20, gap: 20 }}>
            {/* Team */}
            <View>
              <Text style={t.section}>Team members</Text>
              {cleaners.length === 0 ? <Text style={t.empty}>No team members. Add them in Settings → Team.</Text> : (
                <View style={t.wrap}>
                  {cleaners.map((c) => chip(c.id, team.includes(c.id), () => setTeam((x) => toggle(x, c.id)), c.full_name))}
                </View>
              )}
            </View>

            {/* Driver — Send. Multi-select with a soft 3-cap matching Pickup. */}
            <View>
              <Text style={t.section}>Driver — Send <Text style={{ color: gray[400], fontWeight: '400', textTransform: 'none' }}>(up to 3)</Text></Text>
              {drivers.length === 0 ? <Text style={t.empty}>No drivers yet.</Text> : (
                <View style={t.wrap}>
                  {drivers.map((d) => chip(d.id, send.includes(d.id), () => setSend((x) => toggle(x, d.id, 3)), d.full_name))}
                </View>
              )}
            </View>

            {/* Driver — Pickup */}
            <View>
              <Text style={t.section}>Driver — Pickup <Text style={{ color: gray[400], fontWeight: '400', textTransform: 'none' }}>(up to 3)</Text></Text>
              {drivers.length === 0 ? <Text style={t.empty}>No drivers yet.</Text> : (
                <View style={t.wrap}>
                  {drivers.map((d) => chip(d.id, pickup.includes(d.id), () => setPickup((x) => toggle(x, d.id, 3)), d.full_name))}
                </View>
              )}
            </View>

            {/* Who DROPS OFF whom — only when more than one send driver is selected. */}
            {send.length > 1 && team.length > 0 && routing("Send assignment", send, sendBy, setSendBy)}
            {/* Who picks up whom — only when more than one pickup driver is selected */}
            {pickup.length > 1 && team.length > 0 && routing("Pickup assignment", pickup, pickupBy, setPickupBy)}
          </View>

          <View style={t.foot}>
            <Pressable onPress={onClose} style={t.cancel}><Text style={{ fontSize: 14, color: gray[700], fontWeight: '500' }}>Cancel</Text></Pressable>
            <Pressable onPress={() => { void onSave(); }} disabled={save.isPending} style={[t.save, save.isPending && { opacity: 0.6 }]}>
              {save.isPending && <ActivityIndicator size="small" color="#fff" />}
              <Text style={{ fontSize: 14, color: '#fff', fontWeight: '600' }}>Save</Text>
            </Pressable>
          </View>
          </ScrollView>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const t = StyleSheet.create({
  chip: { flexDirection: 'row', alignItems: 'center', maxWidth: '100%', borderRadius: 999, borderWidth: 1, paddingHorizontal: 6, paddingVertical: 1 },
  chipText: { fontSize: 9, fontWeight: '600', lineHeight: 11 },
  dim: { flex: 1, backgroundColor: 'rgba(0,0,0,0.4)', paddingHorizontal: 16, alignItems: 'center', justifyContent: 'center' },
  box: { width: '100%', maxWidth: 448, maxHeight: '85%', backgroundColor: '#fff', borderRadius: 16, overflow: 'hidden' },
  head: { paddingHorizontal: 20, paddingVertical: 16, borderBottomWidth: 1, borderBottomColor: gray[100] },
  pref: { fontSize: 12, color: gray[600], backgroundColor: '#fff', borderWidth: 1, borderColor: gray[200], borderRadius: 999, paddingHorizontal: 6, overflow: 'hidden' },
  section: { fontSize: 12, fontWeight: '600', color: gray[500], textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 8 },
  empty: { fontSize: 12, color: gray[400] },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  pick: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999, borderWidth: 1 },
  pickOn: { backgroundColor: blue, borderColor: blue },
  pickOff: { backgroundColor: '#fff', borderColor: gray[200] },
  foot: { flexDirection: 'row', justifyContent: 'flex-end', gap: 8, paddingHorizontal: 20, paddingVertical: 16, borderTopWidth: 1, borderTopColor: gray[100] },
  cancel: { paddingHorizontal: 16, paddingVertical: 9, borderRadius: 8, backgroundColor: gray[100] },
  save: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 16, paddingVertical: 9, borderRadius: 8, backgroundColor: blue },
});
