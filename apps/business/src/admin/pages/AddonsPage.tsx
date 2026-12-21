// The web admin's Add-ons page (pages/AddonsPage.tsx): the add-on cards with
// their visible switch, Qty mark, names, price and services; and the Add /
// Edit Add-on dialog (EN | 中文, Malay name, price, member special, quantity
// and Assign to Services). Same queries, saves and texts as the web.
import { Check, Hash, Pencil, Puzzle, Trash2 } from 'lucide-react-native';
import { memo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAdmin } from '../AdminData';
import { ask } from '../dialogs';
import { f, Input } from '../form';
import { useProgressive } from '../progressive'
import { useMenu } from '../Shell';
import { gray } from '../ui';
import { useAddons, useServices, useSettings } from '../web/data';
import { useDeleteAddon, useSaveAddonWithAssignments, useUpdateAddon } from '../web/servicesExtra';
import type { Addon, Service } from '../web/types';
import { useGridCols } from './ServicesPage';
import { Badge, Button, DESC_2_ROWS, EmptyState, FieldLangToggle, type FieldLang, Modal, PageHeader, Spinner, Toggle, useNumText } from './servicesUi';

export function AddonsPage() {
  const { tenantId } = useAdmin()
  const menu = useMenu()
  const insets = useSafeAreaInsets()
  const cols = useGridCols()
  const { data: addons = [], isLoading } = useAddons(tenantId)
  const { data: services = [] } = useServices(tenantId)
  const { data: settings } = useSettings(tenantId)
  const zhOn = settings?.customer_chinese_enabled !== false
  const cur = settings?.currency ?? 'RM'
  const deleteAddon = useDeleteAddon()
  const updateAddon = useUpdateAddon()
  const [editing, setEditing] = useState<Addon | null>(null)
  const [creating, setCreating] = useState(false)
  // The first screenful of cards when the page opens, the rest over the next frames.
  const shown = useProgressive(addons.length, 4 * cols)

  const getServiceNames = (addon: Addon) => {
    const ids = (addon.addon_service_assignments ?? []).map(a => a.service_id)
    return services.filter(s => ids.includes(s.id)).map(s => s.name)
  }

  return (
    <ScrollView style={{ flex: 1 }} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled"
      contentContainerStyle={{ padding: 24, paddingTop: 24 + (menu.isMobile ? insets.top : 0), paddingBottom: 24 + insets.bottom }}>
      <PageHeader
        title="Add-ons"
        subtitle="Extra items customers can add to their booking"
        actions={
          <Button variant="primary" onPress={() => setCreating(true)}>＋ Add Addon</Button>
        }
      />

      {isLoading ? (
        <View style={{ alignItems: 'center', paddingVertical: 80 }}><Spinner size={32} /></View>
      ) : addons.length === 0 ? (
        <EmptyState icon={Puzzle} title="No add-ons yet" subtitle="Create your first add-on to offer extras to customers"
          action={<Button variant="primary" onPress={() => setCreating(true)}>Add Addon</Button>} />
      ) : (
        <View style={a.grid}>
          {addons.slice(0, shown).map(ad => (
            <AddonCard key={ad.id} ad={ad} names={getServiceNames(ad)} cols={cols} cur={cur} zhOn={zhOn}
              onEdit={setEditing} onToggle={updateAddon.mutate} onDelete={deleteAddon.mutate} />
          ))}
        </View>
      )}

      {(creating || editing) && (
        <AddonModal
          tenantId={tenantId}
          addon={editing ?? undefined}
          services={services}
          onClose={() => { setCreating(false); setEditing(null) }}
        />
      )}
    </ScrollView>
  )
}

/** One add-on card (memoised: a page update or the next batch of cards
 *  being drawn leaves the others alone). */
