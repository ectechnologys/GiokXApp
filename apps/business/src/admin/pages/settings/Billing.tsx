// Settings → Billing, as the web's BillingSettings: tax name / rate / mode /
// round-up, refund documents, document number formats (one fold-out per
// document type), and the PDF template picker with its full-screen editor.
import { ChevronDown, SlidersHorizontal } from 'lucide-react-native';
import { useRef, useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { Label, Select } from '../../form';
import { tell } from '../../dialogs';
import { blue, gray } from '../../ui';
import { useSettings, useUpdateSettings } from '../../web/data';
import { DEFAULT_TEMPLATE_CONFIGS, TEMPLATE_PREVIEWS } from '../../web/settingsPdfTemplates';
import type { PDFTemplate, PDFTemplateConfig } from '../../web/types';
import { TemplateEditor } from './BillingTemplateEditor';
import { Field, Loading, SettingCard, Toggle } from './common';

const mono = Platform.OS === 'ios' ? 'Menlo' : 'monospace';
const fail = (e: any) => { void tell(e?.message ?? 'Failed to save'); };

export function BillingSettings({ tenantId }: { tenantId: string }) {
  const { data: s0, isLoading } = useSettings(tenantId);
  const s = s0 as any;
  const update = useUpdateSettings();
  const debounces = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  const [showEditor, setShowEditor] = useState(false);

  const saveDebounced = (updates: any, delay = 700) => {
    const key = Object.keys(updates)[0];
    clearTimeout(debounces.current[key]);
    debounces.current[key] = setTimeout(() =>
      update.mutateAsync({ tenantId, updates }).catch(fail),
      delay
    );
  };

  if (isLoading) return <Loading />;

  // Normalise stored template name — old names map to new ones
  const OLD_MAP: Record<string, PDFTemplate> = {
    minimal: 'compact', corporate: 'professional', elegant: 'stripe',
  };
  const rawTpl = (s?.pdf_template ?? 'classic') as string;
  const currentTemplate: PDFTemplate = (OLD_MAP[rawTpl] ?? rawTpl) as PDFTemplate;

  const storedCfg = s?.pdf_template_config as PDFTemplateConfig | undefined;
  // Migrate old config shape (has `baseTemplate`) to new shape (has `template`)
  const currentConfig: PDFTemplateConfig = (() => {
    if (storedCfg?.template) return storedCfg;
    if ((storedCfg as any)?.baseTemplate) {
      return {
        template: (OLD_MAP[(storedCfg as any).baseTemplate] ?? (storedCfg as any).baseTemplate) as PDFTemplate,
        header_color: (storedCfg as any).primaryColor ?? '#2980b3',
        show_logo: true, show_company_details: true,
      };
    }
    return DEFAULT_TEMPLATE_CONFIGS[currentTemplate];
  })();

  const handleSelectTemplate = (key: PDFTemplate) => {
    // Clicking the already-active template must not overwrite the saved custom config.
    if (key === currentTemplate) return;
    update.mutateAsync({ tenantId, updates: { pdf_template: key, pdf_template_config: DEFAULT_TEMPLATE_CONFIGS[key] } as any })
      .catch(fail);
  };

  const handleSaveConfig = async (config: PDFTemplateConfig) => {
    await update.mutateAsync({ tenantId, updates: { pdf_template: config.template, pdf_template_config: config } as any });
    setShowEditor(false);
  };

  const customizeButton = (
    <Pressable onPress={() => setShowEditor(true)}
      style={({ pressed }) => [b.customize, pressed && { borderColor: blue, backgroundColor: '#eff6ff' }]}>
      <SlidersHorizontal size={16} color={gray[500]} strokeWidth={2} />
      <Text style={{ fontSize: 14, fontWeight: '500', color: gray[500] }}>Customize Colors & Layout</Text>
    </Pressable>
  );

  return (
    <>
      {showEditor && (
        <TemplateEditor
          initial={currentConfig}
          company={{
            name: s?.company_name,
            address: s?.company_address,
            phone: s?.contact_number,
            email: s?.email,
            reg: s?.registration_number,
            logoUrl: s?.company_logo_url,
            website: s?.website,
            tin: s?.tin,
            sst: s?.sst,
            facebook: s?.facebook,
            instagram: s?.instagram,
            tiktok: s?.tiktok,
          }}
          currency={(() => {
            const SYMBOLS: Record<string, string> = {
              MYR: 'RM', RM: 'RM', USD: '$', SGD: 'S$', EUR: '€', GBP: '£',
              IDR: 'Rp', THB: '฿', VND: '₫', AUD: 'A$', CAD: 'C$', JPY: '¥',
              KRW: '₩', PHP: '₱', CNY: '¥', HKD: 'HK$',
            };
            const code = s?.currency ?? 'MYR';
            return SYMBOLS[code] ?? code;
          })()}
          onSave={handleSaveConfig}
          onClose={() => setShowEditor(false)}
        />
      )}

      <View style={{ width: '100%', maxWidth: 576 }}>
        <SettingCard title="Tax Rate" subtitle="Configure the default tax rate for billing documents">
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 16 }}>
            <View>
              <Label>Tax name</Label>
              <Field defaultValue={s?.tax_name ?? 'Tax'} placeholder="Tax" maxLength={20} style={{ width: 160 }}
                onChangeText={v => saveDebounced({ tax_name: v.trim() || 'Tax' })} />
              <Text style={b.tiny}>Shown on billing documents, e.g. SST, GST, VAT.</Text>
            </View>
            <View>
              <Label>Tax Rate (%)</Label>
              <Field defaultValue={String(s?.tax_rate ?? 0)} keyboardType="decimal-pad" style={{ width: 112 }}
                onChangeText={v => saveDebounced({ tax_rate: +v })} />
            </View>
          </View>
          <View style={{ marginTop: 16 }}>
            <View style={{ maxWidth: 256 }}>
              <TaxModeSelect value={s?.tax_mode ?? 'exclusive'}
                onChange={v => update.mutateAsync({ tenantId, updates: { tax_mode: v } as any }).catch(fail)} />
            </View>
            <Text style={b.tiny}>
              On top: price + tax is charged (RM100 + 10% = RM110). Included: the price already
              has tax; the booking just shows the tax portion within it.
            </Text>
          </View>
          <View style={{ marginTop: 16, flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 16 }}>
            <View style={{ flex: 1 }}>
              <Text style={{ fontSize: 14, fontWeight: '500', color: gray[700] }}>Round up total after tax</Text>
              <Text style={[b.tiny, { marginTop: 2 }]}>
                Rounds the final total UP to the next 10 cents (e.g. 179.14 → 179.20, 179.18 → 179.20),
                so a fractional-cent tax never leaves an odd total.
              </Text>
              <Text style={{ fontSize: 11, color: '#d97706', marginTop: 2, lineHeight: 15 }}>
                Only applies when tax is “Added on top of the price”. It has no effect when tax is “Already included in the price”.
                {(s?.tax_mode ?? 'exclusive') === 'inclusive' && ' (currently included — this setting is inactive)'}
              </Text>
            </View>
            <Toggle on={s?.tax_round_up ?? false}
              onChange={v => update.mutateAsync({ tenantId, updates: { tax_round_up: v } as any }).catch(fail)} />
          </View>
        </SettingCard>

        <SettingCard title="Refunds" subtitle="What happens when a booking is refunded, deleted, or cancelled by the customer"
          action={<Toggle on={s?.billing_refund_doc_enabled ?? false}
            onChange={v => update.mutateAsync({ tenantId, updates: { billing_refund_doc_enabled: v } as any }).catch(fail)} />}>
          <View>
            <Text style={{ fontSize: 14, fontWeight: '500', color: gray[800] }}>Auto-generate Refund billing</Text>
            <Text style={{ fontSize: 12, color: gray[500], marginTop: 2, lineHeight: 17 }}>
              Record every refund as a "Refunds" billing document (Billing → Refunds).
              Generated automatically when a booking is marked as Refund, deleted, or
              cancelled by the customer from their profile — since all of those credit
              the amount back to the customer as points. The original invoice always
              keeps its paid record.
            </Text>
          </View>
        </SettingCard>

        <SettingCard title="Document Number Format" subtitle="Customize the running number prefix and format for each document type">
          <View style={{ gap: 16 }}>
            {[
              { label: 'Invoice', docType: 'invoice', prefixKey: 'invoice_prefix', defaultPrefix: 'IV' },
              { label: 'Cash Bill', docType: 'cashbill', prefixKey: 'cashbill_prefix', defaultPrefix: 'CB' },
              { label: 'Quotation', docType: 'quotation', prefixKey: 'quotation_prefix', defaultPrefix: 'QO' },
              { label: 'Payment Voucher', docType: 'payvoucher', prefixKey: 'voucher_prefix', defaultPrefix: 'PV' },
              { label: 'Salary Slip', docType: 'salaryslip', prefixKey: 'salary_prefix', defaultPrefix: 'SS' },
            ].map(doc => (
              <NumberFormatRow key={doc.docType} doc={doc} s={s} currentConfig={currentConfig}
                onSave={updates => update.mutateAsync({ tenantId, updates }).catch(fail)} />
            ))}
          </View>
        </SettingCard>

        <SettingCard title="PDF Template" subtitle="Choose a base theme, then customize colors and layout">
          {currentConfig.document_label === 'receipt' ? (
            /* Receipt mode — template picker is hidden, show receipt indicator */
            <View style={{ gap: 12 }}>
              <View style={[b.tpl, { borderColor: blue }]}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                  <View style={[b.thumb, { alignItems: 'center', justifyContent: 'center', backgroundColor: gray[50] }]}>
                    <View style={{ width: 32, gap: 2 }}>
                      <View style={[b.bar, { width: '100%', backgroundColor: gray[400] }]} />
                      <View style={[b.bar, { width: '75%', backgroundColor: gray[300] }]} />
                      <View style={[b.bar, { width: '100%', backgroundColor: gray[300] }]} />
                      <View style={[b.bar, { width: '50%', backgroundColor: gray[300] }]} />
                    </View>
                  </View>
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                      <Text style={b.tplName}>Receipt</Text>
                      <Text style={[b.pill, { color: blue, backgroundColor: '#eff6ff' }]}>Active</Text>
                    </View>
                    <Text style={b.tplDesc}>80 mm thermal receipt — centred header, prominent total, line items</Text>
                  </View>
                </View>
              </View>
              {customizeButton}
            </View>
          ) : (
            /* Invoice mode — show all base templates */
            <View style={{ gap: 12 }}>
              <View style={{ gap: 8 }}>
                {(Object.entries(TEMPLATE_PREVIEWS) as [PDFTemplate, typeof TEMPLATE_PREVIEWS['classic']][]).map(([key, tpl]) => {
                  const isActive = currentTemplate === key;
                  const hasCustom = isActive && !!storedCfg;
                  const accentColor = hasCustom ? (currentConfig.header_color ?? tpl.colors[0]) : tpl.colors[0];
                  return (
                    <Pressable key={key} onPress={() => handleSelectTemplate(key)} style={[b.tpl, { borderColor: isActive ? blue : gray[100] }]}>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                        <View style={b.thumb}>
                          <View style={{ height: 12, backgroundColor: accentColor }} />
                          <View style={{ flex: 1, paddingHorizontal: 4, paddingVertical: 2, gap: 2, backgroundColor: tpl.colors[2] }}>
                            <View style={[b.bar, { width: '100%', backgroundColor: accentColor }]} />
                            <View style={[b.bar, { width: '75%', backgroundColor: accentColor, opacity: 0.6 }]} />
                            <View style={[b.bar, { width: '50%', backgroundColor: accentColor, opacity: 0.4 }]} />
                          </View>
                        </View>
                        <View style={{ flex: 1, minWidth: 0 }}>
                          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                            <Text style={b.tplName}>{tpl.name}</Text>
                            {isActive && <Text style={[b.pill, { color: blue, backgroundColor: '#eff6ff' }]}>Active</Text>}
                            {hasCustom && <Text style={[b.pill, { color: '#9333ea', backgroundColor: '#faf5ff' }]}>Customized</Text>}
                          </View>
                          <Text style={b.tplDesc}>{tpl.description}</Text>
                        </View>
                        <View style={{ width: 14, height: 14, borderRadius: 7, borderWidth: 1, borderColor: gray[100], backgroundColor: accentColor }} />
                      </View>
                    </Pressable>
                  );
                })}
              </View>
              {customizeButton}
            </View>
          )}
        </SettingCard>
      </View>
    </>
  );
}

