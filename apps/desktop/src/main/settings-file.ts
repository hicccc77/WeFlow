import { randomUUID } from 'node:crypto'
import { lstat, mkdir, open, readFile, rename, rm } from 'node:fs/promises'
import { dirname } from 'node:path'

/** Reads a small non-sensitive settings file; anything missing, linked, oversized or malformed reads as undefined. */
export async function readSettingsFile(path: string, maxBytes: number): Promise<unknown> {
  try {
    const metadata = await lstat(path)
    if (metadata.isSymbolicLink() || !metadata.isFile() || metadata.size < 2 || metadata.size > maxBytes) return undefined
    return JSON.parse(await readFile(path, 'utf8')) as unknown
  } catch {
    return undefined
  }
}

/** Replaces a settings file atomically: a private temporary file, synced, then renamed over it. */
export async function writeSettingsFile(path: string, value: unknown): Promise<void> {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 })
  const temporary = `${path}.${process.pid}.${randomUUID()}.tmp`
  let file: Awaited<ReturnType<typeof open>> | null = null
  try {
    file = await open(temporary, 'wx', 0o600)
    await file.writeFile(`${JSON.stringify(value)}\n`, { encoding: 'utf8' })
    await file.sync()
    await file.close()
    file = null
    await rename(temporary, path)
  } finally {
    await file?.close().catch(() => undefined)
    await rm(temporary, { force: true }).catch(() => undefined)
  }
}
