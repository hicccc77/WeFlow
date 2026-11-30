import type { ClientRequestConstructorOptions, IncomingMessage } from 'electron'
import { MAX_AVATAR_IMAGE_BYTES, type AvatarFetch } from './avatar-reader.ts'

type AvatarRequest = {
  on(event: 'response', listener: (response: IncomingMessage) => void): unknown
  on(event: 'redirect', listener: (status: number, method: string, location: string) => void): unknown
  on(event: 'error', listener: (error: Error) => void): unknown
  on(event: 'abort', listener: () => void): unknown
  end(): void
  abort(): void
}
export type AvatarRequestFactory = (options: ClientRequestConstructorOptions) => AvatarRequest

/** One bounded Chromium request. Electron fetch rejects manual redirects instead
 * of exposing their response; never let Chromium follow an unchecked target. */
export function createAvatarFetch(request: AvatarRequestFactory): AvatarFetch {
  return (url, init) => new Promise<Response>((resolve, reject) => {
    init.signal?.throwIfAborted()
    if (init.redirect !== 'manual' || init.credentials !== 'omit' || init.referrerPolicy !== 'no-referrer'
      || init.body != null || (init.method && init.method !== 'GET')) throw new Error('AVATAR_REQUEST_INVALID')
    const outgoing = request({ url, method: 'GET', redirect: 'manual', credentials: 'omit',
      useSessionCookies: false, referrerPolicy: 'no-referrer', bypassCustomProtocolHandlers: true })
    let finished = false
    const cleanup = () => init.signal?.removeEventListener('abort', abort)
    const fail = (code: string) => {
      if (finished) return
      finished = true
      cleanup()
      reject(new Error(code))
      outgoing.abort()
    }
    const succeed = (response: Response, abortRequest = false) => {
      if (finished) return
      finished = true
      cleanup()
      resolve(response)
      if (abortRequest) outgoing.abort()
    }
    const abort = () => fail('AVATAR_REQUEST_ABORTED')
    outgoing.on('error', () => fail('AVATAR_NETWORK_FAILED'))
    outgoing.on('abort', () => fail('AVATAR_REQUEST_ABORTED'))
    // Chromium may close the writable upload side before delivering its response.
    // Only request errors/aborts or response errors/aborts mean a failed read.
    outgoing.on('redirect', (status, _method, location) => {
      if (finished) return
      try { succeed(new Response(null, { status, headers: { location } }), true) }
      catch { fail('AVATAR_REDIRECT_INVALID') }
    })
    outgoing.on('response', incoming => {
      if (finished) return
      incoming.on('error', () => fail('AVATAR_NETWORK_FAILED'))
      incoming.on('aborted', () => fail('AVATAR_NETWORK_FAILED'))
      const headers = new Headers()
      for (const name of ['content-type', 'content-length', 'location']) {
        const value = incoming.headers[name]
        if (value !== undefined) headers.set(name, Array.isArray(value) ? value.join(', ') : value)
      }
      const status = incoming.statusCode
      if (status < 200 || status > 599) { fail('AVATAR_NETWORK_FAILED'); return }
      if (status >= 300 || status === 204 || status === 205) {
        succeed(new Response(null, { status, headers }), true)
        return
      }
      if (Number(headers.get('content-length')) > MAX_AVATAR_IMAGE_BYTES) { fail('AVATAR_CONTENT_INVALID'); return }
      const chunks: Buffer[] = []
      let size = 0
      incoming.on('data', chunk => {
        if (finished) return
        size += chunk.byteLength
        if (size > MAX_AVATAR_IMAGE_BYTES) { fail('AVATAR_CONTENT_INVALID'); return }
        chunks.push(chunk)
      })
      incoming.on('end', () => { if (!finished) succeed(new Response(Buffer.concat(chunks), { status, headers })) })
    })
    init.signal?.addEventListener('abort', abort, { once: true })
    if (init.signal?.aborted) abort()
    else outgoing.end()
  })
}
