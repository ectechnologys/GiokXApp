// Settings → Website → Sections: the web's SectionsManager, SectionEditor,
// SizeSlider, TextField, ItemListEditor, GalleryEditor and FieldLangToggle
// (SettingsPage.tsx / components/FieldLangToggle.tsx). Same data, same texts.
// Phone changes: section rows drag by the ≡ handle as on the web (hold it,
// then drag; the order is saved once, on release) and also keep up / down
// arrows as the touch fallback; range inputs are a touch slider with the same
// min / max / step.
import { Ban, ChevronDown, ChevronUp, Compass, Eye, FileEdit, Plus, Trash2, X } from 'lucide-react-native';
import { useRef, useState } from 'react';
import {
  KeyboardAvoidingView, Modal as RNModal, PanResponder, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View, type LayoutChangeEvent,
} from 'react-native';
import { Image } from 'expo-image';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { gray, useKeyboardHeight } from '../../ui';
import { useSettings } from '../../web/data';
import { resolveKit, SECTION_LIBRARY, type SectionType, type SectionVariant, type SiteSection } from '../../web/tenantSite';
import { c, SiteImageUpload } from './common';

// ─── Range slider (web <input type="range">) ─────────────────────────────────

/** A touch slider (PanResponder): tap or drag the thumb along the track.
 *  `onChange` fires on every step while dragging, `onCommit` once on release. */
export function RangeSlider({ min, max, step, value, onChange, onCommit, color = gray[900] }: {
  min: number; max: number; step: number; value: number; onChange?: (v: number) => void; onCommit?: (v: number) => void; color?: string
}) {
  const [w, setW] = useState(0);
  const ref = useRef<any>(null);
  // Latest props for the responder, which is made once.
  const p = useRef({ min, max, step, value, onChange, onCommit, w });
  p.current = { min, max, step, value, onChange, onCommit, w };
  const x0 = useRef(0);
  const last = useRef(value);
  const at = (pageX: number) => {
    const { min, max, step, value, w } = p.current;
    if (w <= 0) return value;
    const f = Math.min(1, Math.max(0, (pageX - x0.current) / w));
    const v = Math.round((min + f * (max - min)) / step) * step;
    return Math.min(max, Math.max(min, v));
  };
  const emit = (v: number) => { if (v !== last.current) { last.current = v; p.current.onChange?.(v); } };
  const pan = useRef(PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onMoveShouldSetPanResponder: () => true,
    onPanResponderTerminationRequest: () => false,
    onShouldBlockNativeResponder: () => true,
    onPanResponderGrant: (e) => {
      last.current = p.current.value;
      const px = e.nativeEvent.pageX;
      // Where the track starts on screen (the page may have scrolled since layout).
      ref.current?.measureInWindow((x: number) => { x0.current = x; emit(at(px)); });
    },
    onPanResponderMove: (_e, g) => emit(at(g.moveX)),
    onPanResponderRelease: (_e, g) => { const v = at(g.moveX || g.x0); emit(v); p.current.onCommit?.(v); },
    onPanResponderTerminate: () => { p.current.onCommit?.(last.current); },
  })).current;
  const pct = max > min ? (Math.min(max, Math.max(min, value)) - min) / (max - min) : 0;
  return (
    <View ref={ref} style={{ flex: 1, height: 28, justifyContent: 'center' }}
      onLayout={(e: LayoutChangeEvent) => { setW(e.nativeEvent.layout.width); ref.current?.measureInWindow((x: number) => { x0.current = x; }); }}
      accessibilityRole="adjustable" accessibilityValue={{ min, max, now: value }}
      accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
      onAccessibilityAction={(e) => {
        const v = Math.min(max, Math.max(min, value + (e.nativeEvent.actionName === 'increment' ? step : -step)));
        onChange?.(v); onCommit?.(v);
      }}
      {...pan.panHandlers}>
      <View style={{ height: 4, borderRadius: 2, backgroundColor: gray[200] }}>
        <View style={{ width: `${pct * 100}%`, height: 4, borderRadius: 2, backgroundColor: color }} />
      </View>
      <View pointerEvents="none" style={{ position: 'absolute', left: Math.max(0, pct * w - 9), width: 18, height: 18, borderRadius: 9, backgroundColor: '#fff', borderWidth: 2, borderColor: color }} />
    </View>
  );
}

// ─── FieldLangToggle (components/FieldLangToggle.tsx) ────────────────────────

export type FieldLang = 'en' | 'zh';

export function FieldLangToggle({ lang, onChange, filled, what = 'name and description' }: {
  lang: FieldLang; onChange: (l: FieldLang) => void
  /** Whether any Chinese text is filled in — shows a dot on the 中文 tab. */
  filled?: boolean
  /** What the 中文 side holds, for the hint line. */
  what?: string
}) {
  const btn = (l: FieldLang, label: string) => (
    <Pressable onPress={() => onChange(l)} accessibilityState={{ selected: lang === l }}
      style={{ paddingHorizontal: 12, paddingVertical: 4, borderRadius: 999, backgroundColor: lang === l ? gray[900] : 'transparent' }}>
      <Text style={{ fontSize: 12, fontWeight: '600', color: lang === l ? '#fff' : gray[500] }}>{label}</Text>
      {l === 'zh' && filled && lang !== 'zh' && (
        <View style={{ position: 'absolute', top: -2, right: -2, width: 8, height: 8, borderRadius: 4, backgroundColor: '#3b82f6' }} />
      )}
    </Pressable>
  );
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
      <Text style={{ flex: 1, fontSize: 12, color: gray[500], lineHeight: 16 }}>
        {lang === 'zh'
          ? 'Chinese text: customers see it when they switch to 中文. Leave blank to show the English.'
          : `Switch to 中文 to type the Chinese ${what}.`}
      </Text>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 2, borderRadius: 999, borderWidth: 1, borderColor: gray[200], backgroundColor: '#fff', padding: 2 }}>
        {btn('en', 'EN')}
        {btn('zh', '中文')}
      </View>
    </View>
  );
}

