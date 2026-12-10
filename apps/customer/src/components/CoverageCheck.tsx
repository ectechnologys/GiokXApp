// "Do we clean in your area?" — the sign-in screen's area check, before any
// sign-in (web PublicCoverageMap's address checker). Type an address (Google
// suggestions, as in the booking form) or use the phone's location; the pin is
// checked against the coverage zones with the booking form's own rule.
import { useQuery } from '@tanstack/react-query';
import { Check, Clock, Crosshair, MapPin, Search, X } from 'lucide-react-native';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { DismissKeyboard } from '@/components/DismissKeyboard';
import { CoverageMap } from '@/components/CoverageMap';
import { useT } from '@/lib/i18n';
import { currentAddress } from '@/lib/location';
import { autocomplete, newSessionToken, placeDetails, type PlaceSuggestion } from '@/lib/places';
import { getServices } from '@/lib/booking';
import { judgeCoverage, useDisplaySettings, zoneColor, type CoverageVerdict, type LatLng } from '@/lib/settings';
import { KeyboardBacking } from '@/components/KeyboardBacking';
import { accent, accentDeep, bf } from '@/lib/theme';

const ink = '#29292f';
// Web's emerald / amber / grey answer boxes.
const TINT = {
  covered: { bg: '#ecfdf5', line: '#a7f3d0', ink: '#047857' },
  coming_soon: { bg: '#fffbeb', line: '#fde68a', ink: '#b45309' },
  outside: { bg: '#f9fafb', line: '#e5e7eb', ink: '#4b5563' },
} as const;

/** Web fillNodes: put the values in, each in bold. */
function fill(text: string, vars: Record<string, string>) {
  return text.split(/(\{\w+\})/).map((part, i) => {
    const k = /^\{(\w+)\}$/.exec(part)?.[1];
    return k && k in vars ? <Text key={i} style={{ fontWeight: '700' }}>{vars[k]}</Text> : part;
  });
}

/** The area checker itself: address box, map, answer and area chips. Used in
 * the sign-in sheet and on the Coverage page. */