function TaxModeSelect({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const [v, setV] = useState(value);
  return (
    <Select label="How tax is applied" title="HOW TAX IS APPLIED" value={v}
      options={[{ value: 'exclusive', label: 'Added on top of the price' }, { value: 'inclusive', label: 'Already included in the price' }]}
      onChange={nv => { setV(nv); onChange(nv); }} />
  );
}

/** One document type's number format (the web's <details> fold-out). */
function NumberFormatRow({ doc, s, currentConfig, onSave }: {
  doc: { label: string; docType: string; prefixKey: string; defaultPrefix: string }
  s: any; currentConfig: PDFTemplateConfig; onSave: (updates: Record<string, any>) => void
}) {
  const [open, setOpen] = useState(false);
  const fmt = (currentConfig as any)?.number_format?.[doc.docType] ?? {};
  const prefix = fmt.prefix ?? (s?.[doc.prefixKey] as string) ?? doc.defaultPrefix;
  const separator = fmt.separator ?? '';
  const padding = fmt.padding ?? 4;
  const inclYear = fmt.include_year ?? true;
  const yearFmt = fmt.year_format ?? 'short-k';

  const yearStr = (() => {
    if (!inclYear) return '';
    const y = new Date().getFullYear();
    if (yearFmt === 'full') return String(y);          // 2026
    if (yearFmt === 'short') return String(y).slice(2); // 26
    return String(y).slice(0, 1) + 'K' + String(y).slice(2); // 2K26
  })();
  const preview = `${prefix}${separator}${yearStr}${separator}${String(1).padStart(padding, '0')}`;

  const saveFmt = (patch: Record<string, any>) => {
    const prev = (currentConfig as any)?.number_format ?? {};
    const updated = { ...prev, [doc.docType]: { ...prev[doc.docType], ...patch } };
    const newConfig = { ...currentConfig, number_format: updated };
    // Save the full config (includes number_format) + legacy prefix column
    const updates: Record<string, any> = {
      pdf_template: newConfig.template,
      pdf_template_config: newConfig,
    };
    if (patch.prefix !== undefined) updates[doc.prefixKey] = patch.prefix;
    onSave(updates);
  };

  const [prefixText, setPrefixText] = useState(String(prefix));
  const [padText, setPadText] = useState(String(padding));
  // The web's selects are uncontrolled (defaultValue): they show the pick at once.
  const [sepSel, setSepSel] = useState<string>(separator);
  const [yearSel, setYearSel] = useState<string>(yearFmt);
  const y = new Date().getFullYear();
  const one = String(1).padStart(padding, '0');

  return (
    <View style={{ borderWidth: 1, borderColor: gray[100], borderRadius: 12, overflow: 'hidden' }}>
      <Pressable onPress={() => setOpen(o => !o)} style={({ pressed }) => [{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, paddingVertical: 12 }, pressed && { backgroundColor: gray[50] }]}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, flexShrink: 1, flexWrap: 'wrap' }}>
          <Text style={{ fontSize: 14, fontWeight: '600', color: gray[800] }}>{doc.label}</Text>
          <Text style={{ fontSize: 12, fontFamily: mono, color: gray[400], backgroundColor: gray[50], paddingHorizontal: 8, paddingVertical: 2, borderRadius: 4, overflow: 'hidden' }}>{preview}</Text>
        </View>
        <ChevronDown size={16} color={gray[400]} strokeWidth={2} style={{ transform: [{ rotate: open ? '180deg' : '0deg' }] }} />
      </Pressable>
      {open && (
        <View style={{ paddingHorizontal: 16, paddingBottom: 16, paddingTop: 8, borderTopWidth: 1, borderTopColor: gray[50], gap: 12 }}>
          <View style={{ flexDirection: 'row', gap: 12 }}>
            <View style={{ flex: 1 }}>
              <Text style={b.small}>Prefix</Text>
              {/* As the web's uncontrolled box: shows what was typed, saves it cleaned. */}
              <Field value={prefixText} placeholder="IV" autoCapitalize="none" autoCorrect={false}
                onChangeText={t => { setPrefixText(t); saveFmt({ prefix: t.toUpperCase().replace(/[^A-Z\-]/g, '') }); }} />
              <Text style={{ fontSize: 10, color: gray[400], marginTop: 2 }}>Letters and dashes only, e.g. "INV" or "MY-INV"</Text>
            </View>
            <View style={{ flex: 1 }}>
              <Text style={b.small}>Separator</Text>
              <Select title="SEPARATOR" value={sepSel} onChange={v => { setSepSel(v); saveFmt({ separator: v }); }} options={[
                { value: '', label: `None e.g. ${prefix}${yearStr}${one}` },
                { value: '-', label: `Dash e.g. ${prefix}-${yearStr}-${one}` },
                { value: '/', label: `Slash e.g. ${prefix}/${yearStr}/${one}` },
              ]} />
            </View>
          </View>
          <View style={{ flexDirection: 'row', gap: 12 }}>
            <View style={{ flex: 1 }}>
              <Text style={b.small}>Number Padding (digits)</Text>
              <Field value={padText} keyboardType="number-pad" style={{ width: 80 }}
                onChangeText={t => { setPadText(t); saveFmt({ padding: Math.max(1, Math.min(8, +t)) }); }} />
              <Text style={{ fontSize: 10, color: gray[400], marginTop: 2 }}>e.g. 4 → 0001, 5 → 00001</Text>
            </View>
            <View style={{ flex: 1 }}>
              <Text style={b.small}>Include Year</Text>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 4 }}>
                <Toggle on={inclYear} onChange={v => saveFmt({ include_year: v })} />
                <Text style={{ fontSize: 14, color: gray[600], flexShrink: 1 }}>{inclYear ? 'Year included' : 'No year'}</Text>
              </View>
            </View>
          </View>
          {inclYear && (
            <View>
              <Text style={b.small}>Year Format</Text>
              <Select title="YEAR FORMAT" value={yearSel} onChange={v => { setYearSel(v); saveFmt({ year_format: v }); }} options={[
                { value: 'full', label: `Full — ${y}` },
                { value: 'short', label: `Short — ${String(y).slice(2)}` },
                { value: 'short-k', label: `Short-K — ${String(y).slice(0, 1)}K${String(y).slice(2)}` },
              ]} />
            </View>
          )}
          <View style={{ backgroundColor: gray[50], borderRadius: 8, paddingHorizontal: 12, paddingVertical: 8 }}>
            <Text style={{ fontSize: 10, color: gray[400], marginBottom: 2 }}>Preview</Text>
            <Text style={{ fontSize: 14, fontWeight: '700', fontFamily: mono, color: gray[800] }}>{preview}</Text>
          </View>
        </View>
      )}
    </View>
  );
}

const b = StyleSheet.create({
  tiny: { fontSize: 11, color: gray[400], marginTop: 4, lineHeight: 15 },
  small: { fontSize: 12, fontWeight: '500', color: gray[500], marginBottom: 4 },
  customize: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, paddingVertical: 10, borderRadius: 12, borderWidth: 2, borderStyle: 'dashed', borderColor: gray[200] },
  tpl: { borderRadius: 12, borderWidth: 2, padding: 12, backgroundColor: '#fff' },
  thumb: { width: 56, height: 40, borderRadius: 8, overflow: 'hidden', borderWidth: 1, borderColor: gray[100] },
  bar: { height: 4, borderRadius: 2 },
  tplName: { fontSize: 14, fontWeight: '600', color: gray[800] },
  tplDesc: { fontSize: 12, color: gray[500], marginTop: 2, lineHeight: 16 },
  pill: { fontSize: 10, fontWeight: '600', paddingHorizontal: 6, paddingVertical: 2, borderRadius: 999, overflow: 'hidden' },
});