// ─── SITE BUILDER: Sections manager ──────────────────────────────────────────

/** The ≡ handle: hold it (~0.25 s), then drag up or down. */
function DragHandle({ onStart, onMove, onEnd }: { onStart: () => void; onMove: (dy: number) => void; onEnd: () => void }) {
  const cb = useRef({ onStart, onMove, onEnd });
  cb.current = { onStart, onMove, onEnd };
  const st = useRef<{ timer: ReturnType<typeof setTimeout> | null; active: boolean; y0: number }>({ timer: null, active: false, y0: 0 });
  const stop = () => {
    const x = st.current;
    if (x.timer) clearTimeout(x.timer);
    x.timer = null;
    if (x.active) { x.active = false; cb.current.onEnd(); }
  };
  const pan = useRef(PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onMoveShouldSetPanResponder: () => true,
    onPanResponderTerminationRequest: () => !st.current.active,
    onShouldBlockNativeResponder: () => true,
    onPanResponderGrant: (_e, g) => {
      const x = st.current;
      x.y0 = g.y0;
      x.timer = setTimeout(() => { x.timer = null; x.active = true; cb.current.onStart(); }, 250);
    },
    onPanResponderMove: (_e, g) => {
      const x = st.current;
      if (x.active) cb.current.onMove(g.moveY - x.y0);
      else if (Math.abs(g.dy) > 8 || Math.abs(g.dx) > 8) { if (x.timer) clearTimeout(x.timer); x.timer = null; }
    },
    onPanResponderRelease: stop,
    onPanResponderTerminate: stop,
  })).current;
  return (
    <View {...pan.panHandlers} hitSlop={6} accessibilityLabel="Drag to reorder" style={{ paddingHorizontal: 4, paddingVertical: 6 }}>
      <Text style={{ fontSize: 16, lineHeight: 16, color: gray[300] }}>≡</Text>
    </View>
  );
}

