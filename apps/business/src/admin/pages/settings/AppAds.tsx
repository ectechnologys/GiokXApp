// Settings → App Ads, as the web's AppAdsSettings: photo cards on the Home
// screen of the customer app, up to 10, in order, each with a details page.
import { Image } from 'expo-image';
import { Check, ChevronDown, ChevronUp, Plus, Trash2 } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, Text, useWindowDimensions, View } from 'react-native';
import { ask, tell } from '../../dialogs';
import { DateField, Input, Select } from '../../form';
import { gray } from '../../ui';
import { useServices, useSettings, useUpdateSettings } from '../../web/data';
import type { TenantSettings } from '../../web/types';
import { Button, Checkbox, Loading, SiteImageUpload, Textarea, Toggle } from './common';

type AppAdAction = 'book' | 'reload' | 'membership' | 'link' | 'none'
interface AppAd {
  id: string
  enabled: boolean
  image_url: string
  title: string
  line: string
  ribbon: string
  show_ad_tag: boolean
  action: AppAdAction
  service_id?: string | null
  url?: string | null
  /** No longer set from admin: the details page uses image_url. Kept so
   *  older saved ads still parse; cleaning sets it to null. */
  detail_image_url?: string | null
  description?: string
  /** The button's words; empty = the action's default (cta below). */
  button_text?: string
  /** YYYY-MM-DD, last day shown (inclusive). */
  ends_on?: string | null
}

const APP_AD_ACTIONS: Array<{ v: AppAdAction; label: string; cta: string }> = [
  { v: 'book',       label: 'Book a service', cta: 'Book now' },
  { v: 'reload',     label: 'Reload credits', cta: 'Reload' },
  { v: 'membership', label: 'Membership',     cta: 'See membership' },
  { v: 'link',       label: 'Open a link',    cta: 'Learn more' },
  { v: 'none',       label: 'No button',      cta: '' },
]

/** Most ads Home shows (two per row); the app caps at the same number. */
const MAX_APP_ADS = 10

function blankAppAd(id: string): AppAd {
  return { id, enabled: false, image_url: '', title: '', line: '', ribbon: '', show_ad_tag: true, action: 'book', service_id: null, url: null, detail_image_url: null, description: '', button_text: '', ends_on: null }
}

const newAppAdId = () => `ad-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`

function readAppAds(raw: unknown): AppAd[] {
  const ads = (raw as { ads?: unknown } | null | undefined)?.ads
  const list = Array.isArray(ads) ? ads as Partial<AppAd>[] : []
  const seen = new Set<string>()
  return list
    .filter(a => a && typeof a === 'object')
    // The old two-slot form stored an untouched slot 2 as a blank, hidden ad.
    .filter(a => a.enabled || a.image_url || (a.title ?? '').trim())
    .slice(0, MAX_APP_ADS)
    .map((a, i) => {
      let id = typeof a.id === 'string' && a.id ? a.id : `ad-${i + 1}`
      if (seen.has(id)) id = newAppAdId()
      seen.add(id)
      return {
        ...blankAppAd(id),
        enabled: !!a.enabled,
        image_url: a.image_url ?? '',
        title: a.title ?? '',
        line: a.line ?? '',
        ribbon: a.ribbon ?? '',
        show_ad_tag: a.show_ad_tag ?? true,
        action: APP_AD_ACTIONS.some(x => x.v === a.action) ? a.action as AppAdAction : 'book',
        service_id: a.service_id ?? null,
        url: a.url ?? null,
        detail_image_url: a.detail_image_url ?? null,
        description: a.description ?? '',
        button_text: a.button_text ?? '',
        ends_on: a.ends_on ?? null,
      }
    })
}

/** What gets stored: trimmed, with fields that don't apply to the action nulled. */
function cleanAppAd(a: AppAd): AppAd {
  return {
    id: a.id,
    enabled: a.enabled,
    image_url: a.image_url.trim(),
    title: a.title.trim(),
    line: a.line.trim(),
    ribbon: a.ribbon.trim(),
    show_ad_tag: a.show_ad_tag,
    action: a.action,
    service_id: a.action === 'book' ? (a.service_id || null) : null,
    url: a.action === 'link' ? (a.url?.trim() || null) : null,
    // One photo for both the card and the details page.
    detail_image_url: null,
    description: (a.description ?? '').trim(),
    button_text: a.action === 'none' ? '' : (a.button_text ?? '').trim(),
    ends_on: a.ends_on || null,
  }
}

