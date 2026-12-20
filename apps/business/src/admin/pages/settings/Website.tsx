// Settings → Website: the web's WebsiteSettings (SettingsPage.tsx) — first-time
// template pick, then the builder: status / publish, template, theme (accent,
// font pair, logo size), sections, Meta & SEO and the website address card.
// Same tenant_site reads and writes. Preview and the site links open in the
// phone's browser. Each font pair is previewed in its real font, as the web's
// ensurePreviewFonts: the same Google fonts, bundled (@expo-google-fonts) and
// loaded with expo-font.
import { Anton_400Regular } from '@expo-google-fonts/anton/400Regular';
import { Archivo_400Regular } from '@expo-google-fonts/archivo/400Regular';
import { BricolageGrotesque_500Medium } from '@expo-google-fonts/bricolage-grotesque/500Medium';
import { DMSerifDisplay_400Regular } from '@expo-google-fonts/dm-serif-display/400Regular';
import { Fraunces_400Regular } from '@expo-google-fonts/fraunces/400Regular';
import { Inter_400Regular } from '@expo-google-fonts/inter/400Regular';
import { Manrope_400Regular } from '@expo-google-fonts/manrope/400Regular';
import { PlayfairDisplay_400Regular } from '@expo-google-fonts/playfair-display/400Regular';
import { useFonts } from 'expo-font';
import { LinearGradient } from 'expo-linear-gradient';
import { ArrowUp, Check, Eye, Globe, Plus, Power, Sparkles } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { Linking, Platform, Pressable, Text, TextInput, View } from 'react-native';
import { Input } from '../../form';
import { blue, gray } from '../../ui';
import { useTenant } from '../../web/data';
import { useInitTenantSite, useTenantLiveDomainNames, useTenantSite, useUpdateTenantSite } from '../../web/settingsData';
import { FONTS, resolveKit, TEMPLATES } from '../../web/tenantSite';
import { Button, c, ColorInput, Loading, SettingCard } from './common';
import { canonicalDomains, CustomDomainCard, PLATFORM_BASE_DOMAIN } from './CustomDomain';
import { RangeSlider, SectionsManager } from './WebsiteSections';

