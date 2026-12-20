// Settings → Company, as the web's CompanySettings: the company logo (picked
// from Photos or Files — any image, SVG included, as the web's accept="image/*";
// transparent edges trimmed, longest side 600 px, saved in settings as a PNG
// data URL, by the web's own canvas code in LogoCanvas) and the profile
// fields, each saved 0.7 s after typing stops.
import { Image } from 'expo-image';
import { File } from 'expo-file-system';
import { ArrowUp } from 'lucide-react-native';
import { useRef, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { tell } from '../../dialogs';
import { Input } from '../../form';
import { gray } from '../../ui';
import { stripSpaces } from '../../web/customersExtra';
import { useSettings, useUpdateSettings } from '../../web/data';
import { pickImagesAsk } from '../../web/settingsPickImage';
import { useLogoCanvas } from './LogoCanvas';
import { Button, Loading, SectionColumn, SettingCard, Textarea } from './common';

/** The web's <Input type="email">: spaces never reach the box — typed or
 *  pasted, they are stripped as they arrive (lib/noSpace scrubContact). */
function EmailInput({ label, defaultValue, onChangeText }: { label: string; defaultValue: string; onChangeText: (t: string) => void }) {
  const [v, setV] = useState(defaultValue);
  return (
    <Input label={label} value={v} keyboardType="email-address" autoCapitalize="none" autoCorrect={false}
      onChangeText={t => { const c = stripSpaces(t); setV(c); onChangeText(c); }} />
  );
}

export function CompanySettings({ tenantId }: { tenantId: string }) {
  const { data: s, isLoading } = useSettings(tenantId);
  const update = useUpdateSettings();
  const debounces = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  const [uploading, setUploading] = useState(false);
  // The web's h-10 object-contain: 40 px high, width from the picture.
  const [logoRatio, setLogoRatio] = useState(2.4);

  const saveDebounced = (updates: any, delay = 700) => {
    const key = Object.keys(updates)[0];
    clearTimeout(debounces.current[key]);
    debounces.current[key] = setTimeout(() =>
      update.mutateAsync({ tenantId, updates }).catch((e: any) => void tell(e?.message ?? 'Failed to save')),
      delay,
    );
  };

  const logoCanvas = useLogoCanvas();
  const handleLogoUpload = async () => {
    let picked;
    try { picked = await pickImagesAsk({ title: 'Upload Logo' }); }
    catch (e: any) { void tell(e?.message ?? 'Photo access was not given.'); return; }
    const file = picked?.[0];
    if (!file) return;
    if (!file.mimeType.startsWith('image/')) { void tell('Please select an image file.'); return; }
    if (file.size > 5 * 1024 * 1024) { void tell('Image must be under 5 MB.'); return; }
    setUploading(true);
    try {
      const base64 = await new File(file.uri).base64();
      if (!base64) throw new Error('Failed to read image');
      // Trim transparent edges, longest side 600 px, PNG — the web's canvas.
      const dataUrl = await logoCanvas.toPng(`data:${file.mimeType};base64,${base64}`);
      await update.mutateAsync({ tenantId, updates: { company_logo_url: dataUrl } as any });
    } catch (err: any) {
      void tell(err?.message ?? 'Upload failed. Please try again.');
    } finally {
      setUploading(false);
    }
  };

  const handleRemoveLogo = async () => {
    await update.mutateAsync({ tenantId, updates: { company_logo_url: null } as any }).catch((e: any) => void tell(e?.message ?? 'Failed to remove logo'));
  };

  if (isLoading) return <Loading />;

  const def = (k: string) => ((s as any)?.[k] as string) ?? '';
  const hint = { fontSize: 12, color: gray[400], marginTop: 4, lineHeight: 17 } as const;
  const social = (label: string, key: string, placeholder: string) => (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      <Text style={{ width: 80, fontSize: 14, color: gray[500] }}>{label}</Text>
      <Input defaultValue={def(key)} placeholder={placeholder} autoCapitalize="none" autoCorrect={false} keyboardType="url"
        onChangeText={t => saveDebounced({ [key]: t })} />
    </View>
  );

  return (
    <SectionColumn>
      {logoCanvas.host}
      <SettingCard title="Company Profile" subtitle="Details shown on invoices, quotations, and payment vouchers">
        <View style={{ gap: 16 }}>
          <View>
            <Text style={{ fontSize: 14, fontWeight: '500', color: gray[700], marginBottom: 8 }}>Company Logo</Text>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
              {s?.company_logo_url
                ? <Image source={{ uri: s.company_logo_url }} style={{ height: 40, width: Math.min(240, 40 * logoRatio), borderRadius: 4 }} contentFit="contain"
                    onLoad={e => { const { width, height } = e.source; if (width > 0 && height > 0) setLogoRatio(width / height); }} />
                : <View style={{ height: 40, width: 96, backgroundColor: gray[100], borderRadius: 8, alignItems: 'center', justifyContent: 'center' }}>
                    <Text style={{ color: gray[400], fontSize: 12 }}>No logo</Text>
                  </View>}
              <Button variant="secondary" size="sm" loading={uploading} icon={ArrowUp} onPress={handleLogoUpload}>
                {uploading ? 'Uploading…' : 'Upload Logo'}
              </Button>
              {!!s?.company_logo_url && (
                <Pressable onPress={handleRemoveLogo} hitSlop={8}>
                  <Text style={{ fontSize: 12, color: '#ef4444', textDecorationLine: 'underline' }}>Remove</Text>
                </Pressable>
              )}
            </View>
            <Text style={hint}>PNG, JPG, SVG — max 2 MB</Text>
          </View>
          <View>
            <Input label="Business Name" defaultValue={def('business_name')} onChangeText={t => saveDebounced({ business_name: t })} />
            <Text style={hint}>The name your team and customers know you by. Shown in team chat as you.</Text>
          </View>
          <View>
            <Input label="Company Name" defaultValue={def('company_name')} onChangeText={t => saveDebounced({ company_name: t })} />
            <Text style={hint}>Registered name, printed on invoices, quotations and vouchers.</Text>
          </View>
          <Input label="Registration Number" defaultValue={def('registration_number')} onChangeText={t => saveDebounced({ registration_number: t })} />
          <Textarea label="Company Address" rows={3} defaultValue={def('company_address')} onChangeText={t => saveDebounced({ company_address: t })} />
          <Textarea label="About" rows={4} defaultValue={def('about')} onChangeText={t => saveDebounced({ about: t })} />
          <Input label="Contact Number" defaultValue={def('contact_number')} onChangeText={t => saveDebounced({ contact_number: t })} />
          <EmailInput label="Email" defaultValue={def('email')} onChangeText={t => saveDebounced({ email: t })} />
          <Input label="Website" keyboardType="url" autoCapitalize="none" autoCorrect={false} defaultValue={def('website')} onChangeText={t => saveDebounced({ website: t })} />
          <Input label="TIN (Tax Identification Number)" defaultValue={def('tin')} placeholder="e.g. C12345678000" onChangeText={t => saveDebounced({ tin: t })} />
          <Input label="SST Registration Number" defaultValue={def('sst')} placeholder="e.g. W10-1234-56789012" onChangeText={t => saveDebounced({ sst: t })} />
          {social('Facebook', 'facebook', 'https://www.facebook.com/yourpage')}
          {social('Instagram', 'instagram', 'https://www.instagram.com/yourpage')}
          {social('TikTok', 'tiktok', 'https://tiktok.com/@yourpage')}
        </View>
      </SettingCard>
    </SectionColumn>
  );
}
