// "Add reminder" on an upcoming booking (web downloadBookingIcs): opens the
// phone's own new-event screen filled in with the booking, with reminders a
// day and an hour before. The OS screen needs no calendar permission.
import { createEventInCalendarAsync } from 'expo-calendar/legacy';

import type { CustomerBooking } from '@/lib/api';
import { todayIso } from '@/lib/format';
import { nameOf } from '@/lib/i18n';

const at = (date: string, time: string) => {
  const [y, mo, d] = date.slice(0, 10).split('-').map(Number);
  const [h, mi] = (time || '00:00').slice(0, 5).split(':').map(Number);
  return new Date(y, (mo || 1) - 1, d || 1, h || 0, mi || 0);
};

export const isUpcoming = (b: CustomerBooking) =>
  b.status !== 'cancelled' && b.booking_date >= todayIso();

export async function addBookingReminder(b: CustomerBooking, ref: string) {
  const start = at(b.booking_date, b.start_time);
  const end = b.end_time ? at(b.booking_date, b.end_time) : new Date(start.getTime() + 2 * 3_600_000);
  const location = [
    [b.unit_number, b.address].filter(Boolean).join(', '),
    [b.postcode, b.city].filter(Boolean).join(' '),
  ].filter(Boolean).join(', ');
  await createEventInCalendarAsync({
    title: nameOf(b.service_name),
    startDate: start,
    endDate: end > start ? end : new Date(start.getTime() + 2 * 3_600_000),
    location: location || undefined,
    notes: `Booking ${ref}${b.addons.length ? ` · ${b.addons.join(', ')}` : ''}`,
    alarms: [{ relativeOffset: -1440 }, { relativeOffset: -60 }],
  });
}
