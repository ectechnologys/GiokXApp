// The web admin's Services page (pages/ServicesPage.tsx): the service cards
// with their visible switch, time rows and prices; the Add / Edit Service
// dialog (EN | 中文 name and description, buffer, PAX, calendar colour and the
// Available At rows); and the Peak pricing tab with its rules and dialog.
// Same queries, saves and texts as the web.
import { CalendarClock, Check, ChevronDown, Pencil, Plus, Settings, Star, Timer, Trash2 } from 'lucide-react-native';
import { memo, useState } from 'react';
import { LayoutChangeEvent, Modal as RNModal, Pressable, ScrollView, StyleSheet, Text, TextInput, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAdmin } from '../AdminData';
import { ask } from '../dialogs';
import { DateField, f, Input, Label, Select } from '../form';
import { useProgressive } from '../progressive'
import { useMenu } from '../Shell';
import { blue, gray } from '../ui';
import { usePeakPricingRules, useServices, useSettings } from '../web/data';
import {
  useAddPeakRule, useDeletePeakRule, useDeleteService, useSaveServiceWithSlots, useUpdatePeakRule, useUpdateService,
  type PeakRuleInput, type PeakRuleRow as PeakRule,
} from '../web/servicesExtra';
import type { Service, ServiceTimeSlot } from '../web/types';
import { Button, DESC_2_ROWS, EmptyState, FieldLangToggle, type FieldLang, Modal, NumInput, PageHeader, PlanGate, Spinner, Toggle, useNumText, usePlan } from './servicesUi';

const COLORS = [
  '#3b82f6', '#22c55e', '#f97316', '#ef4444', '#a855f7',
  '#ec4899', '#14b8a6', '#84cc16', '#ea580c', '#6366f1',
]

const BUFFER_OPTIONS = [
  { label: 'No buffer', value: 0 },
  { label: '15 min', value: 15 },
  { label: '30 min', value: 30 },
  { label: '45 min', value: 45 },
  { label: '1 hour', value: 60 },
  { label: '1.5 hours', value: 90 },
  { label: '2 hours', value: 120 },
]

const DURATION_OPTIONS = [
  { label: '30 min', value: 30 },
  { label: '1 hr', value: 60 },
  { label: '1.5 hrs', value: 90 },
  { label: '2 hrs', value: 120 },
  { label: '2.5 hrs', value: 150 },
  { label: '3 hrs', value: 180 },
  { label: '3.5 hrs', value: 210 },
  { label: '4 hrs', value: 240 },
  { label: '4.5 hrs', value: 270 },
  { label: '5 hrs', value: 300 },
  { label: '5.5 hrs', value: 330 },
  { label: '6 hrs', value: 360 },
  { label: '6.5 hrs', value: 390 },
  { label: '7 hrs', value: 420 },
  { label: '7.5 hrs', value: 450 },
  { label: '8 hrs', value: 480 },
  { label: '8.5 hrs', value: 510 },
  { label: '9 hrs', value: 540 },
]

// The number only. The column header already says "Max", and the word
// "booking" after every number was the ~50px that kept six columns from
// fitting in the service modal — the row then had to scroll or clip.
const MAX_BOOKING_OPTIONS = [1, 2, 3, 4, 5, 6, 8, 10].map(n => ({
  label: String(n),
  value: n,
}))

function buildTimeOptions() {
  const opts: { label: string; value: string }[] = []
  for (let h = 6; h <= 22; h++) {
    for (const m of [0, 30]) {
      const hour = h % 12 === 0 ? 12 : h % 12
      const ampm = h < 12 ? 'AM' : 'PM'
      const label = `${hour}:${m.toString().padStart(2, '0')} ${ampm}`
      const value = `${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')}`
      opts.push({ label, value })
    }
  }
  return opts
}

const TIME_OPTIONS = buildTimeOptions()

function fmt24to12(t: string) {
  const opt = TIME_OPTIONS.find(o => o.value === t)
  return opt?.label ?? t
}

function fmtDuration(mins: number) {
  const opt = DURATION_OPTIONS.find(o => o.value === mins)
  if (opt) return opt.label
  return mins >= 60 ? `${mins / 60} hr` : `${mins} min`
}

/** The web's grid-cols-1 md:grid-cols-2 xl:grid-cols-3, by screen width. */
export function useGridCols() {
  const { width } = useWindowDimensions()
  return width >= 1280 ? 3 : width >= 768 ? 2 : 1
}

