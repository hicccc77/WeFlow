// WeChat 4.x keeps the login-screen avatar of every account that has signed in
// on this machine as a plain image file:
//   <xwechat_files>/all_users/head_imgs/<hash(username)>/<hash(avatar url)>
// where hash is Paul Hsieh's SuperFastHash printed in decimal. WeFlow and WCD
// only know the latest login's remote avatar URL; this local copy covers every
// account and needs no network. Bounded local-only read for the source picker.

import { constants } from 'node:fs'
import { lstat, open, opendir, realpath } from 'node:fs/promises'
import { join } from 'node:path'

export const LOGIN_AVATAR_LIMITS = Object.freeze({ bytes: 256 * 1024, entries: 32, attempts: 3 })

export type LoginAvatarIO = { lstat: typeof lstat; realpath: typeof realpath; opendir: typeof opendir; open: typeof open }
const nativeIO: LoginAvatarIO = { lstat, realpath, opendir, open }

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

export function superFastHash(data: Buffer): number {
  const length = data.length
  if (length === 0) return 0
  const word = (at: number) => data[at] | (data[at + 1] << 8)
  // The reference reads the odd trailing byte as a signed char.
  const signed = (at: number) => (data[at] << 24) >> 24
  let hash = length
  let at = 0
  for (let blocks = length >>> 2; blocks > 0; blocks--) {
    hash = (hash + word(at)) | 0
    hash = (hash << 16) ^ ((word(at + 2) << 11) ^ hash)
    at += 4
    hash = (hash + (hash >>> 11)) | 0
  }
  switch (length & 3) {
    case 3:
      hash = (hash + word(at)) | 0
      hash ^= hash << 16
      hash ^= signed(at + 2) << 18
      hash = (hash + (hash >>> 11)) | 0
      break
    case 2:
      hash = (hash + word(at)) | 0
      hash ^= hash << 11
      hash = (hash + (hash >>> 17)) | 0
      break
    case 1:
      hash = (hash + signed(at)) | 0
      hash ^= hash << 10
      hash = (hash + (hash >>> 1)) | 0
      break
  }
  hash ^= hash << 3
  hash = (hash + (hash >>> 5)) | 0
  hash ^= hash << 4
  hash = (hash + (hash >>> 17)) | 0
  hash ^= hash << 25
  hash = (hash + (hash >>> 6)) | 0
  return hash >>> 0
}

const hashName = (value: string) => String(superFastHash(Buffer.from(value, 'utf8')))
const pathKey = (value: string) => process.platform === 'win32' ? value.toLowerCase() : value

function imageType(bytes: Buffer): 'jpeg' | 'png' | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpeg'
  if (bytes.length >= PNG_SIGNATURE.length && bytes.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE)) return 'png'
  return null
}

async function readImage(path: string, io: LoginAvatarIO): Promise<string | null> {
  const before = await io.lstat(path, { bigint: true })
  if (!before.isFile() || before.isSymbolicLink() || before.nlink !== 1n || before.size <= 0n || before.size > BigInt(LOGIN_AVATAR_LIMITS.bytes)) return null
  const handle = await io.open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0))
  try {
    const held = await handle.stat({ bigint: true })
    if (held.dev !== before.dev || held.ino !== before.ino || held.size !== before.size) return null
    const bytes = Buffer.alloc(Number(before.size))
    const { bytesRead } = await handle.read(bytes, 0, bytes.length, 0)
    if (bytesRead !== bytes.length) return null
    const type = imageType(bytes)
    return type ? `data:image/${type};base64,${bytes.toString('base64')}` : null
  } finally { await handle.close() }
}

/**
 * The avatar WeChat last showed for `username`, as a data: URL. `avatarUrl` is
 * the account's current avatar URL when known; it names the exact file.
 */
export async function readWeChatLoginAvatar(rootPath: string, username: string, avatarUrl = '', io: LoginAvatarIO = nativeIO): Promise<string | null> {
  if (!username) return null
  const segments = ['all_users', 'head_imgs', hashName(username)]
  const directory = join(rootPath, ...segments)
  try {
    const folder = await io.lstat(directory)
    if (!folder.isDirectory() || folder.isSymbolicLink()) return null
    // A junction anywhere under the data root must not redirect the read.
    if (pathKey(await io.realpath(directory)) !== pathKey(join(await io.realpath(rootPath), ...segments))) return null
    const exact = avatarUrl ? hashName(avatarUrl) : ''
    const files: Array<{ name: string; modified: number }> = []
    const listing = await io.opendir(directory, { bufferSize: 16 })
    try {
      for (let visited = 0; visited < LOGIN_AVATAR_LIMITS.entries; visited++) {
        const entry = await listing.read()
        if (!entry) break
        if (!entry.isFile() || !/^\d{1,10}$/.test(entry.name)) continue
        files.push({ name: entry.name, modified: (await io.lstat(join(directory, entry.name))).mtimeMs })
      }
    } finally { await listing.close() }
    // An avatar the account has since replaced stays on disk; prefer the file
    // named by the current URL, then the most recently written one.
    files.sort((a, b) => Number(b.name === exact) - Number(a.name === exact) || b.modified - a.modified)
    for (const file of files.slice(0, LOGIN_AVATAR_LIMITS.attempts)) {
      const image = await readImage(join(directory, file.name), io)
      if (image) return image
    }
  } catch { /* an unreadable avatar only leaves the placeholder */ }
  return null
}
