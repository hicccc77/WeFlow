import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import test from 'node:test'
import { AvatarReader } from './avatar-reader.ts'
import { createAvatarFetch, type AvatarRequestFactory } from './avatar-transport.ts'

const options: RequestInit = { redirect: 'manual', credentials: 'omit', referrerPolicy: 'no-referrer' }
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64')

class RequestDouble extends EventEmitter {
  aborted = 0
  started = false
  run: (request: RequestDouble) => void
  constructor(run: (request: RequestDouble) => void) { super(); this.run = run }
  end() { this.started = true; queueMicrotask(() => this.run(this)); return this }
  abort() { this.aborted++; this.emit('abort'); this.emit('close') }
}

function response(request: RequestDouble, chunks: Buffer[], headers: Record<string, string> = {}, status = 200) {
  const incoming = Object.assign(new EventEmitter(), { statusCode: status, headers: { 'content-type': 'image/png', ...headers } })
  request.emit('response', incoming)
  for (const chunk of chunks) incoming.emit('data', chunk)
  incoming.emit('end')
  request.emit('close')
}

test('Chromium transport exposes each redirect then aborts before any target request', async () => {
  const requests: RequestDouble[] = []
  const factory: AvatarRequestFactory = input => {
    assert.equal(input.credentials, 'omit')
    assert.equal(input.redirect, 'manual')
    assert.equal(input.referrerPolicy, 'no-referrer')
    assert.equal(input.useSessionCookies, false)
    assert.equal(input.bypassCustomProtocolHandlers, true)
    const request = new RequestDouble(item => {
      item.emit('redirect', 302, 'GET', 'https://wx.qlogo.cn/next', {})
      item.emit('error', new Error('Redirect was cancelled'))
    })
    requests.push(request)
    return request
  }
  const result = await createAvatarFetch(factory)('https://wx.qlogo.cn/start', options)
  assert.equal(result.status, 302)
  assert.equal(result.headers.get('location'), 'https://wx.qlogo.cn/next')
  assert.equal(requests.length, 1)
  assert.equal(requests[0].aborted, 1)
})

test('reader validates Chromium redirect targets before a second network request', async () => {
  for (const target of ['https://wx.qlogo.cn/image', 'http://127.0.0.1/private']) {
    const requested: string[] = []
    const reader = new AvatarReader(createAvatarFetch(input => {
      requested.push(input.url!)
      return new RequestDouble(request => input.url!.endsWith('/start')
        ? request.emit('redirect', 302, 'GET', target, {})
        : response(request, [png], { 'content-type': 'application/octet-stream' }))
    }))
    if (target.includes('qlogo.cn')) {
      assert.equal(await reader.read('https://wx.qlogo.cn/start'), `data:image/png;base64,${png.toString('base64')}`)
      assert.deepEqual(requested, ['https://wx.qlogo.cn/start', target])
    } else {
      await assert.rejects(reader.read('https://wx.qlogo.cn/start'), /AVATAR_REDIRECT_INVALID/)
      assert.deepEqual(requested, ['https://wx.qlogo.cn/start'])
    }
  }
})

test('transport bounds both advertised and streamed bodies before retaining oversized bytes', async () => {
  for (const advertised of [false, true]) {
    const request = new RequestDouble(item => response(item, [Buffer.alloc(128 * 1024), Buffer.alloc(128 * 1024 + 1)],
      advertised ? { 'content-length': String(256 * 1024 + 1) } : {}))
    await assert.rejects(createAvatarFetch(() => request)('https://wx.qlogo.cn/image', options), /AVATAR_CONTENT_INVALID/)
    assert.equal(request.aborted, 1)
  }
})

test('transport preserves HTTP failure metadata and cancels its body', async () => {
  const request = new RequestDouble(item => response(item, [Buffer.alloc(1024 * 1024)], {}, 503))
  const result = await createAvatarFetch(() => request)('https://wx.qlogo.cn/image', options)
  assert.equal(result.status, 503)
  assert.equal(result.body, null)
  assert.equal(request.aborted, 1)
})

test('abort signals cancel pending Chromium responses and pre-aborted reads never send', async () => {
  const controller = new AbortController()
  const request = new RequestDouble(() => {})
  const reading = createAvatarFetch(() => request)('https://wx.qlogo.cn/image', { ...options, signal: controller.signal })
  controller.abort()
  await assert.rejects(reading, /AVATAR_REQUEST_ABORTED/)
  assert.equal(request.aborted, 1)
  await assert.rejects(createAvatarFetch(() => { throw new Error('must not send') })('https://wx.qlogo.cn/image', { ...options, signal: controller.signal }), /aborted/i)
})

test('transport reports interrupted responses and never forwards network secrets', async () => {
  const failed = new RequestDouble(item => item.emit('error', new Error('secret URL or credentials')))
  await assert.rejects(createAvatarFetch(() => failed)('https://wx.qlogo.cn/image', options), { message: 'AVATAR_NETWORK_FAILED' })
  const interrupted = new RequestDouble(item => {
    const incoming = Object.assign(new EventEmitter(), { statusCode: 200, headers: { 'content-type': 'image/png' } })
    item.emit('response', incoming)
    incoming.emit('aborted')
  })
  await assert.rejects(createAvatarFetch(() => interrupted)('https://wx.qlogo.cn/image', options), { message: 'AVATAR_NETWORK_FAILED' })
})

test('closing the writable request side does not cancel its later response', async () => {
  const request = new RequestDouble(item => { item.emit('close'); response(item, [Buffer.from('image')]) })
  const result = await createAvatarFetch(() => request)('https://wx.qlogo.cn/image', options)
  assert.equal(await result.text(), 'image')
  assert.equal(request.aborted, 0)
})