export function ServicesPage() {
  const { tenantId } = useAdmin()
  const menu = useMenu()
  const insets = useSafeAreaInsets()
  const cols = useGridCols()
  const { data: services = [], isLoading } = useServices(tenantId)
  const deleteService = useDeleteService()
  const updateService = useUpdateService()
  const { data: settings } = useSettings(tenantId)
  const cur = settings?.currency ?? 'RM'
  const [editing, setEditing] = useState<Service | null>(null)
  const [creating, setCreating] = useState(false)
  const [tab, setTab] = useState<'services' | 'peak'>('services')
  const peakAllowed = usePlan(tenantId).allows('peak_pricing')
  const [peakModalOpen, setPeakModalOpen] = useState(false)
  // The first screenful of cards when the page opens, the rest over the next frames.
  const shown = useProgressive(services.length, 4 * cols)

  return (
    <ScrollView style={{ flex: 1 }} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled"
      contentContainerStyle={{ padding: 24, paddingTop: 24 + (menu.isMobile ? insets.top : 0), paddingBottom: 24 + insets.bottom }}>
      <PageHeader
        title="Services"
        subtitle={tab === 'services' ? 'Manage your cleaning service offerings' : 'Charge more on holidays and special days'}
        actions={
          tab === 'services'
            ? <Button variant="primary" onPress={() => setCreating(true)}>＋ Add Service</Button>
            : peakAllowed ? <Button variant="primary" onPress={() => setPeakModalOpen(true)}>＋ Add peak day</Button> : undefined
        }
      />

      <View style={s.tabs}>
        {([['services', 'Services'], ['peak', 'Peak pricing']] as const).map(([id, label]) => (
          <Pressable key={id} onPress={() => setTab(id)} style={[s.tab, tab === id && { borderBottomColor: blue }]}>
            <Text style={{ fontSize: 14, color: tab === id ? blue : gray[500], fontWeight: tab === id ? '500' : '400' }}>{label}</Text>
          </Pressable>
        ))}
      </View>

      {tab === 'services' && (<>
      {isLoading ? (
        <View style={{ alignItems: 'center', paddingVertical: 80 }}><Spinner size={32} /></View>
      ) : services.length === 0 ? (
        <EmptyState icon={Settings} title="No services yet" subtitle="Add your first service to start taking bookings"
          action={<Button variant="primary" onPress={() => setCreating(true)}>Add Service</Button>} />
      ) : (
        <View style={s.grid}>
          {services.slice(0, shown).map(sv => (
            <ServiceCard key={sv.id} sv={sv} cols={cols} cur={cur} zhOn={settings?.customer_chinese_enabled !== false}
              onEdit={setEditing} onToggle={updateService.mutate} onDelete={deleteService.mutate} />
          ))}
        </View>
      )}
      </>)}

      {tab === 'peak' && (
        <PlanGate tenantId={tenantId} feature="peak_pricing">
        <PeakPricingPanel tenantId={tenantId} services={services} cur={cur}
          peakModalOpen={peakModalOpen} setPeakModalOpen={setPeakModalOpen} />
        </PlanGate>
      )}

      {(creating || editing) && (
        <ServiceModal
          tenantId={tenantId}
          service={editing ?? undefined}
          onClose={() => { setCreating(false); setEditing(null) }}
        />
      )}
    </ScrollView>
  )
}

/** One service card (memoised: a page update or the next batch of cards
 *  being drawn leaves the others alone). */
const ServiceCard = memo(function ServiceCard({ sv, cols, cur, zhOn, onEdit, onToggle, onDelete }: {
  sv: Service; cols: number; cur: string; zhOn: boolean
  onEdit: (sv: Service) => void
  onToggle: ReturnType<typeof useUpdateService>['mutate']
  onDelete: ReturnType<typeof useDeleteService>['mutate']
}) {
  return (
    <View style={[s.card, { width: cols === 1 ? '100%' : `${100 / cols}%` }]}>
      <View style={s.cardIn}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 8, gap: 8 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1, minWidth: 0 }}>
          <View style={{ width: 12, height: 12, borderRadius: 6, flexShrink: 0, backgroundColor: sv.calendar_color ?? '#3b82f6' }} />
          <Text style={{ flex: 1, fontSize: 14, fontWeight: '600', color: gray[900] }}>
            {sv.name}{sv.name_zh && zhOn && <Text style={{ fontWeight: '400', color: gray[400] }}>{'  '}· {sv.name_zh}</Text>}
          </Text>
        </View>
        <Toggle
          size="sm"
          on={sv.visible}
          onChange={v => onToggle({ id: sv.id, updates: { visible: v } })}
        />
      </View>
      {!!sv.description && (
        <Text style={{ fontSize: 12, color: gray[500], marginBottom: 12, lineHeight: 19 }}>{sv.description}</Text>
      )}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 12 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
          <Timer size={14} color={gray[500]} strokeWidth={2} />
          <Text style={s.meta}>{sv.pax} PAX</Text>
        </View>
        {sv.buffer_time_minutes > 0 && (
          <Text style={s.meta}>{sv.buffer_time_minutes} min buffer</Text>
        )}
      </View>
      {(sv.service_time_slots ?? []).length > 0 && (
        <View style={{ gap: 4, marginBottom: 12 }}>
          {(sv.service_time_slots ?? []).map(slot => (
            <View key={slot.id} style={s.slotRow}>
              <Text style={{ fontSize: 12, color: gray[600], flexShrink: 1 }}>{fmt24to12(slot.available_time)} · {fmtDuration(slot.duration_minutes)}</Text>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <Text style={{ fontSize: 12, color: gray[600], fontWeight: '500' }}>{cur}{(slot.price ?? 0).toFixed(2)}</Text>
                {slot.member_price != null && slot.member_price > 0 && (
                  <Text style={{ fontSize: 12, color: '#3b82f6', fontWeight: '500' }}>{cur}{Number(slot.member_price).toFixed(2)}</Text>
                )}
              </View>
            </View>
          ))}
        </View>
      )}
      <View style={s.cardFoot}>
        <Pressable onPress={() => onEdit(sv)} hitSlop={6} style={{ padding: 4 }} accessibilityLabel="Edit">
          <Pencil size={16} color={gray[400]} strokeWidth={2} />
        </Pressable>
        <Pressable onPress={async () => { if (await ask('Delete this service?')) onDelete(sv.id) }} hitSlop={6} style={{ padding: 4 }} accessibilityLabel="Delete">
          <Trash2 size={16} color="#f87171" strokeWidth={2} />
        </Pressable>
      </View>
      </View>
    </View>
  )
})

