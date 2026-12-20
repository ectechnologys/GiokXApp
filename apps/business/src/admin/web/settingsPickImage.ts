// The web's <input type="file" accept="image/*"> for the Settings page. On a
// phone that box offers the photo library and Files alike; here the admin is
// asked which (Photos / Files), then the picture(s) come back in one shape.
import * as DocumentPicker from 'expo-document-picker'
import * as ImagePicker from 'expo-image-picker'
import { Alert } from 'react-native'

export type PickedAsset = {
  uri: string
  name: string
  mimeType: string
  /** Bytes, when the picker knows. */
  size: number
  /** Pixels, when known (Files leaves them 0). */
  width: number
  height: number
}

/** Photos or Files? null when the admin backs out. */
export function chooseImageSource(title = 'Add a picture'): Promise<'photos' | 'files' | null> {
  return new Promise(resolve => {
    let done = false
    const end = (v: 'photos' | 'files' | null) => { if (!done) { done = true; resolve(v) } }
    Alert.alert('', title, [
      { text: 'Cancel', style: 'cancel', onPress: () => end(null) },
      { text: 'Files', onPress: () => end('files') },
      { text: 'Photos', onPress: () => end('photos') },
    ], { cancelable: true, onDismiss: () => end(null) })
  })
}

const extOf = (name: string) => (name.split('?')[0].split('.').pop() || '').toLowerCase()
const MIME_BY_EXT: Record<string, string> = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp',
  svg: 'image/svg+xml', heic: 'image/heic', heif: 'image/heif', bmp: 'image/bmp',
}

/** Pick from the given place. `types` are the web input's accept list. */
export async function pickImageAssets(source: 'photos' | 'files', opts: {
  multiple?: boolean; limit?: number; types?: string[]
} = {}): Promise<PickedAsset[] | null> {
  if (source === 'photos') {
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync()
    if (!perm.granted) throw new Error('Photo access was not given.')
    const r = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'], quality: 1, allowsMultipleSelection: !!opts.multiple,
      selectionLimit: opts.limit ?? (opts.multiple ? 0 : 1),
    })
    if (r.canceled || !r.assets?.length) return null
    return r.assets.map(a => {
      const name = a.fileName || a.uri.split('/').pop() || 'image.jpg'
      return { uri: a.uri, name, mimeType: a.mimeType || MIME_BY_EXT[extOf(name)] || 'image/jpeg', size: a.fileSize ?? 0, width: a.width || 0, height: a.height || 0 }
    })
  }
  const r = await DocumentPicker.getDocumentAsync({ type: opts.types ?? ['image/*'], multiple: !!opts.multiple, copyToCacheDirectory: true })
  if (r.canceled || !r.assets?.length) return null
  const list = opts.limit ? r.assets.slice(0, opts.limit) : r.assets
  return list.map(f => ({
    uri: f.uri, name: f.name, mimeType: f.mimeType || MIME_BY_EXT[extOf(f.name)] || 'application/octet-stream',
    size: f.size ?? 0, width: 0, height: 0,
  }))
}

/** Ask Photos / Files, then pick. null when cancelled either way. */
export async function pickImagesAsk(opts: { multiple?: boolean; limit?: number; types?: string[]; title?: string } = {}): Promise<PickedAsset[] | null> {
  const src = await chooseImageSource(opts.title)
  if (!src) return null
  return pickImageAssets(src, opts)
}
