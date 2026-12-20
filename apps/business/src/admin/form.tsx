// The web admin's form controls (components/ui): label + input, select,
// textarea and the calendar DateField, for the booking dialogs.
import { addDays, addMonths, endOfMonth, endOfWeek, format, isSameDay, isSameMonth, startOfMonth, startOfWeek } from 'date-fns';
import { CalendarDays, Check, ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react-native';
import { useState, type ReactNode } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View, type TextInputProps } from 'react-native';
import { blue, gray } from './ui';

export function Label({ children }: { children: ReactNode }) {
  return <Text style={f.label}>{children}</Text>;
}
export function ErrorText({ children }: { children?: string }) {
  return children ? <Text style={{ fontSize: 12, color: '#ef4444', marginTop: 4 }}>{children}</Text> : null;
}

// Web lib/noSpace: email fields never hold whitespace; phone fields hold
// digits only (plus one leading "+"). Typed or pasted, they are cleaned first.
const stripSpaces = (v: string) => v.replace(/[\s\u200B-\u200D\uFEFF]+/g, '');
const cleanPhone = (v: string) => { const t = stripSpaces(v); return (t.startsWith('+') ? '+' : '') + t.replace(/\D/g, ''); };

/** The web's Input. An email keyboard (web type="email") or phone keyboard
 *  (web type="tel") cleans what is typed, as the web's Input does. */
export function Input({ label, error, style, ...props }: TextInputProps & { label?: ReactNode; error?: string }) {
  const [focus, setFocus] = useState(false);
  const clean = props.keyboardType === 'email-address' ? stripSpaces : props.keyboardType === 'phone-pad' ? cleanPhone : null;
  const onChangeText = clean && props.onChangeText ? (v: string) => props.onChangeText!(clean(v)) : props.onChangeText;
  return (
    <View style={{ flex: 1 }}>
      {label != null && <Label>{label}</Label>}
      <TextInput
        placeholderTextColor={gray[400]}
        {...props}
        onChangeText={onChangeText}
        onFocus={(e) => { setFocus(true); props.onFocus?.(e); }}
        onBlur={(e) => { setFocus(false); props.onBlur?.(e); }}
        style={[f.input, focus && f.focus, !!error && { borderColor: '#f87171' }, props.multiline && { minHeight: 76, textAlignVertical: 'top' }, style]}
      />
      <ErrorText>{error}</ErrorText>
    </View>
  );
}

export type Opt = { value: string; label: string; disabled?: boolean };

/** A tap-to-open list, the phone version of the web's <select>. */
export function Select({ label, value, options, onChange, placeholder, error, title, compact }: {
  label?: ReactNode; value: string; options: Opt[]; onChange: (v: string) => void
  placeholder?: string; error?: string; title?: string; compact?: boolean
}) {
  const [open, setOpen] = useState(false);
  // Like a browser <select>: a value that is not among the options shows the
  // first option. An explicit placeholder still shows (grey) while the value
  // is empty.
  const found = options.find((o) => o.value === value);
  const empty = value === '' || value == null;
  const cur = found ?? (placeholder !== undefined && empty ? undefined : options[0]);
  return (
    <View style={compact ? undefined : { flex: 1 }}>
      {label != null && <Label>{label}</Label>}
      <Pressable onPress={() => setOpen(true)} style={[f.input, f.row, !!error && { borderColor: '#f87171' }]} accessibilityRole="button">
        <Text style={{ flex: compact ? 0 : 1, fontSize: 14, color: cur ? gray[900] : gray[400] }} numberOfLines={1}>{cur?.label ?? placeholder ?? 'Select…'}</Text>
        <ChevronDown size={16} color={gray[500]} />
      </Pressable>
      <ErrorText>{error}</ErrorText>
      {open && (
        <Modal transparent animationType="fade" visible onRequestClose={() => setOpen(false)}>
          <Pressable style={f.dim} onPress={() => setOpen(false)}>
            <View style={f.sheet}>
              {!!title && <Text style={f.sheetTitle}>{title}</Text>}
              <ScrollView style={{ maxHeight: 420 }}>
                {options.map((o) => (
                  <Pressable key={o.value} disabled={o.disabled}
                    style={({ pressed }) => [f.opt, pressed && { backgroundColor: gray[50] }, o.disabled && { opacity: 0.4 }]}
                    onPress={() => { setOpen(false); if (o.value !== value) onChange(o.value); }}>
                    <Text style={{ flex: 1, fontSize: 15, color: gray[900], fontWeight: o.value === value ? '600' : '400' }}>{o.label}</Text>
                    {o.value === value && <Check size={16} color={blue} />}
                  </Pressable>
                ))}
              </ScrollView>
            </View>
          </Pressable>
        </Modal>
      )}
    </View>
  );
}

const WEEKDAYS = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];

/** A date box that opens a month calendar. By default it reads like the web's
 *  browser date boxes (<input type="date">): "03/05/2026", empty "dd/mm/yyyy".
 *  The web's own DateField (booking forms) shows "Sat, 19 Dec 2026" / "Pick a
 *  date": pass display="EEE, d MMM yyyy" placeholder="Pick a date" for that.
 *  The value is always 'YYYY-MM-DD' or ''. */
