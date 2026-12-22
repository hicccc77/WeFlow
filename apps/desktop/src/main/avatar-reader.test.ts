import assert from 'node:assert/strict'
import { test } from 'node:test'
import { AvatarReader, avatarUrl } from './avatar-reader.ts'

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64')

test('CDN raster bytes determine the image type when headers are generic, absent or inaccurate', async () => {
  for (const mime of ['', 'application/octet-stream', 'image/jpg', 'image/jpeg']) {
    const reader = new AvatarReader(async () => new Response(png, { headers: mime ? { 'content-type': mime } : {} }))
    assert.equal(await reader.read('https://wx.qlogo.cn/header'), `data:image/png;base64,${png.toString('base64')}`)
  }
})

test('an image header alone cannot turn HTML, SVG or an empty body into an avatar', async () => {
  for (const body of ['<html>unavailable</html>', '<svg xmlns="http://www.w3.org/2000/svg"/>', '']) {
    const reader = new AvatarReader(async () => new Response(body, { headers: { 'content-type': 'image/png' } }))
    await assert.rejects(reader.read('https://wx.qlogo.cn/invalid'), /AVATAR_CONTENT_INVALID/)
  }
})

test('avatar reader accepts WeChat CDN only and rejects local, credentialed and executable sources', () => {
  assert.equal(avatarUrl('http://wx.qlogo.cn/mmhead/a/132'), 'http://wx.qlogo.cn/mmhead/a/132')
  for (const value of ['https://127.0.0.1/a', 'https://wx.qlogo.cn.evil.test/a', 'file:///C:/secret', 'data:image/svg+xml,anything', 'https://user:password@wx.qlogo.cn/a', 'https://wx.qlogo.cn:123/a']) assert.throws(() => avatarUrl(value), /AVATAR_URL_INVALID/)
})

test('Main still rejects unsupported references before fetch and keeps redirect and credential restrictions', async () => {
  let calls = 0
  const reader = new AvatarReader(async (_url, options) => {
    calls++
    assert.equal(options?.redirect, 'manual')
    assert.equal(options?.credentials, 'omit')
    assert.equal(options?.referrerPolicy, 'no-referrer')
    return new Response(png, { headers: { 'content-type': 'image/png' } })
  })
  for (const value of ['opaque-contact-avatar', 'C:\\avatars\\a.png', 'data:image/png;base64,AAAA', 'https://wx.qlogo.cn/' + 'x'.repeat(2048)]) {
    assert.throws(() => reader.read(value), /AVATAR_URL_INVALID/)
  }
  assert.equal(calls, 0)
  await reader.read('https://wx.qlogo.cn/valid')
  assert.equal(calls, 1)
})

test('avatar requests coalesce and cache successful image bytes', async () => {
  let calls = 0
  const reader = new AvatarReader(async () => { calls++; return new Response(png, { headers: { 'content-type': 'image/png' } }) })
  const [a, b] = await Promise.all([reader.read('https://wx.qlogo.cn/a'), reader.read('https://wx.qlogo.cn/a')])
  assert.equal(a, b)
  assert.equal(await reader.read('https://wx.qlogo.cn/a'), a)
  assert.equal(calls, 1)
})

test('an avatar stored as http is requested over https only and shares the https cache entry', async () => {
  const calls: string[] = []
  const reader = new AvatarReader(async url => { calls.push(url); return new Response(png, { headers: { 'content-type': 'image/png' } }) })
  const image = await reader.read('http://wx.qlogo.cn/mmhead/a/132')
  assert.equal(await reader.read('HTTP://WX.QLOGO.CN/mmhead/a/132'), image)
  assert.equal(await reader.read('https://wx.qlogo.cn/mmhead/a/132'), image)
  assert.deepEqual(calls, ['https://wx.qlogo.cn/mmhead/a/132'])

  const redirected: string[] = []
  const downgrading = new AvatarReader(async url => { redirected.push(url); return new Response(null, { status: 302, headers: { location: 'http://wx.qlogo.cn/plain' } }) })
  await assert.rejects(downgrading.read('http://wx.qlogo.cn/start'), /AVATAR_REDIRECT_INVALID/)
  assert.deepEqual(redirected, ['https://wx.qlogo.cn/start'])
})

