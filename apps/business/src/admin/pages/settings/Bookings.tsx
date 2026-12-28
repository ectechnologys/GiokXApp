// Settings → Bookings, as the web's BookingsSettings: auto-confirm, multiple
// bookings, special discount, the cancellation fee and customer reschedule.
import { Ban, CalendarClock, CalendarDays, CheckCircle2, Percent } from 'lucide-react-native';
import { useRef } from 'react';
import { Text, View } from 'react-native';
import { tell } from '../../dialogs';
import { gray } from '../../ui';
import { useSettings, useUpdateSettings } from '../../web/data';
import { Loading, SettingCard, Toggle } from './common';
import { FieldLabel, Note, NumBox, PageHead, RowText, Sub } from './settingsCommonC';

export function BookingsSettings({ tenantId }: { tenantId: string }) {
  const { data: settings, isLoading } = useSettings(tenantId)
  const s = settings as any
  const update = useUpdateSettings()
  const debounces = useRef<Record<string, ReturnType<typeof setTimeout>>>({})
  const save = (updates: any) => update.mutateAsync({ tenantId, updates })
    .catch((e: any) => { void tell(`Save failed: ${e?.message ?? e}`) })
  const saveDebounced = (updates: any, delay = 700) => {
    const key = Object.keys(updates)[0]
    clearTimeout(debounces.current[key])
    debounces.current[key] = setTimeout(() => save(updates), delay)
  }

  if (isLoading) return <Loading />

  const cancelFeeOn = s?.booking_cancel_fee_enabled ?? false
  const sdOn      = s?.special_discount_enabled ?? false
  const waiveMember = s?.booking_cancel_fee_waive_member ?? false
  const rescheduleOn = s?.booking_reschedule_enabled ?? false
  const autoConfirmOn = s?.auto_confirm_enabled === true
  const crewOn = s?.team_driver_enabled ?? false

  return (
    <View style={{ width: '100%', maxWidth: 672 }}>
      <PageHead title="Bookings" sub="How customers book on the booking flow" />

      {/* Read by customer-create-booking (web repo, _shared/auto-confirm.ts). */}
      <SettingCard icon={CheckCircle2} title="Auto-confirm bookings" subtitle="Confirm a customer's own booking the moment it is made, instead of waiting for you"
        action={<Toggle on={autoConfirmOn} onChange={v => save({ auto_confirm_enabled: v })} />}>
        <RowText title="Confirm self-bookings automatically">
          For bookings paid later or by saved card after the job — ones paid online are
          confirmed already. A booking that passes the checks below is confirmed at once and the
          customer gets the "Booking confirmed" email; one that fails any check stays
          pending for you, as now. Guest bookings always wait for you.
        </RowText>
        {autoConfirmOn && (
          <Sub>
            {crewOn && (
              <View style={{ flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 16 }}>
                <RowText title="Only when a team was assigned">A booking that came in with nobody assigned stays pending so you can sort out the crew first.</RowText>
                <Toggle on={s?.auto_confirm_need_crew !== false} onChange={v => save({ auto_confirm_need_crew: v })} />
              </View>
            )}
            <View style={{ flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 16 }}>
              <RowText title="Returning customers only">Only customers who have had at least one job completed. A first booking waits for you.</RowText>
              <Toggle on={s?.auto_confirm_returning_only === true} onChange={v => save({ auto_confirm_returning_only: v })} />
            </View>
            <View>
              <FieldLabel>Booked at least (hours ahead)</FieldLabel>
              <NumBox defaultValue={s?.auto_confirm_min_hours ?? 0} suffix="hours"
                onChangeText={t => saveDebounced({ auto_confirm_min_hours: Math.max(0, Math.floor(+t || 0)) })} />
              <Note>A booking that starts sooner than this stays pending. 0 = any time.</Note>
            </View>
          </Sub>
        )}
      </SettingCard>

      <SettingCard icon={CalendarDays} plan="multi_date" title="Multiple Bookings" subtitle="Let customers book several dates in one checkout"
        action={<Toggle on={s?.booking_multi_enabled ?? false} onChange={v => save({ booking_multi_enabled: v })} />}>
        <Text style={{ fontSize: 12, color: gray[500], lineHeight: 17 }}>
          Customers tap more than one date on the calendar to book several visits (up to
          10; tapping a date again removes it), then choose the service and time for each date one by one.
          One payment covers all of them; each date becomes its own booking.
        </Text>
      </SettingCard>

      <SettingCard icon={Percent} plan="special_discount" title="Special Discount" subtitle="A discount for chosen customers only — set each customer's figure in Customers"
        action={<Toggle on={sdOn} onChange={v => save({ special_discount_enabled: v })} />}>
        <RowText title="Enable special discount">
          When on, open a customer in Customers, mark Special Discount and set
          their own amount or percentage and whether it comes off the whole
          booking, the services only or the add-ons only. Nobody else is
          affected. It is a straight deduction — member prices and free member
          add-ons are unchanged. Switching this off stops every customer's
          discount at once without losing their figures.
        </RowText>
      </SettingCard>

      <SettingCard icon={Ban} plan="cancellation_fee" title="Cancellation Fee" subtitle="Charge customers who cancel close to the booking time"
        action={<Toggle on={cancelFeeOn} onChange={v => save({ booking_cancel_fee_enabled: v })} />}>
        <RowText title="Apply a cancellation fee">
          When on, a customer who cancels their own booking within the window below is
          charged the fee. Cancellations made earlier than the window stay free.
        </RowText>

        {cancelFeeOn && (
          <Sub>
            <View>
              <FieldLabel>Cancellation window (hours before booking)</FieldLabel>
              <NumBox defaultValue={s?.booking_cancel_fee_hours ?? 24} suffix="hours"
                onChangeText={t => saveDebounced({ booking_cancel_fee_hours: +t })} />
              <Note>Cancelling within this many hours of the booking start incurs the fee. Set to 0 to charge on any cancellation.</Note>
            </View>

            <View>
              <FieldLabel>Cancellation fee (RM)</FieldLabel>
              <NumBox defaultValue={s?.booking_cancel_fee_amount ?? 0} prefix="RM" decimal
                onChangeText={t => saveDebounced({ booking_cancel_fee_amount: +t })} />
              <Note>Amount charged when a cancellation falls inside the window above.</Note>
            </View>

            <View style={{ flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 16 }}>
              <RowText title="Waive for members">When on, members aren’t charged the cancellation fee — they can cancel free even inside the window.</RowText>
              <Toggle on={waiveMember} onChange={v => save({ booking_cancel_fee_waive_member: v })} />
            </View>

            {/* The timezone lives in General; this points at the one place
                that owns it rather than offering a second copy. */}
            <Text style={{ fontSize: 12, color: gray[500], lineHeight: 17 }}>
              Booking times are read in the time zone set under
              <Text style={{ fontWeight: '700' }}> Settings → General → Time Zone</Text>. It decides the cancellation
              window and when reminders go out, so it is worth having right.
            </Text>
          </Sub>
        )}
      </SettingCard>

      <SettingCard icon={CalendarClock} title="Customer Reschedule" subtitle="Let customers move their own booking to another date and time"
        action={<Toggle on={rescheduleOn} onChange={v => save({ booking_reschedule_enabled: v })} />}>
        <RowText title="Reschedule button on the booking card">
          When on, customers see Reschedule on their booking (account page and app): they pick a
          new date, then a time that is free, and confirm. Once per booking. The team is assigned
          again for the new time (a customer who chose their cleaner picks again from who is free);
          drivers come off and you are alerted to assign them again. A dearer time shows the
          difference as amount due; a cheaper one returns the difference as credit straight away,
          and any later refund of that booking holds it back.
        </RowText>
        {rescheduleOn && (
          <Sub>
            <View>
              <FieldLabel>Allowed up to (hours before booking)</FieldLabel>
              <NumBox defaultValue={s?.booking_reschedule_hours ?? 24} suffix="hours"
                onChangeText={t => saveDebounced({ booking_reschedule_hours: Math.max(0, +t || 0) })} />
              <Note>Inside this many hours of the start, the button goes away and the customer contacts you instead. 0 = up to the start.</Note>
            </View>
          </Sub>
        )}
      </SettingCard>
    </View>
  )
}