export function CoverageChecker({ onBook, bookLabel, onTouching, layout = 'sheet' }: { onBook: () => void; bookLabel?: string; onTouching?: (on: boolean) => void; layout?: 'sheet' | 'page' }) {
  const page = layout === 'page';
  const { t } = useT();
  const cov = useDisplaySettings().data?.coverage ?? null;
  const zones = cov?.zones ?? [];
  const [q, setQ] = useState('');
  const [list, setList] = useState<PlaceSuggestion[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [spot, setSpot] = useState<(LatLng & { label: string }) | null>(null);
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

  // Start over: empty box, no pin, the map back on all the areas.
  const clear = () => {
    typed.current = false;
    setQ(''); setList([]); setErr(null); setSpot(null);
    session.current = newSessionToken();
  };

  const verdict: CoverageVerdict | null = spot ? judgeCoverage(cov, spot) : null;
  const tone = verdict?.kind === 'covered' ? 'good' : verdict?.kind === 'coming_soon' ? 'soon' : 'out';
  const zoneName = verdict && verdict.kind !== 'outside' ? verdict.zoneName.trim() : null;
  const services = useQuery({ queryKey: ['services'], queryFn: getServices, staleTime: 5 * 60_000 });
  const svcName = new Map((services.data ?? []).map(x => [x.id, x.name]));

  return (
    <>
      <View style={page ? styles.checkCard : styles.plain}>
      {page && (
        <View style={styles.cardHead}>
          <View style={styles.cardIcon}><Search size={16} color={accentDeep} strokeWidth={2.4} /></View>
          <Text style={styles.cardTitle}>{t('Check your address')}</Text>
        </View>
      )}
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
      <View style={styles.links}>
        <Pressable onPress={here} disabled={busy} style={styles.here} hitSlop={6}>
          <Crosshair size={16} color={accentDeep} strokeWidth={2.2} />
          <Text style={styles.hereText}>{t('Use my current location')}</Text>
        </Pressable>
        {(!!q || !!spot) && (
          <Pressable onPress={clear} style={styles.here} hitSlop={6} accessibilityLabel={t('Clear address')}>
            <X size={16} color={bf.muted} strokeWidth={2.4} />
            <Text style={[styles.hereText, { color: bf.muted }]}>{t('Clear address')}</Text>
          </Pressable>
        )}
      </View>
      </View>

      {zones.length > 0 && (
        <>
          <View style={page && styles.mapCard}>
          <CoverageMap zones={zones} height={280} highlight={zoneName}
            pin={spot ? { lat: spot.lat, lng: spot.lng, tone } : null}
            onTouching={onTouching}
            onPick={p => { setList([]); setErr(null); typed.current = false; setQ(t('Spot on the map')); setSpot({ ...p, label: '' }); }} />
          </View>
          <Text style={styles.tip}>{t('Tip: tap anywhere on the map to check that spot.')}</Text>
        </>
      )}

      {!!err && <Text style={styles.err}>{err}</Text>}

      {verdict && (() => {
        // Web PublicCoverageMap's answer, word for word: the address and
        // zone in bold, and the zone's services when it offers only some.
        const tint = TINT[verdict.kind];
        const address = spot?.label || t('This address');
        const names = verdict.kind === 'covered'
          ? (verdict.zone.service_ids ?? []).map(id => svcName.get(id)).filter(Boolean) : [];
        return (
          <View accessibilityLiveRegion="polite" style={[styles.verdict, { backgroundColor: tint.bg, borderColor: tint.line }]}>
            <View style={[styles.vBadge, { backgroundColor: tint.ink }]}>
              {verdict.kind === 'covered' ? <Check size={15} color="#fff" strokeWidth={3} />
                : verdict.kind === 'coming_soon' ? <Clock size={15} color="#fff" strokeWidth={2.6} />
                  : <X size={15} color="#fff" strokeWidth={3} />}
            </View>
            <Text style={[styles.vText, { color: tint.ink }]}>
              {verdict.kind === 'covered' && <>
                {fill(t('Great news — {address} is inside our {zone} coverage area.'), { address, zone: verdict.zoneName.trim() })}
                {names.length > 0 && <>{' '}{fill(t('Services available here: {services}.'), { services: names.join(', ') })}</>}
                {' '}<Text style={styles.vLink} onPress={onBook}>{bookLabel ?? t('Book now →')}</Text>
              </>}
              {verdict.kind === 'coming_soon' && fill(t('{address} falls in {zone} — we\'re coming to this area soon. Check back shortly!'), { address, zone: verdict.zoneName.trim() })}
              {verdict.kind === 'outside' && fill(t('{address} looks outside our current coverage. We\'re expanding — check back soon.'), { address })}
            </Text>
          </View>
        );
      })()}

      {zones.length > 0 && page && (
        <View style={styles.areaCard}>
          <View style={[styles.cardHead, { paddingHorizontal: 14, paddingBottom: 8 }]}>
            <View style={styles.cardIcon}><MapPin size={16} color={accentDeep} strokeWidth={2.4} /></View>
            <Text style={styles.cardTitle}>{t('Areas we serve')}</Text>
            <Text style={styles.areaCount}>{zones.filter(z => z.stage === 'active').length}</Text>
          </View>
          {zones.map((z, i) => ({ z, i })).sort((a, b) => (a.z.stage === 'active' ? 0 : 1) - (b.z.stage === 'active' ? 0 : 1)).map(({ z, i }) => {
            const on = zoneName === z.name.trim();
            const soon = z.stage === 'coming_soon';
            return (
              <View key={z.id} style={[styles.areaRow, on && { backgroundColor: 'rgba(195,164,111,0.12)' }]}>
                <View style={[styles.areaDot, { backgroundColor: zoneColor(z, i), opacity: soon ? 0.45 : 1 }]} />
                <Text style={[styles.areaName, on && { fontWeight: '800' }]} numberOfLines={1}>{z.name.trim()}</Text>
                {soon
                  ? <Text style={styles.soonTag}>{t('Coming soon')}</Text>
                  : <Text style={styles.liveTag}>{t('Serving')}</Text>}
              </View>
            );
          })}
        </View>
      )}
      {zones.length > 0 && !page && (
        <View style={styles.chips}>
          {zones.map((z, i) => (
            <View key={z.id} style={[styles.chip, zoneName === z.name.trim() && { borderColor: zoneColor(z, i), borderWidth: 1.5 }]}>
              <View style={[styles.dot, { backgroundColor: zoneColor(z, i), opacity: z.stage === 'active' ? 1 : 0.45 }]} />
              <Text style={styles.chipText}>{z.name.trim()}</Text>
              {z.stage === 'coming_soon' && <Text style={styles.soonTag}>{t('Coming soon')}</Text>}
            </View>
          ))}
        </View>
      )}
      {!zones.length && <Text style={styles.sub}>{t('Ask us whether we cover your area.')}</Text>}
    </>
  );
}

export function CoverageCheck({ open, onClose, onSignIn }: { open: boolean; onClose: () => void; onSignIn: () => void }) {
  const { t } = useT();
  const insets = useSafeAreaInsets();
  /** A finger is on the map: the panel holds still so the map can pan. */
  const [hold, setHold] = useState(false);
  return (
    <Modal visible={open} transparent animationType="slide" statusBarTranslucent onRequestClose={onClose}>
      <DismissKeyboard style={styles.backdrop}>
      <KeyboardBacking color={bf.ground} />
      <KeyboardAvoidingView behavior="padding" style={{ flex: 1, justifyContent: 'flex-end' }}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel={t('Close')} />
        <View style={[styles.sheet, { marginTop: insets.top + 6 }]}>
          <View style={styles.grip} />
          <View style={styles.head}>
            <Text style={styles.title}>{t('Do we clean in your area?')}</Text>
            <Pressable onPress={onClose} style={styles.close} hitSlop={8} accessibilityLabel={t('Close')}>
              <X size={17} color={bf.ink3} strokeWidth={2.6} />
            </Pressable>
          </View>
          <ScrollView scrollEnabled={!hold} contentContainerStyle={[styles.body, { paddingBottom: 16 }]} keyboardShouldPersistTaps="handled">
            {open && <CoverageChecker onBook={onSignIn} onTouching={setHold} />}
          </ScrollView>
          <View style={[styles.foot, { paddingBottom: 12 + insets.bottom }]}>
            <Pressable onPress={onSignIn} style={({ pressed }) => [styles.cta, pressed && { opacity: 0.88 }]}>
              <Text style={styles.ctaText}>{t('Sign in to book')}</Text>
            </Pressable>
          </View>
        </View>
      </KeyboardAvoidingView>
      </DismissKeyboard>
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
  links: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  here: { flexDirection: 'row', alignItems: 'center', gap: 7, alignSelf: 'flex-start', paddingVertical: 2 },
  hereText: { fontSize: 14.5, fontWeight: '600', color: accentDeep },
  err: { fontSize: 14, color: bf.danger },
  verdict: { flexDirection: 'row', gap: 8, alignItems: 'flex-start', paddingHorizontal: 16, paddingVertical: 12, borderRadius: 14, borderWidth: 1 },
  vBadge: { width: 24, height: 24, borderRadius: 12, alignItems: 'center', justifyContent: 'center', marginTop: -1 },
  plain: { gap: 12 },
  checkCard: { backgroundColor: '#fff', borderRadius: 20, borderWidth: 1, borderColor: bf.line, padding: 14, gap: 12 },
  cardHead: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  cardIcon: { width: 32, height: 32, borderRadius: 10, backgroundColor: 'rgba(195,164,111,0.16)', alignItems: 'center', justifyContent: 'center' },
  cardTitle: { flex: 1, fontSize: 16, fontWeight: '800', color: bf.ink },
  mapCard: { borderRadius: 20, overflow: 'hidden', borderWidth: 1, borderColor: bf.line, backgroundColor: '#fff' },
  areaCard: { backgroundColor: '#fff', borderRadius: 20, borderWidth: 1, borderColor: bf.line, paddingTop: 14, paddingBottom: 6, gap: 4, overflow: 'hidden' },
  areaCount: { minWidth: 26, textAlign: 'center', fontSize: 12.5, fontWeight: '800', color: '#fff', backgroundColor: ink, borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2, overflow: 'hidden' },
  areaRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 11, borderTopWidth: 1, borderTopColor: bf.line },
  areaDot: { width: 12, height: 12, borderRadius: 6 },
  areaName: { flex: 1, fontSize: 15, fontWeight: '600', color: bf.ink },
  liveTag: { fontSize: 10, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 0.4, color: '#047857', backgroundColor: '#ecfdf5', borderRadius: 999, paddingHorizontal: 7, paddingVertical: 2, overflow: 'hidden' },
  vText: { flex: 1, fontSize: 14.5, lineHeight: 21, fontWeight: '500' },
  vLink: { fontWeight: '700', textDecorationLine: 'underline' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 999, backgroundColor: '#fff', borderWidth: 1, borderColor: bf.line },
  dot: { width: 11, height: 11, borderRadius: 6, borderWidth: 1.5, borderColor: '#fff' },
  soonTag: { fontSize: 10, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 0.4, color: '#d97706', backgroundColor: '#fffbeb', borderRadius: 999, paddingHorizontal: 6, paddingVertical: 1, overflow: 'hidden' },
  chipText: { fontSize: 13, fontWeight: '600', color: bf.ink2 },
  sub: { fontSize: 14, color: bf.muted },
  tip: { fontSize: 12.5, color: bf.muted, marginTop: -4 },
  foot: { paddingHorizontal: 20, paddingTop: 10, backgroundColor: bf.ground, borderTopWidth: 1, borderTopColor: bf.line },
  cta: { height: 56, borderRadius: 16, backgroundColor: ink, alignItems: 'center', justifyContent: 'center' },
  ctaText: { color: '#f5f2ea', fontSize: 16.5, fontWeight: '700' },
});
