// A booking's Appointment Details opened on its own, over another page —
// Customer Details → Appointments tab → View details — without leaving that
// page. It loads what the calendar would have loaded for this one booking
// (its day's bookings, services, add-ons, settings and the billing maps) and
// uses the calendar's own status / payment / delete actions, so the dialog
// reads and behaves exactly as it does from the calendar. Edit opens the
// Edit Booking dialog as there. When the dialog closes (or the booking is
// deleted), onDone. Same as the web (CustomersPage → AppointmentsPage
// detailsOnly).
import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAdmin } from './AdminData';
import { supabase } from './supabase';
import { AppointmentDetail } from './AppointmentDetail';
import { EditBooking } from './EditBooking';
import { isMemberOnDate } from './calendar';
import { useBookingActions } from './web/bookingActions';
import { useRealtimeBilling } from './web/billingExtra';
import { useRealtimeBookings } from './web/assignments';
import { useCalendarMaps } from './web/calendarMaps';
import { useAddons, useBookings, useServices, useSettings } from './web/data';
import type { Booking } from './web/types';

export function BookingDetailsHost({ bookingId, onDone }: { bookingId: string; onDone: () => void }) {
  const { tenantId } = useAdmin();
  // The booking as it is now (the Customer Details list may be a moment old).
  const { data: first } = useQuery({
    queryKey: ['booking-one', bookingId],
    queryFn: async () => {
      const { data } = await supabase.from('bookings').select('*').eq('id', bookingId).eq('tenant_id', tenantId).maybeSingle();
      return (data ?? null) as Booking | null;
    },
  });
  // Its day's bookings keep it fresh after a change here (realtime refreshes them).
  const day = first?.booking_date ?? '';
  const { data: dayAll = [] } = useBookings(day ? tenantId : '', { startDate: day, endDate: day });
  const { data: services = [], isFetched: servicesReady } = useServices(tenantId);
  const { data: settings, isFetched: settingsReady } = useSettings(tenantId);
  const { isFetched: addonsReady } = useAddons(tenantId);
  useRealtimeBookings(tenantId);
  useRealtimeBilling(tenantId);
  const maps = useCalendarMaps(tenantId);
  const { membershipMap, redeemMap, _redeemMapReady, paidSnapshotsReady, rescheduledMap } = maps;
  const snap = maps.bookingPaidSnapshots as any;

  const [selected, setSelected] = useState<Booking | null>(null);
  const [editing, setEditing] = useState<Booking | null>(null);
  const [opened, setOpened] = useState(false);
  useEffect(() => { if (first && !opened) { setSelected(first); setOpened(true); } }, [first, opened]);
  // Nothing found (deleted meanwhile): nothing to show.
  useEffect(() => { if (first === null) onDone(); }, [first]);
  // Closed, or deleted by the dialog's own Delete: hand back.
  useEffect(() => { if (opened && !selected && !editing) onDone(); }, [opened, selected, editing]);

  const fresh = (selected && dayAll.find((x) => x.id === selected.id)) ?? selected;
  const actions = useBookingActions({
    tenantId, bookings: fresh ? [fresh] : [], services, tenantSettings: settings, membershipMap,
    redeemMap, bookingBilledTotalMap: snap.billedTotal ?? {}, setSelectedBooking: setSelected,
  });

  const custMem = fresh ? (membershipMap as Record<string, any>)[(fresh.customer_phone ?? '').replace(/\D/g, '').slice(-8)] : undefined;
  return (
    <>
      {fresh && !editing && paidSnapshotsReady && servicesReady && addonsReady && settingsReady && _redeemMapReady && (
        <AppointmentDetail
          key={fresh.id}
          booking={fresh}
          initialCustPrefs={custMem}
          initialPointsRedeemed={redeemMap[fresh.id] ?? 0}
          initialIsMember={fresh.member_at_booking ?? isMemberOnDate(custMem, fresh.booking_date ?? '')}
          initialAddonsMember={(fresh as any).addons_member ?? undefined}
          initialBilledTotal={snap.billedTotal[fresh.id] ?? 0}
          initialBilledTax={snap.billedTax?.[fresh.id] ?? 0}
          initialBilledSubtotal={snap.billedSubtotal?.[fresh.id]}
          initialBilledTaxRate={snap.billedTaxRate?.[fresh.id]}
          initialBilledTaxMode={snap.billedTaxMode?.[fresh.id]}
          initialPkgApplied={snap.pkgApplied[fresh.id] ?? 0}
          initialBilledBreakdown={snap.breakdown[fresh.id]}
          initialBills={snap.bills[fresh.id]}
          rescheduled={rescheduledMap[fresh.id]}
          billedServices={snap.billedServices?.[fresh.id]}
          onClose={() => setSelected(null)}
          onStatusChange={(id, st) => { void actions.handleStatusChange(id, st); }}
          onPaymentChange={(id, p) => { void actions.handlePaymentChangeSafe(id, p); }}
          onEdit={() => setEditing(fresh)}
          onDelete={(id) => { void actions.handleDelete(id); }}
        />
      )}
      {editing && (
        <EditBooking
          booking={editing}
          tenantId={tenantId}
          initialBilledTaxRate={snap.billedTaxRate?.[editing.id]}
          initialBilledTaxMode={snap.billedTaxMode?.[editing.id]}
          onClose={() => setEditing(null)}
        />
      )}
    </>
  );
}