interface SlotForm {
  available_time: string
  duration_minutes: number
  price: number
  member_price: number
  max_bookings: number
}

function defaultSlot(): SlotForm {
  return { available_time: '09:00', duration_minutes: 120, price: 0, member_price: 0, max_bookings: 1 }
}

/** The compact <select> of the Available At rows (text-xs, px-1.5 py-1.5). */
function MiniSelect({ value, options, onChange }: {
  value: string; options: { label: string; value: string | number }[]; onChange: (v: string) => void
}) {
  const [open, setOpen] = useState(false)
  // A browser <select> whose value is not among its options shows the first
  // option (the saved value itself is kept until changed) — as on the web.
  const cur = options.find(o => String(o.value) === value) ?? options[0]
  return (
    <>
      <Pressable onPress={() => setOpen(true)} style={s.mini} accessibilityRole="button">
        <Text style={{ flex: 1, fontSize: 12, color: gray[900] }} numberOfLines={1}>{cur?.label ?? value}</Text>
        <ChevronDown size={12} color={gray[500]} />
      </Pressable>
      {open && (
        <RNModal transparent animationType="fade" visible onRequestClose={() => setOpen(false)}>
          <Pressable style={f.dim} onPress={() => setOpen(false)}>
            <View style={f.sheet}>
              <ScrollView style={{ maxHeight: 420 }}>
                {options.map(o => {
                  const on = String(o.value) === value
                  return (
                    <Pressable key={String(o.value)} style={({ pressed }) => [f.opt, pressed && { backgroundColor: gray[50] }]}
                      onPress={() => { setOpen(false); if (!on) onChange(String(o.value)) }}>
                      <Text style={{ flex: 1, fontSize: 15, color: gray[900], fontWeight: on ? '600' : '400' }}>{o.label}</Text>
                      {on && <Check size={16} color={blue} />}
                    </Pressable>
                  )
                })}
              </ScrollView>
            </View>
          </Pressable>
        </RNModal>
      )}
    </>
  )
}

// The six Available At columns: minmax(5.75rem,1.3fr) minmax(4.5rem,1fr)
// minmax(3.5rem,.9fr) minmax(3.5rem,.9fr) minmax(3.25rem,.7fr) 1.75rem, gap-2.
const SLOT_COLS: { min: number; grow: number }[] = [
  { min: 92, grow: 1.3 }, { min: 72, grow: 1 }, { min: 56, grow: 0.9 }, { min: 56, grow: 0.9 }, { min: 52, grow: 0.7 },
]
const SLOT_MIN_W = SLOT_COLS.reduce((a, c) => a + c.min, 0) + 28 + 5 * 8 + 24
const col = (i: number) => ({ flexGrow: SLOT_COLS[i].grow, flexBasis: 0, minWidth: SLOT_COLS[i].min })