export function SectionsManager({ tenantId, site, onUpdate }: { tenantId: string; site: { sections: SiteSection[]; template?: string }; onUpdate: (s: SiteSection[]) => void }) {
  // While a row is being dragged the order lives here, and is saved on release.
  const [dragOrder, setDragOrder] = useState<SiteSection[] | null>(null);
  const sections = dragOrder ?? site.sections;
  const [addOpen, setAddOpen] = useState(false);
  // Row positions in the list (from onLayout), for working out where a dragged row is.
  const rowsAt = useRef(new Map<string, { y: number; h: number }>());
  const [drag, setDrag] = useState<{ id: string; startY: number; dy: number } | null>(null);
  const dragRef = useRef(drag);
  dragRef.current = drag;
  const orderRef = useRef(sections);
  orderRef.current = sections;
  const startDrag = (id: string) => {
    const at = rowsAt.current.get(id);
    setDragOrder(site.sections);
    setDrag({ id, startY: at?.y ?? 0, dy: 0 });
  };
  const moveDrag = (dy: number) => {
    const d = dragRef.current;
    if (!d) return;
    const list = orderRef.current;
    const i = list.findIndex(s => s.id === d.id);
    const me = rowsAt.current.get(d.id);
    if (i < 0 || !me) { setDrag({ ...d, dy }); return; }
    const centre = d.startY + dy + me.h / 2;
    const swap = (j: number) => {
      const other = rowsAt.current.get(list[j].id);
      if (!other) return false;
      const past = j > i ? centre > other.y + other.h / 2 : centre < other.y + other.h / 2;
      if (!past) return false;
      const next = [...list];
      const [item] = next.splice(i, 1);
      next.splice(j, 0, item);
      // Where the two rows now sit, until onLayout says so.
      if (j > i) { rowsAt.current.set(list[j].id, { ...other, y: me.y }); rowsAt.current.set(d.id, { ...me, y: me.y + other.h + 6 }); }
      else { rowsAt.current.set(d.id, { ...me, y: other.y }); rowsAt.current.set(list[j].id, { ...other, y: other.y + me.h + 6 }); }
      orderRef.current = next;
      setDragOrder(next);
      return true;
    };
    const moved = i + 1 < list.length && swap(i + 1);
    if (!moved && i > 0) swap(i - 1);
    setDrag({ ...d, dy });
  };
  const endDrag = () => {
    const order = orderRef.current;
    const changed = order.map(s => s.id).join() !== site.sections.map(s => s.id).join();
    setDrag(null);
    setDragOrder(null);
    if (changed) onUpdate(order);
  };
  const [editIdx, setEditIdx] = useState<number | null>(null);
  const editSection = editIdx !== null ? sections[editIdx] : null;

  const move = (from: number, to: number) => {
    if (to < 0 || to >= sections.length || from === to) return;
    const next = [...sections];
    const [item] = next.splice(from, 1);
    next.splice(to, 0, item);
    onUpdate(next);
  };
  const toggleVisible = (i: number) => onUpdate(sections.map((s, idx) => idx === i ? { ...s, visible: !s.visible } : s));
  const setVariant   = (i: number, v: SectionVariant) => onUpdate(sections.map((s, idx) => idx === i ? { ...s, variant: v } : s));
  const remove       = (i: number) => onUpdate(sections.filter((_, idx) => idx !== i));
  // Sections eligible for the top-bar menu by default. Hero / bookingCta are
  // always excluded from nav (they're the destination, not a link).
  const NAV_ELIGIBLE: SectionType[] = ['whyUs', 'about', 'services', 'process', 'testimonials', 'faq', 'gallery', 'pricing', 'team', 'contact', 'policy'];
  const isInNav = (s: SiteSection) => s.data?.showInNav === undefined
    ? NAV_ELIGIBLE.includes(s.type)
    : !!s.data.showInNav;
  const toggleInNav = (i: number) => onUpdate(sections.map((s, idx) =>
    idx === i ? { ...s, data: { ...s.data, showInNav: !isInNav(s) } } : s));
  const navCount = sections.filter(s => s.visible && isInNav(s)).length;
  const add = (type: SectionType) => {
    const def = SECTION_LIBRARY[type];
    const newSection: SiteSection = {
      id: Math.random().toString(36).slice(2, 10),
      type, variant: 'A', visible: true, data: { ...def.defaultData },
    };
    onUpdate([...sections, newSection]);
    setAddOpen(false);
  };

  return (
    <View style={{ gap: 6 }}>
      {sections.map((s, i) => {
        const def = SECTION_LIBRARY[s.type];
        if (!def) return null;  // unknown type from a newer build — skip, don't crash
        const nav = isInNav(s);
        const dragging = drag?.id === s.id;
        const shift = dragging ? drag.startY + drag.dy - (rowsAt.current.get(s.id)?.y ?? drag.startY) : 0;
        return (
          <View key={s.id}
            onLayout={e => { rowsAt.current.set(s.id, { y: e.nativeEvent.layout.y, h: e.nativeEvent.layout.height }); }}
            style={[w.row, !s.visible && { opacity: 0.5 }, dragging && w.rowDrag, dragging && { transform: [{ translateY: shift }] }]}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <DragHandle onStart={() => startDrag(s.id)} onMove={moveDrag} onEnd={endDrag} />
              <View style={{ alignItems: 'center' }}>
                <Pressable onPress={() => move(i, i - 1)} disabled={i === 0} hitSlop={4} accessibilityLabel="Move up" style={{ opacity: i === 0 ? 0.3 : 1 }}>
                  <ChevronUp size={14} color={gray[400]} />
                </Pressable>
                <Pressable onPress={() => move(i, i + 1)} disabled={i === sections.length - 1} hitSlop={4} accessibilityLabel="Move down" style={{ opacity: i === sections.length - 1 ? 0.3 : 1 }}>
                  <ChevronDown size={14} color={gray[400]} />
                </Pressable>
              </View>
              <View style={w.emoji}><Text style={{ fontSize: 16 }}>{def.icon}</Text></View>
              <View style={{ flex: 1, minWidth: 0 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  <Text style={{ fontSize: 12, fontWeight: '600', color: gray[900], flexShrink: 1 }} numberOfLines={1}>{s.data?.heading || def.label}</Text>
                  {def.autoPopulated && <Text style={w.auto}>AUTO</Text>}
                </View>
                <Text style={{ fontSize: 10, color: gray[500] }} numberOfLines={1}>{def.label} · {def.description}</Text>
              </View>
            </View>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 8, justifyContent: 'flex-end' }}>
              {/* Variant picker (A / B / C) */}
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 2, backgroundColor: gray[100], borderRadius: 6, padding: 2, marginRight: 'auto' }}>
                {(['A', 'B', 'C'] as const).map(v => (
                  <Pressable key={v} onPress={() => setVariant(i, v)} style={[{ borderRadius: 4, paddingHorizontal: 9, paddingVertical: 3 }, s.variant === v && w.variantOn]}>
                    <Text style={{ fontSize: 11, fontWeight: '700', color: s.variant === v ? gray[900] : gray[500] }}>{v}</Text>
                  </Pressable>
                ))}
              </View>
              <Pressable onPress={() => toggleInNav(i)} hitSlop={4} accessibilityLabel={nav ? 'In top bar — tap to remove' : 'Not in top bar — tap to add'}
                style={[w.icon, nav && { backgroundColor: '#eff6ff', borderWidth: 1, borderColor: '#dbeafe' }]}>
                <Compass size={15} color={nav ? '#2563eb' : gray[300]} strokeWidth={2} />
              </Pressable>
              <Pressable onPress={() => setEditIdx(i)} hitSlop={4} style={w.icon}
                accessibilityLabel={def.autoPopulated ? 'Edit heading (content comes from your data)' : 'Edit content'}>
                <FileEdit size={15} color={gray[600]} strokeWidth={2} />
              </Pressable>
              <Pressable onPress={() => toggleVisible(i)} hitSlop={4} style={w.icon} accessibilityLabel={s.visible ? 'Hide section' : 'Show section'}>
                {s.visible ? <Eye size={16} color={gray[600]} strokeWidth={2} /> : <Ban size={16} color={gray[400]} strokeWidth={2} />}
              </Pressable>
              <Pressable onPress={() => remove(i)} hitSlop={4} style={w.icon} accessibilityLabel="Remove">
                <Trash2 size={15} color={gray[400]} strokeWidth={2} />
              </Pressable>
            </View>
          </View>
        );
      })}

      {/* Tiny meta line: explains the compass toggle + flags the 5-link cap. */}
      <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 6, paddingHorizontal: 4, paddingTop: 4 }}>
        <Compass size={12} color={gray[400]} strokeWidth={2} style={{ marginTop: 1 }} />
        <Text style={{ flex: 1, fontSize: 10, color: gray[400] }}>
          Tap the compass to show a section in the top bar menu. Hold ≡ and drag, or use the arrows, to reorder.
          {navCount > 5 && <Text style={{ color: '#d97706', fontWeight: '600' }}> · Only the first 5 will appear.</Text>}
        </Text>
      </View>

      {editSection !== null && editIdx !== null && (
        <SectionEditor
          tenantId={tenantId}
          section={editSection}
          templateKey={resolveKit(site.template).key}
          onSave={data => { onUpdate(sections.map((s, idx) => idx === editIdx ? { ...s, data } : s)); setEditIdx(null); }}
          onClose={() => setEditIdx(null)}
        />
      )}

      {/* Add section dropdown */}
      <View style={{ paddingTop: 8 }}>
        <Pressable onPress={() => setAddOpen(o => !o)} style={({ pressed }) => [w.addBtn, pressed && { backgroundColor: gray[100] }]}>
          <Plus size={14} color={gray[700]} strokeWidth={2.5} />
          <Text style={{ fontSize: 12, fontWeight: '600', color: gray[700] }}>Add section</Text>
        </Pressable>
        {addOpen && (
          <View style={w.addMenu}>
            {(Object.entries(SECTION_LIBRARY) as Array<[SectionType, typeof SECTION_LIBRARY[SectionType]]>).map(([type, def]) => (
              <Pressable key={type} onPress={() => add(type)} style={({ pressed }) => [w.addItem, pressed && { backgroundColor: gray[50] }]}>
                <Text style={{ fontSize: 16 }}>{def.icon}</Text>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={{ fontSize: 12, fontWeight: '600', color: gray[900] }}>{def.label}</Text>
                  <Text style={{ fontSize: 10, color: gray[500] }} numberOfLines={1}>{def.description}</Text>
                </View>
              </Pressable>
            ))}
          </View>
        )}
      </View>
    </View>
  );
}

