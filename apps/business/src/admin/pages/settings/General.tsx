// Settings → General, as the web's GeneralSettings: time format, time zone,
// phone country, currency, booking sign-in, customer race, Chinese switch,
// customer email, customer login method, calendar drag snap / slots / hours.
import { Check } from 'lucide-react-native';
import { Pressable, Text, View } from 'react-native';
import { Select } from '../../form';
import { blue, gray } from '../../ui';
import { useSettings, useTenant, useUpdateSettings } from '../../web/data';
import { EMAIL_REQUIREMENTS, emailRequirement } from '../../web/emailRequirement';
import { COUNTRY_DIAL } from '../../web/phone';
import type { TenantSettings } from '../../web/types';
import { Loading, SectionColumn, SettingCard, Toggle } from './common';

/** The countries a default phone country can be (lib/phone COUNTRY_DIAL). */
const PHONE_COUNTRIES: Array<[string, string]> = [
  ['MY', 'Malaysia'], ['SG', 'Singapore'], ['ID', 'Indonesia'], ['TH', 'Thailand'], ['VN', 'Vietnam'],
  ['PH', 'Philippines'], ['HK', 'Hong Kong'], ['CN', 'China'], ['IN', 'India'], ['AU', 'Australia'],
  ['GB', 'United Kingdom'], ['US', 'United States'], ['CA', 'Canada'],
];

const TIME_ZONES = [
  { value: 'Asia/Kuala_Lumpur', label: 'Malaysia — Kuala Lumpur (GMT+8)' },
  { value: 'Asia/Singapore', label: 'Singapore (GMT+8)' },
  { value: 'Asia/Jakarta', label: 'Indonesia — Jakarta (GMT+7)' },
  { value: 'Asia/Bangkok', label: 'Thailand — Bangkok (GMT+7)' },
  { value: 'Asia/Manila', label: 'Philippines — Manila (GMT+8)' },
  { value: 'Asia/Hong_Kong', label: 'Hong Kong (GMT+8)' },
  { value: 'Asia/Dubai', label: 'UAE — Dubai (GMT+4)' },
  { value: 'Australia/Sydney', label: 'Australia — Sydney (GMT+10/11)' },
  { value: 'Europe/London', label: 'UK — London (GMT+0/1)' },
  { value: 'UTC', label: 'UTC (GMT+0)' },
];

/** The web's bordered choice tile (border-2, blue when picked, tick top-right). */
export function ChoiceTile({ active, title, sub, onPress }: { active: boolean; title: string; sub: string; onPress: () => void }) {
  return (
    <Pressable onPress={onPress}
      style={{ flexGrow: 1, flexBasis: 160, padding: 16, borderRadius: 12, borderWidth: 2, borderColor: active ? blue : gray[200], backgroundColor: active ? 'rgba(239,246,255,0.4)' : '#fff' }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 4 }}>
        <Text style={{ fontSize: 14, fontWeight: '600', color: gray[900], flexShrink: 1 }}>{title}</Text>
        {active && <Check size={16} color={blue} strokeWidth={2.5} />}
      </View>
      <Text style={{ fontSize: 11, color: gray[500], lineHeight: 17 }}>{sub}</Text>
    </Pressable>
  );
}

function SegButton({ active, label, onPress }: { active: boolean; label: string; onPress: () => void }) {
  return (
    <Pressable onPress={onPress}
      style={{ flex: 1, paddingVertical: 8, borderRadius: 8, borderWidth: 1, alignItems: 'center', borderColor: active ? blue : gray[200], backgroundColor: active ? blue : '#fff' }}>
      <Text style={{ fontSize: 14, fontWeight: '500', color: active ? '#fff' : gray[600] }}>{label}</Text>
    </Pressable>
  );
}

function Body({ title, sub }: { title: string; sub: string }) {
  return (
    <View>
      <Text style={{ fontSize: 14, fontWeight: '500', color: gray[700] }}>{title}</Text>
      <Text style={{ fontSize: 12, color: gray[500], marginTop: 2, lineHeight: 17 }}>{sub}</Text>
    </View>
  );
}

