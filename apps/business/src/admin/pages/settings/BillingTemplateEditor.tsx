// Settings → Billing → "Customize Colors & Layout", as the web's
// components/billing/TemplateEditor: document label, base template, accent
// colour, logo size, show / hide sections, default notes and bank details,
// with the live sample document beside them. The preview is the web's own
// LiveDocPreview markup (pages/billing/LiveDocPreview → WebView), so it looks
// as on the website. On a phone the controls and the preview are two tabs; on
// a wide screen they sit side by side as on the web.
import { Check, X } from 'lucide-react-native';
import { useState, type ReactNode } from 'react';
import { KeyboardAvoidingView, Modal as RNModal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { blue, gray, useKeyboardHeight } from '../../ui';
import { DEFAULT_TEMPLATE_CONFIGS, TEMPLATE_PREVIEWS } from '../../web/settingsPdfTemplates';
import type { PDFTemplate, PDFTemplateConfig } from '../../web/types';
import { LiveDocSheet, RECEIPT_W, type CompanyInfo } from '../billing/LiveDocPreview';
import { ColorInput, Spinner, Toggle } from './common';
import { RangeSlider } from './WebsiteSections';

const PAPER_W = 560;
const SCALE = 0.85;
const mono = Platform.OS === 'ios' ? 'Menlo' : 'monospace';

interface Props {
  initial: PDFTemplateConfig
  company?: CompanyInfo
  currency?: string            // currency symbol from settings, e.g. 'RM', '$'
  onSave: (config: PDFTemplateConfig) => Promise<void>
  onClose: () => void
}

// ─── Control sub-components ───────────────────────────────────────────────────

function ColorField({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
      <Text style={{ fontSize: 14, color: gray[700], flex: 1 }}>{label}</Text>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Text style={{ fontSize: 12, fontFamily: mono, color: gray[400], textTransform: 'uppercase', width: 64, textAlign: 'right' }}>{value}</Text>
        <ColorInput value={value} onChange={onChange} size={32} />
      </View>
    </View>
  );
}

function ToggleField({ label, desc, value, onChange }: { label: string; desc?: string; value: boolean; onChange: (v: boolean) => void }) {
  return (
    <Pressable onPress={() => onChange(!value)} style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, paddingHorizontal: 4 }}>
      <View style={{ flex: 1 }}>
        <Text style={{ fontSize: 14, fontWeight: '500', color: gray[800] }}>{label}</Text>
        {desc ? <Text style={{ fontSize: 12, color: gray[400] }}>{desc}</Text> : null}
      </View>
      <Toggle on={value} onChange={onChange} />
    </Pressable>
  );
}

function SectionTitle({ children }: { children: ReactNode }) {
  return <Text style={{ fontSize: 10, fontWeight: '700', letterSpacing: 1.5, color: gray[400], textTransform: 'uppercase', marginBottom: 8, marginTop: 4 }}>{children}</Text>;
}

const Divider = () => <View style={{ height: 1, backgroundColor: gray[100] }} />;

// ─── Main Editor ─────────────────────────────────────────────────────────────

