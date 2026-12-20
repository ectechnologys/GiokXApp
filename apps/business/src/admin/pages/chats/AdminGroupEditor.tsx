// The office's New / Edit group dialog on the Chats page (web TeamGroupEditor
// as the admin opens it): a copy of the staff app's components/GroupEditor.tsx
// without the office tick (the office is always in), plus the Team group's
// fixed-name "Team members" version. Delete asks first, as the web does.
import { Check, Trash2, Users, X } from 'lucide-react-native';
import { useMemo, useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { cw } from '@/components/chatUi';
import { useT } from '@/lib/chatText';
import { ask } from '../../dialogs';
import type { TeamGroup, TeamMember } from '../../web/teamChat';

export function AdminGroupEditor({ members, group, alwaysIn, fixedName = false, onClose, onSave, onDelete }: {
  members: TeamMember[];
  group: TeamGroup | null;
  /** Who is in every group without being picked. */
  alwaysIn: string;
  /** The Team group: no name field, "Team members" as the title. */
  fixedName?: boolean;
  onClose: () => void;
  onSave: (name: string, ids: string[]) => Promise<void>;
  onDelete?: () => Promise<void>;
}) {
  const { t } = useT();
  const insets = useSafeAreaInsets();
  const [name, setName] = useState(group?.name ?? '');
  const [picked, setPicked] = useState<Set<string>>(() => new Set((group?.member_ids ?? []).filter((id) => members.some((m) => m.id === id))));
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
    try { await onSave(name.trim(), [...picked]); onClose(); } catch (e) { setErr((e as Error).message || t('Could not save')); } finally { setBusy(null); }
  };
  const del = async () => {
    if (!onDelete || busy) return;
    if (!(await ask(t('Delete "{name}"? The group and all its messages are removed for everyone.', { name: group?.name ?? '' })))) return;
    setBusy('delete'); setErr(null);
    try { await onDelete(); onClose(); } catch (e) { setErr((e as Error).message || t('Could not delete')); } finally { setBusy(null); }
  };

  const rows = members;
  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose} statusBarTranslucent navigationBarTranslucent>
      <Pressable style={s.scrim} onPress={onClose} />
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={s.wrap} pointerEvents="box-none">
        <View style={s.sheet}>
          <View style={s.head}>
            <View style={s.headIcon}><Users size={18} color={cw.accent} strokeWidth={2} /></View>
            <Text style={s.title}>{fixedName ? t('Team members') : group ? t('Edit group') : t('New group')}</Text>
            <Pressable onPress={onClose} hitSlop={8} style={s.close} accessibilityLabel={t('Close')}><X size={20} color={cw.sub} /></Pressable>
          </View>
          <View style={s.pad}>
            {fixedName ? (
              <Text style={{ fontSize: 13, color: cw.sub, marginBottom: 8 }}>
                {t("Untick anyone who shouldn't be in")} <Text style={{ fontWeight: '700', color: cw.text }}>{group?.name}</Text>. {t('New team members join it automatically.')}
              </Text>
            ) : (
              <>
                <Text style={s.label}>{t('Group name')}</Text>
                <TextInput value={name} onChangeText={(v) => setName(v.slice(0, 60))} placeholder={t('e.g. Drivers only')} placeholderTextColor={cw.muted} style={s.input} autoFocus={!group} />
              </>
            )}
            <Text style={[s.label, { marginTop: 12 }]}>
              {t('Members')} · {picked.size} {t('picked')} <Text style={{ opacity: 0.8 }}>({alwaysIn})</Text>
            </Text>
            <View style={s.quick}>
              {quick.map(([lbl, ids], i) => (
                <Pressable key={lbl} disabled={i < 3 && ids.length === 0} onPress={() => setPicked(new Set(ids))}
                  style={({ pressed }) => [s.chip, i < 3 && ids.length === 0 && { opacity: 0.4 }, pressed && { opacity: 0.7 }]}>
                  <Text style={s.chipText}>{lbl}</Text>
                </Pressable>
              ))}
            </View>
          </View>
          <ScrollView style={s.list} contentContainerStyle={{ paddingHorizontal: 8, paddingBottom: 8 }}>
            {rows.length === 0 && <Text style={{ paddingHorizontal: 12, paddingVertical: 32, textAlign: 'center', fontSize: 13, color: cw.sub }}>{t('No active team members yet.')}</Text>}
            {rows.map((m) => {
              const on = picked.has(m.id);
              return (
                <Pressable key={m.id} onPress={() => toggle(m.id)}
                  style={({ pressed }) => [s.row, pressed && { backgroundColor: '#f5f8fc' }]}>
                  <View style={[s.box, on && s.boxOn]}>{on && <Check size={14} color="#fff" strokeWidth={3} />}</View>
                  <Text style={s.rowName} numberOfLines={1}>{m.name}</Text>
                  <Text style={s.tag}>{m.role === 'driver' ? t('Driver') : t('Team')}</Text>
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
