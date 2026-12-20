// The web's lib/imageCompress.ts compressImage, for the Settings page: fit
// within maxDim, step JPEG quality down (0.7 → 0.4 by 0.1), then — if still
// over the byte budget — shrink the dimensions by 0.8 at quality 0.5 until
// under it or the long side reaches minDim. Keeps the original when it is a
// JPEG/PNG that is already smaller. The canvas is expo-image-manipulator here.
// On any failure the original bytes go, as on the web (throws only when even
// those can't be read).
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator'

const MAX_DIM_CHAT = 1280            // longest edge, px
const MAX_BYTES_CHAT = 150 * 1024    // target ceiling — ~150 KB
const MIN_DIM_CHAT = 600             // don't shrink past this chasing bytes

export type ImageSource = { uri: string; width?: number; height?: number; mimeType?: string | null; name?: string | null }
export type Compressed = { body: ArrayBuffer; type: string; ext: string }

const readBytes = async (uri: string) => (await fetch(uri)).arrayBuffer()

export async function compressImage(file: ImageSource, opts: {
  maxDim?: number; maxBytes?: number; minDim?: number; startQuality?: number
} = {}): Promise<Compressed> {
  const MAX_DIM = opts.maxDim ?? MAX_DIM_CHAT
  const MAX_BYTES = opts.maxBytes ?? MAX_BYTES_CHAT
  const MIN_DIM = opts.minDim ?? MIN_DIM_CHAT
  const origType = file.mimeType || ''
  const origExt = (String(file.name || file.uri).split('?')[0].split('.').pop() || 'jpg').toLowerCase()
  let original: ArrayBuffer | null = null
  const orig = async (): Promise<Compressed> => {
    original ??= await readBytes(file.uri)
    return { body: original, type: origType || 'image/jpeg', ext: origExt }
  }
  try {
    let w = file.width || 0, h = file.height || 0
    if (!w || !h) {
      const probe = await ImageManipulator.manipulate(file.uri).renderAsync()
      w = probe.width; h = probe.height
    }
    if (!w || !h) return await orig()

    let dw = w, dh = h
    const scale = Math.min(1, MAX_DIM / Math.max(dw, dh))
    dw = Math.max(1, Math.round(dw * scale))
    dh = Math.max(1, Math.round(dh * scale))

    const toJpeg = async (rw: number, rh: number, quality: number): Promise<ArrayBuffer> => {
      const ctx = ImageManipulator.manipulate(file.uri)
      if (rw !== w || rh !== h) ctx.resize({ width: rw, height: rh })
      const img = await (await ctx.renderAsync()).saveAsync({ compress: quality, format: SaveFormat.JPEG })
      return readBytes(img.uri)
    }

    // Step quality down first…
    let quality = opts.startQuality ?? 0.7
    let blob = await toJpeg(dw, dh, quality)
    while (blob.byteLength > MAX_BYTES && quality > 0.4) {
      quality -= 0.1
      blob = await toJpeg(dw, dh, quality)
    }
    // …then dimensions, if it's still over budget.
    while (blob.byteLength > MAX_BYTES && Math.max(dw, dh) > MIN_DIM) {
      dw = Math.round(dw * 0.8); dh = Math.round(dh * 0.8)
      blob = await toJpeg(dw, dh, 0.5)
    }

    // Keep whichever is smaller — a tiny already-optimised upload can beat our re-encode.
    // Only a JPEG/PNG original, though (WhatsApp refuses WebP, GIF or HEIC as a photo).
    if (/^image\/(jpeg|png)$/i.test(origType)) {
      const o = await orig()
      if (blob.byteLength >= o.body.byteLength) return o
    }
    return { body: blob, type: 'image/jpeg', ext: 'jpg' }
  } catch {
    return orig()
  }
}
