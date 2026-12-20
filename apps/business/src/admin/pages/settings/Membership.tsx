// Settings → Membership, as the web's MembershipSettings: membership on/off,
// member-special add-on mode, valid period, booking window, restricted period
// and customer self-signup. Switches save at once; typed values 700 ms after
// the last keystroke.
import { Ban, CalendarDays, CreditCard, MessageSquare, Power, RefreshCw, ShieldAlert, Tag, Timer } from 'lucide-react-native';
import { useRef } from 'react';
import { Pressable, Text, View } from 'react-native';
import { tell } from '../../dialogs';
import { blue, gray } from '../../ui';
import { useSettings, useUpdateSettings } from '../../web/data';
import { Loading, SettingCard, Textarea, Toggle } from './common';
import { FieldLabel, Note, NumBox, PageHead, RowText, Sub } from './settingsCommonC';

export function MembershipSettings({ tenantId }: { tenantId: string }) {
  const { data: settings, isLoading } = useSettings(tenantId)
  const s = settings as any
  const update = useUpdateSettings()
  const debounces = useRef<Record<string, ReturnType<typeof setTimeout>>>({})

  // Instant save — for toggles, radios, selects
  const save = (updates: any) => {
    const keys = Object.keys(updates).join(', ')
    console.log('[MembershipSettings] saving', updates)
    return update.mutateAsync({ tenantId, updates })
      .then(r => { console.log('[MembershipSettings] saved', keys, r); return r })
      .catch((e: any) => { console.error('[MembershipSettings] save failed', keys, e); void tell(`Save failed for ${keys}: ${e?.message ?? e}`) })
  }

  // Debounced save — for text / number inputs (fires 700 ms after last keystroke)
  const saveDebounced = (updates: any, delay = 700) => {
    const key = Object.keys(updates)[0]
    clearTimeout(debounces.current[key])
    debounces.current[key] = setTimeout(() => save(updates), delay)
  }

  if (isLoading) return <Loading />

  return (
    <View style={{ width: '100%', maxWidth: 672 }}>
      <PageHead title="Membership" sub="Configure membership points and rewards system" />

      {/* 1. Membership Features */}
      <SettingCard icon={Power} plan="membership" title="Membership Features" subtitle="Enable or disable membership features across the application"
        action={<Toggle on={s?.enable_membership ?? false} onChange={v => save({ enable_membership: v })} />}>
        <RowText title="Enable Membership System">When enabled, customers can earn and track points from their bookings</RowText>
      </SettingCard>

      {/* Member-special add-on mode — only relevant while membership is on. */}
      {s?.enable_membership && (
        <SettingCard icon={Tag} plan="membership" title="Member Special Add-ons" subtitle="How many add-ons a member gets at the member-special price">
          <View style={{ gap: 8 }}>
            {([
              { v: 'all',    label: 'All member-special add-ons', desc: 'Every add-on marked “Member special” is charged the member price.' },
              { v: 'single', label: 'Only one',                   desc: 'The member gets the member price on the first member-special add-on they pick; any others are charged the standard price.' },
            ] as const).map(opt => {
              const active = (s?.member_special_addon_mode ?? 'all') === opt.v
              return (
                <Pressable key={opt.v} onPress={() => save({ member_special_addon_mode: opt.v })}
                  style={{ width: '100%', borderRadius: 12, borderWidth: 1, paddingHorizontal: 16, paddingVertical: 12, borderColor: active ? blue : gray[200], backgroundColor: active ? '#eff6ff' : '#fff' }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                    <Text style={{ fontSize: 14, fontWeight: '500', color: gray[800], flexShrink: 1 }}>{opt.label}</Text>
                    <View style={{ width: 16, height: 16, borderRadius: 8, borderWidth: 2, borderColor: active ? blue : gray[300], backgroundColor: active ? blue : 'transparent' }} />
                  </View>
                  <Text style={{ fontSize: 12, color: gray[500], marginTop: 2, lineHeight: 17 }}>{opt.desc}</Text>
                </Pressable>
              )
            })}
          </View>
        </SettingCard>
      )}

      {/* Point earning / display name / expiry reminder now live under the
          dedicated Settings → Point tab. */}

      {/* 4. Membership Valid Period */}
      <SettingCard icon={CalendarDays} plan="membership" title="Membership Valid Period" subtitle="Configure how long a membership remains valid">
        <View>
          <FieldLabel>Valid Period (Days)</FieldLabel>
          <NumBox defaultValue={s?.membership_valid_days ?? 365} suffix="days"
            onChangeText={t => saveDebounced({ membership_valid_days: +t })} />
          <Note>Number of days a membership remains valid. Set to 0 for lifetime membership (no expiry).</Note>
        </View>
      </SettingCard>

      {/* Booking Window — how far ahead customers may pick a date */}
      <SettingCard icon={CalendarDays} title="Booking Window" subtitle="Limit how far ahead customers may pick a booking date">
        <View style={{ gap: 20 }}>
          <View>
            <FieldLabel>Members</FieldLabel>
            <NumBox defaultValue={s?.member_booking_window_days ?? 365} suffix="days ahead"
              onChangeText={t => saveDebounced({ member_booking_window_days: +t })} />
            <Note>Active members may book any date up to this many days from today. Set to 0 for no booking limit.</Note>
          </View>
          <View>
            <FieldLabel>Non-members / Guests</FieldLabel>
            <NumBox defaultValue={s?.guest_booking_window_days ?? 30} suffix="days ahead"
              onChangeText={t => saveDebounced({ guest_booking_window_days: +t })} />
            <Note>Non-members and guest bookings are capped to this window. Set to 0 for no booking limit.</Note>
          </View>
        </View>
      </SettingCard>

      {/* 5. Restricted Period */}
      <SettingCard icon={Ban} title="Restricted Period" subtitle="Configure how long a restricted account period lasts">
        <View style={{ gap: 20 }}>
          <View>
            <FieldLabel>Restricted Period (Days)</FieldLabel>
            <NumBox defaultValue={s?.restricted_period_days ?? 180} suffix="days"
              onChangeText={t => saveDebounced({ restricted_period_days: +t })} />
            <Note>Number of days a restricted account remains restricted. Set to 0 for permanent restriction (no auto-release).</Note>
          </View>

          <View>
            <FieldLabel icon={MessageSquare} style={{ marginBottom: 8 }}>Notice Message</FieldLabel>
            <Textarea
              defaultValue={s?.restricted_notice_message ?? 'Your account is currently restricted. Please contact support for more information.'}
              onChangeText={t => saveDebounced({ restricted_notice_message: t })}
              rows={3}
            />
            <Note mt={6}>This message will be shown to restricted users when they try to confirm a booking.</Note>
          </View>

          <View>
            <FieldLabel icon={Timer}>Booking Limit (Days)</FieldLabel>
            <NumBox defaultValue={s?.restricted_booking_limit_days ?? 7} suffix="days"
              onChangeText={t => saveDebounced({ restricted_booking_limit_days: +t })} />
            <Note>Restricted users can only book within this many days in advance. Set to 0 to use the standard Booking Window (Members / Non-members) instead.</Note>
          </View>

          <View style={{ flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 16 }}>
            <View style={{ flex: 1, minWidth: 0 }}>
              <FieldLabel icon={CreditCard} style={{ marginBottom: 4 }}>Pay Now Only</FieldLabel>
              <Text style={{ fontSize: 12, color: gray[400], lineHeight: 17 }}>Restricted users can't choose "Charge my saved card after the job" when they book. They pay at checkout instead.</Text>
            </View>
            <Toggle on={s?.restricted_pay_now_only === true} onChange={v => save({ restricted_pay_now_only: v })} />
          </View>

          <View>
            <FieldLabel icon={RefreshCw}>Reset Declines After (Days)</FieldLabel>
            <NumBox defaultValue={s?.restricted_decline_reset_days ?? 0} suffix="days"
              onChangeText={t => saveDebounced({ restricted_decline_reset_days: Math.max(0, Math.floor(+t || 0)) })} />
            <Note>Each declined automatic payment (charge after the job) stops counting this many days after it happened, so the oldest drop off first. Set to 0 to keep counting them forever.</Note>
          </View>

          <View>
            <FieldLabel icon={ShieldAlert}>Auto-Restrict After (Declines)</FieldLabel>
            <NumBox defaultValue={s?.restricted_auto_after_declines ?? 0} suffix="declines"
              onChangeText={t => saveDebounced({ restricted_auto_after_declines: Math.max(0, Math.floor(+t || 0)) })} />
            <Note>When a customer's declined automatic payments reach this number, they are restricted automatically for the Restricted Period above, and you get a notification. Set to 0 to turn this off.</Note>
          </View>
        </View>
      </SettingCard>

      {/* Customer Self-Signup — lets customers sign up for / extend membership
          themselves on /account, paying the fee through the payment provider.
          Only relevant while membership is on; the button also needs Payment
          (Settings → Payment) enabled to actually charge. */}
      {s?.enable_membership && (
        <SettingCard icon={CreditCard} plan="membership" title="Customer Self-Signup" subtitle="Let customers sign up for or extend membership themselves on their profile"
          action={<Toggle on={s?.membership_selfservice_enabled ?? false} onChange={v => save({ membership_selfservice_enabled: v })} />}>
          <RowText title="Enable Self-Signup & Renewal">Customers pay the membership fee online to start or extend their membership — like the points reload flow. Requires Payment to be enabled.</RowText>

          {s?.membership_selfservice_enabled && (
            <Sub gap={0}>
              <FieldLabel>Membership Fee</FieldLabel>
              <NumBox defaultValue={s?.membership_fee ?? 0} prefix="RM" decimal
                onChangeText={t => saveDebounced({ membership_fee: +t })} />
              <Note>Amount charged when a customer signs up or extends. Each purchase adds one Valid Period ({s?.membership_valid_days ?? 365} days) to their membership.</Note>

              <FieldLabel style={{ marginTop: 16 }}>Show "Extend membership" button</FieldLabel>
              <NumBox defaultValue={s?.membership_extend_before_days ?? 30} suffix="days before expiry"
                onChangeText={t => saveDebounced({ membership_extend_before_days: +t })} />
              <Note>An active member sees the "Extend membership" button on their profile only once their membership is within this many days of expiring.</Note>

              <FieldLabel style={{ marginTop: 16 }}>Member Benefits</FieldLabel>
              <Textarea
                rows={4}
                defaultValue={s?.membership_benefits ?? ''}
                onChangeText={t => saveDebounced({ membership_benefits: t })}
                placeholder={'One benefit per line, e.g.\nMember pricing on all services\nFree add-ons\nPriority booking'}
              />
              <Note>Shown to the customer in the sign-up / extend dialog. One benefit per line.</Note>
            </Sub>
          )}
        </SettingCard>
      )}
    </View>
  )
}
