// Settings → GPS Tracker, as the web's GpsTrackerSettings: the ProTrack365
// link (account, password, connection check with plate matching) and remote
// engine control.
import { Map as MapIcon } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { Platform, Text, View } from 'react-native';
import { tell } from '../../dialogs';
import { supabase, SUPABASE_ANON_KEY, SUPABASE_URL } from '../../supabase';
import { gray } from '../../ui';
import { useIntegration } from '../../web/data';
import { useSaveIntegration } from '../../web/settingsData';
import { Button, Field, Loading, SettingCard, Toggle } from './common';
import { FieldLabel, Note, PageHead, RowText, Sub } from './settingsCommonC';

export function GpsTrackerSettings({ tenantId }: { tenantId: string }) {
  const { data: cfg, isLoading } = useIntegration(tenantId, 'protrack365')
  const save = useSaveIntegration()
  const [account, setAccount] = useState('')
  const [secret, setSecret] = useState('')
  const [testing, setTesting] = useState(false)
  const [result, setResult] = useState<any>(null)

  useEffect(() => { if (cfg?.account) setAccount(cfg.account) }, [cfg?.account])

  if (isLoading) return <Loading />

  const persist = (patch: any) =>
    save.mutateAsync({ tenantId, provider: 'protrack365', patch })
      .catch((e: any) => { void tell(`Save failed: ${e?.message ?? e}`) })

  // Proves the credentials AND the plate matching in one call — "connected" on
  // its own is not worth much if no vehicle resolves to a driver.
  const test = async () => {
    setTesting(true); setResult(null)
    try {
      const { data: { session } } = await supabase.auth.getSession()
      const res = await fetch(`${SUPABASE_URL}/functions/v1/gps-tracker`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          apikey: SUPABASE_ANON_KEY,
          Authorization: `Bearer ${session?.access_token ?? ''}`,
        },
        body: JSON.stringify({ action: 'test' }),
      })
      setResult(await res.json())
    } catch (e: any) {
      setResult({ error: e?.message ?? 'Request failed' })
    } finally { setTesting(false) }
  }

  const mono = Platform.OS === 'ios' ? 'Menlo' : 'monospace'

  return (
    <View style={{ width: '100%', maxWidth: 672 }}>
      <PageHead title="GPS Tracker" sub="Show where your vehicles are on the staff dashboard" />

      <SettingCard icon={MapIcon} plan="gps" title="ProTrack365" subtitle="Connect the GPS platform your vehicle trackers already report to"
        action={<Toggle on={cfg?.enabled ?? false} onChange={v => persist({ enabled: v })} />}>
        <RowText title="Enable vehicle tracking">
          Staff see a driver's live position on the job card while that driver is on the way.
          Because the vehicle reports, not the phone, it keeps working with the phone locked.
        </RowText>

        <Sub gap={16}>
          <View>
            <FieldLabel>ProTrack365 account</FieldLabel>
            <Field
              value={account}
              onChangeText={setAccount}
              onBlur={() => { if (account !== (cfg?.account ?? '')) void persist({ account }) }}
              placeholder="The username you use at protrack365.com"
              autoCapitalize="none" autoCorrect={false}
            />
          </View>
          <View>
            <FieldLabel>Password</FieldLabel>
            <Field
              secureTextEntry
              value={secret}
              onChangeText={setSecret}
              onBlur={() => { if (secret) { void persist({ secret }); setSecret('') } }}
              placeholder={cfg?.has_secret ? '•••••••• (saved — type to replace)' : 'Your ProTrack365 password'}
              autoCapitalize="none" autoCorrect={false}
            />
            <Note mt={6}>
              Stored for this tenant only and never shown again. Used solely to read your
              vehicles' positions.
            </Note>
          </View>

          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
            <Button variant="secondary" onPress={test} disabled={testing || !cfg?.account}>
              {testing ? 'Checking…' : 'Check connection'}
            </Button>
            {result?.error && <Text style={{ fontSize: 12, color: '#ef4444', flexShrink: 1 }}>{String(result.error)}</Text>}
            {result?.ok && (
              <Text style={{ fontSize: 12, color: gray[600], flexShrink: 1 }}>
                {result.devices} vehicle{result.devices === 1 ? '' : 's'} found ·{' '}
                <Text style={{ fontWeight: '700' }}>{result.matched}</Text> matched to a driver ·{' '}
                <Text style={{ fontWeight: '700' }}>{result.located ?? 0}</Text> reporting a position
              </Text>
            )}
            {result?.track_error && <Text style={{ fontSize: 12, color: '#ef4444', flexShrink: 1 }}>Position check failed: {result.track_error}</Text>}
          </View>

          {/* The matching is the part that actually breaks: a plate typed one way
              in the portal and another way on the staff record. */}
          {result?.rows?.length > 0 && (
            <View style={{ borderWidth: 1, borderColor: gray[200], borderRadius: 12 }}>
              {result.rows.map((r: any, i: number) => (
                <View key={r.imei || r.plate || i} style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', paddingHorizontal: 12, paddingVertical: 8, borderTopWidth: i ? 1 : 0, borderTopColor: gray[100] }}>
                  <Text style={{ fontFamily: mono, fontSize: 12, color: gray[700] }}>{r.plate || '(unnamed)'}</Text>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, flexWrap: 'wrap', flexShrink: 1 }}>
                    {/* Whether THIS van is actually reporting. */}
                    <Text style={{ fontSize: 11, color: r.has_fix ? '#16a34a' : gray[400] }}>
                      {r.has_fix
                        ? `📍 ${r.fix_at ? new Date(r.fix_at).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : 'located'}${r.speed > 0 ? ` · ${Math.round(r.speed)} km/h` : ''}`
                        : 'no position'}
                    </Text>
                    {r.driver_name
                      ? <Text style={{ fontSize: 12, color: gray[600] }}>{r.driver_name}</Text>
                      : <Text style={{ fontSize: 12, color: '#d97706' }}>No driver with this vehicle number</Text>}
                  </View>
                </View>
              ))}
            </View>
          )}

          <Note mt={0}>
            Vehicles are matched to drivers by number plate — the device name in ProTrack365
            against the Vehicle Number on the driver's staff record (Settings → Team).
            Punctuation and case are ignored.
          </Note>
        </Sub>
      </SettingCard>

      <SettingCard icon={MapIcon} plan="gps" title="Remote engine control" subtitle="Stop or restore a car's engine from the Fleet Map"
        action={<Toggle on={(cfg?.config as any)?.remote_engine === true} onChange={v => persist({ config: { ...(cfg?.config ?? {}), remote_engine: v } })} />}>
        <View>
          <Text style={{ fontSize: 14, fontWeight: '500', color: gray[800] }}>Allow remote engine control</Text>
          <Text style={{ fontSize: 12, color: gray[500], marginTop: 2, lineHeight: 17 }}>
            Adds Stop Engine and Restore Engine to each car in the Fleet Map, for admins of this
            account. Stop Engine only works while the car shows <Text style={{ fontWeight: '700' }}>Engine Idle</Text> (engine
            on, no movement for 10+ minutes), needs the plate number typed to confirm, and every
            command is recorded in the car's Activity log.
          </Text>
          <Text style={{ fontSize: 12, color: '#b45309', marginTop: 8, lineHeight: 17 }}>
            Needs the tracker's relay wired to the car's fuel pump or starter — otherwise the
            tracker accepts the command but the engine is not affected.
          </Text>
        </View>
      </SettingCard>
    </View>
  )
}
