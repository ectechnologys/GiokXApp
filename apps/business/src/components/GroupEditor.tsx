// New / edit group (web TeamGroupEditor): name, quick picks, a tick list of
// teammates with the office as one more tick, Cancel and Create group.
import { Check, Trash2, Users, X } from 'lucide-react-native';
import { useMemo, useState } from 'react';
import { ActivityIndicator, Alert, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { cw } from '@/components/chatUi';
import { useT } from '@/lib/chatText';
import type { TeamGroup, TeamMember } from '@/lib/teamChat';

const OFFICE = '__office__';

export function GroupEditor({ open, members, group, officeName, onClose, onSave, onDelete }: {
  open: boolean;
  members: TeamMember[];
  group: TeamGroup | null;
  officeName: string;
  onClose: () => void;
  onSave: (name: string, ids: string[], includeOffice: boolean) => Promise<void>;
  onDelete?: () => Promise<void>;
}) {
  const { t } = useT();
  const insets = useSafeAreaInsets();
  const [name, setName] = useState(group?.name ?? '');
  const [picked, setPicked] = useState<Set<string>>(() => new Set((group?.member_ids ?? []).filter((id) => members.some((m) => m.id === id))));
  const [withOffice, setWithOffice] = useState(group?.include_office === true);
  const [busy, setBusy] = useState<'save' | 'delete' | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const drivers = useMemo(() => members.filter((m) => m.role === 'driver').map((m) => m.id), [members]);
  const cleaners = useMemo(() => members.filter((m) => m.role !== 'driver').map((m) => m.id), [members]);
  const quick: [string, string[]][] = [[t('Everyone'), members.map((m) => m.id)], [t('All drivers'), drivers], [t('All cleaners'), cleaners], [t('Clear'), []]];
  const toggle = (id: string) => setPicked((p) => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const canSave = name.trim().length > 0 && picked.size > 0 && !busy;

  const save = async () => {
    if (!canSave) return;
    setBusy('save'); setErr(null);
    try { await onSave(name.trim(), [...picked], withOffice); onClose(); } catch (e) { setErr((e as Error).message || t('Could not save')); } finally { setBusy(null); }
  };
  const del = () => {
    if (!onDelete || busy) return;
    Alert.alert(t('Delete group'), t('Delete "{name}"? The group and all its messages are removed for everyone.', { name: group?.name ?? '' }), [
      { text: t('Cancel'), style: 'cancel' },
      { text: t('Delete group'), style: 'destructive', onPress: async () => {
        setBusy('delete');
        try { await onDelete(); onClose(); } catch (e) { setErr((e as Error).message || t('Could not delete')); } finally { setBusy(null); }
      } },
    ]);
  };

  const rows = [{ id: OFFICE, name: officeName, role: 'office' }, ...members];
  return (
    <Modal visible={open} transparent animationType="slide" onRequestClose={onClose} statusBarTranslucent navigationBarTranslucent>
      <Pressable style={s.scrim} onPress={onClose} />
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={s.wrap} pointerEvents="box-none">
        <View style={s.sheet}>
          <View style={s.head}>
            <View style={s.headIcon}><Users size={18} color={cw.accent} strokeWidth={2} /></View>
            <Text style={s.title}>{group ? t('Edit group') : t('New group')}</Text>
            <Pressable onPress={onClose} hitSlop={8} style={s.close}><X size={20} color={cw.sub} /></Pressable>
          </View>
          <View style={s.pad}>
            <Text style={s.label}>{t('Group name')}</Text>
            <TextInput value={name} onChangeText={(v) => setName(v.slice(0, 60))} placeholder={t('e.g. Drivers only')} placeholderTextColor={cw.muted} style={s.input} />
            <Text style={[s.label, { marginTop: 12 }]}>
              {t('Members')} · {picked.size + (withOffice ? 1 : 0)} {t('picked')} <Text style={{ opacity: 0.8 }}>({t('you are always in')})</Text>
            </Text>
            <View style={s.quick}>
              {quick.map(([lbl, ids], i) => (
                <Pressable key={lbl} disabled={i < 3 && ids.length === 0} onPress={() => { setPicked(new Set(ids)); setWithOffice(i === 0); }}
                  style={({ pressed }) => [s.chip, i < 3 && ids.length === 0 && { opacity: 0.4 }, pressed && { opacity: 0.7 }]}>
                  <Text style={s.chipText}>{lbl}</Text>
                </Pressable>
              ))}
            </View>
          </View>
          <ScrollView style={s.list} contentContainerStyle={{ paddingHorizontal: 8, paddingBottom: 8 }}>
            {rows.map((m) => {
              const office = m.id === OFFICE;
              const on = office ? withOffice : picked.has(m.id);
              return (
                <Pressable key={m.id} onPress={() => (office ? setWithOffice((v) => !v) : toggle(m.id))}
                  style={({ pressed }) => [s.row, pressed && { backgroundColor: '#f5f8fc' }]}>
                  <View style={[s.box, on && s.boxOn]}>{on && <Check size={14} color="#fff" strokeWidth={3} />}</View>
                  <Text style={s.rowName} numberOfLines={1}>{m.name}</Text>
                  <Text style={s.tag}>{office ? t('Admin') : m.role === 'driver' ? t('Driver') : t('Team')}</Text>
                </Pressable>
              );
            })}
          </ScrollView>
          {!!err && <Text style={s.err}>{err}</Text>}
          <View style={[s.foot, { paddingBottom: Math.max(12, insets.bottom) }]}>
            {onDelete && (
              <Pressable onPress={del} disabled={!!busy} style={s.delBtn}>
                {busy === 'delete' ? <ActivityIndicator size="small" color={cw.danger} /> : <Trash2 size={16} color={cw.danger} />}
                <Text style={s.delText}>{t('Delete group')}</Text>
              </Pressable>
            )}
            <View style={{ flex: 1 }} />
            <Pressable onPress={onClose} style={s.cancel}><Text style={s.cancelText}>{t('Cancel')}</Text></Pressable>
            <Pressable onPress={save} disabled={!canSave} style={[s.saveBtn, !canSave && { opacity: 0.5 }]}>
              {busy === 'save' && <ActivityIndicator size="small" color="#fff" />}
              <Text style={s.saveText}>{group ? t('Save') : t('Create group')}</Text>
            </Pressable>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const s = StyleSheet.create({
  scrim: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(0,0,0,0.45)' },
  wrap: { flex: 1, justifyContent: 'flex-end' },
  sheet: { maxHeight: '90%', backgroundColor: '#fff', borderTopLeftRadius: 16, borderTopRightRadius: 16, overflow: 'hidden' },
  head: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: cw.line },
  headIcon: { width: 36, height: 36, borderRadius: 18, backgroundColor: cw.accentSoft, alignItems: 'center', justifyContent: 'center' },
  title: { flex: 1, fontSize: 16, fontWeight: '600', color: cw.text },
  close: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  pad: { paddingHorizontal: 16, paddingTop: 16 },
  label: { fontSize: 12.5, fontWeight: '500', color: cw.sub, marginBottom: 6 },
  input: { height: 40, borderRadius: 8, paddingHorizontal: 12, fontSize: 14.5, backgroundColor: cw.field, color: cw.text },
  quick: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, paddingTop: 4, paddingBottom: 8 },
  chip: { borderRadius: 14, paddingHorizontal: 12, height: 28, justifyContent: 'center', backgroundColor: cw.chip },
  chipText: { fontSize: 12.5, fontWeight: '500', color: cw.chipText },
  list: { flexGrow: 0 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 10, paddingVertical: 9, borderRadius: 8 },
  box: { width: 20, height: 20, borderRadius: 6, borderWidth: 2, borderColor: cw.muted, alignItems: 'center', justifyContent: 'center' },
  boxOn: { backgroundColor: cw.accent, borderColor: cw.accent },
  rowName: { flex: 1, fontSize: 14.5, color: cw.text },
  tag: { fontSize: 10.5, fontWeight: '600', paddingHorizontal: 6, paddingVertical: 1, borderRadius: 4, backgroundColor: cw.tag, color: cw.tagText, overflow: 'hidden' },
  err: { paddingHorizontal: 16, paddingBottom: 8, fontSize: 13, color: cw.danger },
  foot: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 16, paddingTop: 12, borderTopWidth: 1, borderTopColor: cw.line },
  delBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, height: 40, paddingHorizontal: 8 },
  delText: { fontSize: 13.5, fontWeight: '500', color: cw.danger },
  cancel: { height: 40, paddingHorizontal: 16, borderRadius: 8, backgroundColor: cw.chip, justifyContent: 'center' },
  cancelText: { fontSize: 13.5, fontWeight: '500', color: cw.chipText },
  saveBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, height: 40, paddingHorizontal: 16, borderRadius: 8, backgroundColor: cw.accent },
  saveText: { fontSize: 13.5, fontWeight: '600', color: '#fff' },
});