function ServiceModal({ tenantId, service, onClose }: { tenantId: string; service?: Service; onClose: () => void }) {
  const save = useSaveServiceWithSlots()
  const isEdit = !!service

  // The time, duration and buffer menus follow Calendar Drag Snap. At 30
  // minutes every half-hour is offered; at 1 hour only whole hours are — a
  // service that can start at 9:30 or run 1.5 hours cannot be placed on an
  // hourly calendar without fighting it.
  //
  // The value a service ALREADY has is always kept in its menu, labelled, so
  // switching the snap to hourly cannot blank a saved 9:30 slot or silently
  // move it to the first option. It stays until someone changes it on purpose.
  const { data: settings } = useSettings(tenantId)
  const hourly = (settings?.drag_snap_minutes ?? 30) === 60
  const onSnap = <T extends { label: string; value: string | number }>(
    options: T[], current: string | number, onHour: (v: T['value']) => boolean,
  ): T[] => {
    if (!hourly) return options
    const kept = options.filter(o => onHour(o.value))
    const cur = options.find(o => String(o.value) === String(current))
    return cur && !kept.includes(cur) ? [...kept, { ...cur, label: `${cur.label} (current)` }] : kept
  }
  const wholeHours = (v: string | number) => Number(v) % 60 === 0
  const onTheHour = (v: string | number) => String(v).endsWith(':00')

  const [form, setForm] = useState({
    name: service?.name ?? '',
    description: service?.description ?? '',
    name_zh: service?.name_zh ?? '',
    description_zh: service?.description_zh ?? '',
    buffer_time_minutes: service?.buffer_time_minutes ?? 0,
    pax: service?.pax ?? 1,
    calendar_color: service?.calendar_color ?? '#3b82f6',
    visible: service?.visible ?? true,
  })

  const [slots, setSlots] = useState<SlotForm[]>(
    (service?.service_time_slots ?? []).length > 0
      ? (service!.service_time_slots!.map(s => ({
          available_time: s.available_time,
          duration_minutes: s.duration_minutes ?? 120,
          price: Number(s.price ?? 0),
          member_price: Number(s.member_price ?? 0),
          max_bookings: s.max_bookings ?? 1,
        })))
      : [defaultSlot()]
  )

  // EN | 中文: the Name + Description boxes flip between the English text and
  // the Chinese one customers see after switching the booking pages to 中文.
  const [fieldLang, setFieldLang] = useState<FieldLang>('en')
  // Settings → General → Chinese Language Switch off: no 中文 side here either.
  const zhOn = settings?.customer_chinese_enabled !== false
  const zh = zhOn && fieldLang === 'zh'

  const [error, setError] = useState<string | null>(null)
  const [tableW, setTableW] = useState(0)
  const pax = useNumText(form.pax, n => setField('pax', Math.max(1, n)))

  const setField = (k: string, v: unknown) => setForm(f => ({ ...f, [k]: v }))

  const setSlot = (i: number, k: keyof SlotForm, v: unknown) =>
    setSlots(prev => prev.map((s, idx) => idx === i ? { ...s, [k]: v } : s))

  const addSlot = () => setSlots(prev => [...prev, defaultSlot()])

  const removeSlot = (i: number) => setSlots(prev => prev.filter((_, idx) => idx !== i))

  const handleSave = async () => {
    setError(null)
    if (!form.name.trim()) { setFieldLang('en'); setError('Service name (English) is required.'); return }
    if (slots.length === 0) { setError('Add at least one available time.'); return }
    try {
      const slotsPayload: Omit<ServiceTimeSlot, 'id' | 'created_at'>[] = slots.map(s => ({
        service_id: '',
        available_time: s.available_time,
        duration_minutes: s.duration_minutes,
        price: s.price,
        member_price: s.member_price || undefined,
        max_bookings: s.max_bookings,
      }))
      // Keep the flat services.duration_minutes meaningful: the calendar, the
      // admin booking form and older server code read it. Use the duration
      // most of the slot rows share (ties → the longer one).
      const tally = new Map<number, number>()
      for (const s of slotsPayload) tally.set(s.duration_minutes, (tally.get(s.duration_minutes) ?? 0) + 1)
      const flatDuration = [...tally.entries()].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0][0]
      // name_zh / description_zh are new columns: leave them out of the save until
      // they exist (loaded rows then carry the keys) unless something was typed.
      const { name_zh, description_zh, ...rest } = form
      const sendZh = (!!service && 'name_zh' in service) || !!name_zh.trim() || !!description_zh.trim()
      await save.mutateAsync({
        service: { ...(sendZh ? form : rest), duration_minutes: flatDuration },
        slots: slotsPayload,
        tenantId,
        existingServiceId: isEdit ? service!.id : undefined,
      })
      onClose()
    } catch (e) {
      setError((e as { message?: string })?.message ?? JSON.stringify(e))
    }
  }

  return (
    <Modal
      title={isEdit ? 'Edit Service' : 'Add Service'}
      icon={Settings}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" size="sm" onPress={onClose}>Cancel</Button>
          <Button variant="primary" size="sm" loading={save.isPending} onPress={handleSave}>
            {isEdit ? 'Save Changes' : 'Create Service'}
          </Button>
        </>
      }
    >
      <View style={{ gap: 16 }}>
        {error && (
          <Text style={s.errBox}>{error}</Text>
        )}

        {zhOn && <FieldLangToggle lang={fieldLang} onChange={setFieldLang} filled={!!(form.name_zh.trim() || form.description_zh.trim())} />}

        <Input
          label={zh ? 'Service Name (中文)' : 'Service Name'}
          value={zh ? form.name_zh : form.name}
          onChangeText={v => setField(zh ? 'name_zh' : 'name', v)}
          placeholder={zh ? (form.name || '例如：标准家居清洁') : 'e.g. Standard Home Cleaning'}
        />

        <Input
          label={zh ? 'Description (中文, optional)' : 'Description (Optional)'}
          multiline
          value={zh ? form.description_zh : form.description}
          onChangeText={v => setField(zh ? 'description_zh' : 'description', v)}
          style={DESC_2_ROWS}
          placeholder={zh ? (form.description || '服务范围、特别说明……') : 'Area covered, special notes...'}
        />

        <View style={{ flexDirection: 'row', gap: 12 }}>
          <Select
            label="Buffer Time"
            value={String(form.buffer_time_minutes)}
            onChange={v => setField('buffer_time_minutes', Number(v))}
            placeholder={BUFFER_OPTIONS[0].label}
            options={onSnap(BUFFER_OPTIONS, form.buffer_time_minutes, wholeHours).map(o => ({ value: String(o.value), label: o.label }))}
          />
          <Input
            label="PAX (Persons)"
            keyboardType="number-pad"
            value={pax.value}
            onChangeText={pax.onChangeText}
            onBlur={pax.onBlur}
          />
        </View>

        <View>
          <Text style={[f.label, { marginBottom: 8 }]}>Calendar Block Color</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginHorizontal: -4 }}>
            {COLORS.map(c => {
              const on = form.calendar_color === c
              return (
                <Pressable key={c} onPress={() => setField('calendar_color', c)} accessibilityLabel={c}
                  style={{ width: 40, height: 40, borderRadius: 20, borderWidth: 2, borderColor: on ? c : 'transparent', alignItems: 'center', justifyContent: 'center' }}>
                  <View style={{ width: 32, height: 32, borderRadius: 16, backgroundColor: c, borderWidth: 2, borderColor: on ? '#1e293b' : 'transparent' }} />
                </Pressable>
              )
            })}
          </View>
        </View>

        <View>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
            <Text style={[f.label, { marginBottom: 0 }]}>Available At</Text>
            <Pressable onPress={addSlot} hitSlop={8} style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
              <Plus size={14} color="#2563eb" />
              <Text style={{ fontSize: 12, color: '#2563eb', fontWeight: '500' }}>Add Time</Text>
            </Pressable>
          </View>

          {slots.length === 0 ? (
            <Text style={{ fontSize: 12, color: gray[400], fontStyle: 'italic', paddingVertical: 8 }}>No time slots added yet.</Text>
          ) : (
            <View style={s.slotBox} onLayout={(e: LayoutChangeEvent) => setTableW(e.nativeEvent.layout.width - 2)}>
              {/* Scrolls sideways where the six columns cannot fit (a phone),
                  instead of cutting the row off at the edge — as on the web. */}
              <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled">
                <View style={{ width: Math.max(tableW, SLOT_MIN_W) }}>
                  {/* header */}
                  <View style={[s.slotGrid, { backgroundColor: gray[50] }]}>
                    {['Time', 'Duration', 'Price', 'Member', 'Booking'].map((h, i) => (
                      <Text key={h} style={[s.slotHead, col(i)]}>{h}</Text>
                    ))}
                    <View style={{ width: 28 }} />
                  </View>

                  {slots.map((slot, i) => (
                    <View key={i} style={[s.slotGrid, { borderTopWidth: 1, borderTopColor: gray[100] }]}>
                      <View style={col(0)}>
                        <MiniSelect value={slot.available_time} onChange={v => setSlot(i, 'available_time', v)}
                          options={onSnap(TIME_OPTIONS, slot.available_time, onTheHour)} />
                      </View>
                      <View style={col(1)}>
                        <MiniSelect value={String(slot.duration_minutes)} onChange={v => setSlot(i, 'duration_minutes', Number(v))}
                          options={onSnap(DURATION_OPTIONS, slot.duration_minutes, wholeHours)} />
                      </View>
                      <View style={col(2)}>
                        <NumInput style={s.mini} value={slot.price} onNumber={n => setSlot(i, 'price', n)} />
                      </View>
                      <View style={col(3)}>
                        <NumInput style={s.mini} value={slot.member_price} onNumber={n => setSlot(i, 'member_price', n)} />
                      </View>
                      <View style={col(4)}>
                        <MiniSelect value={String(slot.max_bookings)} onChange={v => setSlot(i, 'max_bookings', Number(v))}
                          options={MAX_BOOKING_OPTIONS} />
                      </View>
                      <Pressable onPress={() => removeSlot(i)} hitSlop={6} accessibilityLabel="Remove"
                        style={{ width: 28, alignItems: 'center', justifyContent: 'center' }}>
                        <Trash2 size={14} color={gray[300]} />
                      </Pressable>
                    </View>
                  ))}
                </View>
              </ScrollView>
            </View>
          )}
        </View>
      </View>
    </Modal>
  )
}

