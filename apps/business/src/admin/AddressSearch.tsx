// The web's Address box with Google Places Autocomplete (Malaysia only):
// typing edits the text as usual; picking a suggestion fills address,
// postcode, city and the pin.
import { MapPin } from 'lucide-react-native';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { f, Label } from './form';
import { autocomplete, GMAPS_KEY, newSessionToken, placeDetails, type PickedPlace, type PlaceSuggestion } from './places';
import { blue, gray } from './ui';

export function AddressSearch({ value, onChangeText, onPick, label, placeholder, noKeyPlaceholder = 'Address', pinIcon = false }: {
  value: string;
  onChangeText: (v: string) => void;
  onPick: (p: PickedPlace) => void;
  /** Replaces the default "Address" label. */
  label?: ReactNode;
  /** Placeholder (with or without a Maps key); default: 'Start typing an address...' / noKeyPlaceholder. */
  placeholder?: string;
  /** Placeholder when there is no Maps key. */
  noKeyPlaceholder?: string;
  /** The web's MapPin icon inside the box at the left. */
  pinIcon?: boolean;
}) {
  const [focused, setFocused] = useState(false);
  const [typed, setTyped] = useState(false);
  const [list, setList] = useState<PlaceSuggestion[]>([]);
  const [busy, setBusy] = useState(false);
  const session = useRef(newSessionToken());

  // Suggestions follow what is typed (not text set by a pick).
  useEffect(() => {
    if (!typed || !GMAPS_KEY) return;
    const q = value.trim();
    const h = setTimeout(async () => {
      if (q.length < 3) { setList([]); return; }
      try { setList(await autocomplete(q, session.current)); } catch { setList([]); }
    }, 300);
    return () => clearTimeout(h);
  }, [value, typed]);

  const pick = async (s: PlaceSuggestion) => {
    setBusy(true);
    try {
      const p = await placeDetails(s, session.current);
      if (p) onPick(p);
    } finally {
      session.current = newSessionToken();
      setList([]); setTyped(false); setBusy(false);
    }
  };

  const shown = focused && typed && list.length > 0;
  return (
    <View>
      {label ?? <Label>Address</Label>}
      <View>
        {pinIcon && <View pointerEvents="none" style={s.pin}><MapPin size={16} color={gray[400]} strokeWidth={2} /></View>}
        <TextInput value={value} placeholder={placeholder ?? (GMAPS_KEY ? 'Start typing an address...' : noKeyPlaceholder)} placeholderTextColor={gray[400]}
          onChangeText={v => { setTyped(true); onChangeText(v); }}
          onFocus={() => setFocused(true)} onBlur={() => setTimeout(() => setFocused(false), 150)}
          selection={focused ? undefined : { start: 0 }}
          style={[f.input, focused && f.focus, busy && { paddingRight: 36 }, pinIcon && { paddingLeft: 36 }]} />
        {busy && <ActivityIndicator size="small" color={blue} style={{ position: 'absolute', right: 10, top: 10 }} />}
      </View>
      {shown && (
        <View style={s.list}>
          {list.slice(0, 5).map((x, i) => (
            <Pressable key={x.placeId} onPress={() => pick(x)} style={({ pressed }) => [s.item, i > 0 && s.line, pressed && { backgroundColor: gray[50] }]}>
              <Text style={s.main} numberOfLines={1}>{x.main} <Text style={s.secondary}>{x.secondary}</Text></Text>
            </Pressable>
          ))}
          <Text style={s.powered}>powered by Google</Text>
        </View>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  list: {
    marginTop: 4, backgroundColor: '#fff', borderWidth: 1, borderColor: gray[200], borderRadius: 8, overflow: 'hidden',
    shadowColor: '#000', shadowOpacity: 0.12, shadowRadius: 10, shadowOffset: { width: 0, height: 4 }, elevation: 4,
  },
  pin: { position: 'absolute', left: 12, top: 0, bottom: 0, justifyContent: 'center', zIndex: 1 },
  item: { paddingHorizontal: 12, paddingVertical: 10 },
  line: { borderTopWidth: 1, borderTopColor: gray[100] },
  main: { fontSize: 13, fontWeight: '600', color: gray[800] },
  secondary: { fontSize: 13, fontWeight: '400', color: gray[500] },
  powered: { fontSize: 11, color: gray[400], textAlign: 'right', paddingHorizontal: 10, paddingVertical: 4 },
});
