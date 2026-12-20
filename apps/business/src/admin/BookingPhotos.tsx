// The booking details' Photos box (web AppointmentDetailModal "Photos"): up to
// MAX_PHOTOS per booking in the shared booking-photos bucket, a 4-across grid
// with a remove (×) on each, tap for the full-screen viewer, "Upload Photo".
// Upload and remove write attachment_urls and broadcast on both tenant topics
// so staff cards and the customer's account refresh, as the web does.
import { useQueryClient } from '@tanstack/react-query';
import * as ImagePicker from 'expo-image-picker';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { Camera, X } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { Lightbox } from '@/components/chat/Lightbox';
import { ask, tell } from './dialogs';
import { supabase, SUPABASE_ANON_KEY, SUPABASE_URL } from './supabase';
import { gray } from './ui';

const MAX_PHOTOS = 5; // Per-booking photo cap; enforced server-side too.
const MAX_PHOTO_BYTES = 600 * 1024; // 600 KB per photo; enforced server-side too.

/** web compressBookingPhoto: 1280 px long side, ~150 KB JPEG. */
async function compress(a: ImagePicker.ImagePickerAsset): Promise<{ uri: string; size: number }> {
  const long = Math.max(a.width || 0, a.height || 0);
  let q = 0.8;
  for (;;) {
    const ctx = ImageManipulator.manipulate(a.uri);
    if (long > 1280) ctx.resize(a.width >= a.height ? { width: 1280 } : { height: 1280 });
    const img = await (await ctx.renderAsync()).saveAsync({ compress: q, format: SaveFormat.JPEG });
    const size = (await (await fetch(img.uri)).arrayBuffer()).byteLength;
    if (size <= 150 * 1024 || q <= 0.45) return { uri: img.uri, size };
    q -= 0.15;
  }
}

/** Take a photo or choose from the library; null if dismissed. */
function pickSource(): Promise<'camera' | 'library' | null> {
  return new Promise((resolve) => {
    Alert.alert('Upload Photo', undefined, [
      { text: 'Take photo', onPress: () => resolve('camera') },
      { text: 'Choose from library', onPress: () => resolve('library') },
      { text: 'Cancel', style: 'cancel', onPress: () => resolve(null) },
    ], { cancelable: true, onDismiss: () => resolve(null) });
  });
}