const MONO = Platform.OS === 'ios' ? 'Menlo' : 'monospace';
const ACCENTS = ['#1f80ff', '#7c3aed', '#ef4444', '#f59e0b', '#10b981', '#06b6d4', '#ec4899', '#111827'];
const open = (url: string) => { void Linking.openURL(url).catch(() => {}); };
// The faces the web's ensurePreviewFonts loads, at the weight the preview
// line uses (normal; Bricolage Grotesque is loaded at 500 / 700 only, so the
// browser shows 500).
const PREVIEW_FONTS = {
  'Preview-Inter': Inter_400Regular,
  'Preview-Manrope': Manrope_400Regular,
  'Preview-PlayfairDisplay': PlayfairDisplay_400Regular,
  'Preview-DMSerifDisplay': DMSerifDisplay_400Regular,
  'Preview-BricolageGrotesque': BricolageGrotesque_500Medium,
  'Preview-Anton': Anton_400Regular,
  'Preview-Archivo': Archivo_400Regular,
  'Preview-Fraunces': Fraunces_400Regular,
};
const FAMILY: Record<string, keyof typeof PREVIEW_FONTS> = {
  'Inter': 'Preview-Inter', 'Manrope': 'Preview-Manrope', 'Playfair Display': 'Preview-PlayfairDisplay',
  'DM Serif Display': 'Preview-DMSerifDisplay', 'Bricolage Grotesque': 'Preview-BricolageGrotesque',
  'Anton': 'Preview-Anton', 'Archivo': 'Preview-Archivo', 'Fraunces': 'Preview-Fraunces',
};
/** A CSS font stack's first face, as a loaded font (else the stack's generic family). */
const previewFont = (stack: string, loaded: boolean) => {
  const first = (stack.split(',')[0] ?? '').trim().replace(/^["']|["']$/g, '');
  if (loaded && FAMILY[first]) return FAMILY[first];
  return /(^|,)\s*serif\s*$/i.test(stack) || /Georgia/.test(stack) ? (Platform.OS === 'ios' ? 'Georgia' : 'serif') : undefined;
};

export function WebsiteSettings({ tenantId }: { tenantId: string }) {
  const { data: site, isLoading } = useTenantSite(tenantId);
  const initSite   = useInitTenantSite();
  const updateSite = useUpdateTenantSite();
  const { data: tenant } = useTenant(tenantId);
  const [fontsLoaded] = useFonts(PREVIEW_FONTS);
  // Once a custom domain is live, show THAT alongside the built-in address.
  const { data: liveDomainRows = [] } = useTenantLiveDomainNames(tenantId);
  const liveDomains = canonicalDomains(liveDomainRows);
  // No subdomain: the web falls back to its /site route (on the host the
  // dashboard is on); the app's host is the platform's, so /site opens there.
  const defaultUrl = !tenant?.subdomain
    ? '/site'
    : `https://${tenant.subdomain}.${PLATFORM_BASE_DOMAIN}`;
  const hrefOf = (u: string) => (u.startsWith('/') ? `https://${PLATFORM_BASE_DOMAIN}${u}` : u);
  // Preview opens the built-in address: it always works, even while a custom
  // domain is still propagating.
  const previewUrl = defaultUrl;

  // Logo size follows the finger locally and saves on release.
  const [logoSize, setLogoSize] = useState<number | null>(null);
  // Meta fields: shown from local text so typing stays smooth; every change saves, as on the web.
  const [metaTitle, setMetaTitle] = useState<string | null>(null);
  const [metaDesc, setMetaDesc] = useState<string | null>(null);
  useEffect(() => { setMetaTitle(null); setMetaDesc(null); }, [tenantId]);

  if (isLoading) return <Loading />;

  // ── First-time setup: tenant hasn't created their site row yet ──────────────
  if (!site) {
    return (
      <View style={{ width: '100%', maxWidth: 768 }}>
        <LinearGradient colors={['#eff6ff', '#ffffff', '#faf5ff']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }}
          style={{ borderRadius: 24, borderWidth: 1, borderColor: '#dbeafe', padding: 24, marginBottom: 24 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 8 }}>
            <Sparkles size={14} color="#2563eb" strokeWidth={2.5} />
            <Text style={{ fontSize: 12, fontWeight: '600', color: '#2563eb', letterSpacing: 1 }}>NEW: SITE BUILDER</Text>
          </View>
          <Text style={{ fontSize: 22, fontWeight: '700', color: gray[900], marginBottom: 6 }}>Build your professional website in minutes</Text>
          <Text style={{ fontSize: 14, color: gray[600], lineHeight: 21 }}>
            Pick a template to start. We'll pre-fill your sections from the services, hours, and contact details you've already saved — so your site is publishable in one click, then customizable to taste.
          </Text>
        </LinearGradient>

        <View style={{ marginBottom: 12 }}>
          <Text style={{ fontSize: 12, fontWeight: '700', color: gray[500], letterSpacing: 1, marginBottom: 8 }}>CHOOSE A STARTING TEMPLATE</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
            {TEMPLATES.map(tpl => (
              <Pressable key={tpl.key} onPress={() => initSite.mutate({ tenantId, templateKey: tpl.key })}
                style={({ pressed }) => [{ width: '47%', flexGrow: 1, maxWidth: 240, backgroundColor: '#fff', borderWidth: 1, borderColor: pressed ? '#60a5fa' : gray[200], borderRadius: 16, padding: 12 }]}>
                <View style={{ aspectRatio: 4 / 3, borderRadius: 12, overflow: 'hidden', marginBottom: 12, backgroundColor: `${tpl.accent}10` }}>
                  <View style={{ position: 'absolute', top: 8, left: 8, right: 8, height: 6, borderRadius: 3, backgroundColor: tpl.accent }} />
                  <View style={{ position: 'absolute', bottom: 8, left: 8, right: 8, gap: 4 }}>
                    <View style={{ height: 8, width: '75%', borderRadius: 4, backgroundColor: 'rgba(55,65,81,0.3)' }} />
                    <View style={{ height: 8, width: '100%', borderRadius: 4, backgroundColor: 'rgba(55,65,81,0.2)' }} />
                    <View style={{ height: 8, width: '50%', borderRadius: 4, backgroundColor: 'rgba(55,65,81,0.2)' }} />
                  </View>
                  <View style={{ position: 'absolute', top: 0, bottom: 0, left: 0, right: 0, alignItems: 'center', justifyContent: 'center' }}>
                    <Text style={{ paddingHorizontal: 12, paddingVertical: 4, borderRadius: 4, fontSize: 10, fontWeight: '700', color: '#fff', backgroundColor: tpl.accent, overflow: 'hidden' }}>Book now</Text>
                  </View>
                </View>
                <Text style={{ fontSize: 14, fontWeight: '700', color: gray[900] }}>{tpl.label}</Text>
                <Text style={{ fontSize: 11, color: gray[500], marginTop: 2, lineHeight: 15 }}>{tpl.blurb}</Text>
              </Pressable>
            ))}
          </View>
        </View>
      </View>
    );
  }

  const shownLogo = logoSize ?? site.theme.logoSize ?? 40;
  const customAccent = !ACCENTS.includes(site.theme.accent);

  // ── Site exists: full builder shell ────────────────────────────────────────
  return (
    <View style={{ width: '100%', maxWidth: 896, gap: 0 }}>
      {/* Hero status header */}
      <View style={{ backgroundColor: '#fff', borderWidth: 1, borderColor: gray[100], borderRadius: 16, padding: 16, marginBottom: 16, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 12 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, flexGrow: 1, flexShrink: 1, flexBasis: 220, minWidth: 0 }}>
          <LinearGradient colors={['#3b82f6', '#1d4ed8']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }}
            style={{ width: 48, height: 48, borderRadius: 16, alignItems: 'center', justifyContent: 'center' }}>
            <Globe size={24} color="#fff" strokeWidth={2} />
          </LinearGradient>
          <View style={{ flex: 1, minWidth: 0 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 2 }}>
              <Text style={{ fontSize: 16, fontWeight: '700', color: gray[900], flexShrink: 1 }} numberOfLines={1}>Your Website</Text>
              {site.is_published ? (
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: '#ecfdf5', borderWidth: 1, borderColor: '#a7f3d0', borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2 }}>
                  <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: '#10b981' }} />
                  <Text style={{ fontSize: 10, fontWeight: '700', letterSpacing: 0.8, color: '#047857' }}>PUBLISHED</Text>
                </View>
              ) : (
                <Text style={{ fontSize: 10, fontWeight: '700', letterSpacing: 0.8, color: '#b45309', backgroundColor: '#fffbeb', borderWidth: 1, borderColor: '#fde68a', borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2, overflow: 'hidden' }}>DRAFT</Text>
              )}
            </View>
            <Pressable onPress={() => open(hrefOf(defaultUrl))}><Text style={{ fontSize: 12, fontFamily: MONO, color: blue }} numberOfLines={1}>{defaultUrl}</Text></Pressable>
            {/* Every live custom domain, listed under the built-in address. */}
            {liveDomains.map(d => String(d)).filter(Boolean).map(d => (
              <Pressable key={d} onPress={() => open(`https://${d}`)}><Text style={{ fontSize: 12, fontFamily: MONO, color: blue }} numberOfLines={1}>https://{d}</Text></Pressable>
            ))}
          </View>
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginLeft: 'auto' }}>
          <Button variant="secondary" size="sm" icon={Eye} onPress={() => open(hrefOf(previewUrl))}>Preview</Button>
          <Button variant="primary" size="sm" icon={site.is_published ? undefined : Power} loading={updateSite.isPending}
            onPress={() => updateSite.mutate({ tenantId, updates: { is_published: !site.is_published } })}>
            {site.is_published ? (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                <ArrowUp size={14} color="#fff" strokeWidth={2} style={{ transform: [{ rotate: '180deg' }] }} />
                <Text style={{ fontSize: 12, fontWeight: '500', color: '#fff' }}>Unpublish</Text>
              </View>
            ) : 'Publish'}
          </Button>
        </View>
      </View>

      {/* Template card — pick one of 5 distinct designs; content + theme carry over. */}
      <SettingCard title="Template" subtitle="Choose a design. Your sections, accent colour and font carry over — switch anytime.">
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
          {TEMPLATES.map(tpl => {
            const active = resolveKit(site.template).key === tpl.key;
            return (
              <Pressable key={tpl.key} onPress={() => { if (!active) updateSite.mutate({ tenantId, updates: { template: tpl.key } }); }}
                style={{ width: '47%', flexGrow: 1, maxWidth: 260, borderRadius: 16, padding: 12, borderWidth: active ? 2 : 1, borderColor: active ? blue : gray[200] }}>
                <View style={{ aspectRatio: 4 / 3, borderRadius: 12, overflow: 'hidden', marginBottom: 10, backgroundColor: tpl.swatch }}>
                  <View style={{ position: 'absolute', top: 8, left: 8, right: 8, height: 6, borderRadius: 3, backgroundColor: tpl.swatchText, opacity: 0.45 }} />
                  <View style={{ position: 'absolute', left: 8, right: 8, top: 0, bottom: 0, justifyContent: 'center', gap: 4 }}>
                    <View style={{ height: 10, width: '75%', borderRadius: 4, backgroundColor: tpl.swatchText, opacity: 0.85 }} />
                    <View style={{ height: 6, width: '100%', borderRadius: 4, backgroundColor: tpl.swatchText, opacity: 0.3 }} />
                  </View>
                  <Text style={{ position: 'absolute', bottom: 8, left: 8, paddingHorizontal: 8, paddingVertical: 2, borderRadius: 999, fontSize: 9, fontWeight: '700', backgroundColor: tpl.accent, color: '#fff', overflow: 'hidden' }}>Book</Text>
                  {active && <View style={{ position: 'absolute', top: 6, right: 6, width: 16, height: 16, borderRadius: 8, backgroundColor: blue, borderWidth: 2, borderColor: '#fff' }} />}
                </View>
                <Text style={{ fontSize: 14, fontWeight: '700', color: gray[900] }}>{tpl.label}</Text>
                <Text style={{ fontSize: 11, color: gray[500], lineHeight: 15 }}>{tpl.blurb}</Text>
              </Pressable>
            );
          })}
        </View>
        <Text style={{ fontSize: 12, color: gray[400], marginTop: 12 }}>Tap <Text style={{ fontWeight: '700' }}>Preview</Text> above to see the full design. Switching keeps your sections, accent colour and font.</Text>
      </SettingCard>

      {/* Theme card */}
      <SettingCard title="Theme" subtitle="Accent colour + font pair. Updates instantly across all sections.">
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 20 }}>
          <View style={{ flexGrow: 1, flexBasis: 260 }}>
            <Text style={{ fontSize: 12, fontWeight: '700', color: gray[500], letterSpacing: 1, marginBottom: 8 }}>ACCENT COLOUR</Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              {ACCENTS.map(col => (
                <Pressable key={col} onPress={() => updateSite.mutate({ tenantId, updates: { theme: { ...site.theme, accent: col } } })}
                  accessibilityLabel={col}
                  style={{ width: 36, height: 36, borderRadius: 12, backgroundColor: col, borderWidth: 2, borderColor: site.theme.accent === col ? gray[900] : 'transparent', transform: [{ scale: site.theme.accent === col ? 1.1 : 1 }] }} />
              ))}
              {/* Any other colour: the web's colour input, here a palette + hex box. */}
              <View style={{ width: 36, height: 36, borderRadius: 12, borderWidth: 2, borderColor: customAccent ? gray[900] : 'transparent', transform: [{ scale: customAccent ? 1.1 : 1 }], overflow: 'hidden' }}>
                <ColorInput value={customAccent ? site.theme.accent : '#f3f4f6'} size={32} radius={10}
                  onChange={hex => updateSite.mutate({ tenantId, updates: { theme: { ...site.theme, accent: hex } } })} />
                {!customAccent && (
                  <View pointerEvents="none" style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, alignItems: 'center', justifyContent: 'center' }}>
                    <Plus size={16} color={gray[500]} strokeWidth={2} />
                  </View>
                )}
              </View>
            </View>
          </View>
          <View style={{ flexGrow: 1, flexBasis: 260 }}>
            <Text style={{ fontSize: 12, fontWeight: '700', color: gray[500], letterSpacing: 1, marginBottom: 8 }}>FONT PAIR</Text>
            <View style={{ gap: 6 }}>
              {(() => {
                const kitHeadingFont = resolveKit(site.template).headingFont;
                // 'auto' / unset = the template's own fonts; anything else is an
                // explicit override. Every pair is selectable on every template.
                const effFont = (!site.theme.font || site.theme.font === 'auto') ? 'auto' : site.theme.font;
                const opts = [
                  { key: 'auto',     label: 'Template default', preview: 'The quick brown fox', font: kitHeadingFont },
                  { key: 'inter',    label: 'Inter',            preview: 'The quick brown fox', font: FONTS.inter.heading },
                  { key: 'manrope',  label: 'Manrope',          preview: 'The quick brown fox', font: FONTS.manrope.heading },
                  { key: 'playfair', label: 'Playfair + Inter', preview: 'The quick brown fox', font: FONTS.playfair.heading },
                  { key: 'dmserif',  label: 'DM Serif + DM Sans', preview: 'The quick brown fox', font: FONTS.dmserif.heading },
                ];
                return opts.map(f => (
                  <Pressable key={f.key}
                    onPress={() => updateSite.mutate({ tenantId, updates: { theme: { ...site.theme, font: f.key as any } } })}
                    style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', backgroundColor: '#fff', borderRadius: 12, paddingHorizontal: 12, paddingVertical: 8,
                      borderWidth: effFont === f.key ? 2 : 1, borderColor: effFont === f.key ? blue : gray[200] }}>
                    <View style={{ flex: 1 }}>
                      <Text style={{ fontSize: 12, fontWeight: '600', color: gray[900] }}>{f.label}</Text>
                      <Text style={{ fontSize: 14, color: gray[600], fontFamily: previewFont(f.font, fontsLoaded) }}>{f.preview}</Text>
                    </View>
                    {effFont === f.key && <Check size={16} color={blue} strokeWidth={2.5} />}
                  </Pressable>
                ));
              })()}
            </View>
          </View>
        </View>

        {/* Logo size slider — controls the header logo height on the public site. */}
        <View style={{ marginTop: 20, paddingTop: 20, borderTopWidth: 1, borderTopColor: gray[100] }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
            <Text style={{ fontSize: 12, fontWeight: '700', color: gray[500], letterSpacing: 1 }}>LOGO SIZE</Text>
            <Text style={{ fontSize: 11, fontWeight: '600', color: gray[700], fontVariant: ['tabular-nums'] }}>{shownLogo}px</Text>
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <View style={{ width: 48, height: 48, borderRadius: 8, backgroundColor: gray[50], borderWidth: 1, borderColor: gray[200], alignItems: 'center', justifyContent: 'center' }}>
              <View style={{ borderRadius: 4, backgroundColor: gray[300], width: shownLogo * 0.5, height: shownLogo * 0.5 }} />
            </View>
            <RangeSlider min={24} max={96} step={2} value={shownLogo} color={blue}
              onChange={setLogoSize}
              onCommit={v => { setLogoSize(null); updateSite.mutate({ tenantId, updates: { theme: { ...site.theme, logoSize: v } } }); }} />
          </View>
          <Text style={{ fontSize: 10, color: gray[400], marginTop: 6 }}>Adjusts the logo height in the public site header (24–96 px).</Text>
        </View>
      </SettingCard>

      {/* Sections */}
      <SettingCard title="Sections" subtitle="Reorder, toggle, and edit each section. Auto-populated sections pull from your existing data.">
        <SectionsManager
          tenantId={tenantId}
          site={site}
          onUpdate={s => updateSite.mutate({ tenantId, updates: { sections: s } })} />
      </SettingCard>

      {/* Meta & SEO + Custom domain (side by side on a wide screen) */}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: 16 }}>
        <View style={{ flexGrow: 1, flexBasis: 320 }}>
          <SettingCard title="Meta & SEO" subtitle="How your site appears in search results and shared links.">
            <View style={{ gap: 12 }}>
              <Input label="Site title" value={metaTitle ?? site.meta.title} placeholder="e.g. Sunrise Home Services"
                onChangeText={t => { setMetaTitle(t); updateSite.mutate({ tenantId, updates: { meta: { ...site.meta, title: t } } }); }} />
              <View>
                <Text style={{ fontSize: 14, fontWeight: '500', color: gray[700], marginBottom: 6 }}>Description</Text>
                <TextInput value={metaDesc ?? site.meta.description} placeholder="One sentence about your business" placeholderTextColor={gray[400]}
                  multiline textAlignVertical="top"
                  onChangeText={t => { setMetaDesc(t); updateSite.mutate({ tenantId, updates: { meta: { ...site.meta, description: t } } }); }}
                  style={[c.input, { minHeight: 58 }]} />
              </View>
            </View>
          </SettingCard>
        </View>
        <View style={{ flexGrow: 1, flexBasis: 320 }}>
          <CustomDomainCard tenantId={tenantId} />
        </View>
      </View>
    </View>
  );
}