const AddonCard = memo(function AddonCard({ ad, names, cols, cur, zhOn, onEdit, onToggle, onDelete }: {
  ad: Addon; names: string[]; cols: number; cur: string; zhOn: boolean
  onEdit: (ad: Addon) => void
  onToggle: ReturnType<typeof useUpdateAddon>['mutate']
  onDelete: ReturnType<typeof useDeleteAddon>['mutate']
}) {
  return (
    <View style={[a.cell, { width: cols === 1 ? '100%' : `${100 / cols}%` }]}>
    <View style={a.card}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 4, gap: 8 }}>
        <Text style={{ flex: 1, fontSize: 14, fontWeight: '600', color: gray[900] }}>{ad.name}</Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          {ad.allow_quantity && (
            <View style={a.qty} accessibilityLabel="Quantity selectable">
              <Hash size={12} color="#3b82f6" strokeWidth={2.5} />
              <Text style={{ fontSize: 12, color: '#3b82f6' }}>Qty</Text>
            </View>
          )}
          <Toggle
            size="sm"
            on={ad.is_visible}
            onChange={v => onToggle({ id: ad.id, updates: { is_visible: v } })}
          />
        </View>
      </View>
      {!!(ad.name_ms || (zhOn && ad.name_zh)) && (
        <Text style={{ fontSize: 12, color: gray[400], marginBottom: 4 }}>
          {[ad.name_ms, zhOn ? ad.name_zh : null].filter(Boolean).join(' · ')}
        </Text>
      )}
      {!!ad.description && (
        <Text style={{ fontSize: 12, color: gray[500], marginBottom: 8, lineHeight: 19 }}>{ad.description}</Text>
      )}
      {zhOn && !!ad.description_zh && (
        <Text style={{ fontSize: 12, color: gray[400], marginBottom: 8, lineHeight: 19 }}>{ad.description_zh}</Text>
      )}
      <Text style={{ fontSize: 14, fontWeight: '600', color: gray[800], marginBottom: 12 }}>{cur}{Number(ad.price).toFixed(2)}</Text>
      {names.length > 0 && (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 4, marginBottom: 12 }}>
          {names.map(n => (
            <Text key={n} style={a.svcChip}>{n}</Text>
          ))}
        </View>
      )}
      <View style={a.foot}>
        <Pressable onPress={() => onEdit(ad)} hitSlop={6} style={{ padding: 4 }} accessibilityLabel="Edit">
          <Pencil size={16} color={gray[400]} strokeWidth={2} />
        </Pressable>
        <Pressable onPress={async () => { if (await ask('Delete this add-on?')) onDelete(ad.id) }} hitSlop={6} style={{ padding: 4 }} accessibilityLabel="Delete">
          <Trash2 size={16} color="#f87171" strokeWidth={2} />
        </Pressable>
      </View>
    </View>
    </View>
  )
}, (a, b) => a.ad === b.ad && a.cols === b.cols && a.cur === b.cur && a.zhOn === b.zhOn
  && a.onEdit === b.onEdit && a.onToggle === b.onToggle && a.onDelete === b.onDelete
  && a.names.length === b.names.length && a.names.every((n, i) => n === b.names[i]))

