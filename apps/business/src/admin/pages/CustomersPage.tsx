// The web admin's Customers page (pages/CustomersPage.tsx): search, Add
// Customer, the Blocked log, the customer list (rich cards on a phone, the
// table on a wide screen, as the web's md breakpoint), suspend / lift on each
// row, and the Customer Details and Add Customer dialogs.
import { useQuery } from '@tanstack/react-query'
import { Ban, Coins, CreditCard, Crown, Mail, Pencil, Phone, Plus, Search, User, X } from 'lucide-react-native'
import { useState } from 'react'
import {
  ActivityIndicator, FlatList, Image, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View,
  useWindowDimensions,
} from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useAdmin } from '../AdminData'
import { ask, tell } from '../dialogs'
import { useMenu } from '../Shell'
import { supabase } from '../supabase'
import { blue, gray, useKeyboardHeight } from '../ui'
import {
  unitKey, useBlockAttempts, useCustomerBlocks, useCustomers, useRealtimeCustomers, useSuspendCustomer,
  useUnblockIdentifier, useUnsuspendCustomer,
} from '../web/customersExtra'
import { useSettings } from '../web/data'
import type { Customer } from '../web/types'
import { AddCustomerModal } from './customers/AddCustomerModal'
import { CustomerDetailModal } from './customers/CustomerDetailModal'
import { Badge, Btn, fmtDate, fmtDMY, formatCustomerPhone, memberWindowOpen, usePrompt } from './customers/shared'
import { format } from 'date-fns'

// Web font-mono: Menlo on iPhone (no 'monospace' font there), monospace on Android.
const MONO = Platform.OS === 'ios' ? 'Menlo' : 'monospace'

