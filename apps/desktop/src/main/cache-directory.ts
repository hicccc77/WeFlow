import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, rmdirSync, writeFileSync } from 'node:fs'
import { cp, rm } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { randomUUID } from 'node:crypto'
import type { CacheDirectoryStatus } from '../shared/storage-usage.ts'

const SCHEMA = 'weflow-lite.cache-directory.v1'
const PREVIOUS_LITE_SCHEMA = 'alpha.cache-directory.v1'
const CACHE_PREFIX = 'WeFlow-Lite-Cache-'
type Settings = { schema: typeof SCHEMA; active: string; pending?: string; retained?: string[] }

/** Copy at the next launch, before Engine/SQLite have opened anything. Keep the source. */
export class CacheDirectory {
  private value: Settings
  private readonly file: string
  private readonly userData: string
  private migrationError = false
  constructor(userData: string) {
    this.userData = userData
    this.file = join(userData, 'settings', 'cache-directory-v1.json')
    this.value = { schema: SCHEMA, active: join(userData, 'media-cache') }
    try {
      const saved = JSON.parse(readFileSync(this.file, 'utf8')) as Omit<Settings, 'schema'> & { schema: string }
      if (saved.schema !== SCHEMA && saved.schema !== PREVIOUS_LITE_SCHEMA) throw new Error('CACHE_DIRECTORY_SETTINGS_INVALID')
      this.assertOwned(saved.active)
      if (saved.pending !== undefined) this.assertOwned(saved.pending)
      if (saved.retained !== undefined) {
        if (!Array.isArray(saved.retained)) throw new Error('CACHE_DIRECTORY_SETTINGS_INVALID')
        for (const directory of saved.retained) this.assertOwned(directory)
      }
      this.value = { ...saved, schema: SCHEMA }
    } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') this.migrationError = true }
  }
  status(): CacheDirectoryStatus { return { directory: this.value.active, pendingDirectory: this.value.pending ?? '', restartRequired: Boolean(this.value.pending), retainedDirectories: this.value.retained ?? [], ...(this.migrationError ? { migrationFailed: true } : {}) } }
  select(parent: string): CacheDirectoryStatus {
    if (!isAbsolute(parent)) throw new Error('CACHE_DIRECTORY_INVALID')
    validateDirectory(parent)
    const target = join(resolve(parent), `${CACHE_PREFIX}${randomUUID().slice(0, 8)}`)
    this.assertOwned(target)
    const inside = relative(this.value.active, target)
    if (inside === '' || (!inside.startsWith('..') && !isAbsolute(inside))) throw new Error('CACHE_DIRECTORY_NESTED')
    mkdirSync(target, { mode: 0o700 })
    this.save({ ...this.value, pending: target })
    return this.status()
  }
  cancel(): CacheDirectoryStatus { this.save({ schema: SCHEMA, active: this.value.active, retained: this.value.retained }); return this.status() }
  importInstallerChoice(file: string): void {
    if (existsSync(this.file)) return
    try {
      const parent = readFileSync(file, 'utf16le').replace(/^\uFEFF/, '').trim()
      if (parent) this.select(parent)
    } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') this.migrationError = true }
  }
  async applyPending(): Promise<string> {
    if (!this.value.pending) return this.current()
    const target = this.value.pending
    const staging = `${target}.migrating-${randomUUID()}`
    try {
    validateDirectory(target)
    validateTree(target)
    // Each attempt builds a fresh snapshot: a stale SQLite WAL from an
    // interrupted copy must never be merged into a later snapshot.
    if (readdirSync(target).length) throw new Error('CACHE_DIRECTORY_TARGET_NOT_EMPTY')
    mkdirSync(staging, { mode: 0o700 })
    if (existsSync(this.value.active)) {
      validateDirectory(this.value.active)
      // Never follow a cache link.
      await cp(this.value.active, staging, { recursive: true, force: true, filter: source => {
        const info = lstatSync(source)
        if (info.isSymbolicLink() || (!info.isDirectory() && (!info.isFile() || info.nlink !== 1))) throw new Error('CACHE_DIRECTORY_SOURCE_INVALID')
        return !source.endsWith('.partial')
      } })
    }
    rmdirSync(target) // Only removes the empty directory we reserved.
    renameSync(staging, target)
    this.save({ schema: SCHEMA, active: target, retained: [...new Set([...(this.value.retained ?? []), this.value.active])] })
    this.migrationError = false
    return target
    } catch (error) { this.migrationError = true; await rm(staging, { recursive: true, force: true }).catch(() => undefined); throw error }
  }
  current(): string {
    this.assertOwned(this.value.active)
    return this.value.active
  }
  private assertOwned(path: string): void {
    if (typeof path !== 'string' || !isAbsolute(path)) throw new Error('CACHE_DIRECTORY_INVALID')
    const canonical = resolve(path)
    if (relative(join(this.userData, 'media-cache'), canonical)) {
      const folder = basename(canonical)
      if (!folder.startsWith(CACHE_PREFIX) || !/^[a-f0-9]{8}$/.test(folder.slice(CACHE_PREFIX.length))) {
        throw new Error('CACHE_DIRECTORY_NOT_LITE_OWNED')
      }
      for (const other of ['Alpha', 'AlphaWeFlow', 'Xalpha']) {
        const fromOther = relative(join(dirname(this.userData), other), canonical)
        if (fromOther === '' || (!isAbsolute(fromOther) && fromOther !== '..' && !fromOther.startsWith(`..${sep}`))) {
          throw new Error('CACHE_DIRECTORY_NOT_LITE_OWNED')
        }
      }
      if (canonical.split(sep).some(segment => /^AlphaCache-/i.test(segment))) throw new Error('CACHE_DIRECTORY_NOT_LITE_OWNED')
    }
    if (existsSync(canonical)) validateDirectory(canonical)
    else validateDirectory(dirname(canonical))
  }
  private save(next: Settings): void {
    mkdirSync(dirname(this.file), { recursive: true, mode: 0o700 })
    const temporary = `${this.file}.${randomUUID()}.partial`
    writeFileSync(temporary, JSON.stringify(next) + '\n', { mode: 0o600 })
    renameSync(temporary, this.file)
    this.value = next
  }
}
function validateTree(root: string): void {
  const pending = [root]
  while (pending.length) {
    const directory = pending.pop()!
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name), info = lstatSync(path)
      if (info.isSymbolicLink() || (!info.isDirectory() && (!info.isFile() || info.nlink !== 1))) throw new Error('CACHE_DIRECTORY_TARGET_INVALID')
      if (info.isDirectory()) pending.push(path)
    }
  }
}
function validateDirectory(path: string): void {
  let current = resolve(path)
  for (;;) {
    const info = lstatSync(current)
    if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('CACHE_DIRECTORY_INVALID')
    const parent = dirname(current)
    if (parent === current) break
    current = parent
  }
}