function AddonModal({
  tenantId, addon, services, onClose,
}: {
  tenantId: string
  addon?: Addon
  services: Service[]
  onClose: () => void
}) {
  const save = useSaveAddonWithAssignments()
  const isEdit = !!addon
  // The Member-special option only makes sense while Membership Features are on.
  const { data: settings } = useSettings(tenantId)
  const membershipOn = settings?.enable_membership ?? false

  const [form, setForm] = useState({
    name: addon?.name ?? '',
    name_ms: addon?.name_ms ?? '',
    name_zh: addon?.name_zh ?? '',
    description: addon?.description ?? '',
    description_zh: addon?.description_zh ?? '',
    price: addon?.price ?? 0,
    is_member_special: addon?.is_member_special ?? false,
    member_price: addon?.member_price ?? 0,
    is_visible: addon?.is_visible ?? true,
    allow_quantity: addon?.allow_quantity ?? false,
  })

  const [selectedServiceIds, setSelectedServiceIds] = useState<string[]>(
    (addon?.addon_service_assignments ?? []).map(a => a.service_id)
  )

  // EN | 中文: Name + Description flip to the Chinese text customers see in 中文.
  const [fieldLang, setFieldLang] = useState<FieldLang>('en')
  // Settings → General → Chinese Language Switch off: no 中文 side here either.
  const zhOn = settings?.customer_chinese_enabled !== false
  const zh = zhOn && fieldLang === 'zh'
  const [error, setError] = useState<string | null>(null)

  const set = (k: string, v: unknown) => setForm(f => ({ ...f, [k]: v }))
  const price = useNumText(Number(form.price), n => set('price', n))
  const memberPrice = useNumText(Number(form.member_price), n => set('member_price', n))

  const allSelected = services.length > 0 && selectedServiceIds.length === services.length
  const toggleAll = () =>
    setSelectedServiceIds(allSelected ? [] : services.map(s => s.id))

  const toggleService = (id: string) =>
    setSelectedServiceIds(prev =>
      prev.includes(id) ? prev.filter(s => s !== id) : [...prev, id]
    )

  const handleSave = async () => {
    setError(null)
    if (!form.name.trim()) { setFieldLang('en'); setError('Name (English) is required.'); return }
    try {
      // description_zh is new: leave it out of the save until the column exists
      // (loaded rows then carry the key) unless something was typed into it.
      const { description_zh, ...rest } = form
      const sendZh = (!!addon && 'description_zh' in addon) || description_zh.trim() !== ''
      await save.mutateAsync({
        addon: sendZh ? form : rest,
        serviceIds: selectedServiceIds,
        tenantId,
        existingAddonId: isEdit ? addon!.id : undefined,
      })
      onClose()
    } catch (e) {
      setError((e as { message?: string })?.message ?? JSON.stringify(e))
    }
  }

  return (
    <Modal
      title={isEdit ? 'Edit Add-on' : 'Add Add-on'}
      icon={Puzzle}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" size="sm" onPress={onClose}>Cancel</Button>
          <Button variant="primary" size="sm" loading={save.isPending} onPress={handleSave}>
            {isEdit ? 'Save Changes' : 'Create Add-on'}
          </Button>
        </>
      }
    >
      <View style={{ gap: 16 }}>
        {error && (
          <Text style={a.errBox}>{error}</Text>
        )}

        {zhOn && <FieldLangToggle lang={fieldLang} onChange={setFieldLang} filled={!!(form.name_zh.trim() || form.description_zh.trim())} />}

        <Input
          label={zh ? 'Name (中文)' : 'Name (English)'}
          value={zh ? form.name_zh : form.name}
          onChangeText={v => set(zh ? 'name_zh' : 'name', v)}
          placeholder={zh ? (form.name || '例如：强力清洁剂') : 'e.g. Chemical'}
        />
        {!zh && (
          <Input
            label="Name (Malay)"
            value={form.name_ms}
            onChangeText={v => set('name_ms', v)}
            placeholder="e.g. Tripod Kamera"
          />
        )}

        <Input
          label={zh ? 'Description (中文)' : 'Description'}
          multiline
          value={zh ? form.description_zh : form.description}
          onChangeText={v => set(zh ? 'description_zh' : 'description', v)}
          style={DESC_2_ROWS}
          placeholder={zh ? (form.description || '例如：除漆剂 / 去污剂……') : 'Paint remover / Stain remover...'}
        />

        <Input
          label="Price (RM)"
          keyboardType="decimal-pad"
          value={price.value}
          onChangeText={price.onChangeText}
          onBlur={price.onBlur}
        />

        {/* Member special — only relevant while Membership Features are on. When
            enabled, members with a valid membership pay member_price (0 = free);
            everyone else pays the standard price above. */}
        {membershipOn && (
          <View style={[a.box, { gap: 12 }]}>
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
              <View style={{ flex: 1 }}>
                <Text style={a.boxTitle}>Member special</Text>
                <Text style={a.boxSub}>Members pay a special price for this add-on (0 = free)</Text>
              </View>
              <Toggle on={form.is_member_special} onChange={v => set('is_member_special', v)} />
            </View>
            {form.is_member_special && (
              <Input
                label="Member price (RM)"
                keyboardType="decimal-pad"
                value={memberPrice.value}
                onChangeText={memberPrice.onChangeText}
                onBlur={memberPrice.onBlur}
              />
            )}
          </View>
        )}

        <View style={[a.box, { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }]}>
          <View style={{ flex: 1 }}>
            <Text style={a.boxTitle}>Allow quantity selection</Text>
            <Text style={a.boxSub}>Customers can pick how many units when booking</Text>
          </View>
          <Toggle on={form.allow_quantity} onChange={v => set('allow_quantity', v)} />
        </View>

        <View>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
            <Text style={[f.label, { marginBottom: 0 }]}>Assign to Services</Text>
            {services.length > 0 && (
              <Pressable onPress={toggleAll} hitSlop={8}>
                <Text style={{ fontSize: 12, color: '#2563eb', fontWeight: '500' }}>{allSelected ? 'Deselect All' : 'Select All'}</Text>
              </Pressable>
            )}
          </View>
          <ScrollView style={a.svcList} nestedScrollEnabled>
            {services.length === 0 ? (
              <Text style={{ fontSize: 12, color: gray[400], padding: 12 }}>No services available.</Text>
            ) : (
              services.map((s, i) => {
                const selected = selectedServiceIds.includes(s.id)
                return (
                  <Pressable
                    key={s.id}
                    onPress={() => toggleService(s.id)}
                    style={({ pressed }) => [a.svcRow, i !== 0 && { borderTopWidth: 1, borderTopColor: gray[100] },
                      selected ? { backgroundColor: '#eff6ff' } : pressed ? { backgroundColor: gray[50] } : null]}
                  >
                    <View style={[a.dot, selected ? { backgroundColor: '#3b82f6', borderColor: '#3b82f6' } : { borderColor: gray[300] }]}>
                      {selected && <Check size={12} color="#fff" strokeWidth={3} />}
                    </View>
                    <Text style={{ flex: 1, fontSize: 14, color: gray[800] }}>{s.name}</Text>
                    {!s.visible && (
                      <Badge variant="gray">Inactive</Badge>
                    )}
                  </Pressable>
                )
              })
            )}
          </ScrollView>
        </View>
      </View>
    </Modal>
  )
}