// ─── Peak / special-day pricing ───────────────────────────────────────────────

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
function fmtDate(iso: string) {
  const p = iso.slice(0, 10).split('-')
  const y = Number(p[0]), m = Number(p[1]), d = Number(p[2])
  if (!y || !m || !d) return iso
  return `${d} ${MONTHS[m - 1]} ${y}`
}

function PeakPricingPanel({ tenantId, services, cur, peakModalOpen, setPeakModalOpen }: {
  tenantId: string
  services: Service[]
  cur: string
  peakModalOpen: boolean
  setPeakModalOpen: (v: boolean) => void
}) {
  const { data: rulesData, isLoading } = usePeakPricingRules(tenantId)
  const rules = (rulesData ?? []) as unknown as PeakRule[]
  const updateRule = useUpdatePeakRule()
  const deleteRule = useDeletePeakRule()
  const [editing, setEditing] = useState<PeakRule | null>(null)
  // A phone row cannot hold the name, the surcharge and three controls side by
  // side: below 480 wide the controls move to a line of their own.
  const narrow = useWindowDimensions().width < 480

  const svcName = (id: string) => services.find(s => s.id === id)?.name ?? 'Service'
  const scope = (r: PeakRule) => !r.service_ids || r.service_ids.length === 0
    ? 'all services'
    : r.service_ids.map(svcName).join(', ')
  const dateText = (r: PeakRule) => r.start_date.slice(0, 10) === r.end_date.slice(0, 10)
    ? fmtDate(r.start_date) : `${fmtDate(r.start_date)} – ${fmtDate(r.end_date)}`
  const bump = (r: PeakRule) => r.adjust_type === 'percent'
    ? `+${Number(r.adjust_value)}%` : `+${cur}${Number(r.adjust_value).toFixed(2)}`

  return (
    <View style={{ maxWidth: 768, width: '100%' }}>
      <Text style={{ fontSize: 14, color: gray[500], marginBottom: 16 }}>Days that cost more than usual. Each rule adds a surcharge on top of the normal service price.</Text>

      {isLoading ? (
        <View style={{ alignItems: 'center', paddingVertical: 64 }}><Spinner size={28} /></View>
      ) : rules.length === 0 ? (
        <EmptyState icon={CalendarClock} title="No peak days yet"
          subtitle="Add holidays or busy dates that should cost more"
          action={<Button variant="primary" onPress={() => setPeakModalOpen(true)}>Add peak day</Button>} />
      ) : (
        <View style={{ gap: 8 }}>
          {rules.map(r => {
            const mode = r.member_mode ?? (r.members_exempt ? 'exempt' : (r.member_adjust_value != null ? 'custom' : 'same'))
            const label = mode === 'exempt' ? 'members exempt'
              : mode === 'standard' ? 'members: standard price'
              : mode === 'custom' ? `members ${r.adjust_type === 'percent' ? `+${Number(r.member_adjust_value)}%` : `+${cur}${Number(r.member_adjust_value ?? 0).toFixed(2)}`}`
              : ''
            const controls = (
              <>
                <Text style={s.bump} numberOfLines={1}>{bump(r)}</Text>
                <Toggle size="sm" on={r.is_active} onChange={v => updateRule.mutate({ tenantId, id: r.id, patch: { is_active: v } })} />
                <Pressable onPress={() => setEditing(r)} hitSlop={6} style={{ padding: 4 }} accessibilityLabel="Edit">
                  <Pencil size={16} color={gray[400]} strokeWidth={2} />
                </Pressable>
                <Pressable onPress={async () => { if (await ask('Delete this peak day rule?')) deleteRule.mutate({ tenantId, id: r.id }) }}
                  hitSlop={6} style={{ padding: 4 }} accessibilityLabel="Delete">
                  <Trash2 size={16} color="#f87171" strokeWidth={2} />
                </Pressable>
              </>
            )
            return (
              <View key={r.id} style={[s.rule, !r.is_active && { opacity: 0.6 }]}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                  <View style={s.ruleIcon}>
                    <CalendarClock size={16} color={blue} strokeWidth={2} />
                  </View>
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      <Text style={{ fontSize: 14, fontWeight: '500', color: gray[900] }}>{r.name}</Text>
                      {label ? (
                        <View style={s.memberChip}>
                          <Star size={10} color="#047857" strokeWidth={2.5} />
                          <Text style={{ fontSize: 10, fontWeight: '500', color: '#047857' }}>{label}</Text>
                        </View>
                      ) : null}
                    </View>
                    <Text style={{ fontSize: 12, color: gray[500] }} numberOfLines={1}>{dateText(r)} · {scope(r)}</Text>
                  </View>
                  {!narrow && controls}
                </View>
                {narrow && <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 12, marginTop: 8 }}>{controls}</View>}
              </View>
            )
          })}
          <Pressable onPress={() => setPeakModalOpen(true)} style={s.addPeak}>
            <Plus size={16} color={blue} strokeWidth={2} />
            <Text style={{ fontSize: 14, color: blue }}>Add peak day</Text>
          </Pressable>
        </View>
      )}

      {(peakModalOpen || editing) && (
        <PeakRuleModal tenantId={tenantId} rule={editing ?? undefined} services={services} cur={cur}
          onClose={() => { setPeakModalOpen(false); setEditing(null) }} />
      )}
    </View>
  )
}

