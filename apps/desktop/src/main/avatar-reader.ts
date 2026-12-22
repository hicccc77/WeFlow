import { allowedAvatarUrl } from '../shared/avatar-url-policy.ts'

export const MAX_AVATAR_IMAGE_BYTES = 256 * 1024
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308])
export type AvatarFetch = (url: string, init: RequestInit) => Promise<Response>

/** CDN content-type can be generic or inaccurate. Only recognized raster bytes
 * may become a data URL; Chromium still validates/decodes the complete image. */
function rasterMime(bytes: Buffer): string | undefined {
  if (bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return 'image/png'
  if (bytes.length >= 3 && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return 'image/jpeg'
  if (bytes.length >= 6 && ['GIF87a', 'GIF89a'].includes(bytes.toString('latin1', 0, 6))) return 'image/gif'
  if (bytes.length >= 12 && bytes.toString('latin1', 0, 4) === 'RIFF' && bytes.toString('latin1', 8, 12) === 'WEBP') return 'image/webp'
  if (bytes.length >= 14 && bytes[0] === 66 && bytes[1] === 77) return 'image/bmp'
  return undefined
}

export function avatarUrl(value: unknown): string {
  const url = allowedAvatarUrl(value)
  if (!url) throw new Error('AVATAR_URL_INVALID')
  return url
}

/** Bounded, shared image reads; session and message avatars reuse one request. */
export class AvatarReader {
  private readonly pending = new Map<string, Promise<string>>()
  private readonly cache = new Map<string, { data: string; expires: number }>()
  private readonly failed = new Map<string, { expires: number; attempts: number; code: string }>()
  private readonly waiting: Array<() => void> = []
  private active = 0
  private cacheBytes = 0

  private readonly fetchImage: AvatarFetch
  private readonly now: () => number

  constructor(fetchImage: AvatarFetch = fetch, now: () => number = Date.now) { this.fetchImage = fetchImage; this.now = now }

  read(value: unknown): Promise<string> {
    // WeChat stores many avatar URLs as http:, which would show the network whose avatars are viewed.
    const url = avatarUrl(value).replace(/^http:/, 'https:')
    const cached = this.cache.get(url)
    if (cached && cached.expires > this.now()) {
      this.cache.delete(url)
      this.cache.set(url, cached)
      return Promise.resolve(cached.data)
    }
    const pending = this.pending.get(url)
    if (pending) return pending
    const failed = this.failed.get(url)
    if (failed && failed.expires > this.now()) return Promise.reject(new Error(failed.code))
    if (this.pending.size >= 256) return Promise.reject(new Error('AVATAR_QUEUE_FULL'))
    const request = this.load(url).finally(() => this.pending.delete(url))
    this.pending.set(url, request)
    return request
  }

  private async load(url: string): Promise<string> {
    if (this.active >= 3) await new Promise<void>(resolve => this.waiting.push(resolve))
    else this.active++
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 8_000)
    try {
      const response = await this.fetchResponse(url, controller.signal)
      if (!response.ok) {
        await response.body?.cancel()
        throw new Error(`AVATAR_HTTP_STATUS_${response.status}`)
      }
      if (Number(response.headers.get('content-length')) > MAX_AVATAR_IMAGE_BYTES || !response.body) {
        await response.body?.cancel()
        throw new Error('AVATAR_CONTENT_INVALID')
      }
      const reader = response.body.getReader()
      const chunks: Uint8Array[] = []
      let size = 0
      try {
        for (;;) {
          const { done, value } = await reader.read()
          if (done) break
          size += value.byteLength
          if (size > MAX_AVATAR_IMAGE_BYTES) { await reader.cancel(); throw new Error('AVATAR_CONTENT_INVALID') }
          chunks.push(value)
        }
      } finally { reader.releaseLock() }
      const bytes = Buffer.concat(chunks)
      const mime = rasterMime(bytes)
      if (!mime) throw new Error('AVATAR_CONTENT_INVALID')
      const data = `data:${mime};base64,${bytes.toString('base64')}`
      const previous = this.cache.get(url)
      if (previous) { this.cacheBytes -= previous.data.length; this.cache.delete(url) }
      this.cache.set(url, { data, expires: this.now() + 30 * 60_000 })
      this.cacheBytes += data.length
      while (this.cache.size > 128 || this.cacheBytes > 8 * 1024 * 1024) {
        const oldest = this.cache.keys().next().value!
        this.cacheBytes -= this.cache.get(oldest)!.data.length
        this.cache.delete(oldest)
      }
      this.failed.delete(url)
      return data
    } catch (error) {
      // Keep actionable, non-sensitive failures; never include a private CDN URL.
      const code = controller.signal.aborted ? 'AVATAR_TIMEOUT'
        : error instanceof Error && /^AVATAR_[A-Z0-9_]+$/.test(error.message) ? error.message : 'AVATAR_NETWORK_FAILED'
      const attempts = Math.min((this.failed.get(url)?.attempts ?? 0) + 1, 5)
      this.failed.set(url, { code, attempts, expires: this.now() + Math.min(30_000 * 2 ** (attempts - 1), 300_000) })
      if (this.failed.size > 256) this.failed.delete(this.failed.keys().next().value!)
      throw new Error(code)
    } finally {
      clearTimeout(timer)
      const next = this.waiting.shift()
      if (next) next()
      else this.active--
    }
  }

  private async fetchResponse(url: string, signal: AbortSignal): Promise<Response> {
    const visited = new Set<string>()
    for (let redirects = 0; ; redirects++) {
      if (visited.has(url)) throw new Error('AVATAR_REDIRECT_INVALID')
      visited.add(url)
      const response = await this.fetchImage(url, { signal, redirect: 'manual', credentials: 'omit', referrerPolicy: 'no-referrer' })
      if (!REDIRECT_STATUSES.has(response.status)) return response
      const location = response.headers.get('location')
      await response.body?.cancel()
      if (!location || redirects >= 3) throw new Error('AVATAR_REDIRECT_INVALID')
      let target: string
      try { target = avatarUrl(new URL(location, url).href) } catch { throw new Error('AVATAR_REDIRECT_INVALID') }
      if (url.startsWith('https:') && !target.startsWith('https:')) throw new Error('AVATAR_REDIRECT_INVALID')
      url = target
    }
  }
}