export function TemplateEditor({ initial, company = {}, currency = 'RM', onSave, onClose }: Props) {
  const [cfg, setCfg] = useState<PDFTemplateConfig>(initial);
  const [saving, setSaving] = useState(false);
  const [tab, setTab] = useState<'controls' | 'preview'>('controls');
  const insets = useSafeAreaInsets();
  const kb = useKeyboardHeight();
  const { width } = useWindowDimensions();
  const wide = width >= 700;
  const c = currency;   // shorthand for sample-data currency prefix

  const set = <K extends keyof PDFTemplateConfig>(key: K, val: PDFTemplateConfig[K]) =>
    setCfg(prev => ({ ...prev, [key]: val }));

  const loadPreset = (tpl: PDFTemplate) => {
    // Clicking the already-selected template should never reset customizations.
    if (tpl === cfg.template) return;
    setCfg({ ...DEFAULT_TEMPLATE_CONFIGS[tpl] });
  };

  const handleSave = async () => {
    setSaving(true);
    try { await onSave(cfg); } finally { setSaving(false); }
  };

  const boolToggle = (key: keyof PDFTemplateConfig, label: string, desc?: string) => (
    <ToggleField key={key} label={label} desc={desc}
      value={(cfg[key] as boolean) ?? true}
      onChange={v => set(key, v as PDFTemplateConfig[typeof key])} />
  );

  const logoSize = cfg.logo_size ?? 100;

  const controls = (
    <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 20, gap: 20, paddingBottom: 40 }} keyboardShouldPersistTaps="handled">
      {/* Document label */}
      <View>
        <SectionTitle>Document Label</SectionTitle>
        <View style={{ gap: 6 }}>
          {(['invoice', 'receipt'] as const).map(v => {
            const on = (cfg.document_label ?? 'invoice') === v;
            return (
              <Pressable key={v} onPress={() => set('document_label', v)} style={({ pressed }) => [{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 8 }, pressed && { backgroundColor: gray[50] }]}>
                <View style={{ width: 16, height: 16, borderRadius: 8, borderWidth: on ? 5 : 1, borderColor: on ? '#2563eb' : gray[300], backgroundColor: '#fff' }} />
                <Text style={{ fontSize: 14, fontWeight: '500', color: gray[800], textTransform: 'capitalize' }}>{v}</Text>
              </Pressable>
            );
          })}
        </View>
      </View>

      <Divider />

      {/* Base presets — hidden when receipt layout is active */}
      {cfg.document_label !== 'receipt' && (
        <>
          <View>
            <SectionTitle>Base Templates</SectionTitle>
            <View style={{ gap: 6 }}>
              {(Object.entries(TEMPLATE_PREVIEWS) as [PDFTemplate, typeof TEMPLATE_PREVIEWS['classic']][]).map(([key, tpl]) => {
                const isActive = cfg.template === key;
                return (
                  <Pressable key={key} onPress={() => loadPreset(key)}
                    style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 8, borderWidth: 1,
                      borderColor: isActive ? '#3b82f6' : gray[100], backgroundColor: isActive ? '#eff6ff' : '#fff' }}>
                    <View style={{ width: 12, height: 12, borderRadius: 6, backgroundColor: tpl.colors[0] }} />
                    <Text style={{ fontSize: 14, fontWeight: '500', color: isActive ? '#1d4ed8' : gray[700] }}>{tpl.name}</Text>
                    {isActive && <Check size={14} color="#2563eb" strokeWidth={2.5} style={{ marginLeft: 'auto' }} />}
                  </Pressable>
                );
              })}
            </View>
          </View>
          <Divider />
        </>
      )}

      {/* Color */}
      <View>
        <SectionTitle>Accent Color</SectionTitle>
        <ColorField label="Header / accent color" value={cfg.header_color ?? '#374151'} onChange={v => set('header_color', v)} />
      </View>

      <Divider />

      {/* Logo size: the web's 50–200% range slider, step 10 */}
      <View>
        <SectionTitle>Logo Size</SectionTitle>
        <View style={{ paddingHorizontal: 4 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
            <Text style={{ fontSize: 12, color: gray[500] }}>Size</Text>
            <Text style={{ fontSize: 12, fontWeight: '600', color: gray[700] }}>{logoSize}%</Text>
          </View>
          <View style={{ flexDirection: 'row', paddingHorizontal: 9 }}>
            <RangeSlider min={50} max={200} step={10} value={logoSize} color="#3b82f6" onChange={v => set('logo_size', v)} />
          </View>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 4 }}>
            <Text style={{ fontSize: 10, color: gray[300] }}>50%</Text><Text style={{ fontSize: 10, color: gray[300] }}>200%</Text>
          </View>
        </View>
      </View>

      <Divider />

      {/* Visibility toggles */}
      <View>
        <SectionTitle>Show / Hide Sections</SectionTitle>
        <View style={{ gap: 12 }}>
          {boolToggle('show_logo', 'Company logo', 'Show logo if one is uploaded')}
          {boolToggle('show_company_details', 'Company details', 'Name, address, contact…')}
          {boolToggle('show_tax_ids', 'Tax IDs', 'TIN / SST numbers')}
          {boolToggle('show_social_details', 'Social media links', 'Facebook, Instagram, TikTok')}
          {boolToggle('show_notes', 'Notes section')}
          {boolToggle('show_payment_history', 'Payment history table', 'List of payments received')}
          {boolToggle('show_payment_info', 'Payment info block', 'Bank account / QR code')}
        </View>
      </View>

      <Divider />

      {/* Notes */}
      <View>
        <SectionTitle>Notes</SectionTitle>
        <Text style={{ fontSize: 14, color: gray[700], marginBottom: 6 }}>Default notes text</Text>
        <TextInput multiline textAlignVertical="top" value={cfg.default_notes ?? ''} onChangeText={v => set('default_notes', v)}
          placeholder={'Thank you for your business. Payment is due within 30 days.'} placeholderTextColor={gray[300]}
          style={[s.area, { minHeight: 76 }]} />
      </View>

      <Divider />

      {/* Payment info */}
      <View>
        <SectionTitle>Payment Info</SectionTitle>
        <Text style={{ fontSize: 14, color: gray[700], marginBottom: 6 }}>Bank account details</Text>
        <TextInput multiline textAlignVertical="top" value={cfg.bank_account_info ?? ''} onChangeText={v => set('bank_account_info', v)}
          placeholder={'Bank: Maybank\nAccount: 1234-5678-9012\nName: Your Company'} placeholderTextColor={gray[300]}
          style={[s.area, { minHeight: 96, fontFamily: mono }]} />
      </View>
    </ScrollView>
  );

  const receipt = cfg.document_label === 'receipt';
  const previewW = wide ? width - 288 : width;
  const sheetW = receipt ? RECEIPT_W : PAPER_W;
  const zoom = Math.min(receipt ? 1 : SCALE, (previewW - 24) / sheetW);
  const preview = (
    <View style={{ flex: 1, backgroundColor: '#f1f5f9' }}>
      <Text style={{ textAlign: 'center', fontSize: 12, fontWeight: '500', color: '#94a3b8', letterSpacing: 0.5, textTransform: 'uppercase', paddingTop: 14 }}>
        {receipt ? 'Live Preview — Receipt' : 'Live Preview — A4'}
      </Text>
      <LiveDocSheet cfg={cfg} company={company} width={sheetW} zoom={zoom} data={receipt ? {
        label: 'RECEIPT',
        number: 'RC-2025-001',
        date: '29 May 2025',
        payStatus: 'paid',
        partyLabel: 'Customer',
        partyName: 'Sample Client Sdn Bhd',
        partyPhone: '+60 12-345 6789',
        partyEmail: 'client@example.com',
        partyAddress: '123 Jalan Contoh, Kuala Lumpur 50000',
        rows: [
          { desc: 'Service Package A', qty: '2', rate: `${c}500.00`, amt: `${c}1,000.00` },
          { desc: 'Additional Service B', qty: '1', rate: `${c}300.00`, amt: `${c}300.00` },
          { desc: 'Materials & Supplies', qty: '1', rate: `${c}200.00`, amt: `${c}200.00` },
        ],
        sub: `${c}1,500.00`,
        total: `${c}1,500.00`,
        paid: `${c}500.00`,
        balance: `${c}1,000.00`,
        notes: cfg.default_notes ?? 'Thank you for your business.',
        currency: c,
      } : {
        label: 'INVOICE',
        number: 'INV-2025-001',
        date: '29 May 2025',
        dueDate: '28 Jun 2025',
        payStatus: 'unpaid',
        partyLabel: 'Bill To',
        partyName: 'Sample Client Sdn Bhd',
        partyPhone: '+60 12-345 6789',
        partyEmail: 'client@example.com',
        partyAddress: '123 Jalan Contoh\nKuala Lumpur 50000',
        rows: [
          { desc: 'Web Design & Development', qty: '1', rate: `${c}3,500.00`, amt: `${c}3,500.00` },
          { desc: 'Monthly Hosting (12 months)', qty: '12', rate: `${c}50.00`, amt: `${c}600.00` },
          { desc: 'SEO Setup & Consultation', qty: '1', rate: `${c}800.00`, amt: `${c}800.00` },
        ],
        sub: `${c}4,900.00`,
        taxLine: 'Tax (8%)',
        tax: `${c}392.00`,
        total: `${c}5,292.00`,
        paid: `${c}0.00`,
        balance: `${c}5,292.00`,
        notes: cfg.default_notes ?? 'Thank you for your business. Payment is due within 30 days.',
        currency: c,
      }} />
      <Text style={{ textAlign: 'center', fontSize: 10, color: '#94a3b8', paddingBottom: 10 + insets.bottom }}>Preview reflects your current settings and payment info.</Text>
    </View>
  );

  return (
    <RNModal animationType="slide" visible onRequestClose={onClose}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1, backgroundColor: '#fff', paddingTop: insets.top, paddingBottom: Platform.OS === 'android' ? kb : 0 }}>
        {/* Top bar — on a phone the buttons drop under the title so the
            title and "Save Changes" both fit. */}
        <View style={[s.top, !wide && { flexDirection: 'column', alignItems: 'stretch' }]}>
          <View style={{ flex: wide ? 1 : undefined, minWidth: 0 }}>
            <Text style={{ fontSize: 16, fontWeight: '700', color: gray[900] }}>Customize PDF Template</Text>
            <Text style={{ fontSize: 12, color: gray[500], marginTop: 2 }}>Changes apply to all future documents</Text>
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 8 }}>
            <Pressable onPress={onClose} style={({ pressed }) => [s.cancel, pressed && { backgroundColor: gray[100] }]}><Text style={{ fontSize: 14, color: gray[600] }}>Cancel</Text></Pressable>
            <Pressable onPress={handleSave} disabled={saving} style={[s.save, saving && { opacity: 0.6 }]}>
              {saving ? <Spinner size={14} color="#fff" /> : <Check size={16} color="#fff" strokeWidth={2.5} />}
              <Text style={{ fontSize: 14, fontWeight: '600', color: '#fff' }}>Save Changes</Text>
            </Pressable>
            <Pressable onPress={onClose} hitSlop={6} style={({ pressed }) => [{ padding: 8, borderRadius: 8, marginLeft: 4 }, pressed && { backgroundColor: gray[100] }]}>
              <X size={16} color={gray[400]} strokeWidth={2} />
            </Pressable>
          </View>
        </View>

        {wide ? (
          <View style={{ flex: 1, flexDirection: 'row' }}>
            <View style={{ width: 288, borderRightWidth: 1, borderRightColor: gray[100] }}>{controls}</View>
            {preview}
          </View>
        ) : (
          <>
            <View style={s.tabs}>
              {(['controls', 'preview'] as const).map(t => (
                <Pressable key={t} onPress={() => setTab(t)} style={[s.tab, tab === t && s.tabOn]}>
                  <Text style={{ fontSize: 13, fontWeight: '600', color: tab === t ? blue : gray[500] }}>{t === 'controls' ? 'Settings' : 'Preview'}</Text>
                </Pressable>
              ))}
            </View>
            <View style={{ flex: 1, paddingBottom: tab === 'controls' ? insets.bottom : 0 }}>{tab === 'controls' ? controls : preview}</View>
          </>
        )}
      </KeyboardAvoidingView>
    </RNModal>
  );
}

const s = StyleSheet.create({
  top: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 16, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: gray[100] },
  cancel: { paddingHorizontal: 16, paddingVertical: 8, borderRadius: 8, borderWidth: 1, borderColor: gray[200] },
  save: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 16, paddingVertical: 8, borderRadius: 8, backgroundColor: blue },
  tabs: { flexDirection: 'row', borderBottomWidth: 1, borderBottomColor: gray[100] },
  tab: { flex: 1, alignItems: 'center', paddingVertical: 10, borderBottomWidth: 2, borderBottomColor: 'transparent' },
  tabOn: { borderBottomColor: blue },
  area: { borderWidth: 1, borderColor: gray[200], borderRadius: 8, paddingHorizontal: 12, paddingVertical: 8, fontSize: 12, color: gray[700] },
});
