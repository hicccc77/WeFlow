import { createHash, randomUUID } from 'node:crypto'
import { mkdir, lstat, readFile, writeFile, rename, unlink, readdir, open } from 'node:fs/promises'
import { join, dirname } from 'node:path'
import { basename } from 'node:path'
import { constants } from 'node:fs'
import { resolveInside } from './storage-usage.ts'

export type MediaCachePreference = { limitGiB: number }
type Payload = { mimeType: string; bytes: Uint8Array }
const GiB = 1024 ** 3
const MAX_OBJECT = 64 * 1024 * 1024
const LIMITS = new Set([0, 2, 5, 10, 20, 50, 100, 200])
const OBJECT = /^([a-f0-9]{64})\.(?:jpg|png|gif|webp|bmp|wav|silk|mp4|mov|bin|cache)$/
const digest = (bytes: Uint8Array | string) => createHash('sha256').update(bytes).digest('hex')

/** Generic disposable media bytes only. License, source data, aliases and transcripts stay outside eviction. */
export class MediaCachePolicy {
  private preference: MediaCachePreference = { limitGiB: 0 }
  private readonly settings: string
  private checking: Promise<void> | null = null
  private readonly touches = new Map<string, number>()
  private readonly root: () => string
  private readonly inUse: () => Promise<boolean>
  private readonly protectedObjects: () => ReadonlySet<string>
  constructor(userData: string, root: () => string, inUse: () => Promise<boolean> = async () => false, protectedObjects: () => ReadonlySet<string> = () => new Set()) {
    this.settings = join(userData, 'settings', 'media-cache-v1.json')
    this.root = root; this.inUse = inUse
    this.protectedObjects = protectedObjects
  }
  async load(): Promise<MediaCachePreference> {
    try { this.preference = this.validate(JSON.parse(await readFile(this.settings, 'utf8'))) }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw new Error('MEDIA_CACHE_SETTINGS_INVALID') }
    return this.status()
  }
  status(): MediaCachePreference { return { ...this.preference } }
  private directory(segments: string[]): Promise<string | null> {
    const root = this.root()
    return resolveInside(dirname(root), [basename(root), ...segments])
  }
  private validate(value: unknown): MediaCachePreference {
    if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length !== 1
      || !LIMITS.has((value as MediaCachePreference).limitGiB)) throw new Error('MEDIA_CACHE_LIMIT_INVALID')
    return { limitGiB: (value as MediaCachePreference).limitGiB }
  }
  async set(value: unknown): Promise<MediaCachePreference> {
    const next = this.validate(value)
    await mkdir(dirname(this.settings), { recursive: true })
    const temporary = `${this.settings}.${randomUUID()}.partial`
    await writeFile(temporary, JSON.stringify(next), { mode: 0o600, flag: 'wx' })
    await rename(temporary, this.settings)
    this.preference = next
    return this.status()
  }
  async touch(id: string): Promise<void> {
    if (!/^[a-f0-9]{64}$/.test(id) || Date.now() - (this.touches.get(id) ?? 0) < 60_000) return
    this.touches.delete(id); this.touches.set(id, Date.now())
    while (this.touches.size > 8192) this.touches.delete(this.touches.keys().next().value!)
    try {
      const root = await this.directory([])
      if (!root) return
      await mkdir(join(root, '.access-v1'), { recursive: true })
      const dir = await this.directory(['.access-v1'])
      if (!dir) return
      const temporary = join(dir, `${id}.${randomUUID()}.partial`)
      try { await writeFile(temporary, '', { flag: 'wx', mode: 0o600 }); await rename(temporary, join(dir, id)) }
      finally { await unlink(temporary).catch(() => undefined) }
    } catch { /* Cache access must not fail because bookkeeping is unavailable. */ }
  }
  async read(key: string): Promise<Payload | null> {
    try {
      const dir = await this.directory(['remote-v1'])
      if (!dir) return null
      const path = join(dir, `${digest(key)}.cache`)
      const info = await lstat(path)
      if (info.isSymbolicLink() || !info.isFile() || info.nlink !== 1 || info.size > MAX_OBJECT + 1024) return null
      const file = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0))
      try {
        const before = await file.stat()
        if (before.ino !== info.ino || before.dev !== info.dev || before.size !== info.size) return null
        const data = Buffer.alloc(info.size + 1)
        let length = 0
        while (length < data.length) {
          const result = await file.read(data, length, data.length - length, length)
          if (!result.bytesRead) break
          length += result.bytesRead
        }
        if (length !== info.size) return null
        const content = data.subarray(0, length)
        const end = content.indexOf(10)
        if (end < 0 || end > 1024) return null
        const header = JSON.parse(content.subarray(0, end).toString('utf8'))
        const bytes = content.subarray(end + 1)
        if (header.key !== digest(key) || !/^image\/(?:jpeg|png|gif|webp|bmp)$|^video\/(?:mp4|quicktime)$/.test(header.mimeType)
          || !bytes.length || digest(bytes) !== header.sha256) return null
        const after = await file.stat()
        if (before.size !== after.size || before.mtimeMs !== after.mtimeMs || before.ctimeMs !== after.ctimeMs) return null
        await this.touch(digest(key))
        return { mimeType: header.mimeType, bytes }
      } finally { await file.close() }
    } catch { return null }
  }
  async write(key: string, payload: Payload): Promise<void> {
    if (!payload.bytes.length || payload.bytes.length > MAX_OBJECT) return
    let temporary: string | undefined
    try {
      const root = await this.directory([])
      if (!root) return
      await mkdir(join(root, 'remote-v1'), { recursive: true })
      const dir = await this.directory(['remote-v1'])
      if (!dir) return
      const id = digest(key)
      temporary = join(dir, `${id}.${randomUUID()}.partial`)
      const header = JSON.stringify({ key: id, mimeType: payload.mimeType, sha256: digest(payload.bytes) }) + '\n'
      await writeFile(temporary, Buffer.concat([Buffer.from(header), payload.bytes]), { mode: 0o600, flag: 'wx' })
      await rename(temporary, join(dir, `${id}.cache`))
      await this.touch(id)
    } catch { /* A full/read-only disk never hides already downloaded media. */ }
    finally { if (temporary) await unlink(temporary).catch(() => undefined) }
  }
  maintain(): Promise<void> {
    if (this.checking) return this.checking
    this.checking = this.trim().finally(() => { this.checking = null })
    return this.checking
  }
  private async trim(): Promise<void> {
    const limit = this.preference.limitGiB * GiB
    if (!limit || await this.inUse()) return
    const root = this.root(), files: { path: string; id: string; segments: string[]; size: number; used: number; stamp: string }[] = []
    let total = 0
    for (const segments of [[], ['av'], ['files'], ['remote-v1']]) {
      const dir = await this.directory(segments).catch(() => null)
      if (!dir) continue
      for (const entry of await readdir(dir, { withFileTypes: true })) {
        const match = OBJECT.exec(entry.name)
        if (!entry.isFile() || !match) continue
        const path = join(dir, entry.name)
        const info = await lstat(path).catch(() => null)
        if (!info?.isFile() || info.nlink !== 1) continue
        const markers = await this.directory(['.access-v1']).catch(() => null)
        const accessed = markers ? await lstat(join(markers, match[1])).catch(() => null) : null
        const used = Math.max(info.mtimeMs, accessed?.isFile() ? accessed.mtimeMs : 0, this.touches.get(match[1]) ?? 0)
        total += info.size
        files.push({ path, id: match[1], segments, size: info.size, used, stamp: `${info.dev}:${info.ino}:${info.size}:${info.mtimeMs}:${info.ctimeMs}` })
      }
    }
    for (const file of files.sort((a, b) => a.used - b.used)) {
      if (total <= limit || root !== this.root()) break
      // Let publishers, players and recently used rows finish; this is a soft cap.
      if (Date.now() - Math.max(file.used, this.touches.get(file.id) ?? 0) < 120_000) continue
      if (this.protectedObjects().has(file.id)) continue
      if (await this.inUse()) break
      if (await this.directory(file.segments).catch(() => null) !== dirname(file.path)) continue
      const now = await lstat(file.path).catch(() => null)
      if (!now?.isFile() || now.isSymbolicLink() || now.nlink !== 1 || `${now.dev}:${now.ino}:${now.size}:${now.mtimeMs}:${now.ctimeMs}` !== file.stamp) continue
      await unlink(file.path).then(() => { total -= file.size }, () => undefined)
    }
  }
}