function PeakRuleModal({ tenantId, rule, services, cur, onClose }: {
  tenantId: string
  rule?: PeakRule
  services: Service[]
  cur: string
  onClose: () => void
}) {
  const isEdit = !!rule
  const addRule = useAddPeakRule()
  const updateRule = useUpdatePeakRule()

  const [name, setName] = useState(rule?.name ?? '')
  const [startDate, setStartDate] = useState(rule?.start_date.slice(0, 10) ?? '')
  const [endDate, setEndDate] = useState(rule?.end_date.slice(0, 10) ?? '')
  const [multiDay, setMultiDay] = useState(!!rule && rule.start_date.slice(0, 10) !== rule.end_date.slice(0, 10))
  const [adjustType, setAdjustType] = useState<'percent' | 'amount'>(rule?.adjust_type ?? 'percent')
  const [adjustValue, setAdjustValue] = useState(rule ? String(rule.adjust_value) : '')
  const [allServices, setAllServices] = useState(!rule?.service_ids || rule.service_ids.length === 0)
  const [serviceIds, setServiceIds] = useState<string[]>(rule?.service_ids ?? [])
  // Member pricing on the peak date: 'same' (standard surcharge on member price),
  // 'exempt' (no surcharge), 'custom' (a separate member surcharge), or 'standard'
  // (no member discount — priced as a non-member).
  const initialMemberMode: 'same' | 'exempt' | 'custom' | 'standard' =
    rule?.member_mode ?? (rule?.members_exempt ? 'exempt' : (rule?.member_adjust_value != null ? 'custom' : 'same'))
  const [memberMode, setMemberMode] = useState<'same' | 'exempt' | 'custom' | 'standard'>(initialMemberMode)
  const [memberValue, setMemberValue] = useState(rule?.member_adjust_value != null ? String(rule.member_adjust_value) : '')
  const [roundUp, setRoundUp] = useState(rule?.round_up ?? false)
  const [error, setError] = useState('')
  const saving = addRule.isPending || updateRule.isPending

  const toggleSvc = (id: string) => setServiceIds(ids => ids.includes(id) ? ids.filter(x => x !== id) : [...ids, id])

  const save = () => {
    const nm = name.trim()
    const val = Number(adjustValue)
    if (!nm) return setError('Enter a name')
    if (!startDate) return setError('Pick a date')
    const end = multiDay && endDate ? endDate : startDate
    if (end < startDate) return setError('End date must be on or after the start date')
    if (!(val > 0)) return setError('Enter an amount greater than 0')
    if (!allServices && serviceIds.length === 0) return setError('Pick at least one service, or turn on “All services”')
    const memberVal = Number(memberValue)
    if (memberMode === 'custom' && !(memberVal >= 0)) return setError('Enter the member surcharge (0 or more)')
    const input: PeakRuleInput = {
      name: nm,
      start_date: startDate,
      end_date: end,
      adjust_type: adjustType,
      adjust_value: val,
      round_up: roundUp,
      member_mode: memberMode,
      member_adjust_value: memberMode === 'custom' ? memberVal : null,
      service_ids: allServices ? null : serviceIds,
      members_exempt: memberMode === 'exempt',
      is_active: rule?.is_active ?? true,
    }
    const cbs = { onSuccess: onClose, onError: (e: any) => setError(e?.message ?? 'Could not save') }
    if (isEdit) updateRule.mutate({ tenantId, id: rule!.id, patch: input }, cbs)
    else addRule.mutate({ tenantId, rule: input }, cbs)
  }

  return (
    <Modal title={isEdit ? 'Edit peak day' : 'Add peak day'} icon={CalendarClock} onClose={onClose}
      footer={<>
        <Button variant="secondary" size="sm" onPress={onClose}>Cancel</Button>
        <Button variant="primary" size="sm" loading={saving} onPress={save}>{isEdit ? 'Save' : 'Add peak day'}</Button>
      </>}>
      <View style={{ gap: 16 }}>
        <Input label="Name" placeholder="CNY eve" value={name} onChangeText={setName} />

        <View>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
            <Text style={[f.label, { marginBottom: 0 }]}>Date{multiDay ? ' range' : ''}</Text>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Text style={{ fontSize: 12, color: gray[500] }}>Spans multiple days</Text>
              <Toggle size="sm" on={multiDay} onChange={setMultiDay} />
            </View>
          </View>
          <View style={multiDay ? { flexDirection: 'row', gap: 12 } : undefined}>
            <DateField value={startDate} onChange={setStartDate} placeholder="dd/mm/yyyy" />
            {multiDay && <DateField value={endDate} onChange={setEndDate} placeholder="dd/mm/yyyy" />}
          </View>
        </View>

        <View style={{ flexDirection: 'row', gap: 12 }}>
          <Select label="Surcharge" value={adjustType} onChange={v => setAdjustType(v as 'percent' | 'amount')}
            options={[
              { value: 'percent', label: 'Percentage (%)' },
              { value: 'amount', label: `Flat amount (${cur})` },
            ]} />
          <Input label={adjustType === 'percent' ? 'Percent' : `Amount (${cur})`} keyboardType="decimal-pad"
            placeholder={adjustType === 'percent' ? '20' : '15'} value={adjustValue}
            onChangeText={setAdjustValue} />
        </View>

        <Pressable onPress={() => setRoundUp(!roundUp)} style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
          <View style={{ flex: 1 }}>
            <Text style={{ fontSize: 14, fontWeight: '500', color: gray[700] }}>Round up to a whole number</Text>
            <Text style={{ fontSize: 12, color: gray[500] }}>Rounds the final price up, e.g. {cur}81.90 → {cur}82</Text>
          </View>
          <Toggle size="sm" on={roundUp} onChange={setRoundUp} />
        </Pressable>

        <View>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
            <Text style={[f.label, { marginBottom: 0 }]}>Applies to</Text>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Text style={{ fontSize: 12, color: gray[500] }}>All services</Text>
              <Toggle size="sm" on={allServices} onChange={setAllServices} />
            </View>
          </View>
          {!allServices && (
            <ScrollView style={s.svcBox} nestedScrollEnabled contentContainerStyle={{ padding: 6, gap: 2 }}>
              {services.map(sv => {
                const on = serviceIds.includes(sv.id)
                return (
                  <Pressable key={sv.id} onPress={() => toggleSvc(sv.id)}
                    style={({ pressed }) => [{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 8, paddingVertical: 6, borderRadius: 8 }, pressed && { backgroundColor: gray[50] }]}>
                    <View style={[s.check, on && { backgroundColor: blue, borderColor: blue }]}>
                      {on && <Check size={11} color="#fff" strokeWidth={3} />}
                    </View>
                    <Text style={{ fontSize: 14, color: gray[700], flex: 1 }}>{sv.name}</Text>
                  </Pressable>
                )
              })}
              {services.length === 0 && <Text style={{ fontSize: 12, color: gray[400], paddingHorizontal: 8, paddingVertical: 6 }}>No services yet.</Text>}
            </ScrollView>
          )}
        </View>

        <View>
          <Label>Member pricing</Label>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {([
              ['same', 'Same surcharge'],
              ['exempt', 'Exempt'],
              ['custom', 'Custom'],
              ['standard', 'Standard price'],
            ] as const).map(([id, label]) => (
              <Pressable key={id} onPress={() => setMemberMode(id)}
                style={[s.modeBtn, memberMode === id && { borderColor: blue, backgroundColor: '#eff6ff' }]}>
                <Text style={{ fontSize: 12, fontWeight: '500', color: memberMode === id ? blue : gray[600] }}>{label}</Text>
              </Pressable>
            ))}
          </View>
          <Text style={{ fontSize: 12, color: gray[500], marginTop: 6 }}>
            {memberMode === 'same' && 'Members pay the same surcharge on top of their member price.'}
            {memberMode === 'exempt' && 'Members skip this surcharge and pay their normal member price.'}
            {memberMode === 'custom' && `Members pay a different surcharge (${adjustType === 'percent' ? '%' : cur}).`}
            {memberMode === 'standard' && 'Members lose their discount on this date and pay the non-member price.'}
          </Text>
          {memberMode === 'custom' && (
            <View style={{ marginTop: 8 }}>
              <Input label={adjustType === 'percent' ? 'Member percent' : `Member amount (${cur})`} keyboardType="decimal-pad"
                placeholder={adjustType === 'percent' ? '10' : '15'} value={memberValue}
                onChangeText={setMemberValue} />
            </View>
          )}
        </View>

        {!!error && <Text style={{ fontSize: 14, color: '#ef4444' }}>{error}</Text>}
      </View>
    </Modal>
  )
}

