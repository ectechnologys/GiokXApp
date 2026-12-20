// One booking card on the time grid, as the web's (pages/AppointmentsPage.tsx
// "Booking blocks"): time, crown + full name, the note icon and payment pill,
// the striped buffer — and with Team & Driver on in Day view, the service and
// address lines, the status-coloured fill and left stripe, the assign button
// and the assignee strip. A tap opens the details; a long press picks the
// card up (the web's touch drag), handled by the calendar through `gesture`.
import { useRef } from 'react';
import { KeepLight } from '../theme/dark';
import { PanResponder, Pressable, StyleSheet, Text, View } from 'react-native';
import Svg, { Defs, Line, Pattern, Rect } from 'react-native-svg';
import { Crown, StickyNote, UserPlus } from 'lucide-react-native';
import { PAY_COLOR } from '../calendar';
import type { BookingAssignmentGroup } from '../web/assignments';
import type { Booking } from '../web/types';
import { AssigneeChips, CAL_BG } from './Team';

export type CardGesture = {
  /** Finger down on the card (page coordinates) — starts the long-press timer. */
  start: (b: Booking, cardTop: number, pageX: number, pageY: number) => void
  move: (pageX: number, pageY: number) => void
  /** released = finger lifted (vs. the gesture taken over by a scroll / swipe). */
  end: (released: boolean) => void
  /** A card is picked up: it keeps the finger (no scroll, no swipe). */
  armed: () => boolean
};