export function CustomersPage() {
  const { tenantId } = useAdmin()
  const menu = useMenu()
  const insets = useSafeAreaInsets()
  const kb = useKeyboardHeight()
  const { width } = useWindowDimensions()
  // The web's md breakpoint (768px): cards below it, the table from it up.
  const wide = width >= 768
  const [promptEl, prompt] = usePrompt()

  const [search, setSearch]     = useState('')
  const [selected, setSelected] = useState<Customer | null>(null)
  const [showAdd, setShowAdd]   = useState(false)
  const { data: customers = [], isLoading } = useCustomers(tenantId, search)
  // Only the toggle matters here: the Discount badge is noise when the feature is off.
  const { data: listSettings } = useSettings(tenantId)
  const sdFeatureOn = (listSettings as any)?.special_discount_enabled === true
  // Suspension lives on the ROW, not in the dialog.
  const suspendCustomer = useSuspendCustomer()
  const unsuspendCustomer = useUnsuspendCustomer()
  const toggleSuspend = async (c: Customer) => {
    if (c.status === 'suspended') {
      if (!(await ask(`Lift the suspension on ${c.name}? This unblocks their phone, email and address.`))) return
      await unsuspendCustomer.mutateAsync({ tenantId, customerId: c.id }).catch((e: any) => tell(e?.message ?? 'Failed'))
      return
    }
    const reason = await prompt(`Suspend ${c.name}?\n\nReason (the customer sees this):`, '')
    if (reason === null) return
    const today = new Date().toISOString().slice(0, 10)
    const { count } = await supabase.from('appointments')
      .select('id', { count: 'exact', head: true })
      .eq('tenant_id', tenantId).eq('customer_id', c.id)
      .gte('appointment_date', today).neq('status', 'cancelled')
    const upcoming = count ?? 0
    // Suspending someone with jobs on the calendar is an operational decision,
    // so it is asked rather than assumed either way.
    const cancelUpcoming = upcoming > 0
      && await ask(`${c.name} has ${upcoming} upcoming booking${upcoming === 1 ? '' : 's'}. Cancel ${upcoming === 1 ? 'it' : 'them'} too?`)
    await suspendCustomer.mutateAsync({ tenantId, customer: c as any, reason: reason.trim(), cancelUpcoming })
      .catch((e: any) => tell(e?.message ?? 'Failed to suspend'))
  }
  const suspendBusy = suspendCustomer.isPending || unsuspendCustomer.isPending
  // Global refusal log.
  const [showAttempts, setShowAttempts] = useState(false)
  const [attemptSearch, setAttemptSearch] = useState('')
  const { data: allAttempts = [] } = useBlockAttempts(tenantId, undefined, 200)
  const { data: allBlocks = [] } = useCustomerBlocks(tenantId)
  const unblockIdentifier = useUnblockIdentifier()
  // Grouped by ACCOUNT (customer_id, not name).
  const groupedBlocks = () => {
    const groups = new Map<string, { key: string; name: string; blocks: typeof allBlocks }>()
    for (const b of blockRows) {
      const key = b.customer_id ?? '__deleted__'
      if (!groups.has(key)) {
        groups.set(key, {
          key,
          name: customers.find(c => c.id === b.customer_id)?.name ?? 'Account deleted',
          blocks: [],
        })
      }
      groups.get(key)!.blocks.push(b)
    }
    return [...groups.values()]
  }
  const blockRows = allBlocks.filter(b => {
    const q = attemptSearch.trim().toLowerCase()
    if (!q) return true
    const owner = customers.find(c => c.id === b.customer_id)?.name ?? ''
    return [b.value, b.reason, owner].some(v => String(v ?? '').toLowerCase().includes(q))
  })
  const attemptRows = allAttempts.filter(a => {
    const q = attemptSearch.trim().toLowerCase()
    if (!q) return true
    return [a.entered_phone, a.entered_email, a.entered_address, a.entered_unit, a.matched_value]
      .some(v => String(v ?? '').toLowerCase().includes(q))
  })
  useRealtimeCustomers(tenantId)
  // Declined "charge my saved card after the job" attempts per customer.
  const declineResetDays = Number((listSettings as any)?.restricted_decline_reset_days ?? 0) || 0
  const { data: declines = {} } = useQuery({
    queryKey: ['card-declines', tenantId, declineResetDays],
    enabled: !!tenantId,
    staleTime: 60_000,
    queryFn: async () => {
      const out: Record<string, number> = {}
      for (let from = 0; ; from += 1000) {
        const { data, error } = await supabase.from('card_charges')
          .select('appointment_id, appointments!inner(customer_id)')
          .eq('tenant_id', tenantId!).eq('status', 'failed').is('charged_by', null)
          .gte('created_at', declineResetDays > 0 ? new Date(Date.now() - declineResetDays * 86_400_000).toISOString() : '1970-01-01')
          .range(from, from + 999)
        if (error) throw error
        for (const r of (data ?? []) as any[]) {
          const cid = Array.isArray(r.appointments) ? r.appointments[0]?.customer_id : r.appointments?.customer_id
          if (cid) out[cid] = (out[cid] ?? 0) + 1
        }
        if (!data || data.length < 1000) break
      }
      return out
    },
  })
  const declineBadge = (id: string) => {
    const n = (declines as Record<string, number>)[id] ?? 0
    if (!n) return null
    return (
      <View style={p.decline} accessibilityLabel="Automatic charges after a completed job that were declined">
        <CreditCard size={12} color="#b91c1c" strokeWidth={2.5} />
        <Text style={{ fontSize: 11, fontWeight: '600', color: '#b91c1c' }}>{n} declined</Text>
      </View>
    )
  }
  const discountBadge = (c: Customer) => sdFeatureOn && c.has_special_discount
    ? <Badge variant="blue">{c.special_discount_value != null ? `Discount ${c.special_discount_type === 'amount' ? `RM${Number(c.special_discount_value).toFixed(0)}` : `${Number(c.special_discount_value)}%`}` : 'Discount'}</Badge>
    : null

  // ── Phone card (web: md:hidden) ──
  const renderCard = (c: Customer) => {
    const memberActive = !!c.is_member && memberWindowOpen(c)
    const prefs = memberActive
      ? [c.preferred_staff && `Pref: ${c.preferred_staff}`, c.alternative_cleaner && `Alt: ${c.alternative_cleaner}`, c.free_provide && `Provide: ${c.free_provide}`].filter(Boolean) as string[]
      : []
    const initials = (c.name || '?').trim().split(/\s+/).map(w => w[0]).slice(0, 2).join('').toUpperCase()
    return (
      <Pressable onPress={() => setSelected(c)} style={({ pressed }) => [p.card, pressed && { backgroundColor: gray[50] }]}>
        <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 12 }}>
          {/* Avatar — gold crown for active members */}
          <View>
            {c.avatar_url ? (
              <Image source={{ uri: c.avatar_url }} style={p.avatar} />
            ) : (
              <View style={[p.avatar, { backgroundColor: gray[400], alignItems: 'center', justifyContent: 'center' }]}>
                {initials ? <Text style={{ color: '#fff', fontSize: 14, fontWeight: '600' }}>{initials}</Text> : <User size={20} color="#fff" strokeWidth={2} />}
              </View>
            )}
            {memberActive && (
              <View style={p.crown}>
                <Crown size={10} color="#eab308" fill="#eab308" strokeWidth={2.5} />
              </View>
            )}
          </View>

          <View style={{ flex: 1, minWidth: 0 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <Text style={{ fontWeight: '600', fontSize: 15, color: gray[900], flexShrink: 1 }} numberOfLines={1}>{c.name}</Text>
              {memberActive
                ? <Badge variant="green">Member</Badge>
                : c.status === 'suspended' ? <Badge variant="red">Suspended</Badge>
                : c.is_restricted ? <Badge variant="rose">Restricted</Badge>
                : <Text style={{ fontSize: 11, color: gray[400], fontWeight: '500' }}>Active</Text>}
              {discountBadge(c)}
            </View>
            <View style={[p.line, { marginTop: 4 }]}>
              <Phone size={12} color={gray[400]} strokeWidth={2} />
              <Text style={{ fontSize: 12, color: gray[500], flexShrink: 1 }} numberOfLines={1}>{formatCustomerPhone(c)}</Text>
            </View>
            <View style={[p.line, { marginTop: 2 }]}>
              <Mail size={12} color={gray[400]} strokeWidth={2} />
              <Text style={{ fontSize: 12, color: gray[400], flexShrink: 1 }} numberOfLines={1}>{c.email || '—'}</Text>
            </View>
          </View>

          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 2, marginRight: -4 }}>
            <Pressable onPress={() => setSelected(c)} hitSlop={4} style={{ padding: 6 }} accessibilityLabel="Edit">
              <Pencil size={16} color={gray[300]} strokeWidth={2} />
            </Pressable>
            <Pressable onPress={() => { void toggleSuspend(c) }} disabled={suspendBusy} hitSlop={4} style={[{ padding: 6 }, suspendBusy && { opacity: 0.4 }]}
              accessibilityLabel={c.status === 'suspended' ? 'Lift suspension' : 'Suspend'}>
              <Ban size={16} color={c.status === 'suspended' ? '#ef4444' : gray[300]} strokeWidth={2} />
            </Pressable>
          </View>
        </View>

        {/* Meta strip, aligned under the identity text (past the avatar) */}
        <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', columnGap: 10, rowGap: 6, marginTop: 10, paddingLeft: 56 }}>
          <View style={p.coins}>
            <Coins size={12} color="#b45309" strokeWidth={2.5} />
            <Text style={{ fontSize: 12, fontWeight: '600', color: '#b45309' }}>{(c.c_coins ?? 0).toFixed(2)}</Text>
          </View>
          {declineBadge(c.id)}
          <Text style={{ fontSize: 11, color: gray[400] }}>Reg {c.created_at ? fmtDMY(c.created_at) : '—'}</Text>
          {memberActive && !!c.c_coins_expires && <Text style={{ fontSize: 11, color: gray[400] }}>Exp {fmtDate(c.c_coins_expires)}</Text>}
        </View>

        {prefs.length > 0 && (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 8, paddingLeft: 56 }}>
            {prefs.map(x => (
              <Text key={x} style={p.pref}>{x}</Text>
            ))}
          </View>
        )}
      </Pressable>
    )
  }

  // ── Table row (web: hidden md:block) ──
  const COLS = [2, 2.4, 1.5, 1, 2, 0.9]
  const HEADERS = ['Name', 'Contact', 'Status', 'Credit', 'Preferences', 'Actions']
  const renderRow = (c: Customer) => {
    const memberActive = !!c.is_member && memberWindowOpen(c)
    return (
      <Pressable onPress={() => setSelected(c)} style={({ pressed }) => [p.tr, pressed && { backgroundColor: gray[50] }]}>
        <View style={[p.td, { flex: COLS[0] }]}>
          <View style={p.line}>
            {memberActive && <Crown size={14} color="#facc15" strokeWidth={2} />}
            <Text style={{ fontSize: 14, fontWeight: '500', color: gray[800], flexShrink: 1 }}>{c.name}</Text>
          </View>
        </View>
        <View style={[p.td, { flex: COLS[1] }]}>
          <View style={p.line}>
            <Phone size={12} color={gray[400]} strokeWidth={2} />
            <Text style={{ fontSize: 12, color: gray[800] }} numberOfLines={1}>{formatCustomerPhone(c)}</Text>
          </View>
          <View style={[p.line, { marginTop: 2 }]}>
            <Mail size={12} color={gray[400]} strokeWidth={2} />
            <Text style={{ fontSize: 12, color: gray[500], flexShrink: 1 }} numberOfLines={1}>{c.email || '—'}</Text>
          </View>
        </View>
        <View style={[p.td, { flex: COLS[2], gap: 4, alignItems: 'flex-start' }]}>
          {/* Membership renders as an ACTIVE Member badge only while today is
              inside the expiry window. */}
          {memberActive && (
            <View style={{ gap: 2 }}>
              <Badge variant="green">Member</Badge>
              {!!c.c_coins_expires && <Text style={p.tiny}>Exp {fmtDate(c.c_coins_expires)}</Text>}
            </View>
          )}
          {c.status === 'suspended'
            ? <Badge variant="red">Suspended</Badge>
            : c.is_restricted
            ? (
              <View style={{ gap: 2 }}>
                <Badge variant="rose">Restricted</Badge>
                {!!c.restricted_release && <Text style={p.tiny}>Rel {fmtDate(c.restricted_release)}</Text>}
              </View>
            )
            : null}
          {declineBadge(c.id)}
          {discountBadge(c)}
          {/* "Active" is the fallback state, so it sits LAST. */}
          {c.status !== 'suspended' && !c.is_restricted && !memberActive && <Text style={p.tiny}>Active</Text>}
        </View>
        <View style={[p.td, { flex: COLS[3] }]}>
          <View style={p.line}>
            <Coins size={14} color={gray[400]} strokeWidth={2} />
            <Text style={{ fontSize: 14, color: gray[800] }}>{(c.c_coins ?? 0).toFixed(2)}</Text>
          </View>
        </View>
        <View style={[p.td, { flex: COLS[4] }]}>
          {!memberActive ? <Text style={{ color: gray[300], fontSize: 12 }}>—</Text> : (
            <View style={{ gap: 2 }}>
              {!!c.preferred_staff && <Text style={{ fontSize: 12, color: gray[500] }}><Text style={{ color: gray[400] }}>Pref:</Text> {c.preferred_staff}</Text>}
              {!!c.alternative_cleaner && <Text style={{ fontSize: 12, color: gray[500] }}><Text style={{ color: gray[400] }}>Alt:</Text> {c.alternative_cleaner}</Text>}
              {!!c.free_provide && <Text style={{ fontSize: 12, color: gray[500] }}><Text style={{ color: gray[400] }}>Provide:</Text> {c.free_provide}</Text>}
              {!c.preferred_staff && !c.alternative_cleaner && !c.free_provide && <Text style={{ color: gray[300], fontSize: 12 }}>—</Text>}
            </View>
          )}
        </View>
        <View style={[p.td, { flex: COLS[5], flexDirection: 'row', alignItems: 'center', gap: 2 }]}>
          <Pressable onPress={() => setSelected(c)} hitSlop={4} style={{ padding: 4 }} accessibilityLabel="Edit">
            <Pencil size={16} color={gray[400]} strokeWidth={2} />
          </Pressable>
          <Pressable onPress={() => { void toggleSuspend(c) }} disabled={suspendBusy} hitSlop={4} style={[{ padding: 4 }, suspendBusy && { opacity: 0.4 }]}
            accessibilityLabel={c.status === 'suspended'
              ? 'Suspended — blocked from booking. Tap to lift.'
              : "Suspend: blocks this customer's phone, email and address+unit from booking or signing up again"}>
            <Ban size={16} color={c.status === 'suspended' ? '#ef4444' : gray[400]} strokeWidth={2} />
          </Pressable>
        </View>
      </Pressable>
    )
  }

  const empty = <Text style={{ textAlign: 'center', paddingVertical: 40, color: gray[400], fontSize: 14 }}>No customers found</Text>
  const [tableW, setTableW] = useState(0)
  // A phone is too narrow for the web's w-28 / w-16 date and action columns in
  // the Blocked attempts list; they shrink there so the entered text still shows.
  const narrow = width < 520
  const searchBox = (
    <View style={{ flex: 1, maxWidth: narrow ? undefined : 384 }}>
      <Search size={16} color={gray[400]} strokeWidth={2} style={{ position: 'absolute', left: 12, top: 11, zIndex: 1 }} />
      <TextInput placeholder="Search by name, email, or phone..." placeholderTextColor={gray[400]}
        value={search} onChangeText={setSearch} autoCapitalize="none" autoCorrect={false}
        style={p.search} />
    </View>
  )

  return (
    <View style={{ flex: 1, backgroundColor: gray[50], paddingTop: menu.isMobile ? insets.top : 0 }}>
      {/* Toolbar */}
      <View style={p.toolbar}>
        {/* A phone is too narrow for search + buttons + count on one line (the
            search shrank to its icon): there the search gets its own line. */}
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          {menu.isMobile && (
            <Pressable onPress={menu.openMenu} accessibilityLabel="Open menu" style={{ justifyContent: 'center' }}>
              {menu.renderLogo(42)}
            </Pressable>
          )}
          {!narrow && searchBox}
          {narrow && <View style={{ flex: 1 }} />}
          <Btn variant="primary" onPress={() => setShowAdd(true)}>
            <Plus size={16} color="#fff" strokeWidth={2} />
            {wide && <Text style={{ color: '#fff', fontSize: 14, fontWeight: '500' }}>Add Customer</Text>}
          </Btn>
          {(allBlocks.length > 0 || allAttempts.length > 0) && (
            <Pressable onPress={() => setShowAttempts(true)} style={p.blockedBtn}
              accessibilityLabel="Bookings and sign-ups refused by a suspension">
              <Ban size={16} color={gray[600]} strokeWidth={2} />
              {wide && <Text style={{ fontSize: 14, color: gray[600] }}>Blocked</Text>}
              <Text style={p.count}>{allBlocks.length}</Text>
            </Pressable>
          )}
          <View style={[p.line, { gap: 4, flexShrink: 1 }]}>
            <User size={16} color={gray[500]} strokeWidth={2} />
            <Text style={{ fontSize: 14, color: gray[500], flexShrink: 1 }} numberOfLines={1}>{customers.length} customers</Text>
          </View>
        </View>
        {narrow && <View style={{ marginTop: 12, flexDirection: 'row' }}>{searchBox}</View>}
      </View>

      {isLoading ? (
        <View style={{ alignItems: 'center', paddingVertical: 80 }}><ActivityIndicator size="large" color={blue} /></View>
      ) : (
        <View style={[p.listCard, { marginBottom: 16 + insets.bottom }]}>
          <Text style={p.listTitle}>Customer List</Text>
          {!wide ? (
            <FlatList
              data={customers}
              keyExtractor={c => c.id}
              renderItem={({ item }) => renderCard(item)}
              ItemSeparatorComponent={RowLine}
              ListEmptyComponent={empty}
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
            />
          ) : (
            <View style={{ flex: 1 }} onLayout={e => setTableW(e.nativeEvent.layout.width)}>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ flexGrow: 1 }}>
                <View style={{ width: Math.max(900, tableW), flex: 1 }}>
                  <View style={[p.tr, { borderBottomColor: gray[100] }]}>
                    {HEADERS.map((h, i) => (
                      <View key={h} style={[p.td, { flex: COLS[i] }]}><Text style={p.th}>{h}</Text></View>
                    ))}
                  </View>
                  <FlatList
                    data={customers}
                    keyExtractor={c => c.id}
                    renderItem={({ item }) => renderRow(item)}
                    ListEmptyComponent={empty}
                    showsVerticalScrollIndicator={false}
                        />
                </View>
              </ScrollView>
            </View>
          )}
        </View>
      )}

      {selected && (
        <CustomerDetailModal
          // Keyed by id so opening ANOTHER customer from inside the dialog starts a fresh form.
          key={selected.id}
          // Re-derive from the live list on every render: `selected` is a
          // tap-time snapshot, and the row changes via realtime while open.
          customer={customers.find(c => c.id === selected.id) ?? selected}
          tenantId={tenantId}
          onClose={() => setSelected(null)}
          onOpenCustomer={async id => {
            const hit = customers.find(c => c.id === id)
            if (hit) { setSelected(hit); return }
            const { data } = await supabase.from('customers').select('*').eq('id', id).eq('tenant_id', tenantId).maybeSingle()
            if (data) setSelected(data as Customer)
          }}
        />
      )}
      {showAdd && (
        <AddCustomerModal tenantId={tenantId} onClose={() => setShowAdd(false)} />
      )}

      {/* Global refusal log. Searchable by whatever the caller can tell you. */}
      {showAttempts && (
        <Modal transparent animationType="fade" visible onRequestClose={() => setShowAttempts(false)}>
          <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1, paddingBottom: Platform.OS === 'android' ? kb : 0 }}>
          <View style={[p.dim, { paddingTop: insets.top + 16, paddingBottom: insets.bottom + 16 }]}>
            <Pressable style={StyleSheet.absoluteFill} onPress={() => setShowAttempts(false)} />
            <View style={p.box}>
              <View style={p.boxHead}>
                <View style={{ flex: 1 }}>
                  <Text style={{ fontWeight: '700', fontSize: 16, color: gray[900] }}>Blocked</Text>
                  <Text style={{ fontSize: 12, color: gray[500], marginTop: 2 }}>
                    Who is blocked, and who has been refused. Several tries at one address from
                    different phone numbers usually means a new tenant, not evasion — lift that
                    address below and leave the rest in place.
                  </Text>
                </View>
                <Pressable onPress={() => setShowAttempts(false)} hitSlop={10} style={{ padding: 4 }} accessibilityLabel="Close">
                  <X size={20} color={gray[400]} strokeWidth={2} />
                </Pressable>
              </View>
              <View style={{ paddingHorizontal: 20, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: gray[100] }}>
                <Search size={16} color={gray[400]} strokeWidth={2} style={{ position: 'absolute', left: 32, top: 23, zIndex: 1 }} />
                <TextInput autoFocus placeholder="Search by phone, email or address..." placeholderTextColor={gray[400]}
                  value={attemptSearch} onChangeText={setAttemptSearch} autoCapitalize="none" autoCorrect={false}
                  style={p.search} />
              </View>
              <ScrollView style={{ flexShrink: 1 }} contentContainerStyle={{ paddingHorizontal: 20, paddingVertical: 12 }} keyboardShouldPersistTaps="handled">
                {/* Active blocks first: this is the actionable half. */}
                <Text style={p.section}>BLOCKED FROM BOOKING ({blockRows.length})</Text>
                {blockRows.length === 0 ? (
                  <Text style={{ fontSize: 14, color: gray[400], paddingBottom: 16 }}>
                    {attemptSearch ? 'No blocks match that search.' : 'Nobody is blocked.'}
                  </Text>
                ) : (
                  <View style={{ gap: 16, marginBottom: 20 }}>
                    {groupedBlocks().map(g => {
                      const owner = customers.find(c => c.id === g.key)
                      return (
                        <View key={g.key}>
                          <View style={[p.line, { justifyContent: 'space-between', marginBottom: 6 }]}>
                            <Text style={{ fontSize: 14, fontWeight: '600', color: gray[800], flexShrink: 1 }}>
                              {g.name}
                              <Text style={{ fontSize: 12, fontWeight: '400', color: gray[400] }}>
                                {'  '}{g.blocks.length} block{g.blocks.length === 1 ? '' : 's'}
                              </Text>
                            </Text>
                            {/* Lift the whole account in one go. */}
                            <Pressable
                              onPress={async () => {
                                if (!(await ask(`Unblock ${g.name} entirely? All ${g.blocks.length} identifier${g.blocks.length === 1 ? '' : 's'} will be lifted and the account un-suspended.`))) return
                                if (owner) {
                                  await unsuspendCustomer.mutateAsync({ tenantId, customerId: owner.id })
                                    .catch((e: any) => tell(e?.message ?? 'Failed'))
                                } else {
                                  for (const b of g.blocks) await unblockIdentifier.mutateAsync({ id: b.id }).catch(() => {})
                                }
                              }}
                              disabled={suspendBusy} hitSlop={6} style={suspendBusy ? { opacity: 0.4 } : undefined}>
                              <Text style={{ fontSize: 12, fontWeight: '500', color: blue }}>Unblock all</Text>
                            </Pressable>
                          </View>
                          <View style={p.blockList}>
                            {g.blocks.map((b, i) => (
                              <View key={b.id} style={[p.blockRow, i > 0 && { borderTopWidth: 1, borderTopColor: gray[100] }]}>
                                <Badge variant={b.kind === 'unit' ? 'blue' : 'rose'}>{b.kind}</Badge>
                                <View style={{ flex: 1, minWidth: 0 }}>
                                  {/* The stored value is a normalised key; show the
                                      part that identifies the household. */}
                                  {/* Web: the full key shows on hover; here on a long press. */}
                                  <Text style={{ fontFamily: MONO, fontSize: 12, color: gray[800] }} onLongPress={() => { void tell(b.value) }}>
                                    {b.kind === 'unit'
                                      ? (() => {
                                          // Show the account's real address, but ONLY if
                                          // it still normalises to this exact block.
                                          const sameAsOwner = owner
                                            && unitKey((owner as any).postcode, (owner as any).address, (owner as any).unit_number) === b.value
                                          if (sameAsOwner) {
                                            return [(owner as any).unit_number, (owner as any).address,
                                                    (owner as any).postcode, (owner as any).city]
                                              .filter(Boolean).join(', ')
                                          }
                                          const [pc, , unit] = b.value.split('|')
                                          return unit ? `${unit} · ${pc}` : b.value
                                        })()
                                      : b.value}
                                  </Text>
                                  {!!b.reason && <Text style={{ fontSize: 12, color: gray[500] }} numberOfLines={1}>{b.reason}</Text>}
                                </View>
                                <Pressable
                                  onPress={async () => {
                                    if (!(await ask(`Unblock this ${b.kind}? They will be able to book with it again.`))) return
                                    unblockIdentifier.mutate({ id: b.id })
                                  }}
                                  style={p.unblock}>
                                  <Text style={{ fontSize: 12, color: gray[600], fontWeight: '500' }}>Unblock</Text>
                                </Pressable>
                              </View>
                            ))}
                          </View>
                        </View>
                      )
                    })}
                  </View>
                )}

                <Text style={p.section}>BLOCKED ATTEMPTS ({attemptRows.length})</Text>
                {attemptRows.length === 0 ? (
                  <Text style={{ fontSize: 14, color: gray[400], paddingVertical: 32, textAlign: 'center' }}>
                    {attemptSearch ? 'No attempts match that search.' : 'No blocked attempts yet.'}
                  </Text>
                ) : (
                  <View>
                    {attemptRows.map((a, i) => (
                      <View key={a.id} style={[p.attempt, i > 0 && { borderTopWidth: 1, borderTopColor: gray[100] }]}>
                        <Text style={{ width: narrow ? 76 : 112, fontSize: 12, color: gray[400] }}>
                          {format(new Date(a.occurred_at), 'dd MMM, HH:mm')}
                        </Text>
                        <Text style={{ width: narrow ? 52 : 64, fontSize: 10, color: gray[500], letterSpacing: 0.5 }}>{String(a.action).toUpperCase()}</Text>
                        <View style={{ flex: 1, minWidth: 0 }}>
                          <Text style={{ fontSize: 14, color: gray[800] }} numberOfLines={1}>
                            {a.entered_phone || a.entered_email || '—'}
                          </Text>
                          {!!(a.entered_unit || a.entered_address) && (
                            <Text style={{ fontSize: 12, color: gray[500] }} numberOfLines={1}>
                              {[a.entered_unit, a.entered_address].filter(Boolean).join(', ')}
                            </Text>
                          )}
                        </View>
                        <Badge variant={a.matched_kind === 'unit' ? 'blue' : 'rose'}>{a.matched_kind}</Badge>
                      </View>
                    ))}
                  </View>
                )}
              </ScrollView>
            </View>
          </View>
          </KeyboardAvoidingView>
        </Modal>
      )}
      {promptEl}
    </View>
  )
}

