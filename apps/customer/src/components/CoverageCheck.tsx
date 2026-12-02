// "Do we clean in your area?" — the sign-in screen's area check, before any
// sign-in (web PublicCoverageMap's address checker). Type an address (Google
// suggestions, as in the booking form) or use the phone's location; the pin is
// checked against the coverage zones with the booking form's own rule.
import { Check, Clock, Crosshair, MapPin, Search, X } from 'lucide-react-native';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { CoverageMap } from '@/components/CoverageMap';
import { useT } from '@/lib/i18n';
import { currentAddress } from '@/lib/location';
import { autocomplete, newSessionToken, placeDetails, type PlaceSuggestion } from '@/lib/places';
import { judgeCoverage, useDisplaySettings, type CoverageVerdict, type LatLng } from '@/lib/settings';
import { accent, accentDeep, bf } from '@/lib/theme';

const ink = '#29292f';

export function CoverageCheck({ open, onClose, onSignIn }: { open: boolean; onClose: () => void; onSignIn: () => void }) {
  const { t } = useT();
  const insets = useSafeAreaInsets();
  const cov = useDisplaySettings().data?.coverage ?? null;
  const zones = cov?.zones ?? [];
  const [q, setQ] = useState('');
  const [list, setList] = useState<PlaceSuggestion[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [spot, setSpot] = useState<(LatLng & { label: string }) | null>(null);
  /** A finger is on the map: the panel holds still so the map can pan. */
  const [hold, setHold] = useState(false);
  const session = useRef(newSessionToken());
  const typed = useRef(false);

  // Suggestions while typing (not after a pick fills the box).
  useEffect(() => {
    if (!typed.current) return;
    const text = q.trim();
    if (text.length < 3) return;
    let alive = true;
    const id = setTimeout(() => {
      autocomplete(text, session.current).then(r => { if (alive) setList(r); }).catch(() => {});
    }, 250);
    return () => { alive = false; clearTimeout(id); };
  }, [q]);

  const pick = async (s: PlaceSuggestion) => {
    setList([]); setErr(null); setBusy(true);
    typed.current = false;
    setQ(s.secondary ? `${s.main}, ${s.secondary}` : s.main);
    try {
      const p = await placeDetails(s.placeId, session.current);
      session.current = newSessionToken();
      if (!p) throw new Error(t('We couldn’t find that place. Try a nearby street or postcode.'));
      setSpot({ lat: p.lat, lng: p.lng, label: s.main });
    } catch (e) { setErr((e as Error).message); }
    finally { setBusy(false); }
  };

  const here = async () => {
    setList([]); setErr(null); setBusy(true);
    try {
      const a = await currentAddress();
      typed.current = false;
      setQ(a.address || t('My location'));
      setSpot({ lat: a.lat, lng: a.lng, label: a.city || a.address });
    } catch (e) { setErr(t((e as Error).message)); }
    finally { setBusy(false); }
  };

  const verdict: CoverageVerdict | null = spot ? judgeCoverage(cov, spot) : null;
  const tone = verdict?.kind === 'covered' ? 'good' : verdict?.kind === 'coming_soon' ? 'soon' : 'out';
  const zoneName = verdict && verdict.kind !== 'outside' ? verdict.zoneName.trim() : null;
  const active = zones.filter(z => z.stage === 'active');
  const soon = zones.filter(z => z.stage === 'coming_soon');

  return (
    <Modal visible={open} transparent animationType="slide" statusBarTranslucent onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel={t('Close')} />
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={[styles.sheet, { marginTop: insets.top + 40 }]}>
          <View style={styles.grip} />
          <View style={styles.head}>
            <Text style={styles.title}>{t('Do we clean in your area?')}</Text>
            <Pressable onPress={onClose} style={styles.close} hitSlop={8} accessibilityLabel={t('Close')}>
              <X size={17} color={bf.ink3} strokeWidth={2.6} />
            </Pressable>
          </View>
          <ScrollView scrollEnabled={!hold} contentContainerStyle={[styles.body, { paddingBottom: 16 }]} keyboardShouldPersistTaps="handled">
            <View style={styles.search}>
              <Search size={19} color={bf.muted} />
              <TextInput value={q} onChangeText={v => { typed.current = true; setQ(v); if (v.trim().length < 3) setList([]); }}
                placeholder={t('Type your address or postcode')} placeholderTextColor={bf.muted2}
                style={styles.input} autoCorrect={false} returnKeyType="search" />
              {busy && <ActivityIndicator size="small" color={bf.muted} />}
            </View>
            {list.length > 0 && (
              <View style={styles.sugs}>
                {list.slice(0, 5).map((s, i) => (
                  <Pressable key={s.placeId} onPress={() => pick(s)} style={({ pressed }) => [styles.sug, i > 0 && styles.line, pressed && { backgroundColor: bf.hover }]}>
                    <MapPin size={16} color={bf.muted} />
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text style={styles.sugMain} numberOfLines={1}>{s.main}</Text>
                      {!!s.secondary && <Text style={styles.sugSub} numberOfLines={1}>{s.secondary}</Text>}
                    </View>
                  </Pressable>
                ))}
              </View>
            )}
            <Pressable onPress={here} disabled={busy} style={styles.here} hitSlop={6}>
              <Crosshair size={16} color={accentDeep} strokeWidth={2.2} />
              <Text style={styles.hereText}>{t('Use my current location')}</Text>
            </Pressable>

            {zones.length > 0 && (
              <>
                <CoverageMap zones={zones} height={280} highlight={zoneName}
                  pin={spot ? { lat: spot.lat, lng: spot.lng, tone } : null}
                  onTouching={setHold}
                  onPick={p => { setList([]); setErr(null); typed.current = false; setQ(t('Spot on the map')); setSpot({ ...p, label: '' }); }} />
                <Text style={styles.tip}>{t('Tip: tap anywhere on the map to check that spot.')}</Text>
              </>
            )}

            {!!err && <Text style={styles.err}>{err}</Text>}

            {verdict && (
              <View accessibilityLiveRegion="polite" style={[styles.verdict, tone === 'good' ? styles.vGood : tone === 'soon' ? styles.vSoon : styles.vOut]}>
                <View style={[styles.vIcon, { backgroundColor: tone === 'good' ? '#1f8a5b' : tone === 'soon' ? '#b7791f' : bf.muted }]}>
                  {tone === 'good' ? <Check size={17} color="#fff" strokeWidth={3} /> : tone === 'soon' ? <Clock size={17} color="#fff" strokeWidth={2.6} /> : <X size={17} color="#fff" strokeWidth={2.8} />}
                </View>
                <View style={{ flex: 1, gap: 2 }}>
                  <Text style={[styles.vTitle, { color: tone === 'good' ? '#14532d' : tone === 'soon' ? '#6b4510' : bf.ink }]}>
                    {tone === 'good' ? t('Yes, we clean in {area}!', { area: zoneName ?? '' })
                      : tone === 'soon' ? t('Coming soon to {area}', { area: zoneName ?? '' })
                        : t('We don’t cover this address yet')}
                  </Text>
                  <Text style={[styles.vSub, { color: tone === 'good' ? '#2f6b4a' : tone === 'soon' ? '#7a5418' : bf.muted }]}>
                    {tone === 'good' ? t('Sign in with your phone to book your first visit.')
                      : tone === 'soon' ? t('Sign in now and we can let you know as soon as we start there.')
                        : t('We’re growing. Sign in and message us to ask about your area.')}
                  </Text>
                </View>
              </View>
            )}

            {zones.length > 0 && (
              <View style={styles.chips}>
                {active.map(z => (
                  <View key={z.id} style={[styles.chip, zoneName === z.name.trim() && styles.chipOn]}>
                    <Text style={styles.chipText}>{z.name.trim()}</Text>
                  </View>
                ))}
                {soon.map(z => (
                  <View key={z.id} style={[styles.chip, styles.chipSoon, zoneName === z.name.trim() && styles.chipOn]}>
                    <Text style={[styles.chipText, { color: bf.muted }]}>{`${z.name.trim()} · ${t('soon')}`}</Text>
                  </View>
                ))}
              </View>
            )}
            {!zones.length && <Text style={styles.sub}>{t('Ask us whether we cover your area.')}</Text>}
          </ScrollView>
          <View style={[styles.foot, { paddingBottom: 12 + insets.bottom }]}>
            <Pressable onPress={onSignIn} style={({ pressed }) => [styles.cta, pressed && { opacity: 0.88 }]}>
              <Text style={styles.ctaText}>{t('Sign in to book')}</Text>
            </Pressable>
          </View>
        </KeyboardAvoidingView>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(10,10,12,0.55)', justifyContent: 'flex-end' },
  sheet: { flex: 1, backgroundColor: bf.ground, borderTopLeftRadius: 30, borderTopRightRadius: 30, overflow: 'hidden' },
  grip: { alignSelf: 'center', width: 44, height: 5, borderRadius: 3, backgroundColor: '#d9d2c2', marginTop: 10 },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 20, paddingTop: 12, paddingBottom: 4 },
  title: { flex: 1, fontSize: 23, fontWeight: '800', color: bf.ink, letterSpacing: -0.3 },
  close: { width: 36, height: 36, borderRadius: 18, backgroundColor: '#ece8dd', alignItems: 'center', justifyContent: 'center' },
  body: { paddingHorizontal: 20, paddingTop: 10, gap: 12 },
  search: { flexDirection: 'row', alignItems: 'center', gap: 10, height: 54, paddingHorizontal: 14, borderRadius: 16, backgroundColor: '#fff', borderWidth: 1.5, borderColor: accent },
  input: { flex: 1, fontSize: 16, color: bf.ink, paddingVertical: 0 },
  sugs: { backgroundColor: '#fff', borderRadius: 16, borderWidth: 1, borderColor: bf.line, overflow: 'hidden' },
  sug: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 14, paddingVertical: 11 },
  line: { borderTopWidth: 1, borderTopColor: bf.line },
  sugMain: { fontSize: 15, fontWeight: '600', color: bf.ink },
  sugSub: { fontSize: 13, color: bf.muted },
  here: { flexDirection: 'row', alignItems: 'center', gap: 7, alignSelf: 'flex-start', paddingVertical: 2 },
  hereText: { fontSize: 14.5, fontWeight: '600', color: accentDeep },
  err: { fontSize: 14, color: bf.danger },
  verdict: { flexDirection: 'row', gap: 12, alignItems: 'flex-start', padding: 14, borderRadius: 18, borderWidth: 1 },
  vGood: { backgroundColor: '#e6f4ec', borderColor: '#bfe2cd' },
  vSoon: { backgroundColor: '#fbf0dc', borderColor: '#ecd3a2' },
  vOut: { backgroundColor: '#fff', borderColor: bf.line },
  vIcon: { width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center' },
  vTitle: { fontSize: 16, fontWeight: '800' },
  vSub: { fontSize: 13.5, lineHeight: 19 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  chip: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: 999, backgroundColor: '#fff', borderWidth: 1, borderColor: bf.line },
  chipOn: { borderColor: accentDeep, backgroundColor: '#f6ecd6' },
  chipSoon: { borderStyle: 'dashed', backgroundColor: 'transparent' },
  chipText: { fontSize: 13, fontWeight: '600', color: bf.ink2 },
  sub: { fontSize: 14, color: bf.muted },
  tip: { fontSize: 12.5, color: bf.muted, marginTop: -4 },
  foot: { paddingHorizontal: 20, paddingTop: 10, backgroundColor: bf.ground, borderTopWidth: 1, borderTopColor: bf.line },
  cta: { height: 56, borderRadius: 16, backgroundColor: ink, alignItems: 'center', justifyContent: 'center' },
  ctaText: { color: '#f5f2ea', fontSize: 16.5, fontWeight: '700' },
});
