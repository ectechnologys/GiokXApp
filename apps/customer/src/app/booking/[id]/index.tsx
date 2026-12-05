// There's no booking page of its own: everything about a booking is on Home's
// card and in the Appt tab. A link to one (chiams://booking/<id>, an older
// notification) opens Home.
import { Redirect } from 'expo-router';

export default function BookingLink() {
  return <Redirect href="/" />;
}
