// Web AddonsPalette (search + tick list) and AddonSkipConfirm ("One-time
// check"), shown as the web's phone bottom sheet.
import { Search } from 'lucide-react-native';
import { useMemo, useState } from 'react';
import { ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import type { AddonRow } from '@/lib/booking';
import { useT } from '@/lib/i18n';
import { bf } from '@/lib/theme';

import { AddonTile, Sheet, SheetFoot, SheetHead } from './atoms';

/** Add-on with the price it would cost given the current picks (web memberAddons). */
export type PricedAddon = AddonRow & { shownPrice: number };

function Rows({ addons, selected, onToggle }: { addons: PricedAddon[]; selected: string[]; onToggle: (id: string) => void }) {
  return (
    <>
      {addons.map(a => (
        <AddonTile key={a.id} on={selected.includes(a.id)} name={a.name} description={a.description} zh={a}
          price={a.shownPrice} onPress={() => onToggle(a.id)} />
      ))}
    </>
  );
}

const totalOf = (addons: PricedAddon[], selected: string[]) =>
  addons.filter(a => selected.includes(a.id)).reduce((s, a) => s + Number(a.shownPrice || 0), 0);

export function AddonsPalette({ open, onClose, addons, selected, onToggle }: {
  open: boolean; onClose: () => void; addons: PricedAddon[]; selected: string[]; onToggle: (id: string) => void;
}) {
  const { t } = useT();
  const [query, setQuery] = useState('');
  const close = () => { setQuery(''); onClose(); };
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return addons;
    return addons.filter(a => a.name.toLowerCase().includes(q) || (a.description ?? '').toLowerCase().includes(q));
  }, [addons, query]);
  return (
    <Sheet open={open} onClose={close}>
      <SheetHead kicker={t('Optional')} title={t('Extras for this booking')} onClose={close} />
      <View style={st.search}>
        <Search size={16} color={bf.muted} strokeWidth={2} />
        <TextInput value={query} onChangeText={setQuery} placeholder={t('Search extras…')} placeholderTextColor={bf.muted2} style={st.searchInput} />
      </View>
      <ScrollView style={st.list} contentContainerStyle={st.listIn} keyboardShouldPersistTaps="handled">
        {filtered.length === 0
          ? <Text style={st.empty}>{t('No extras match "{q}"', { q: query })}</Text>
          : <Rows addons={filtered} selected={selected} onToggle={onToggle} />}
      </ScrollView>
      <SheetFoot count={selected.length} total={totalOf(addons, selected)} button={t('Done')} onPress={close} />
    </Sheet>
  );
}

export function AddonSkipConfirm({ open, onClose, onConfirm, addons, selected, onToggle, when }: {
  open: boolean; onClose: () => void; onConfirm: () => void; addons: PricedAddon[]; selected: string[];
  onToggle: (id: string) => void;
  /** "Tue, 8 Dec · 9:00 AM" — the visit these extras are for. */
  when?: string;
}) {
  const { t } = useT();
  const n = selected.length;
  return (
    <Sheet open={open} onClose={onClose}>
      <SheetHead kicker={t('One-time check')} title={t('Add anything else?')} onClose={onClose}
        sub={when ? t('Extras for {when}. Tick what you need, or skip.', { when }) : t('Tick what you need, or skip.')} />
      <ScrollView style={st.list} contentContainerStyle={st.listIn}>
        <Rows addons={addons} selected={selected} onToggle={onToggle} />
      </ScrollView>
      <SheetFoot count={n} total={totalOf(addons, selected)} onPress={onConfirm}
        button={n > 0 ? t('Add {n} and continue', { n }) : t('Skip, continue')} />
    </Sheet>
  );
}

const st = StyleSheet.create({
  search: { flexDirection: 'row', alignItems: 'center', gap: 10, marginHorizontal: 14, marginBottom: 6, paddingHorizontal: 12, backgroundColor: '#fff', borderWidth: 1, borderColor: bf.line, borderRadius: 12 },
  searchInput: { flex: 1, paddingVertical: 9, fontSize: 15, color: bf.ink },
  list: { flexGrow: 0, flexShrink: 1 },
  listIn: { paddingHorizontal: 14, paddingTop: 4, paddingBottom: 14, gap: 6 },
  empty: { paddingVertical: 32, paddingHorizontal: 20, textAlign: 'center', color: bf.muted, fontSize: 14.5 },
});