const p = StyleSheet.create({
  toolbar: { paddingHorizontal: 16, paddingTop: 12, paddingBottom: 12 },
  line: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  search: { borderWidth: 1, borderColor: gray[200], borderRadius: 8, paddingLeft: 36, paddingRight: 12, paddingVertical: 9, fontSize: 14, color: gray[900], backgroundColor: '#fff' },
  blockedBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, borderWidth: 1, borderColor: gray[200], borderRadius: 8, paddingHorizontal: 10, paddingVertical: 8, backgroundColor: '#fff' },
  count: { borderRadius: 999, backgroundColor: gray[100], paddingHorizontal: 6, fontSize: 12, fontWeight: '600', color: gray[600], overflow: 'hidden' },
  listCard: { flex: 1, marginHorizontal: 16, backgroundColor: '#fff', borderWidth: 1, borderColor: gray[100], borderRadius: 12, overflow: 'hidden' },
  listTitle: { paddingHorizontal: 16, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: gray[100], fontWeight: '600', fontSize: 14, color: gray[900] },
  card: { paddingHorizontal: 16, paddingVertical: 14 },
  avatar: { width: 44, height: 44, borderRadius: 22, backgroundColor: gray[100] },
  crown: {
    position: 'absolute', top: -4, right: -4, width: 16, height: 16, borderRadius: 8, backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center',
    shadowColor: '#000', shadowOpacity: 0.1, shadowRadius: 1, shadowOffset: { width: 0, height: 1 }, elevation: 1, borderWidth: 1, borderColor: 'rgba(0,0,0,0.05)',
  },
  coins: { flexDirection: 'row', alignItems: 'center', gap: 4, borderRadius: 999, backgroundColor: '#fffbeb', paddingHorizontal: 8, paddingVertical: 2 },
  decline: { flexDirection: 'row', alignItems: 'center', gap: 4, borderRadius: 999, backgroundColor: '#fef2f2', borderWidth: 1, borderColor: '#fecaca', paddingHorizontal: 8, paddingVertical: 1, alignSelf: 'flex-start' },
  pref: { borderRadius: 6, backgroundColor: gray[100], color: gray[600], paddingHorizontal: 6, paddingVertical: 2, fontSize: 11, overflow: 'hidden' },
  tr: { flexDirection: 'row', borderBottomWidth: 1, borderBottomColor: gray[50] },
  td: { paddingHorizontal: 16, paddingVertical: 12 },
  th: { fontSize: 12, fontWeight: '500', color: gray[500] },
  tiny: { fontSize: 10, color: gray[400], paddingLeft: 2 },
  dim: { flex: 1, backgroundColor: 'rgba(0,0,0,0.4)', paddingHorizontal: 16, alignItems: 'center', justifyContent: 'center' },
  box: { width: '100%', maxWidth: 672, maxHeight: '80%', backgroundColor: '#fff', borderRadius: 16, overflow: 'hidden' },
  boxHead: { flexDirection: 'row', alignItems: 'flex-start', gap: 8, paddingHorizontal: 20, paddingVertical: 16, borderBottomWidth: 1, borderBottomColor: gray[100] },
  section: { fontSize: 11, fontWeight: '600', color: gray[600], letterSpacing: 0.5, marginBottom: 8 },
  blockList: { borderWidth: 1, borderColor: gray[100], borderRadius: 12, paddingHorizontal: 12 },
  blockRow: { paddingVertical: 10, flexDirection: 'row', alignItems: 'flex-start', gap: 12 },
  unblock: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 8, borderWidth: 1, borderColor: gray[200] },
  attempt: { paddingVertical: 10, flexDirection: 'row', alignItems: 'flex-start', gap: 12 },
})

// The line between customer cards. Defined once: written inline, each refresh
// made a new kind of component and every line was torn down and rebuilt.
function RowLine() {
  return <View style={{ height: 1, backgroundColor: gray[100] }} />
}