export function GeneralSettings({ tenantId }: { tenantId: string }) {
  const { data: s, isLoading } = useSettings(tenantId);
  const { data: tenant } = useTenant(tenantId);
  const update = useUpdateSettings();
  if (isLoading) return <Loading />;
  const tfeat = (tenant as any)?.features as Record<string, boolean> | null | undefined;

  return (
    <SectionColumn>
      <SettingCard title="Time Format" subtitle="Configure how time is displayed throughout the application">
        <Select label="Display Format" title="DISPLAY FORMAT" value={s?.time_format ?? '12h'}
          options={[{ value: '12h', label: '12 Hour (1:00 PM)' }, { value: '24h', label: '24 Hour (13:00)' }]}
          onChange={v => update.mutateAsync({ tenantId, updates: { time_format: v as '12h' | '24h' } })} />
      </SettingCard>

      {/* Writes booking_timezone, the setting everything actually reads. */}
      <SettingCard title="Time Zone" subtitle="The time zone your booking times are in. Used for reminders, the cancellation window and the calendar.">
        <Select label="Time Zone" title="TIME ZONE" value={(s as any)?.booking_timezone ?? (s as any)?.timezone ?? 'Asia/Kuala_Lumpur'}
          options={TIME_ZONES}
          onChange={v => update.mutateAsync({ tenantId, updates: { booking_timezone: v } as any })} />
      </SettingCard>

      {/* customer_phone_country: which country a phone number typed WITHOUT a "+" belongs to. */}
      <SettingCard title="Country" subtitle="Your customers' home country. A phone number typed without a + is read as a number in this country — on your login and sign-up pages and on New Booking.">
        <Select label="Phone numbers default to" title="PHONE NUMBERS DEFAULT TO" value={String((s as any)?.customer_phone_country || 'MY').toUpperCase()}
          options={PHONE_COUNTRIES.map(([code, name]) => ({ value: code, label: `${name} (+${COUNTRY_DIAL[code]})` }))}
          onChange={v => update.mutateAsync({ tenantId, updates: { customer_phone_country: v } as any })} />
        <Text style={{ fontSize: 12, color: gray[500], marginTop: 8, lineHeight: 17 }}>
          Customers already saved keep the country they were saved with. Anyone can still pick another country in the phone box.
        </Text>
      </SettingCard>

      <SettingCard title="Currency" subtitle="Configure the currency used for pricing">
        <Select label="Display Currency" title="DISPLAY CURRENCY" value={s?.currency ?? 'MYR'}
          options={[
            { value: 'MYR', label: 'RM – Malaysian Ringgit (MYR)' },
            { value: 'SGD', label: 'SGD – Singapore Dollar' },
            { value: 'USD', label: 'USD – US Dollar' },
          ]}
          onChange={v => update.mutateAsync({ tenantId, updates: { currency: v } })} />
      </SettingCard>

      <SettingCard title="Booking Authentication" subtitle="Require sign in before completing a booking"
        action={<Toggle on={(s as any)?.require_signin_booking ?? true} onChange={v => update.mutateAsync({ tenantId, updates: { require_signin_booking: v } as any })} />}>
        <Body title="Require Sign In for Booking" sub="Users will be prompted to sign in or create an account" />
      </SettingCard>

      {/* Hidden outright when the platform has withdrawn the feature. */}
      {tfeat?.race !== false && (
        <SettingCard title="Customer Race" subtitle="Collect each customer's race when they register"
          action={<Toggle on={(s as any)?.race_enabled === true} onChange={v => update.mutateAsync({ tenantId, updates: { race_enabled: v } as any })} />}>
          <Body title="Ask for race at sign-up"
            sub={"Required to finish registering. Customers can see their answer but not change it — only you can, from the customer's record. Turning this off hides the field everywhere; answers already given are kept."} />
        </SettingCard>
      )}

      <SettingCard title="Chinese Language Switch" subtitle="Show the EN | 中文 switch on your website, booking page, login page and customer account"
        action={<Toggle on={(s as any)?.customer_chinese_enabled !== false} onChange={v => update.mutateAsync({ tenantId, updates: { customer_chinese_enabled: v } as any })} />}>
        <Body title="Let customers switch to Chinese (简体中文)"
          sub="When off, the switch is hidden and every customer page shows in English, even for customers who picked 中文 before. Chinese names and titles you typed are kept for when you turn it back on." />
      </SettingCard>

      <SettingCard title="Customer Email"
        subtitle="Whether a new customer must give an email: on your sign-up page, and on New Booking when the phone matches no existing customer.">
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
          {EMAIL_REQUIREMENTS.map(opt => (
            <ChoiceTile key={opt.key} active={emailRequirement((s as any)?.customer_email_requirement) === opt.key} title={opt.title} sub={opt.sub}
              onPress={() => update.mutateAsync({ tenantId, updates: { customer_email_requirement: opt.key } as any })} />
          ))}
        </View>
      </SettingCard>

      <SettingCard plan="sms_login" title="Customer Login Method"
        subtitle="How customers sign in on your public site. They can always paste 0XXX / 60XXX / +60XXX — we normalise to full international format.">
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
          {([
            { key: 'otp', title: 'One-time code (OTP)', sub: 'Sent to the phone every login. No password to remember — safest for most customers.' },
            { key: 'password', title: 'Password', sub: 'Customer picks a password during sign-up. Faster repeat logins.' },
          ] as const).map(opt => (
            <ChoiceTile key={opt.key} active={((s as any)?.customer_login_method ?? 'otp') === opt.key} title={opt.title} sub={opt.sub}
              onPress={() => update.mutateAsync({ tenantId, updates: { customer_login_method: opt.key } as any })} />
          ))}
        </View>
      </SettingCard>

      <SettingCard title="Calendar Drag Snap" subtitle="Snap interval when dragging a booking to reschedule it">
        <View style={{ flexDirection: 'row', gap: 12 }}>
          {([30, 60] as const).map(mins => (
            <SegButton key={mins} label={mins === 30 ? '30 Minutes' : '1 Hour'} active={((s as any)?.drag_snap_minutes ?? 30) === mins}
              onPress={() => update.mutateAsync({ tenantId, updates: { drag_snap_minutes: mins } as any })} />
          ))}
        </View>
      </SettingCard>

      <SettingCard title="Calendar Time Slots" subtitle="Granularity of time slots shown in the calendar grid">
        <View style={{ flexDirection: 'row', gap: 12 }}>
          {([30, 60] as const).map(mins => (
            <SegButton key={mins} label={mins === 30 ? '30 Minutes' : '1 Hour'} active={((s as any)?.calendar_slot_minutes ?? 60) === mins}
              onPress={() => update.mutateAsync({ tenantId, updates: { calendar_slot_minutes: mins } as any })} />
          ))}
        </View>
      </SettingCard>

      <SettingCard title="Calendar Hours" subtitle="Limit the day & week grid to your working hours instead of showing all 24 hours">
        {(() => {
          const startH: number = (s as any)?.calendar_start_hour ?? 0;
          const endH: number = (s as any)?.calendar_end_hour ?? 24;
          const hourLabel = (h: number) =>
            h === 0 ? '12:00 AM' :
            h === 12 ? '12:00 PM' :
            h === 24 ? '12:00 AM (next day)' :
            h < 12 ? `${h}:00 AM` : `${h - 12}:00 PM`;
          return (
            <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 12 }}>
              <Select label="Start time" title="START TIME" value={String(startH)}
                options={Array.from({ length: 24 }, (_, h) => h).map(h => ({ value: String(h), label: hourLabel(h) }))}
                onChange={val => {
                  const v = parseInt(val, 10);
                  const updates: Partial<TenantSettings> = { calendar_start_hour: v } as any;
                  if (endH <= v) (updates as any).calendar_end_hour = Math.min(24, v + 1); // keep end after start
                  update.mutateAsync({ tenantId, updates });
                }} />
              <Text style={{ paddingBottom: 10, fontSize: 14, color: gray[400] }}>to</Text>
              <Select label="End time" title="END TIME" value={String(endH)}
                options={Array.from({ length: 24 }, (_, i) => i + 1).map(h => ({ value: String(h), label: hourLabel(h) }))}
                onChange={val => {
                  const v = parseInt(val, 10);
                  const updates: Partial<TenantSettings> = { calendar_end_hour: v } as any;
                  if (v <= startH) (updates as any).calendar_start_hour = Math.max(0, v - 1); // keep start before end
                  update.mutateAsync({ tenantId, updates });
                }} />
            </View>
          );
        })()}
      </SettingCard>
    </SectionColumn>
  );
}