export function AppAdsSettings({ tenantId }: { tenantId: string }) {
  const { data: s, isLoading } = useSettings(tenantId)
  if (isLoading) return <Loading />
  // Keyed on the stored value so a save from another tab re-seeds the form.
  const raw = (s as unknown as Record<string, unknown> | undefined)?.app_ads
  return <AppAdsForm key={JSON.stringify(raw ?? null)} tenantId={tenantId} initial={readAppAds(raw)} />
}

function AppAdsForm({ tenantId, initial }: { tenantId: string; initial: AppAd[] }) {
  const update = useUpdateSettings()
  const { data: services = [] } = useServices(tenantId)
  const activeServices = services.filter(sv => (sv as any).is_active !== false)
  const [ads, setAds] = useState<AppAd[]>(initial)
  // The ad whose fields are open; the rest show as one-line rows.
  const [open, setOpen] = useState<string | null>(initial.length === 1 ? initial[0].id : null)
  const [saved, setSaved] = useState(false)
  const dirty = JSON.stringify(ads) !== JSON.stringify(initial)
  const { width } = useWindowDimensions()
  const wide = width >= 700 // web md: form + 280px preview side by side
  const twoCol = width >= 600 // web sm:grid-cols-2

  const edit = (next: AppAd[]) => { setSaved(false); setAds(next) }
  const patch = (id: string, p: Partial<AppAd>) => edit(ads.map(a => a.id === id ? { ...a, ...p } : a))
  const move = (i: number, by: -1 | 1) => {
    const j = i + by
    if (j < 0 || j >= ads.length) return
    const next = [...ads]
    ;[next[i], next[j]] = [next[j], next[i]]
    edit(next)
  }
  const add = () => {
    if (ads.length >= MAX_APP_ADS) return
    const ad = { ...blankAppAd(newAppAdId()), enabled: true }
    edit([...ads, ad])
    setOpen(ad.id)
  }
  const remove = async (ad: AppAd) => {
    if (!(await ask(`Delete ${ad.title.trim() ? `"${ad.title.trim()}"` : 'this ad'}? It leaves the app once you save.`))) return
    edit(ads.filter(a => a.id !== ad.id))
    if (open === ad.id) setOpen(null)
  }

  const problems = ads.flatMap((a, i) => {
    if (!a.enabled) return []
    const name = a.title.trim() || `Ad ${i + 1}`
    const out: string[] = []
    if (!a.image_url) out.push(`${name}: add a photo`)
    if (!a.title.trim()) out.push(`${name}: add a title`)
    if (a.action === 'link' && !/^https?:\/\/\S+$/i.test(a.url?.trim() ?? '')) out.push(`${name}: enter a full link starting with https://`)
    return out
  })

  const handleSave = async () => {
    if (problems.length) { void tell(problems.join('\n')); return }
    try {
      await update.mutateAsync({ tenantId, updates: { app_ads: { ads: ads.map(cleanAppAd) } } as Partial<TenantSettings> })
      setSaved(true)
    } catch (e) {
      void tell(e instanceof Error ? e.message : 'Failed to save')
    }
  }

  const pair = (a: React.ReactNode, b: React.ReactNode) => (
    <View style={{ flexDirection: twoCol ? 'row' : 'column', gap: 12 }}>
      <View style={{ flex: twoCol ? 1 : undefined }}>{a}</View>
      <View style={{ flex: twoCol ? 1 : undefined }}>{b}</View>
    </View>
  )

  return (
    <View style={{ width: '100%', maxWidth: 896 }}>
      <View style={{ marginBottom: 24 }}>
        <Text style={{ fontSize: 20, fontWeight: '700', color: gray[900] }}>App Ads</Text>
        <Text style={{ fontSize: 14, color: gray[500], marginTop: 2 }}>Photo cards on the Home screen of your customer app, two per row in this order. Up to {MAX_APP_ADS}.</Text>
      </View>

      <View style={{ gap: 12, marginBottom: 16 }}>
        {ads.length === 0 && (
          <View style={{ borderRadius: 12, borderWidth: 1, borderStyle: 'dashed', borderColor: gray[300], padding: 24 }}>
            <Text style={{ textAlign: 'center', fontSize: 14, color: gray[500] }}>No ads yet. Add one to show it on Home.</Text>
          </View>
        )}
        {ads.map((a, i) => {
          const isOpen = open === a.id
          return (
            <View key={a.id} style={{ borderRadius: 12, backgroundColor: '#fff', borderWidth: 1, borderColor: gray[200] }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, padding: 12 }}>
                <Pressable onPress={() => setOpen(isOpen ? null : a.id)} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1, minWidth: 0 }}>
                  <View style={{ width: 56, height: 36, borderRadius: 6, backgroundColor: gray[100], overflow: 'hidden' }}>
                    {!!a.image_url && <Image source={{ uri: a.image_url }} style={{ width: '100%', height: '100%' }} contentFit="cover" />}
                  </View>
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text style={{ fontSize: 14, fontWeight: '600', color: gray[900] }} numberOfLines={1}>{a.title.trim() || 'Untitled ad'}</Text>
                    <Text style={{ fontSize: 12, color: gray[500] }} numberOfLines={1}>
                      {a.enabled ? 'Showing' : 'Hidden'}
                      {a.ends_on ? ` · until ${a.ends_on.split('-').reverse().join('/')}` : ''}
                    </Text>
                  </View>
                  <ChevronDown size={16} color={gray[400]} style={{ transform: [{ rotate: isOpen ? '180deg' : '0deg' }] }} />
                </Pressable>
                <Toggle on={a.enabled} onChange={v => patch(a.id, { enabled: v })} />
                <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                  <Pressable accessibilityLabel="Move up" disabled={i === 0} onPress={() => move(i, -1)} hitSlop={4} style={{ padding: 5, opacity: i === 0 ? 0.3 : 1 }}>
                    <ChevronUp size={16} color={gray[500]} />
                  </Pressable>
                  <Pressable accessibilityLabel="Move down" disabled={i === ads.length - 1} onPress={() => move(i, 1)} hitSlop={4} style={{ padding: 5, opacity: i === ads.length - 1 ? 0.3 : 1 }}>
                    <ChevronDown size={16} color={gray[500]} />
                  </Pressable>
                  <Pressable accessibilityLabel="Delete" onPress={() => void remove(a)} hitSlop={4} style={{ padding: 5 }}>
                    <Trash2 size={16} color="#ef4444" />
                  </Pressable>
                </View>
              </View>
              {isOpen && (
                <View style={{ borderTopWidth: 1, borderTopColor: gray[100], padding: 16, flexDirection: wide ? 'row' : 'column', gap: 24 }}>
                  <View style={{ flex: wide ? 1 : undefined, gap: 16 }}>
                    <SiteImageUpload tenantId={tenantId} kind={`app-${a.id}`} label="Photo (wide, about 16:10)"
                      value={a.image_url || undefined} onChange={url => patch(a.id, { image_url: url ?? '' })} />
                    {pair(
                      <Input label="Title" value={a.title} maxLength={40} placeholder="Deep cleaning"
                        onChangeText={t => patch(a.id, { title: t })} />,
                      <Input label="Line" value={a.line} maxLength={50} placeholder="From RM 240"
                        onChangeText={t => patch(a.id, { line: t })} />,
                    )}
                    {pair(
                      <Input label="Ribbon (optional)" value={a.ribbon} maxLength={24} placeholder="20% off"
                        onChangeText={t => patch(a.id, { ribbon: t })} />,
                      <DateField label="Last day shown (optional)" value={a.ends_on ?? ''} placeholder="No end date"
                        onChange={v => patch(a.id, { ends_on: v || null })} />,
                    )}
                    <Pressable onPress={() => patch(a.id, { show_ad_tag: !a.show_ad_tag })} style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                      <Checkbox checked={a.show_ad_tag} onChange={v => patch(a.id, { show_ad_tag: v })} size={16} />
                      <Text style={{ fontSize: 14, color: gray[700] }}>Show "Ad" tag</Text>
                    </Pressable>
                    <View style={{ paddingTop: 8, borderTopWidth: 1, borderTopColor: gray[100] }}>
                      <Text style={{ fontSize: 14, fontWeight: '600', color: gray[800] }}>Details page</Text>
                      <Text style={{ fontSize: 12, color: gray[500], marginTop: 2 }}>Tapping the card opens this page: the same photo on top, the description under it, and a button.</Text>
                    </View>
                    <Textarea label="Description" rows={4} maxLength={600} value={a.description ?? ''}
                      placeholder="What's included, prices, how long the offer runs…"
                      onChangeText={t => patch(a.id, { description: t })} />
                    {pair(
                      <Select label="Button" title="BUTTON" value={a.action} onChange={v => patch(a.id, { action: v as AppAdAction })}
                        options={APP_AD_ACTIONS.map(x => ({ value: x.v, label: x.label }))} />,
                      a.action === 'book' ? (
                        <Select label="Service" title="SERVICE" value={a.service_id ?? ''} onChange={v => patch(a.id, { service_id: v || null })}
                          options={[
                            { value: '', label: 'Just open booking' },
                            ...activeServices.map(sv => ({ value: sv.id, label: sv.name })),
                            ...(a.service_id && !activeServices.some(sv => sv.id === a.service_id)
                              ? [{ value: a.service_id, label: '(service no longer active)' }] : []),
                          ]} />
                      ) : a.action === 'link' ? (
                        <Input label="Link" value={a.url ?? ''} placeholder="https://…" keyboardType="url" autoCapitalize="none" autoCorrect={false}
                          onChangeText={t => patch(a.id, { url: t })} />
                      ) : null,
                    )}
                    {a.action !== 'none' && (
                      <Input label="Button text (optional)" value={a.button_text ?? ''} maxLength={24}
                        placeholder={APP_AD_ACTIONS.find(x => x.v === a.action)?.cta}
                        onChangeText={t => patch(a.id, { button_text: t })} />
                    )}
                  </View>
                  <View style={{ width: wide ? 280 : '100%', maxWidth: wide ? 280 : 340 }}>
                    <Text style={{ fontSize: 11, fontWeight: '600', color: gray[600], marginBottom: 4 }}>Preview</Text>
                    <AppAdPreview ad={a} />
                  </View>
                </View>
              )}
            </View>
          )
        })}
        {ads.length < MAX_APP_ADS
          ? <Button variant="secondary" icon={Plus} onPress={add} style={{ alignSelf: 'flex-start' }}>Add ad</Button>
          : <Text style={{ fontSize: 12, color: gray[500] }}>That's the most ({MAX_APP_ADS}). Delete one to add another.</Text>}
      </View>

      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <Button variant="primary" onPress={handleSave} loading={update.isPending} disabled={!dirty && !update.isPending}>Save</Button>
        {saved && !dirty && (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
            <Check size={14} color="#16a34a" /><Text style={{ fontSize: 12, color: '#16a34a' }}>Saved</Text>
          </View>
        )}
        {dirty && <Text style={{ fontSize: 12, color: gray[400] }}>Unsaved changes</Text>}
      </View>
    </View>
  )
}