const s = StyleSheet.create({
  tabs: { flexDirection: 'row', gap: 4, borderBottomWidth: 1, borderBottomColor: gray[200], marginBottom: 20 },
  tab: { paddingHorizontal: 16, paddingVertical: 8, marginBottom: -1, borderBottomWidth: 2, borderBottomColor: 'transparent' },
  grid: { flexDirection: 'row', flexWrap: 'wrap', margin: -8 },
  card: { padding: 8 },
  cardIn: { backgroundColor: '#fff', borderWidth: 1, borderColor: gray[100], borderRadius: 12, padding: 20 },
  cardFoot: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingTop: 4, borderTopWidth: 1, borderTopColor: gray[50] },
  meta: { fontSize: 12, color: gray[500] },
  slotRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 8, backgroundColor: gray[50], borderRadius: 4, paddingHorizontal: 8, paddingVertical: 4 },
  errBox: { backgroundColor: '#fef2f2', borderWidth: 1, borderColor: '#fecaca', color: '#b91c1c', fontSize: 12, borderRadius: 6, paddingHorizontal: 12, paddingVertical: 8, overflow: 'hidden' },
  slotBox: { borderWidth: 1, borderColor: gray[200], borderRadius: 12, overflow: 'hidden' },
  slotGrid: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12, paddingVertical: 8 },
  slotHead: { fontSize: 12, fontWeight: '500', color: gray[500] },
  mini: { flexDirection: 'row', alignItems: 'center', gap: 2, borderWidth: 1, borderColor: gray[200], borderRadius: 6, paddingHorizontal: 6, paddingVertical: 6, fontSize: 12, color: gray[900], backgroundColor: '#fff' },
  rule: { backgroundColor: '#fff', borderWidth: 1, borderColor: gray[100], borderRadius: 12, paddingHorizontal: 16, paddingVertical: 12 },
  ruleIcon: { width: 36, height: 36, borderRadius: 8, backgroundColor: '#eff6ff', alignItems: 'center', justifyContent: 'center', flexShrink: 0 },
  memberChip: { flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: '#ecfdf5', borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2 },
  bump: { fontSize: 14, fontWeight: '500', color: blue, backgroundColor: '#eff6ff', borderRadius: 999, paddingHorizontal: 12, paddingVertical: 4, overflow: 'hidden', flexShrink: 0 },
  addPeak: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, borderWidth: 1, borderStyle: 'dashed', borderColor: gray[300], borderRadius: 12, paddingVertical: 10 },
  svcBox: { maxHeight: 176, borderWidth: 1, borderColor: gray[200], borderRadius: 8 },
  check: { width: 16, height: 16, borderRadius: 3, borderWidth: 1, borderColor: gray[400], backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center' },
  modeBtn: { flexBasis: '45%', flexGrow: 1, alignItems: 'center', paddingHorizontal: 8, paddingVertical: 8, borderRadius: 8, borderWidth: 1, borderColor: gray[200] },
});
