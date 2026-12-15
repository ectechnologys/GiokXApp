// EN | BM | 中文 pill, the same switch the staff web page has.
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useT, type StaffLang } from '@/lib/i18n';

const OPTS: { v: StaffLang; label: string }[] = [{ v: 'en', label: 'EN' }, { v: 'ms', label: 'BM' }, { v: 'zh', label: '中文' }];

export function LangSwitch() {
  const { lang, setLang } = useT();
  return (
    <View style={s.wrap}>
      {OPTS.map((o) => (
        <Pressable key={o.v} onPress={() => setLang(o.v)} hitSlop={4} style={[s.opt, lang === o.v && s.on]}>
          <Text style={[s.text, lang === o.v && s.textOn]}>{o.label}</Text>
        </Pressable>
      ))}
    </View>
  );
}

const s = StyleSheet.create({
  wrap: { flexDirection: 'row', backgroundColor: '#f3f4f6', borderRadius: 14, padding: 2, gap: 2 },
  opt: { paddingHorizontal: 9, paddingVertical: 3, borderRadius: 12 },
  on: { backgroundColor: '#fff', shadowColor: '#000', shadowOpacity: 0.08, shadowRadius: 2, shadowOffset: { width: 0, height: 1 }, elevation: 1 },
  text: { fontSize: 12, fontWeight: '700', color: '#6b7280' },
  textOn: { color: '#111827' },
});