export function BookingCard(p: {
  b: Booking
  top: number; totalH: number; svcH: number; bufferMins: number
  left: number; w: number
  bg: string; border: string
  tdDay: boolean
  grp?: BookingAssignmentGroup
  isActiveMember: boolean
  payStatus: string
  isDragged: boolean; isSwapSource: boolean; isSwapTarget: boolean
  gesture: React.MutableRefObject<CardGesture>
  onAssign: () => void
}) {
  const { b, top, totalH, svcH, bufferMins, left, w, bg, border, tdDay, grp, isActiveMember, payStatus } = p;
  const pRef = useRef(p); pRef.current = p;
  const pan = useRef(PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    // Let the calendar's scroll view take the touch while the card is not
    // picked up — a drag that starts on a card still scrolls the day.
    onShouldBlockNativeResponder: () => false,
    onPanResponderTerminationRequest: () => !pRef.current.gesture.current.armed(),
    onPanResponderGrant: (e) => pRef.current.gesture.current.start(pRef.current.b, pRef.current.top, e.nativeEvent.pageX, e.nativeEvent.pageY),
    onPanResponderMove: (e) => pRef.current.gesture.current.move(e.nativeEvent.pageX, e.nativeEvent.pageY),
    onPanResponderRelease: () => pRef.current.gesture.current.end(true),
    onPanResponderTerminate: () => pRef.current.gesture.current.end(false),
  })).current;

  const txtCol = 'rgb(17,24,39)';   // gray-900 — sharp, high-contrast card text

  // Day-view-only Team & Driver outline scheme: the same perimeter on every
  // card + a 2.5 px coloured left stripe; only the stripe colour and the fill
  // change with the team's status. Off Day view the service colour applies.
  const teamStatus = tdDay ? (grp?.team[0]?.job_status ?? 'pending') : null;
  const statusColour: { bg: string | null; accent: string } | null =
    teamStatus === 'arrived'     ? { bg: CAL_BG.arrived,    accent: 'rgb(107,114,128)' }
  : teamStatus === 'in_progress' ? { bg: CAL_BG.inprogress, accent: 'rgb(234,179,8)' }
  : teamStatus === 'done'        ? { bg: CAL_BG.done,       accent: 'rgb(34,197,94)' }
  : teamStatus === 'pending'     ? { bg: CAL_BG.pending,    accent: 'rgb(107,114,128)' }
  : null;
  // Resolved card fill — a still-pending driver pill follows this so it
  // blends into the card until the driver changes status.
  const cardBg = statusColour?.bg ?? (tdDay ? 'transparent' : bg);

  // Format start time as "9:00 AM"
  const sh = b.start_hour ?? parseInt(b.start_time?.split(':')[0] ?? '0');
  const sm = parseInt(b.start_time?.split(':')[1] ?? '0');
  const h12 = sh === 0 ? 12 : sh > 12 ? sh - 12 : sh;
  const ampm = sh >= 12 ? 'PM' : 'AM';
  const timeLabel = `${h12}:${String(sm).padStart(2, '0')} ${ampm}`;

  // Full name (not just the first word): 'Ms Tan' must not collapse to 'Ms'.
  const custName = (b.customer_name ?? '').trim();
  const showName = svcH >= 46;
  const showBadge = svcH >= 32;
  // Note flag: customer notes, lobby/guard note or the internal admin note.
  const noteKinds = [
    b.notes?.trim() ? 'Note' : '',
    b.lobby_note?.trim() ? 'Lobby note' : '',
    (b.admin_note ?? (b as any).admin_notes)?.trim() ? 'Admin note' : '',
  ].filter(Boolean);
  const hasNote = noteKinds.length > 0;

  const payLabel =
    payStatus === 'paid'       ? 'Paid' :
    payStatus === 'cash'       ? 'Cash' :
    payStatus === 'partial'    ? 'Partial' :
    payStatus === 'redemption' ? 'Redeem' :
    payStatus === 'refund'     ? 'Refund' :
    payStatus === 'package'    ? 'Package' : 'Unpaid';
  const pc = PAY_COLOR[payStatus] ?? PAY_COLOR.unpaid;

  const fullAddress = [b.unit_number, b.address, b.postcode, b.city].filter(Boolean).join(', ');
  const drivers = [...(grp?.send ?? []).map((a) => ({ ...a, tag: 'S' })), ...(grp?.pickup ?? []).map((a) => ({ ...a, tag: 'P' }))];
  const bufferH = Math.max(0, totalH - svcH);

  return (
    // Web .cal-fullbody: in dark mode the card keeps its light fill, dimmed 10%,
    // with its dark text. The Day view's Team & Driver cards get the same: the
    // web's dark --cal-*-bg tokens are the light fills × 0.9.
    <KeepLight dim>
    <View {...pan.panHandlers}
      style={[s.card, {
        top: top + 1, height: totalH - 2,
        // web: left calc(left% + 1px), width calc(w% - 2px)
        left: `${left}%`, right: `${100 - left - w}%`, marginLeft: 1, marginRight: 1,
        zIndex: p.isDragged ? 5 : (p.isSwapTarget || p.isSwapSource) ? 15 : 10,
        // Source card half-faded while swap-dragging; target gets a blue ring.
        opacity: p.isDragged ? 0.35 : (p.isSwapSource ? 0.5 : 1),
        backgroundColor: cardBg,
        borderColor: p.isSwapTarget ? '#1f80ff' : statusColour ? 'rgb(183,191,197)' : border,
      },
      statusColour && !p.isSwapTarget ? { borderLeftWidth: 2.5, borderLeftColor: statusColour.accent } : null,
      p.isSwapTarget ? s.swapRing : null]}>

      {/* Assign team/driver — opens the assignment dialog only (never the detail modal) */}
      {tdDay && (
        <Pressable onPress={p.onAssign} hitSlop={6} accessibilityLabel="Assign team & driver" style={s.assign}>
          <UserPlus size={18} color={txtCol} strokeWidth={2.25} />
        </Pressable>
      )}

      {/* ── Service section ── */}
      <View style={{ height: svcH - 1, paddingVertical: 4, paddingHorizontal: 6, justifyContent: 'space-between', overflow: 'hidden' }}>
        <View style={{ overflow: 'hidden', flexShrink: 1 }}>
          <Text style={[s.time, { color: txtCol, paddingRight: tdDay ? 18 : 0 }]} numberOfLines={1}>{timeLabel}</Text>
          {showName && (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 2, marginTop: 2 }}>
              {isActiveMember && <Crown size={10} color="#facc15" strokeWidth={2} />}
              <Text style={[s.name, { color: txtCol }]} numberOfLines={1}>{custName}</Text>
            </View>
          )}
          {/* Service + full address under the name, single line (no wrap) */}
          {tdDay && (
            <>
              <Text style={{ fontSize: 10, lineHeight: 13, color: txtCol, opacity: 0.9, marginTop: 2 }} numberOfLines={1} ellipsizeMode="clip">{b.service_name}</Text>
              {!!fullAddress && (
                <Text style={{ fontSize: 9, lineHeight: 12, color: txtCol, opacity: 0.7, marginTop: 1 }} numberOfLines={1} ellipsizeMode="clip">{fullAddress}</Text>
              )}
            </>
          )}
        </View>
        {(showBadge || hasNote) && (
          <View style={{ alignItems: 'flex-start', gap: 3, marginTop: 'auto' }}>
            {hasNote && <StickyNote size={12} color="#d97706" fill="#fde68a" strokeWidth={2.25} accessibilityLabel={noteKinds.join(' · ')} />}
            {showBadge && (
              <View style={[s.payPill, { backgroundColor: pc.bg }]}>
                <Text style={[s.payText, { color: pc.fg }]} numberOfLines={1}>{payLabel}</Text>
              </View>
            )}
          </View>
        )}
      </View>

      {tdDay ? (
        /* The buffer gap becomes the assignee strip — team left, drivers right */
        bufferMins > 0 ? (
          <View style={{ height: bufferH, flexDirection: 'row', alignItems: 'stretch', justifyContent: 'space-between', gap: 4, paddingHorizontal: 6, paddingVertical: 4, overflow: 'hidden', borderTopWidth: 1, borderTopColor: '#f3f4f6' }}>
            <AssigneeChips items={grp?.team ?? []} align="left" />
            <AssigneeChips items={drivers} align="right" driver cardBg={cardBg} />
          </View>
        ) : (
          (grp && (grp.team.length || drivers.length)) ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 4, paddingHorizontal: 6, paddingBottom: 4, overflow: 'hidden' }}>
              <AssigneeChips items={grp.team} align="left" />
              <AssigneeChips items={drivers} align="right" driver cardBg={cardBg} />
            </View>
          ) : null
        )
      ) : (
        /* ── Buffer section (white + light service-colour stripes) ── */
        bufferMins > 0 && bufferH > 0 && (
          <Svg width="100%" height={bufferH} style={{ backgroundColor: CAL_BG.buffer }}>
            <Defs>
              <Pattern id={`p${b.id}`} width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
                <Line x1="2" y1="0" x2="2" y2="8" stroke={border} strokeOpacity={0.125} strokeWidth="4" />
              </Pattern>
            </Defs>
            <Rect width="100%" height="100%" fill={`url(#p${b.id})`} />
          </Svg>
        )
      )}
    </View>
    </KeepLight>
  );
}

const s = StyleSheet.create({
  card: { position: 'absolute', borderWidth: 1.5, borderRadius: 10, overflow: 'hidden' },
  swapRing: { shadowColor: '#1f80ff', shadowOpacity: 0.5, shadowRadius: 2, shadowOffset: { width: 0, height: 0 }, elevation: 4 },
  assign: { position: 'absolute', top: 2, right: 2, zIndex: 20, padding: 4 },
  time: { fontSize: 10, fontWeight: '700', lineHeight: 13 },
  name: { fontSize: 10, lineHeight: 13, opacity: 0.85, flexShrink: 1 },
  payPill: { paddingHorizontal: 6, paddingVertical: 1, borderRadius: 999 },
  payText: { fontSize: 9, fontWeight: '600', lineHeight: 11 },
});