/** Approximation of the mobile app's Home ad card. */
function AppAdPreview({ ad }: { ad: AppAd }) {
  const cta = 'View'
  return (
    <View style={{ borderRadius: 16, overflow: 'hidden', backgroundColor: '#fff', borderWidth: 1, borderColor: gray[200], opacity: ad.enabled ? 1 : 0.5 }}>
      <View style={{ aspectRatio: 16 / 10, backgroundColor: gray[100] }}>
        {ad.image_url
          ? <Image source={{ uri: ad.image_url }} style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }} contentFit="cover" />
          : <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}><Text style={{ fontSize: 12, color: gray[400] }}>No photo</Text></View>}
        {ad.show_ad_tag && (
          <View style={{ position: 'absolute', top: 8, left: 8, borderRadius: 999, backgroundColor: 'rgba(0,0,0,0.7)', paddingHorizontal: 8, paddingVertical: 2 }}>
            <Text style={{ color: '#fff', fontSize: 10, fontWeight: '600' }}>Ad</Text>
          </View>
        )}
        {!!ad.ribbon.trim() && (
          <View style={{ position: 'absolute', bottom: 0, left: 0, backgroundColor: '#29292f', paddingHorizontal: 10, paddingVertical: 4, borderTopRightRadius: 8 }}>
            <Text style={{ color: '#f1d892', fontSize: 11, fontWeight: '700' }}>{ad.ribbon}</Text>
          </View>
        )}
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, paddingHorizontal: 12, paddingVertical: 10 }}>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={{ fontSize: 14, fontWeight: '700', color: gray[900] }} numberOfLines={1}>{ad.title || 'Title'}</Text>
          <Text style={{ fontSize: 12, color: gray[500] }} numberOfLines={1}>{ad.line || 'Line'}</Text>
        </View>
        {!!cta && <Text style={{ fontSize: 12, fontWeight: '600', color: '#8f6a2a' }}>{cta} ›</Text>}
      </View>
    </View>
  )
}
