// The phone box's country list (web PhoneInput's picker): every country, in
// English or Chinese, searchable by name, code or dial code; the picked one
// sits on top.
import { getCountries, getCountryCallingCode, type CountryCode } from 'libphonenumber-js';
import { Check, Search, X } from 'lucide-react-native';
import { useMemo, useState } from 'react';
import { FlatList, Modal, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { DismissKeyboard } from '@/components/DismissKeyboard';
import { COUNTRY_NAMES } from '@/lib/countryNames';
import { useT } from '@/lib/i18n';
import { flagOf } from '@/lib/phone';
import { KeyboardBacking } from '@/components/KeyboardBacking';
import { accentDeep, bf } from '@/lib/theme';

const nameEn = (cc: CountryCode) => COUNTRY_NAMES[cc]?.[0] ?? cc;
const nameZh = (cc: CountryCode) => COUNTRY_NAMES[cc]?.[1] ?? nameEn(cc);
const ALL = getCountries().slice().sort((a, b) => nameEn(a).localeCompare(nameEn(b)));

export function countryName(cc: CountryCode, lang: string) {
  return lang === 'zh' ? nameZh(cc) : nameEn(cc);
}

export function CountryPicker({ open, value, onPick, onClose }: {
  open: boolean;
  value: CountryCode;
  onPick: (cc: CountryCode) => void;
  onClose: () => void;
}) {
  const { t, lang } = useT();
  const insets = useSafeAreaInsets();
  const [q, setQ] = useState('');

  const list = useMemo(() => {
    const s = q.trim().toLowerCase();
    const hits = !s ? ALL : ALL.filter(cc =>
      nameEn(cc).toLowerCase().includes(s) || nameZh(cc).includes(s)
      || cc.toLowerCase().includes(s) || getCountryCallingCode(cc).includes(s.replace('+', '')));
    return s ? hits : [value, ...hits.filter(c => c !== value)];
  }, [q, value]);

  const close = () => { setQ(''); onClose(); };

  return (
    <Modal visible={open} transparent animationType="slide" statusBarTranslucent onRequestClose={close}>
      <DismissKeyboard style={styles.backdrop}>
      <KeyboardBacking color={bf.ground} />
      <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
        <Pressable style={StyleSheet.absoluteFill} onPress={close} accessibilityLabel={t('Close')} />
        <View style={[styles.sheet, { marginTop: insets.top + 60, paddingBottom: insets.bottom }]}>
          <View style={styles.head}>
            <Text style={styles.title}>{t('Country code')}</Text>
            <Pressable onPress={close} style={styles.close} hitSlop={8} accessibilityLabel={t('Close')}>
              <X size={18} color={bf.ink3} strokeWidth={2.6} />
            </Pressable>
          </View>
          <View style={styles.search}>
            <Search size={18} color={bf.muted} />
            <TextInput value={q} onChangeText={setQ} placeholder={t('Search country or code…')}
              placeholderTextColor={bf.muted2} style={styles.input} autoCorrect={false} />
          </View>
          <FlatList
            data={list}
            keyExtractor={cc => cc}
            keyboardShouldPersistTaps="handled"
            initialNumToRender={20}
            ListEmptyComponent={<Text style={styles.none}>{t('No country matches')}</Text>}
            renderItem={({ item: cc }) => (
              <Pressable onPress={() => { setQ(''); onPick(cc); }}
                style={({ pressed }) => [styles.row, cc === value && styles.rowOn, pressed && { backgroundColor: bf.hover }]}>
                <Text style={styles.flag}>{flagOf(cc)}</Text>
                <Text style={styles.name} numberOfLines={1}>{countryName(cc, lang)}</Text>
                <Text style={styles.dial}>{`+${getCountryCallingCode(cc)}`}</Text>
                {cc === value && <Check size={17} color={accentDeep} strokeWidth={2.6} />}
              </Pressable>
            )}
          />
        </View>
      </KeyboardAvoidingView>
      </DismissKeyboard>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(10,10,12,0.55)' },
  sheet: { flex: 1, backgroundColor: bf.ground, borderTopLeftRadius: 28, borderTopRightRadius: 28, overflow: 'hidden' },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 20, paddingTop: 18, paddingBottom: 10 },
  title: { fontSize: 21, fontWeight: '800', color: bf.ink },
  close: { width: 34, height: 34, borderRadius: 17, backgroundColor: '#ece8dd', alignItems: 'center', justifyContent: 'center' },
  search: { flexDirection: 'row', alignItems: 'center', gap: 10, height: 48, marginHorizontal: 20, marginBottom: 8, paddingHorizontal: 14, borderRadius: 14, backgroundColor: '#fff', borderWidth: 1, borderColor: bf.line },
  input: { flex: 1, fontSize: 16, color: bf.ink, paddingVertical: 0 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 20, paddingVertical: 13 },
  rowOn: { backgroundColor: '#f6ecd6' },
  flag: { fontSize: 22 },
  name: { flex: 1, fontSize: 15.5, color: bf.ink },
  dial: { fontSize: 14.5, color: bf.muted, fontVariant: ['tabular-nums'] },
  none: { textAlign: 'center', color: bf.muted, paddingVertical: 30, fontStyle: 'italic' },
});