// ─── SECTION EDITOR MODAL ────────────────────────────────────────────────────

// Titles each section type can carry in Chinese (key, label, textarea?). Keys
// must be in custI18n SITE_ZH_KEYS so the landing page swaps them in.
const SECTION_ZH_FIELDS: Record<string, Array<[string, string, boolean?]>> = {
  hero:       [['eyebrow', 'Eyebrow'], ['heading', 'Heading'], ['sub', 'Sub-heading', true], ['ctaLabel', 'CTA button label'], ['panelTitle', 'Services panel title'], ['panelCta', 'Services panel button']],
  about:      [['eyebrow', 'Eyebrow'], ['heading', 'Heading']],
  whyUs:      [['heading', 'Heading'], ['sub', 'Sub-heading', true]],
  process:    [['heading', 'Heading'], ['sub', 'Sub-heading', true]],
  gallery:    [['heading', 'Heading']],
  faq:        [['heading', 'Heading']],
  policy:     [['heading', 'Heading']],
  bookingCta: [['ctaLabel', 'CTA button label'], ['sub', 'Sub-text']],
  _default:   [['heading', 'Heading'], ['sub', 'Sub-text'], ['navLabel', 'Nav label']],
};

function SectionEditor({ tenantId, section, templateKey, onSave, onClose }: {
  tenantId: string
  section: SiteSection
  templateKey: string
  onSave: (data: Record<string, any>) => void
  onClose: () => void
}) {
  const insets = useSafeAreaInsets();
  const kb = useKeyboardHeight();
  const [draft, setDraft] = useState<Record<string, any>>({ ...section.data });
  const set = (k: string, v: any) => setDraft(d => ({ ...d, [k]: v }));
  // EN | 中文: on 中文 the editor shows only this section's titles, saved as
  // heading_zh, sub_zh, … next to the English ones (customers in 中文 see them).
  const { data: tenantCfg } = useSettings(tenantId);
  // Settings → General → Chinese Language Switch off: no 中文 side here either.
  const zhOn = (tenantCfg as any)?.customer_chinese_enabled !== false;
  const [fieldLang, setFieldLang] = useState<FieldLang>('en');
  const zh = zhOn && fieldLang === 'zh';
  const zhFields = SECTION_ZH_FIELDS[section.type] ?? SECTION_ZH_FIELDS._default;
  const zhFilled = zhFields.some(([k]) => String(draft[`${k}_zh`] ?? '').trim());
  const def = SECTION_LIBRARY[section.type] ?? { icon: '📄', label: section.type, description: '' };
  const live = (t: string) => section.type === t;

  return (
    <RNModal transparent animationType="fade" visible onRequestClose={onClose}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1, paddingBottom: Platform.OS === 'android' ? kb : 0 }}>
        <View style={[c.dim, { backgroundColor: 'rgba(0,0,0,0.4)', paddingTop: insets.top + 16, paddingBottom: insets.bottom + 16 }]}>
          <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
          <View style={[c.box, { maxWidth: 672 }]}>
            <View style={w.edHead}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1, minWidth: 0 }}>
                <Text style={{ fontSize: 24 }}>{def.icon}</Text>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={{ fontWeight: '700', fontSize: 14, color: gray[900] }}>Edit {def.label}</Text>
                  <Text style={{ fontSize: 11, color: gray[500] }}>{def.description}</Text>
                </View>
              </View>
              <Pressable onPress={onClose} hitSlop={8} style={{ padding: 6 }} accessibilityLabel="Close"><X size={16} color={gray[400]} /></Pressable>
            </View>

            <ScrollView style={{ flexShrink: 1 }} contentContainerStyle={{ paddingHorizontal: 16, paddingVertical: 20, gap: 16 }} keyboardShouldPersistTaps="handled">
              {zhOn && <FieldLangToggle lang={fieldLang} onChange={setFieldLang} filled={zhFilled} what="section titles" />}

              {zh ? (
                <>
                  {zhFields.map(([k, label, textarea]) => (
                    <TextField key={k} label={`${label} (中文)`} value={draft[`${k}_zh`] ?? ''} onChange={v => set(`${k}_zh`, v)}
                      textarea={textarea} rows={2}
                      placeholder={String(draft[k] ?? '').trim() || 'Blank in English'} />
                  ))}
                  <Text style={{ fontSize: 11, color: gray[400] }}>Only the titles switch to Chinese. Lists, body text and photos stay as typed in EN.</Text>
                </>
              ) : (<>
                {live('hero') && (
                  <>
                    <TextField label="Heading" value={draft.heading ?? ''} onChange={v => set('heading', v)} />
                    <SizeSlider label="Heading size" value={draft.headingScale ?? 100} onChange={v => set('headingScale', v)} />
                    <TextField label="Sub-heading" value={draft.sub ?? ''} onChange={v => set('sub', v)} textarea />
                    <SizeSlider label="Sub-heading size" value={draft.subScale ?? 100} onChange={v => set('subScale', v)} />
                    <TextField label="CTA button label" value={draft.ctaLabel ?? ''} onChange={v => set('ctaLabel', v)} />
                    <SizeSlider label="Button text size" value={draft.ctaScale ?? 100} onChange={v => set('ctaScale', v)} />
                    <SiteImageUpload tenantId={tenantId} kind="hero" label="Cover photo"
                      value={draft.coverPhoto} onChange={v => set('coverPhoto', v)} />
                    {!!draft.coverPhoto && (
                      <View>
                        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
                          <Text style={{ fontSize: 12, fontWeight: '600', color: gray[700] }}>Cover photo overlay</Text>
                          <Text style={{ fontSize: 11, fontWeight: '600', color: gray[700], fontVariant: ['tabular-nums'] }}>{draft.coverDim ?? 55}%</Text>
                        </View>
                        <RangeSlider min={0} max={90} step={5} value={draft.coverDim ?? 55} onChange={v => set('coverDim', v)} />
                        <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 2 }}>
                          <Text style={{ fontSize: 10, color: gray[400] }}>Brighter photo</Text><Text style={{ fontSize: 10, color: gray[400] }}>Darker (clearer text)</Text>
                        </View>
                      </View>
                    )}

                    <View style={{ paddingTop: 12, marginTop: 4, borderTopWidth: 1, borderTopColor: gray[100] }}>
                      <Text style={{ fontSize: 11, fontWeight: '600', color: gray[500], letterSpacing: 0.5, marginBottom: 12 }}>TEMPLATE ACCENTS</Text>
                      <TextField label="Eyebrow" value={draft.eyebrow ?? ''} onChange={v => set('eyebrow', v)}
                        hint="Small label above the headline. Leave blank to hide it." />
                      {templateKey === 'aurora' && (
                        <>
                          <View style={{ marginTop: 16 }}>
                            <ItemListEditor
                              label="Highlights"
                              items={draft.stats ?? []}
                              onChange={items => set('stats', items)}
                              template={{ value: 'Free', label: 'rescheduling' }}
                              fields={[
                                { key: 'value', label: 'Value', hint: 'e.g. 60s' },
                                { key: 'label', label: 'Label', hint: 'e.g. to book' },
                              ]}
                            />
                          </View>
                          <View style={{ marginTop: 16, flexDirection: 'row', gap: 12 }}>
                            <View style={{ flex: 1 }}><TextField label="Services panel title" value={draft.panelTitle ?? ''} onChange={v => set('panelTitle', v)} /></View>
                            <View style={{ flex: 1 }}><TextField label="Services panel button" value={draft.panelCta ?? ''} onChange={v => set('panelCta', v)} /></View>
                          </View>
                        </>
                      )}
                      {templateKey === 'boutique' && (
                        <View style={{ marginTop: 16 }}>
                          <ItemListEditor
                            label="Tags"
                            items={draft.chips ?? []}
                            onChange={items => set('chips', items)}
                            template={{ label: 'Local team' }}
                            fields={[{ key: 'label', label: 'Tag' }]}
                          />
                        </View>
                      )}
                      {(templateKey === 'noir' || templateKey === 'minimal') && (
                        <View style={{ marginTop: 16 }}>
                          <ItemListEditor
                            label={templateKey === 'noir' ? 'Ticker items' : 'Marquee items'}
                            items={draft.ticker ?? []}
                            onChange={items => set('ticker', items)}
                            template={{ label: 'New item' }}
                            fields={[{ key: 'label', label: 'Item' }]}
                          />
                          <Text style={{ fontSize: 10, color: gray[400], marginTop: 4 }}>Leave empty to auto-scroll your service names.</Text>
                        </View>
                      )}
                      {templateKey === 'editorial' && (
                        <View style={{ marginTop: 16, flexDirection: 'row', gap: 12 }}>
                          <View style={{ flex: 1 }}><TextField label="Monogram" value={draft.monogram ?? ''} onChange={v => set('monogram', v)}
                            hint="Large faint letter behind the hero." /></View>
                          <View style={{ flex: 1 }}><TextField label="Flourish" value={draft.flourish ?? ''} onChange={v => set('flourish', v)}
                            hint="Decorative symbol, e.g. ✦" /></View>
                        </View>
                      )}
                    </View>
                  </>
                )}

                {live('about') && (
                  <>
                    <TextField label="Heading" value={draft.heading ?? ''} onChange={v => set('heading', v)} />
                    <TextField label="Eyebrow" value={draft.eyebrow ?? ''} onChange={v => set('eyebrow', v)} />
                    <TextField label="Body" value={draft.body ?? ''} onChange={v => set('body', v)} textarea rows={6} />
                    <SiteImageUpload tenantId={tenantId} kind="about" label="Side photo"
                      value={draft.imageUrl} onChange={v => set('imageUrl', v)} />
                  </>
                )}

                {live('whyUs') && (
                  <>
                    <TextField label="Heading" value={draft.heading ?? ''} onChange={v => set('heading', v)} />
                    <TextField label="Sub-heading" value={draft.sub ?? ''} onChange={v => set('sub', v)} textarea
                      hint="Line shown under the heading." />
                    <ItemListEditor
                      label="Features"
                      items={draft.items ?? []}
                      onChange={items => set('items', items)}
                      template={{ heading: 'Easy scheduling', body: 'Book a slot in under a minute.', icon: 'calendar' }}
                      fields={[
                        { key: 'heading', label: 'Title' },
                        { key: 'body',    label: 'Description', textarea: true },
                        { key: 'icon',    label: 'Icon', hint: 'calendar · clock · shield · check' },
                      ]}
                    />
                  </>
                )}

                {live('gallery') && (
                  <>
                    <TextField label="Heading" value={draft.heading ?? ''} onChange={v => set('heading', v)} />
                    <GalleryEditor tenantId={tenantId} images={draft.images ?? []} onChange={imgs => set('images', imgs)} />
                  </>
                )}

                {live('faq') && (
                  <>
                    <TextField label="Heading" value={draft.heading ?? ''} onChange={v => set('heading', v)} />
                    <ItemListEditor
                      label="Questions"
                      items={draft.items ?? []}
                      onChange={items => set('items', items)}
                      template={{ q: 'How do I book?', a: 'Tap the Book button and pick a slot.' }}
                      fields={[
                        { key: 'q', label: 'Question' },
                        { key: 'a', label: 'Answer', textarea: true },
                      ]}
                    />
                  </>
                )}

                {live('policy') && (
                  <>
                    <TextField label="Heading" value={draft.heading ?? ''} onChange={v => set('heading', v)} />
                    <ItemListEditor
                      label="Policy items"
                      items={draft.items ?? []}
                      onChange={items => set('items', items)}
                      template={{ title: 'New policy', body: '' }}
                      fields={[
                        { key: 'title', label: 'Title' },
                        { key: 'body',  label: 'Body',  textarea: true, rows: 4 },
                      ]}
                    />
                  </>
                )}

                {live('process') && (
                  <>
                    <TextField label="Heading" value={draft.heading ?? ''} onChange={v => set('heading', v)} />
                    <TextField label="Sub-heading" value={draft.sub ?? ''} onChange={v => set('sub', v)} textarea
                      hint="Line shown under the heading." />
                    <ItemListEditor
                      label="Steps"
                      items={draft.steps ?? []}
                      onChange={steps => set('steps', steps)}
                      template={{ heading: 'Pick a slot', body: 'Choose a time that works for you.' }}
                      fields={[
                        { key: 'heading', label: 'Title' },
                        { key: 'body',    label: 'Description', textarea: true },
                      ]}
                    />
                  </>
                )}

                {live('bookingCta') && (
                  <>
                    <TextField label="CTA button label" value={draft.ctaLabel ?? ''} onChange={v => set('ctaLabel', v)} />
                    <TextField label="Sub-text (optional)" value={draft.sub ?? ''} onChange={v => set('sub', v)} />
                  </>
                )}

                {(live('services') || live('pricing') || live('testimonials') || live('team') || live('contact')) && (
                  <>
                    <View style={w.info}>
                      <Text style={{ fontSize: 11, color: '#1e3a8a', lineHeight: 16 }}>
                        The cards in this section pull live from your {section.type === 'team' ? 'team members' : section.type === 'contact' ? 'company profile' : section.type}.
                        The heading and sub-text below are yours to customize.
                      </Text>
                    </View>
                    <TextField label="Heading" value={draft.heading ?? ''} onChange={v => set('heading', v)} />
                    <TextField label="Sub-text" value={draft.sub ?? ''} onChange={v => set('sub', v)}
                      hint="Short line shown under the heading." />
                    <TextField label="Nav label (optional)" value={draft.navLabel ?? ''} onChange={v => set('navLabel', v)}
                      hint="Overrides the top bar menu label for this section. Leave blank to use the heading." />
                  </>
                )}

                {live('coverage') && (
                  <>
                    <View style={w.info}>
                      <Text style={{ fontSize: 11, color: '#1e3a8a', lineHeight: 16 }}>
                        The map, service-area zones and the address checker come from <Text style={{ fontWeight: '700' }}>Settings → Coverage Map</Text>.
                        Draw at least one zone there. The heading and sub-text below are yours to customize.
                      </Text>
                    </View>
                    <TextField label="Heading" value={draft.heading ?? ''} onChange={v => set('heading', v)} />
                    <TextField label="Sub-text" value={draft.sub ?? ''} onChange={v => set('sub', v)}
                      hint="Short line shown under the heading." />
                    <TextField label="Nav label (optional)" value={draft.navLabel ?? ''} onChange={v => set('navLabel', v)}
                      hint="Overrides the top bar menu label for this section. Leave blank to use the heading." />
                  </>
                )}
              </>)}
            </ScrollView>

            <View style={{ paddingHorizontal: 16, paddingVertical: 14, borderTopWidth: 1, borderTopColor: gray[100], flexDirection: 'row', justifyContent: 'flex-end', gap: 8 }}>
              <Pressable onPress={onClose} style={({ pressed }) => [{ paddingHorizontal: 16, paddingVertical: 9, borderRadius: 8 }, pressed && { backgroundColor: gray[100] }]}>
                <Text style={{ fontSize: 12, fontWeight: '600', color: gray[700] }}>Cancel</Text>
              </Pressable>
              <Pressable onPress={() => onSave(draft)} style={({ pressed }) => [{ paddingHorizontal: 16, paddingVertical: 9, borderRadius: 8, backgroundColor: pressed ? '#1d4ed8' : '#2563eb' }]}>
                <Text style={{ fontSize: 12, fontWeight: '600', color: '#fff' }}>Save section</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </KeyboardAvoidingView>
    </RNModal>
  );
}

