import { randomBytes } from 'node:crypto'
import { callAgentSecurity } from './agent-security-service.ts'
import { lstat, mkdir, open, realpath, rename, unlink } from 'node:fs/promises'
import { dirname, isAbsolute, resolve } from 'node:path'

const MAX_ENVELOPE_BYTES = 4 * 1024 * 1024 + 57
export class SecureConfigStore {
  constructor(private readonly name: string, private readonly cacheReads = false) {}

  save(value: unknown): Promise<void> {
    return callAgentSecurity({ op: 'save-state', name: this.name, data: value })
  }

  load(): Promise<unknown | null> {
    return callAgentSecurity({ op: 'read-state', name: this.name, cache: this.cacheReads })
  }
}

async function privateParent(path: string): Promise<void> {
  if (!isAbsolute(path)) throw new Error('CONFIG_STORE_INVALID')
  const parent = resolve(dirname(path))
  const actual = await realpath(parent)
  const normalize = (value: string) => process.platform === 'win32' ? value.toLowerCase() : value
  if (normalize(actual) !== normalize(parent)) throw new Error('CONFIG_PATH_INVALID')
}

async function regularFile(path: string) {
  try {
    const info = await lstat(path)
    if (!info.isFile() || info.isSymbolicLink() || info.nlink !== 1) throw new Error('CONFIG_PATH_INVALID')
    return info
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw error
  }
}

export async function writePrivateConfigFile(path: string, bytes: Buffer, exclusive = false): Promise<void> {
  if (!isAbsolute(path) || bytes.length > MAX_ENVELOPE_BYTES) throw new Error('CONFIG_STORE_INVALID')
  await mkdir(dirname(path), { recursive: true, mode: 0o700 })
  await privateParent(path)
  if (await regularFile(path) && exclusive) throw new Error('CONFIG_ALREADY_EXISTS')
  const temporary = `${path}.tmp-${process.pid}-${randomBytes(12).toString('hex')}`
  try {
    const file = await open(temporary, 'wx', 0o600)
    try { await file.writeFile(bytes); await file.sync() } finally { await file.close() }
    await privateParent(path)
    if (await regularFile(path) && exclusive) throw new Error('CONFIG_ALREADY_EXISTS')
    // Exclusive creation is for an OS-wrapped unlock key, never replace it.
    if (exclusive) {
      const target = await open(path, 'wx', 0o600)
      try { await target.writeFile(bytes); await target.sync() } finally { await target.close() }
    } else { await rename(temporary, path) }
  } finally { await unlink(temporary).catch(() => undefined) }
}
