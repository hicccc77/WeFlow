import assert from 'node:assert/strict'
import { test } from 'node:test'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as fs from 'node:fs/promises'
import { LOGIN_AVATAR_LIMITS, readWeChatLoginAvatar, superFastHash } from './wechat-login-avatar.ts'

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46])
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00])
const hashName = (value: string) => String(superFastHash(Buffer.from(value, 'utf8')))

async function fixture(run: (root: string) => Promise<void>): Promise<void> {
  // realpath: the read refuses redirected paths, and macOS temp is a symlink.
  const root = await fs.realpath(await fs.mkdtemp(join(tmpdir(), 'alpha-login-avatar-')))
  try { await run(root) } finally { await fs.rm(root, { recursive: true, force: true }) }
}

async function avatar(root: string, username: string, name: string, bytes: Buffer, modified?: Date): Promise<string> {
  const directory = join(root, 'all_users', 'head_imgs', hashName(username))
  await fs.mkdir(directory, { recursive: true })
  const path = join(directory, name)
  await fs.writeFile(path, bytes)
  if (modified) await fs.utimes(path, modified, modified)
  return path
}

test('SuperFastHash matches the reference for every tail length and for signed tail bytes', () => {
  const text = (value: string) => superFastHash(Buffer.from(value, 'utf8'))
  assert.equal(text(''), 0)
  assert.equal(text('a'), 291415938)
  assert.equal(text('abcd'), 3671636187)
  assert.equal(text('custom_name'), 538230045)
  assert.equal(text('wxid_synthetic0001'), 2076196331)
  assert.equal(text('wxid_synthetic00012'), 1863739596)
  assert.equal(text('wxid_synthetic000123'), 3717262231)
  assert.equal(text('https://wx.qlogo.cn/mmhead/ver_1/synthetic/132'), 1882517237)
  assert.equal(text('昵称'), 3321401112)
  assert.equal(superFastHash(Buffer.from([0xff])), 0)
  assert.equal(superFastHash(Buffer.from([0x01, 0x02, 0xff])), 2571803832)
})

test('reads the avatar WeChat stored for a username and nothing for an unknown one', async () => {
  await fixture(async (root) => {
    await avatar(root, 'wxid_synthetic0001', '123', JPEG)
    await avatar(root, 'custom_name', '456', PNG)
    assert.equal(await readWeChatLoginAvatar(root, 'wxid_synthetic0001'), `data:image/jpeg;base64,${JPEG.toString('base64')}`)
    assert.equal(await readWeChatLoginAvatar(root, 'custom_name'), `data:image/png;base64,${PNG.toString('base64')}`)
    assert.equal(await readWeChatLoginAvatar(root, 'wxid_other'), null)
    assert.equal(await readWeChatLoginAvatar(root, ''), null)
    assert.equal(await readWeChatLoginAvatar(join(root, 'missing'), 'wxid_synthetic0001'), null)
  })
})

test('prefers the file named by the current avatar URL, then the newest one', async () => {
  await fixture(async (root) => {
    const url = 'https://wx.qlogo.cn/mmhead/ver_1/synthetic/132'
    const current = Buffer.concat([JPEG, Buffer.from('current')])
    const newest = Buffer.concat([JPEG, Buffer.from('newest')])
    await avatar(root, 'wxid_synthetic0001', hashName(url), current, new Date(Date.now() - 3 * 86_400_000))
    await avatar(root, 'wxid_synthetic0001', '111', Buffer.concat([JPEG, Buffer.from('older')]), new Date(Date.now() - 2 * 86_400_000))
    await avatar(root, 'wxid_synthetic0001', '222', newest, new Date(Date.now() - 86_400_000))
    assert.equal(await readWeChatLoginAvatar(root, 'wxid_synthetic0001', url), `data:image/jpeg;base64,${current.toString('base64')}`)
    assert.equal(await readWeChatLoginAvatar(root, 'wxid_synthetic0001'), `data:image/jpeg;base64,${newest.toString('base64')}`)
    assert.equal(await readWeChatLoginAvatar(root, 'wxid_synthetic0001', 'https://wx.qlogo.cn/not-downloaded'), `data:image/jpeg;base64,${newest.toString('base64')}`)
  })
})

test('skips oversized, non-image and unexpectedly named files', async () => {
  await fixture(async (root) => {
    await avatar(root, 'wxid_synthetic0001', '111', Buffer.concat([JPEG, Buffer.alloc(LOGIN_AVATAR_LIMITS.bytes)]))
    await avatar(root, 'wxid_synthetic0001', '222', Buffer.from('SQLite format 3\u0000'))
    await avatar(root, 'wxid_synthetic0001', 'avatar.jpg', JPEG)
    assert.equal(await readWeChatLoginAvatar(root, 'wxid_synthetic0001'), null)
    const fallback = Buffer.concat([JPEG, Buffer.from('ok')])
    await avatar(root, 'wxid_synthetic0001', '333', fallback, new Date(Date.now() - 86_400_000))
    assert.equal(await readWeChatLoginAvatar(root, 'wxid_synthetic0001'), `data:image/jpeg;base64,${fallback.toString('base64')}`)
  })
})

test('does not follow a redirected avatar folder or a linked avatar file', async () => {
  await fixture(async (root) => {
    const outside = join(root, 'outside')
    await fs.mkdir(outside)
    await fs.writeFile(join(outside, '123'), JPEG)
    const parent = join(root, 'data', 'all_users', 'head_imgs')
    await fs.mkdir(parent, { recursive: true })
    await fs.symlink(outside, join(parent, hashName('wxid_synthetic0001')), process.platform === 'win32' ? 'junction' : 'dir')
    assert.equal(await readWeChatLoginAvatar(join(root, 'data'), 'wxid_synthetic0001'), null)
    const linked = join(parent, hashName('custom_name'))
    await fs.mkdir(linked)
    await fs.link(join(outside, '123'), join(linked, '123'))
    assert.equal(await readWeChatLoginAvatar(join(root, 'data'), 'custom_name'), null)
  })
})
