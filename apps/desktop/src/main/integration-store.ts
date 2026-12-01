import { randomUUID } from 'node:crypto'
import { lstat, mkdir, open, readFile, realpath, rename, rm } from 'node:fs/promises'
import { dirname, isAbsolute, join, parse, resolve } from 'node:path'
import { fail } from './integration-policy.ts'

export interface IntegrationPersistence { load(): Promise<unknown | null>; save(value: unknown): Promise<void> }
export interface IntegrationCipher { encrypt(value: string): Buffer; decrypt(value: Buffer): string }

/** Reject junctions/symlinks in every existing ancestor, including Windows reparse directories. */
export async function ordinaryPath(path: string, directory: boolean): Promise<void> {
  if (!isAbsolute(path) || resolve(path) !== path) fail('STORAGE_PATH_INVALID', 503)
  let current = path
  for (;;) {
    const info = await lstat(current)
    if (info.isSymbolicLink() || (current === path && (directory ? !info.isDirectory() : !info.isFile() || info.nlink !== 1))) fail('STORAGE_PATH_INVALID', 503)
    if ((await realpath(current)).toLowerCase() !== current.toLowerCase()) fail('STORAGE_PATH_INVALID', 503)
    const parent = dirname(current)
    if (parent === current || current === parse(current).root) break
    current = parent
  }
}

/** Whole records are OS-encrypted; token plaintext is never persisted. Corruption fails closed. */
export class IntegrationFileStore implements IntegrationPersistence {
  private writes: Promise<void> = Promise.resolve()
  private root: string
  private cipher: IntegrationCipher
  constructor(root: string, cipher: IntegrationCipher) { this.root = root; this.cipher = cipher }
  async load(): Promise<unknown | null> {
    const path = join(this.root, 'registry.sealed')
    try {
      await ordinaryPath(path, false)
      const info = await lstat(path)
      if (info.size > 48 * 1024 * 1024) fail('STORAGE_INVALID', 503)
      return JSON.parse(this.cipher.decrypt(await readFile(path)))
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        // A missing file is initialization, an unreadable existing file is not.
        try { await ordinaryPath(this.root, true) } catch (rootError) {
          if ((rootError as NodeJS.ErrnoException).code !== 'ENOENT') throw rootError
          await ordinaryPath(dirname(this.root), true)
        }
        return null
      }
      fail('STORAGE_UNAVAILABLE', 503)
    }
  }
  save(value: unknown): Promise<void> {
    const plain = JSON.stringify(value)
    if (Buffer.byteLength(plain) > 32 * 1024 * 1024) fail('STORAGE_CAPACITY', 507)
    const sealed = this.cipher.encrypt(plain)
    const result = this.writes.then(async () => {
      await ordinaryPath(dirname(this.root), true)
      await mkdir(this.root, { recursive: false, mode: 0o700 }).catch(error => { if (error.code !== 'EEXIST') throw error })
      await ordinaryPath(this.root, true)
      const target = join(this.root, 'registry.sealed')
      try { await ordinaryPath(target, false) } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error }
      const temporary = join(this.root, `${randomUUID()}.tmp`)
      try {
        const file = await open(temporary, 'wx', 0o600)
        try { await file.writeFile(sealed); await file.sync() } finally { await file.close() }
        await rename(temporary, target)
      } finally { await rm(temporary, { force: true }) }
    })
    this.writes = result.catch(() => undefined)
    return result.catch(() => fail('STORAGE_UNAVAILABLE', 503))
  }
}
