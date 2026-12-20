// Settings → Point, as the web's PointsSettings + PointsReloadSettings:
// earning, naming, checkout redemption, and reload (top-up) packages.
import { Award, Percent, Plus, Sparkles, Tag, Trash2 } from 'lucide-react-native';
import { useRef, useState } from 'react';
import { Pressable, Text, TextInput, View } from 'react-native';
import { tell } from '../../dialogs';
import { blue, gray } from '../../ui';
import { useSettings, useUpdateSettings } from '../../web/data';
import { c, Field, Loading, SettingCard, Toggle } from './common';
import { FieldLabel, Note, NumBox, PageHead, RowText } from './settingsCommonC';

export function PointsSettings({ tenantId }: { tenantId: string }) {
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

  const paymentOn = s?.payment_enabled ?? false

  return (
    <View style={{ width: '100%', maxWidth: 672 }}>
      <PageHead title="Point" sub="Earning, naming, redemption and reload — the whole points system in one place" />

      {/* 1. Point Earning */}
      <SettingCard icon={Percent} plan="points" title="Point Earning" subtitle="Configure how customers earn points from their purchases">
        <View>
          <FieldLabel>Earning Percentage (%)</FieldLabel>
          <NumBox defaultValue={s?.earning_percentage ?? 1} suffix="%" decimal
            onChangeText={t => saveDebounced({ earning_percentage: +t })} />
          <Note>Percentage of the purchase amount to be credited as points. Points are credited after payment is marked as "Paid".</Note>
        </View>
      </SettingCard>

      {/* 2. Points Display Name */}
      <SettingCard icon={Tag} plan="points" title="Points Display Name" subtitle="Customize how points are displayed throughout the app">
        <View>
          <FieldLabel>Points Name</FieldLabel>
          <Field
            defaultValue={s?.points_display_name ?? 'C Coins'}
            onChangeText={t => saveDebounced({ points_display_name: t })}
            style={{ width: 192, maxWidth: '100%' }}
          />
          <Note>This name will be shown in customer profiles and admin customer list.</Note>
        </View>
      </SettingCard>

      {/* Payment-dependent features below. */}
      {!paymentOn && (
        <View style={{ marginBottom: 16, borderRadius: 12, backgroundColor: '#fffbeb', borderWidth: 1, borderColor: '#fde68a', paddingHorizontal: 16, paddingVertical: 12 }}>
          <Text style={{ fontSize: 12, color: '#b45309', lineHeight: 17 }}>
            Redemption at checkout and reload require <Text style={{ fontWeight: '700' }}>Settings → Payment → Require payment</Text> to be enabled.
          </Text>
        </View>
      )}

      {/* 4. Redemption at checkout */}
      <SettingCard icon={Award} plan="points" title="Points Redemption at Checkout" subtitle="Let signed-in customers pay with their points balance on the Review step"
        action={<Toggle on={s?.payment_points_redemption_enabled ?? false} onChange={v => save({ payment_points_redemption_enabled: v })} />}>
        <RowText title="Allow customers to redeem points">
          Points deduct 1:1 from the booking total. A remaining balance goes to HitPay as usual;
          a fully covered booking is confirmed instantly with <Text style={{ fontWeight: '500' }}>no payment step</Text>.
        </RowText>
        {s?.payment_points_redemption_enabled && (
          <View style={{ marginTop: 16, paddingTop: 16, borderTopWidth: 1, borderTopColor: gray[100], flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 16 }}>
            <RowText title="Allow decimal credits">
              <Text style={{ fontWeight: '500' }}>Off</Text> (default): customers redeem whole ringgit only — typing 90.87 gives 90, and the amount box takes no decimal point.
              {' '}<Text style={{ fontWeight: '500' }}>On</Text>: cents are allowed (90.87).
              {' '}Either way, a balance that covers the whole booking can pay it exactly, and the online part is never left under RM 0.30.
            </RowText>
            <Toggle on={s?.payment_points_redeem_whole === false} onChange={v => save({ payment_points_redeem_whole: !v })} />
          </View>
        )}
      </SettingCard>

      {/* 5. Reload (top-up) */}
      <PointsReloadSettings s={s} save={save} saveDebounced={saveDebounced} />
    </View>
  )
}

// ─── POINTS RELOAD (top-up) SETTINGS ─────────────────────────────────────────
// Customers buy points from /account via HitPay. Admin configures reload
// packages (amount → bonus points) and whether free-form amounts are allowed.

function TierBox({ value, onChange }: { value: string; onChange: (t: string) => void }) {
  const [focus, setFocus] = useState(false)
  return (
    <TextInput value={value} onChangeText={onChange} keyboardType="number-pad" onFocus={() => setFocus(true)} onBlur={() => setFocus(false)}
      style={[c.input, { width: 96, paddingHorizontal: 10, paddingVertical: 6 }, focus && { borderColor: blue }]} />
  )
}