test('avatar misses are cached and oversized or active image payloads are rejected', async () => {
  for (const response of [new Response('<svg/>', { headers: { 'content-type': 'image/svg+xml' } }), new Response(new Uint8Array(256 * 1024 + 1), { headers: { 'content-type': 'image/png' } })]) {
    let calls = 0
    const reader = new AvatarReader(async () => { calls++; return response })
    await assert.rejects(reader.read('https://wx.qlogo.cn/a'), /AVATAR_CONTENT_INVALID/)
    await assert.rejects(reader.read('https://wx.qlogo.cn/a'), /AVATAR_CONTENT_INVALID/)
    assert.equal(calls, 1)
  }
})

test('different avatars use at most three simultaneous network requests', async () => {
  let active = 0, peak = 0
  const reader = new AvatarReader(async () => {
    active++; peak = Math.max(peak, active)
    await new Promise(resolve => setTimeout(resolve, 5))
    active--
    return new Response(png, { headers: { 'content-type': 'image/png' } })
  })
  await Promise.all(Array.from({ length: 12 }, (_, i) => reader.read(`https://wx.qlogo.cn/${i}`)))
  assert.equal(peak, 3)
})

test('avatar CDN redirects are followed only after validating each destination', async () => {
  const calls: string[] = []
  const reader = new AvatarReader(async url => {
    calls.push(url)
    return url === 'https://wx.qlogo.cn/start'
      ? new Response(null, { status: 302, headers: { location: 'https://thirdwx.qlogo.cn/avatar' } })
      : new Response(png, { headers: { 'content-type': 'image/png' } })
  })
  assert.match(await reader.read('https://wx.qlogo.cn/start'), /^data:image\/png;base64,/)
  assert.deepEqual(calls, ['https://wx.qlogo.cn/start', 'https://thirdwx.qlogo.cn/avatar'])
  for (const location of ['http://127.0.0.1/private', 'https://wx.qlogo.cn.evil.test/a', 'file:///private', 'https://user:password@wx.qlogo.cn/a', 'http://wx.qlogo.cn/downgrade']) {
    let requests = 0
    const restricted = new AvatarReader(async () => { requests++; return new Response(null, { status: 302, headers: { location } }) })
    await assert.rejects(restricted.read('https://wx.qlogo.cn/start'), /AVATAR_REDIRECT_INVALID/)
    assert.equal(requests, 1, 'unsafe redirect is never requested')
  }
})

test('redirect loops and long redirect chains are bounded', async () => {
  let requests = 0
  const looping = new AvatarReader(async () => { requests++; return new Response(null, { status: 307, headers: { location: '/start' } }) })
  await assert.rejects(looping.read('https://wx.qlogo.cn/start'), /AVATAR_REDIRECT_INVALID/)
  assert.equal(requests, 1)
  requests = 0
  const chain = new AvatarReader(async () => new Response(null, { status: 302, headers: { location: `/next-${++requests}` } }))
  await assert.rejects(chain.read('https://wx.qlogo.cn/start'), /AVATAR_REDIRECT_INVALID/)
  assert.equal(requests, 4)
})

test('failure cooldown preserves diagnostics, backs off and permits later recovery', async () => {
  let now = 1_000, requests = 0
  const reader = new AvatarReader(async () => {
    requests++
    return requests <= 2 ? new Response(null, { status: 503 }) : new Response(png, { headers: { 'content-type': 'image/png' } })
  }, () => now)
  await assert.rejects(reader.read('https://wx.qlogo.cn/retry'), /AVATAR_HTTP_STATUS_503/)
  now += 29_999
  await assert.rejects(reader.read('https://wx.qlogo.cn/retry'), /AVATAR_HTTP_STATUS_503/)
  assert.equal(requests, 1)
  now++
  await assert.rejects(reader.read('https://wx.qlogo.cn/retry'), /AVATAR_HTTP_STATUS_503/)
  now += 59_999
  await assert.rejects(reader.read('https://wx.qlogo.cn/retry'), /AVATAR_HTTP_STATUS_503/)
  assert.equal(requests, 2)
  now++
  assert.match(await reader.read('https://wx.qlogo.cn/retry'), /^data:image\/png;base64,/)
  assert.equal(requests, 3)
})

test('network diagnostics never leak a source URL', async () => {
  const reader = new AvatarReader(async () => { throw new Error('network failed: https://wx.qlogo.cn/private-source-token') })
  await assert.rejects(reader.read('https://wx.qlogo.cn/a'), { message: 'AVATAR_NETWORK_FAILED' })
})
