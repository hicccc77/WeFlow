import { nativeImage } from 'electron'

/** Long edge most vision models resize to anyway. */
const MAX_EDGE = 1568
const TARGET_BYTES = 320 * 1024
const PASS_THROUGH_BYTES = 900 * 1024
const QUALITIES = [85, 72, 60, 48]

type Kind = 'png' | 'jpeg' | 'gif' | 'webp'

function kindOf(bytes: Uint8Array): Kind | null {
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'png'
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpeg'
  if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38) return 'gif'
  if (Buffer.from(bytes.subarray(0, 4)).toString('latin1') === 'RIFF' && Buffer.from(bytes.subarray(8, 12)).toString('latin1') === 'WEBP') return 'webp'
  return null
}

/**
 * A picture the user attached to a prompt, sized for a model's image input: decodable ones
 * become a JPEG at most 1568 px on the long side; a small GIF/WebP the system cannot decode
 * is passed through unchanged. Throws AGENT_CHAT_IMAGE_UNSUPPORTED otherwise.
 */
export async function prepareAgentImage(bytes: Uint8Array): Promise<{ mimeType: string; data: string }> {
  const kind = kindOf(bytes)
  if (!kind) throw new Error('AGENT_CHAT_IMAGE_UNSUPPORTED')
  const image = nativeImage.createFromBuffer(Buffer.from(bytes))
  if (image.isEmpty()) {
    if ((kind === 'gif' || kind === 'webp') && bytes.byteLength <= PASS_THROUGH_BYTES) {
      return { mimeType: `image/${kind}`, data: Buffer.from(bytes).toString('base64') }
    }
    throw new Error('AGENT_CHAT_IMAGE_UNSUPPORTED')
  }
  let edge = MAX_EDGE
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const { width, height } = image.getSize()
    const scale = Math.min(1, edge / Math.max(width, height))
    const sized = scale < 1 ? image.resize({ width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)), quality: 'good' }) : image
    // A small PNG keeps its transparency; JPEG would paint it black.
    if (kind === 'png') {
      const png = sized.toPNG()
      if (png.byteLength <= TARGET_BYTES) return { mimeType: 'image/png', data: png.toString('base64') }
    }
    for (const quality of QUALITIES) {
      const jpeg = sized.toJPEG(quality)
      if (jpeg.byteLength <= TARGET_BYTES) return { mimeType: 'image/jpeg', data: jpeg.toString('base64') }
    }
    edge = Math.round(edge * 0.75)
  }
  throw new Error('AGENT_CHAT_IMAGE_UNSUPPORTED')
}