function PointsReloadSettings({ s, save, saveDebounced }: {
  s: any
  save: (updates: any) => void
  saveDebounced: (updates: any, delay?: number) => void
}) {
  const enabled = s?.points_reload_enabled ?? false
  const [tiers, setTiers] = useState<Array<{ amount: number; bonus: number }>>(() =>
    Array.isArray(s?.points_reload_tiers) ? s.points_reload_tiers : [
      { amount: 50, bonus: 0 }, { amount: 100, bonus: 10 }, { amount: 200, bonus: 30 },
    ])

  const commitTiers = (next: Array<{ amount: number; bonus: number }>) => {
    setTiers(next)
    saveDebounced({ points_reload_tiers: next })
  }
  const setTier = (i: number, patch: Partial<{ amount: number; bonus: number }>) =>
    commitTiers(tiers.map((t, j) => j === i ? { ...t, ...patch } : t))

  return (
    <SettingCard icon={Sparkles} plan="points" title="Points Reload (Top-up)" subtitle="Let customers buy points from their account page — with bonus rewards for bigger reloads">
      <View style={{ gap: 20 }}>
        <View style={{ flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 16 }}>
          <RowText title="Allow customers to reload points">
            A <Text style={{ fontWeight: '500' }}>Reload</Text> button appears on the customer's account card.
            Payment goes through HitPay; points (plus any bonus) are credited instantly and a paid invoice
            lands under Billing.
          </RowText>
          <Toggle on={enabled} onChange={v => save({ points_reload_enabled: v })} />
        </View>

        {enabled && (<>
          <View>
            <Text style={{ fontSize: 14, fontWeight: '500', color: gray[800], marginBottom: 4 }}>Reload packages</Text>
            <Text style={{ fontSize: 12, color: gray[400], marginBottom: 10, lineHeight: 17 }}>
              Bonus points reward larger reloads — e.g. pay RM 100, receive RM 110 in points.
            </Text>
            <View style={{ gap: 8 }}>
              {tiers.map((t, i) => (
                <View key={i} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <Text style={{ fontSize: 12, color: gray[500], width: 32 }}>Pay</Text>
                  <TierBox value={t.amount ? String(t.amount) : ''}
                    onChange={v => setTier(i, { amount: Math.max(0, Math.floor(+v || 0)) })} />
                  <Text style={{ fontSize: 12, color: gray[500] }}>bonus +</Text>
                  <TierBox value={String(t.bonus || 0)}
                    onChange={v => setTier(i, { bonus: Math.max(0, Math.floor(+v || 0)) })} />
                  <Text style={{ fontSize: 12, color: gray[400], flexGrow: 1, flexShrink: 1, minWidth: 150 }}>
                    → customer receives RM {(t.amount || 0) + (t.bonus || 0)} in points
                  </Text>
                  <Pressable onPress={() => commitTiers(tiers.filter((_, j) => j !== i))} hitSlop={6}
                    style={({ pressed }) => [{ padding: 6, borderRadius: 8 }, pressed && { backgroundColor: '#fef2f2' }]}
                    accessibilityLabel="Remove package">
                    <Trash2 size={14} color={gray[400]} strokeWidth={2} />
                  </Pressable>
                </View>
              ))}
            </View>
            <Pressable onPress={() => commitTiers([...tiers, { amount: 0, bonus: 0 }])} hitSlop={6}
              style={{ marginTop: 10, flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start' }}>
              <Plus size={14} color={blue} strokeWidth={2.5} />
              <Text style={{ fontSize: 12, fontWeight: '600', color: blue }}>Add package</Text>
            </Pressable>
          </View>

          <View>
            <Text style={{ fontSize: 14, fontWeight: '500', color: gray[800], marginBottom: 4 }}>Bonus eligibility</Text>
            <Text style={{ fontSize: 12, color: gray[400], marginBottom: 8, lineHeight: 17 }}>
              Who receives the package bonus. Ineligible customers can still reload — they just get no bonus.
            </Text>
            <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
              {([
                { val: 'both',       label: 'Everyone' },
                { val: 'member',     label: 'Members only' },
                { val: 'non_member', label: 'Non-members only' },
              ] as const).map(opt => {
                const active = (s?.points_reload_bonus_eligibility ?? 'both') === opt.val
                return (
                  <Pressable key={opt.val} onPress={() => save({ points_reload_bonus_eligibility: opt.val })}
                    style={{ paddingHorizontal: 14, paddingVertical: 8, borderRadius: 8, borderWidth: 1, borderColor: active ? blue : gray[200], backgroundColor: active ? blue : '#fff' }}>
                    <Text style={{ fontSize: 14, fontWeight: '500', color: active ? '#fff' : gray[700] }}>{opt.label}</Text>
                  </Pressable>
                )
              })}
            </View>
          </View>

          <View style={{ flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 16 }}>
            <RowText title="Allow custom amounts">Free-form reloads (no bonus) alongside the packages.</RowText>
            <Toggle
              on={s?.points_reload_custom_enabled !== false}
              onChange={v => save({ points_reload_custom_enabled: v })}
            />
          </View>
          {s?.points_reload_custom_enabled !== false && (
            <View>
              <FieldLabel>Minimum custom reload</FieldLabel>
              <NumBox defaultValue={s?.points_reload_custom_min ?? 10} prefix="RM" width={112}
                onChangeText={t => saveDebounced({ points_reload_custom_min: Math.max(1, Math.floor(+t || 1)) })} />
            </View>
          )}
        </>)}
      </View>
    </SettingCard>
  )
}