export function DateField({ label, value, onChange, placeholder = 'dd/mm/yyyy', display = 'dd/MM/yyyy', error, min, max }: {
  label?: ReactNode; value: string; onChange: (v: string) => void; placeholder?: string; error?: string
  /** date-fns format of the chosen date in the box. */
  display?: string
  /** 'YYYY-MM-DD' bounds, as a browser date input's min / max: days outside can't be picked. */
  min?: string; max?: string
}) {
  const selected = value ? new Date(`${value}T00:00:00`) : null;
  const [open, setOpen] = useState(false);
  const [month, setMonth] = useState(() => startOfMonth(selected ?? new Date()));
  const today = new Date();
  const days: Date[] = [];
  const from = startOfWeek(startOfMonth(month), { weekStartsOn: 1 });
  const to = endOfWeek(endOfMonth(month), { weekStartsOn: 1 });
  for (let d = from; d <= to; d = addDays(d, 1)) days.push(d);
  while (days.length < 42) days.push(addDays(days[days.length - 1], 1));
  const outside = (d: Date) => { const k = format(d, 'yyyy-MM-dd'); return (!!min && k < min) || (!!max && k > max); };
  const pick = (d: Date) => { if (outside(d)) return; onChange(format(d, 'yyyy-MM-dd')); setOpen(false); };
  return (
    <View style={{ flex: 1 }}>
      {label != null && <Label>{label}</Label>}
      <Pressable onPress={() => { setMonth(startOfMonth(selected ?? new Date())); setOpen(true); }}
        style={[f.input, f.row, open && f.focus, !!error && { borderColor: '#f87171' }]}>
        <Text style={{ flex: 1, fontSize: 14, color: selected ? gray[900] : gray[400] }} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8}>
          {selected ? format(selected, display) : placeholder}
        </Text>
        <CalendarDays size={16} color={gray[400]} />
      </Pressable>
      <ErrorText>{error}</ErrorText>
      {open && (
        <Modal transparent animationType="fade" visible onRequestClose={() => setOpen(false)}>
          <Pressable style={f.dim} onPress={() => setOpen(false)}>
            <Pressable style={[f.sheet, { padding: 12, maxWidth: 340 }]} onPress={() => {}}>
              <View style={[f.row, { justifyContent: 'space-between', marginBottom: 8 }]}>
                <Pressable onPress={() => setMonth((m) => addMonths(m, -1))} style={f.nav} accessibilityLabel="Previous month"><ChevronLeft size={16} color={gray[500]} /></Pressable>
                <Text style={{ fontSize: 14, fontWeight: '600', color: gray[900] }}>{format(month, 'MMMM yyyy')}</Text>
                <Pressable onPress={() => setMonth((m) => addMonths(m, 1))} style={f.nav} accessibilityLabel="Next month"><ChevronRight size={16} color={gray[500]} /></Pressable>
              </View>
              <View style={f.grid}>
                {WEEKDAYS.map((w) => <Text key={w} style={f.wd}>{w}</Text>)}
                {days.map((d) => {
                  const inMonth = isSameMonth(d, month);
                  const isSel = !!selected && isSameDay(d, selected);
                  const isToday = isSameDay(d, today);
                  const off = outside(d);
                  return (
                    <Pressable key={d.toISOString()} onPress={() => pick(d)} disabled={off} style={[f.cell, off && { opacity: 0.3 }]}>
                      <View style={[f.day, isSel ? { backgroundColor: blue } : isToday ? { backgroundColor: '#eff6ff' } : null]}>
                        <Text style={{ fontSize: 14, fontWeight: isSel || isToday ? '600' : '400', color: isSel ? '#fff' : isToday ? blue : inMonth ? gray[800] : gray[300] }}>{format(d, 'd')}</Text>
                      </View>
                    </Pressable>
                  );
                })}
              </View>
              <View style={[f.row, { justifyContent: 'space-between', marginTop: 8, paddingTop: 8, borderTopWidth: 1, borderTopColor: gray[100] }]}>
                <Pressable onPress={() => { onChange(''); setOpen(false); }} hitSlop={8}><Text style={{ fontSize: 12, fontWeight: '500', color: gray[500] }}>Clear</Text></Pressable>
                <Pressable onPress={() => pick(today)} disabled={outside(today)} hitSlop={8}><Text style={{ fontSize: 12, fontWeight: '600', color: blue }}>Today</Text></Pressable>
              </View>
            </Pressable>
          </Pressable>
        </Modal>
      )}
    </View>
  );
}

export const f = StyleSheet.create({
  label: { fontSize: 14, fontWeight: '500', color: gray[700], marginBottom: 6 },
  input: { borderWidth: 1, borderColor: gray[200], borderRadius: 8, paddingHorizontal: 12, paddingVertical: 9, fontSize: 14, color: gray[900], backgroundColor: '#fff' },
  focus: { borderColor: blue },
  row: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  dim: { flex: 1, backgroundColor: 'rgba(0,0,0,0.3)', alignItems: 'center', justifyContent: 'center', padding: 24 },
  sheet: { width: '100%', maxWidth: 360, backgroundColor: '#fff', borderRadius: 14, overflow: 'hidden', paddingBottom: 6 },
  sheetTitle: { fontSize: 11, fontWeight: '600', color: gray[500], letterSpacing: 0.5, paddingHorizontal: 16, paddingTop: 14, paddingBottom: 6 },
  opt: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 13 },
  nav: { width: 32, height: 32, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
  grid: { flexDirection: 'row', flexWrap: 'wrap' },
  wd: { width: `${100 / 7}%`, textAlign: 'center', fontSize: 11, fontWeight: '600', color: gray[400], paddingVertical: 4 },
  cell: { width: `${100 / 7}%`, alignItems: 'center', paddingVertical: 1 },
  day: { width: 36, height: 36, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
});
