// Settings → Team → Collect payment on-site: the bank transfer details staff
// show the customer, and the optional payment QR (as the web's
// CollectPaymentBank). The QR is stored in bank_qr as a JPEG data URL, at most
// 640 px on its long side, exactly as the web's canvas re-encode does.
import { Image } from 'expo-image';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { tell } from '../../dialogs';
import { Input, Label } from '../../form';
import { gray } from '../../ui';
import type { useUpdateSettings } from '../../web/data';
import { pickImagesAsk } from '../../web/settingsPickImage';
import { Button } from './common';

export function CollectPaymentBank({ tenantId, s, update }: { tenantId: string; s: any; update: ReturnType<typeof useUpdateSettings> }) {
  const [uploading, setUploading] = useState(false)
  const save = (u: any) => update.mutateAsync({ tenantId, updates: u }).catch((e: any) => { void tell(e?.message ?? 'Failed to save') })
  // Only a real uploaded image counts. A removed QR can round-trip as '' or a
  // stale {value:null} wrapper — both must read as "no QR", not a broken <img>.
  const hasQr = typeof s?.bank_qr === 'string' && s.bank_qr.startsWith('data:')
  const handleQr = async () => {
    // Photos or Files, as the web's accept="image/*" box offers on a phone.
    let picked
    try { picked = await pickImagesAsk({ title: 'Payment QR' }) }
    catch (e: any) { void tell(e?.message ?? 'Photo access was not given.'); return }
    const a = picked?.[0]
    if (!a) return
    if (a.mimeType && !a.mimeType.startsWith('image/')) { void tell('Please select an image.'); return }
    if (a.size > 6 * 1024 * 1024) { void tell('Image must be under 6 MB.'); return }
    setUploading(true)
    try {
      if (!a.width || !a.height) {
        const probe = await ImageManipulator.manipulate(a.uri).renderAsync()
        a.width = probe.width; a.height = probe.height
      }
      const max = 640, long = Math.max(a.width || 0, a.height || 0)
      const ctx = ImageManipulator.manipulate(a.uri)
      if (long > max) ctx.resize(a.width >= a.height ? { width: max } : { height: max })
      const img = await (await ctx.renderAsync()).saveAsync({ compress: 0.85, format: SaveFormat.JPEG, base64: true })
      if (!img.base64) throw new Error('Could not read image')
      await save({ bank_qr: `data:image/jpeg;base64,${img.base64}` })
    } catch (er: any) { void tell(er?.message ?? 'Upload failed') }
    finally { setUploading(false) }
  }
  return (
    <View style={{ marginTop: 16, paddingTop: 16, borderTopWidth: 1, borderTopColor: gray[100], gap: 12 }}>
      <View>
        <Text style={{ fontSize: 14, fontWeight: '500', color: gray[800] }}>Bank transfer details (optional)</Text>
        <Text style={{ fontSize: 12, color: gray[500], marginTop: 2 }}>Shown to staff to collect a transfer. Leave blank to offer Cash only.</Text>
      </View>
      <View style={{ flexDirection: 'row' }}>
        <Input label="Account holder name" placeholder="e.g. Sparkle Home Services Sdn. Bhd." defaultValue={s?.bank_account_name ?? ''}
          onEndEditing={e => save({ bank_account_name: (e.nativeEvent.text ?? '').trim() })} />
      </View>
      <View style={{ flexDirection: 'row', gap: 12 }}>
        <Input label="Bank" placeholder="e.g. Maybank" defaultValue={s?.bank_name ?? ''} onEndEditing={e => save({ bank_name: (e.nativeEvent.text ?? '').trim() })} />
        <Input label="Account number" placeholder="e.g. 5123 4567 8901" defaultValue={s?.bank_account_number ?? ''} onEndEditing={e => save({ bank_account_number: (e.nativeEvent.text ?? '').trim() })} />
      </View>
      <View>
        <Label>Payment QR</Label>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          {hasQr && <Image source={{ uri: s.bank_qr }} style={{ height: 96, width: 96, borderRadius: 8, borderWidth: 1, borderColor: gray[200], backgroundColor: '#fff' }} contentFit="contain" />}
          <Button variant="secondary" size="sm" loading={uploading} onPress={handleQr}>{hasQr ? 'Replace QR' : 'Upload QR'}</Button>
          {hasQr && <Pressable onPress={() => save({ bank_qr: '' })} hitSlop={8}><Text style={{ fontSize: 12, color: '#dc2626' }}>Remove</Text></Pressable>}
        </View>
        {/* How the two bank-transfer modes are chosen. */}
        <View style={{ marginTop: 8, gap: 4, borderRadius: 8, backgroundColor: gray[50], borderWidth: 1, borderColor: gray[100], padding: 10 }}>
          <Text style={{ fontSize: 12, color: gray[500] }}><Text style={{ fontWeight: '600', color: gray[700] }}>Uploaded:</Text> staff show this QR + confirm with a photo.</Text>
          <Text style={{ fontSize: 12, color: gray[500] }}><Text style={{ fontWeight: '600', color: gray[700] }}>Empty:</Text> auto-confirming dynamic DuitNow QR from your gateway.</Text>
          <Text style={{ fontSize: 12, color: '#b45309' }}>Requires DuitNow enabled in your payment gateway portal.</Text>
        </View>
      </View>
    </View>
  )
}