function broadcast(tenantId: string, appointmentId: string) {
  const payload = { appointmentId, source: 'admin-attachment' };
  void fetch(`${SUPABASE_URL}/realtime/v1/api/broadcast`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${SUPABASE_ANON_KEY}` },
    body: JSON.stringify({
      messages: [
        { topic: `tenant-${tenantId}-appointments`, event: 'changed', payload, private: false },
        { topic: `tenant-${tenantId}-assignments`, event: 'changed', payload, private: false },
      ],
    }),
  }).catch((e) => console.warn('[booking photos] broadcast failed', e));
}

export function BookingPhotos({ tenantId, bookingId, urls }: { tenantId: string; bookingId: string; urls: unknown }) {
  const qc = useQueryClient();
  const [uploading, setUploading] = useState(false);
  const [localUrls, setLocalUrls] = useState<string[]>(Array.isArray(urls) ? urls : []);
  // Live-sync with the refetched booking (photos added by staff / customer).
  useEffect(() => { setLocalUrls(Array.isArray(urls) ? urls : []); }, [JSON.stringify(urls)]); // eslint-disable-line react-hooks/exhaustive-deps
  const [lightboxIdx, setLightboxIdx] = useState<number | null>(null);
  useEffect(() => {
    if (lightboxIdx !== null && lightboxIdx >= localUrls.length) setLightboxIdx(null);
  }, [lightboxIdx, localUrls.length]);
  const [deletingUrl, setDeletingUrl] = useState<string | null>(null);

  async function handlePhotoUpload() {
    const available = MAX_PHOTOS - localUrls.length;
    if (available <= 0) { void tell(`Photo limit reached — up to ${MAX_PHOTOS} per booking.`); return; }
    // The web's file input offers the camera as well as the library.
    const source = await pickSource();
    if (!source) return;
    const perm = source === 'camera'
      ? await ImagePicker.requestCameraPermissionsAsync()
      : await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) { void tell(source === 'camera' ? 'Camera permission was not given.' : 'Photo access was not given.'); return; }
    const r = source === 'camera'
      ? await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 1 })
      : await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 1, allowsMultipleSelection: true, selectionLimit: available });
    if (r.canceled || !r.assets?.length) return;
    let assets = r.assets;
    if (assets.length > available) {
      void tell(`Only ${available} more photo${available === 1 ? '' : 's'} can be added (max ${MAX_PHOTOS} per booking).`);
      assets = assets.slice(0, available);
    }
    setUploading(true);
    try {
      let files = await Promise.all(assets.map(compress));
      const oversized = files.filter((f) => f.size > MAX_PHOTO_BYTES);
      if (oversized.length) {
        void tell(`${oversized.length} photo${oversized.length === 1 ? ' is' : 's are'} over ${MAX_PHOTO_BYTES / 1024} KB and won't be uploaded. Please use smaller images.`);
        files = files.filter((f) => f.size <= MAX_PHOTO_BYTES);
      }
      if (!files.length) return;
      const newUrls: string[] = [];
      for (const file of files) {
        const path = `${tenantId}/${bookingId}/${Date.now()}-${Math.random().toString(36).slice(2)}.jpg`;
        const body = await (await fetch(file.uri)).arrayBuffer();
        const { error: upErr } = await supabase.storage.from('booking-photos').upload(path, body, { contentType: 'image/jpeg' });
        if (upErr) throw upErr;
        const { data: { publicUrl } } = supabase.storage.from('booking-photos').getPublicUrl(path);
        newUrls.push(publicUrl);
      }
      const updated = [...localUrls, ...newUrls];
      const { error: dbErr } = await supabase.from('appointments').update({ attachment_urls: updated }).eq('id', bookingId);
      if (dbErr) throw dbErr;
      setLocalUrls(updated);
      qc.invalidateQueries({ queryKey: ['bookings'] });
      broadcast(tenantId, bookingId);
    } catch (err: any) {
      void tell('Upload failed: ' + (err?.message ?? err));
    } finally {
      setUploading(false);
    }
  }

  async function handlePhotoDelete(url: string) {
    if (deletingUrl) return;
    if (!(await ask('Remove this photo?'))) return;
    setDeletingUrl(url);
    const remaining = localUrls.filter((u) => u !== url);
    const rollback = localUrls;
    setLocalUrls(remaining);
    try {
      const { error: dbErr } = await supabase.from('appointments').update({ attachment_urls: remaining }).eq('id', bookingId);
      if (dbErr) throw dbErr;
      qc.invalidateQueries({ queryKey: ['bookings'] });
      const marker = '/booking-photos/';
      const idx = url.indexOf(marker);
      if (idx >= 0) {
        const path = decodeURIComponent(url.slice(idx + marker.length).split('?')[0]);
        await supabase.storage.from('booking-photos').remove([path]);
      }
      broadcast(tenantId, bookingId);
    } catch (err: any) {
      setLocalUrls(rollback);
      void tell('Delete failed: ' + (err?.message ?? err));
    } finally {
      setDeletingUrl(null);
    }
  }

  return (
    <View style={s.box}>
      <View style={s.head}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Camera size={16} color={gray[400]} strokeWidth={2} />
          <Text style={{ fontSize: 14, fontWeight: '500', color: gray[700] }}>Photos</Text>
          {localUrls.length > 0 && <Text style={s.count}>{localUrls.length}/{MAX_PHOTOS}</Text>}
        </View>
        {localUrls.length >= MAX_PHOTOS ? (
          <Text style={{ fontSize: 11, color: gray[400], fontWeight: '500' }}>Max {MAX_PHOTOS} photos</Text>
        ) : (
          <Pressable onPress={handlePhotoUpload} disabled={uploading} style={[s.upload, uploading && { opacity: 0.5 }]}>
            {uploading ? <ActivityIndicator size="small" color={gray[600]} style={{ transform: [{ scale: 0.6 }] }} /> : <Camera size={12} color={gray[600]} strokeWidth={2} />}
            <Text style={{ fontSize: 12, color: gray[600] }}>{uploading ? 'Uploading…' : 'Upload Photo'}</Text>
          </Pressable>
        )}
      </View>
      {localUrls.length > 0 && (
        <View style={s.grid}>
          {localUrls.map((url, i) => (
            <View key={i} style={s.cell}>
              <Pressable onPress={() => setLightboxIdx(i)} accessibilityLabel={`View photo ${i + 1}`} style={s.thumb}>
                <Image source={{ uri: url }} style={{ width: '100%', height: '100%' }} resizeMode="cover" />
              </Pressable>
              <Pressable onPress={() => handlePhotoDelete(url)} disabled={deletingUrl === url} accessibilityLabel="Remove photo" hitSlop={6} style={s.remove}>
                {deletingUrl === url ? <ActivityIndicator size="small" color={gray[500]} style={{ transform: [{ scale: 0.5 }] }} /> : <X size={12} color={gray[500]} strokeWidth={3} />}
              </Pressable>
            </View>
          ))}
        </View>
      )}
      <Lightbox urls={lightboxIdx !== null ? localUrls : null} index={lightboxIdx ?? 0} onClose={() => setLightboxIdx(null)} />
    </View>
  );
}

const s = StyleSheet.create({
  box: { borderWidth: 1, borderColor: gray[100], borderRadius: 12, padding: 12 },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 },
  count: { fontSize: 11, color: '#fff', backgroundColor: gray[400], paddingHorizontal: 6, paddingVertical: 2, borderRadius: 999, fontWeight: '500', overflow: 'hidden' },
  upload: { flexDirection: 'row', alignItems: 'center', gap: 4, borderWidth: 1, borderColor: gray[200], borderRadius: 8, paddingHorizontal: 8, paddingVertical: 4 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', marginHorizontal: -3 },
  cell: { width: '25%', aspectRatio: 1, padding: 3 },
  thumb: { flex: 1, borderRadius: 8, overflow: 'hidden', backgroundColor: gray[100] },
  remove: { position: 'absolute', top: -3, right: -3, width: 20, height: 20, borderRadius: 10, backgroundColor: '#fff', borderWidth: 1, borderColor: gray[300], alignItems: 'center', justifyContent: 'center', elevation: 1 },
});