const a = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', margin: -8 },
  cell: { padding: 8 },
  card: { backgroundColor: '#fff', borderWidth: 1, borderColor: gray[100], borderRadius: 12, padding: 20 },
  qty: { flexDirection: 'row', alignItems: 'center', gap: 2, backgroundColor: '#eff6ff', borderRadius: 4, paddingHorizontal: 6, paddingVertical: 2 },
  svcChip: { fontSize: 12, backgroundColor: gray[100], color: gray[600], borderRadius: 4, paddingHorizontal: 8, paddingVertical: 2, overflow: 'hidden' },
  foot: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingTop: 4, borderTopWidth: 1, borderTopColor: gray[50] },
  errBox: { backgroundColor: '#fef2f2', borderWidth: 1, borderColor: '#fecaca', color: '#b91c1c', fontSize: 12, borderRadius: 6, paddingHorizontal: 12, paddingVertical: 8, overflow: 'hidden' },
  box: { borderRadius: 12, borderWidth: 1, borderColor: gray[200], paddingHorizontal: 16, paddingVertical: 12 },
  boxTitle: { fontSize: 14, fontWeight: '500', color: gray[700] },
  boxSub: { fontSize: 12, color: gray[500], marginTop: 2 },
  svcList: { maxHeight: 208, borderWidth: 1, borderColor: gray[200], borderRadius: 12 },
  svcRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 12, paddingVertical: 10 },
  dot: { width: 20, height: 20, borderRadius: 10, borderWidth: 2, alignItems: 'center', justifyContent: 'center', flexShrink: 0 },
});