// Compact font-size slider shown directly under a hero text field.
function SizeSlider({ label, value, onChange }: { label: string; value: number; onChange: (v: number) => void }) {
  return (
    <View style={{ marginTop: -6, marginBottom: 4, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
      <Text style={{ fontSize: 10, fontWeight: '500', color: gray[400] }}>{label}</Text>
      <RangeSlider min={60} max={180} step={5} value={value} onChange={onChange} />
      <Text style={{ fontSize: 10, fontWeight: '600', color: gray[500], width: 36, textAlign: 'right', fontVariant: ['tabular-nums'] }}>{value}%</Text>
    </View>
  );
}

function TextField({ label, value, onChange, textarea, rows = 3, hint, placeholder }: {
  label: string; value: string; onChange: (v: string) => void
  textarea?: boolean; rows?: number; hint?: string; placeholder?: string
}) {
  const [focus, setFocus] = useState(false);
  return (
    <View>
      <Text style={{ fontSize: 11, fontWeight: '600', color: gray[600], marginBottom: 4 }}>{label}</Text>
      <TextInput value={value} onChangeText={onChange} placeholder={placeholder} placeholderTextColor={gray[400]}
        multiline={!!textarea} textAlignVertical={textarea ? 'top' : 'center'}
        onFocus={() => setFocus(true)} onBlur={() => setFocus(false)}
        style={[c.input, textarea && { minHeight: 20 * rows + 18 }, focus && { borderColor: '#3b82f6' }]} />
      {!!hint && <Text style={{ fontSize: 10, color: gray[400], marginTop: 4 }}>{hint}</Text>}
    </View>
  );
}

function ItemListEditor({ label, items, onChange, template, fields }: {
  label: string
  items: any[]
  onChange: (items: any[]) => void
  template: Record<string, any>
  fields: { key: string; label: string; textarea?: boolean; rows?: number; hint?: string }[]
}) {
  // Reorder with the up/down arrows (the web also drags by the ≡ handle on a
  // desktop; the arrows are its touch-screen way).
  const move = (from: number, to: number) => {
    if (from === to || to < 0 || to >= items.length) return;
    const next = [...items];
    const [row] = next.splice(from, 1);
    next.splice(to, 0, row);
    onChange(next);
  };
  return (
    <View>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
        <Text style={{ fontSize: 11, fontWeight: '600', color: gray[600] }}>{label}</Text>
        <Pressable onPress={() => onChange([...items, { ...template }])} hitSlop={8} style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
          <Plus size={12} color="#2563eb" /><Text style={{ fontSize: 11, fontWeight: '600', color: '#2563eb' }}>Add</Text>
        </Pressable>
      </View>
      <View style={{ gap: 12 }}>
        {items.length === 0 && (
          <Text style={{ fontSize: 11, color: gray[400], fontStyle: 'italic', paddingHorizontal: 12, paddingVertical: 16, backgroundColor: gray[50], borderRadius: 8, textAlign: 'center', overflow: 'hidden' }}>
            No items yet. Tap “Add” to create one.
          </Text>
        )}
        {items.map((it, i) => (
          <View key={i} style={{ borderWidth: 1, borderColor: gray[200], borderRadius: 8, padding: 12, backgroundColor: 'rgba(249,250,251,0.5)' }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
              <Text style={{ fontSize: 10, fontWeight: '600', color: gray[500] }}>#{i + 1}</Text>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 2 }}>
                <Pressable onPress={() => move(i, i - 1)} disabled={i === 0} hitSlop={4} accessibilityLabel="Move up" style={[w.mini, i === 0 && { opacity: 0.3 }]}>
                  <ChevronUp size={14} color={gray[500]} />
                </Pressable>
                <Pressable onPress={() => move(i, i + 1)} disabled={i === items.length - 1} hitSlop={4} accessibilityLabel="Move down" style={[w.mini, i === items.length - 1 && { opacity: 0.3 }]}>
                  <ChevronDown size={14} color={gray[500]} />
                </Pressable>
                <Pressable onPress={() => onChange(items.filter((_, idx) => idx !== i))} hitSlop={4} accessibilityLabel="Remove" style={w.mini}>
                  <Trash2 size={13} color={gray[400]} />
                </Pressable>
              </View>
            </View>
            <View style={{ gap: 8 }}>
              {fields.map(f => (
                <TextField key={f.key} label={f.label} hint={f.hint}
                  value={it[f.key] ?? ''}
                  textarea={f.textarea} rows={f.rows}
                  onChange={v => onChange(items.map((row, idx) => idx === i ? { ...row, [f.key]: v } : row))}
                />
              ))}
            </View>
          </View>
        ))}
      </View>
    </View>
  );
}

function GalleryEditor({ tenantId, images, onChange }: {
  tenantId: string
  images: string[]
  onChange: (images: string[]) => void
}) {
  const [width, setWidth] = useState(0);
  const cell = width > 0 ? (width - 16) / 3 : 0;
  return (
    <View onLayout={e => setWidth(e.nativeEvent.layout.width)}>
      <Text style={{ fontSize: 11, fontWeight: '600', color: gray[600], marginBottom: 8 }}>Photos</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 8 }}>
        {images.map((url, i) => (
          <View key={i} style={{ width: cell, height: cell, borderWidth: 1, borderColor: gray[200], borderRadius: 8, overflow: 'hidden', backgroundColor: gray[50] }}>
            <Image source={{ uri: url }} style={{ width: '100%', height: '100%' }} contentFit="cover" />
            <Pressable onPress={() => onChange(images.filter((_, idx) => idx !== i))} hitSlop={6}
              style={{ position: 'absolute', top: 4, right: 4, padding: 4, backgroundColor: 'rgba(255,255,255,0.9)', borderRadius: 4 }}>
              <Trash2 size={12} color={gray[600]} />
            </Pressable>
          </View>
        ))}
        <View style={{ width: cell }}>
          <SiteImageUpload tenantId={tenantId} kind="gallery" label="" square
            value={undefined} onChange={url => { if (url) onChange([...images, url]); }} />
        </View>
      </View>
    </View>
  );
}

const w = StyleSheet.create({
  row: { backgroundColor: '#fff', borderWidth: 1, borderColor: gray[200], borderRadius: 12, paddingHorizontal: 10, paddingVertical: 8 },
  rowDrag: { borderColor: '#1f80ff', zIndex: 10, elevation: 8, shadowColor: '#000', shadowOpacity: 0.15, shadowRadius: 12, shadowOffset: { width: 0, height: 6 } },
  emoji: { width: 28, height: 28, borderRadius: 8, backgroundColor: gray[50], borderWidth: 1, borderColor: gray[100], alignItems: 'center', justifyContent: 'center' },
  auto: { fontSize: 9, fontWeight: '700', letterSpacing: 0.6, color: '#2563eb', backgroundColor: '#eff6ff', borderWidth: 1, borderColor: '#bfdbfe', borderRadius: 999, paddingHorizontal: 6, paddingVertical: 1, overflow: 'hidden' },
  variantOn: { backgroundColor: '#fff', elevation: 1, shadowColor: '#000', shadowOpacity: 0.1, shadowRadius: 2, shadowOffset: { width: 0, height: 1 } },
  icon: { padding: 6, borderRadius: 8 },
  mini: { padding: 4, borderRadius: 4 },
  addBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, backgroundColor: gray[50], borderWidth: 1, borderColor: gray[200], borderRadius: 12, paddingHorizontal: 12, paddingVertical: 9 },
  addMenu: { marginTop: 6, backgroundColor: '#fff', borderWidth: 1, borderColor: gray[200], borderRadius: 12, padding: 6, flexDirection: 'row', flexWrap: 'wrap', gap: 4, elevation: 6, shadowColor: '#000', shadowOpacity: 0.12, shadowRadius: 12, shadowOffset: { width: 0, height: 4 } },
  addItem: { width: '49%', flexDirection: 'row', alignItems: 'center', gap: 8, padding: 8, borderRadius: 8 },
  edHead: { paddingHorizontal: 16, paddingVertical: 14, borderBottomWidth: 1, borderBottomColor: gray[100], flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  info: { backgroundColor: 'rgba(239,246,255,0.6)', borderWidth: 1, borderColor: '#dbeafe', borderRadius: 8, padding: 12 },
});

