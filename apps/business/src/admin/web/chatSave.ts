// Save a chat photo or file to the phone, the way WhatsApp's download does —
// the website's lib/saveFile.ts for the app. The file is fetched into the
// app's cache first; a photo then goes into the phone's gallery ("Save
// photo"), any other file to the share sheet (Save to Files / Drive, send…),
// which is what the web does on a phone too. A file that couldn't be fetched
// is opened instead, so it can still be saved from there.
import { Directory, File, Paths } from 'expo-file-system'
import { Asset, requestPermissionsAsync } from 'expo-media-library'
import * as Sharing from 'expo-sharing'
import { Linking } from 'react-native'

/** A file name for the URL: its own last path segment, else a dated one. */
export function fileNameFor(url: string, fallbackExt = 'jpg'): string {
  try {
    const last = decodeURIComponent(new URL(url).pathname.split('/').pop() ?? '')
    if (/\.[a-z0-9]{2,5}$/i.test(last)) return last
  } catch { /* not a URL */ }
  const d = new Date()
  const p = (n: number) => String(n).padStart(2, '0')
  return `GiokX-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}.${fallbackExt}`
}

/** A local copy of `url` under `name` in the app's cache (a local file as is). */
async function localCopy(url: string, name: string): Promise<File> {
  if (!/^https?:/i.test(url)) return new File(url)
  const dir = new Directory(Paths.cache, 'chat-saves', String(Date.now()))
  dir.create({ intermediates: true, idempotent: true })
  const safe = name.replace(/[/\\?%*:|"<>]/g, '_') || fileNameFor(url)
  return File.downloadFileAsync(url, new File(dir, safe), { idempotent: true })
}

/** Save a photo into the phone's gallery. Resolves true when saved; throws
 *  'photos' when the app may not add to the gallery. */
export async function savePhoto(url: string): Promise<boolean> {
  const perm = await requestPermissionsAsync(true, ['photo'])
  if (!perm.granted) throw new Error('photos')
  let file: File
  try { file = await localCopy(url, fileNameFor(url)) } catch {
    void Linking.openURL(url).catch(() => {})
    return false
  }
  await Asset.create(file.uri)
  return true
}

/** Save `url` as `name` (Save to Files / Drive …). Resolves once handed to the
 *  phone (or the sheet was closed). */
export async function saveFile(url: string, name?: string, mimeType?: string): Promise<void> {
  const fileName = name?.trim() || fileNameFor(url, 'bin')
  let file: File
  try { file = await localCopy(url, fileName) } catch {
    void Linking.openURL(url).catch(() => {})
    return
  }
  if (await Sharing.isAvailableAsync()) {
    await Sharing.shareAsync(file.uri, { dialogTitle: fileName, ...(mimeType ? { mimeType } : {}) })
    return
  }
  void Linking.openURL(url).catch(() => {})
}
