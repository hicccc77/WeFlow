import { createHash } from 'node:crypto'
import { lstat, mkdir, open, readdir, rm, type FileHandle } from 'node:fs/promises'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import { ordinaryPath } from './integration-store.ts'
import { fail } from './integration-policy.ts'

export type IntegrationArtifact = { id: string; name: string; size: number }
export class IntegrationArtifacts {
  private root: string
  constructor(root: string) { this.root = root }
  private task(id: string): string {
    if (!/^[0-9a-f-]{36}$/.test(id)) fail('TASK_NOT_FOUND', 404)
    return join(this.root, id)
  }
  async prepare(id: string): Promise<string> {
    // Root is an application-owned directory, never supplied by an API client.
    await ordinaryPath(resolve(this.root, '..'), true)
    await mkdir(this.root, { recursive: false, mode: 0o700 }).catch(error => { if (error.code !== 'EEXIST') throw error })
    await ordinaryPath(this.root, true)
    const path = this.task(id)
    await mkdir(path, { recursive: false, mode: 0o700 })
    await ordinaryPath(path, true)
    return path
  }
  async list(id: string): Promise<IntegrationArtifact[]> {
    const root = this.task(id), result: IntegrationArtifact[] = []
    let entries = 0
    const visit = async (path: string, depth: number) => {
      if (depth > 16) fail('EXPORT_FILE_LIMIT', 413)
      await ordinaryPath(path, true)
      for (const entry of await readdir(path, { withFileTypes: true })) {
        if (++entries > 20_000) fail('EXPORT_FILE_LIMIT', 413)
        const child = join(path, entry.name)
        if (entry.isSymbolicLink()) fail('EXPORT_PATH_INVALID', 503)
        if (entry.isDirectory()) await visit(child, depth + 1)
        else if (entry.isFile()) {
          // The parent chain was checked once above. Avoid repeating it for
          // every media file; download still validates the full path and handle.
          const info = await lstat(child)
          if (!info.isFile() || info.isSymbolicLink() || info.nlink !== 1) fail('EXPORT_PATH_INVALID', 503)
          const name = relative(root, child).split(sep).join('/')
          result.push({ id: createHash('sha256').update(name).digest('hex'), name, size: info.size })
        } else fail('EXPORT_PATH_INVALID', 503)
      }
    }
    await visit(root, 0)
    return result
  }
  async open(id: string, artifact: IntegrationArtifact): Promise<FileHandle> {
    const root = this.task(id), path = resolve(root, artifact.name)
    const tail = relative(root, path)
    if (!tail || tail.startsWith('..') || isAbsolute(tail) || artifact.name.includes('\\')) fail('EXPORT_PATH_INVALID', 403)
    await ordinaryPath(path, false)
    const before = await lstat(path), file = await open(path, 'r')
    try {
      const after = await file.stat()
      if (!after.isFile() || after.nlink !== 1 || after.dev !== before.dev || after.ino !== before.ino || after.size !== artifact.size) fail('EXPORT_CHANGED', 409)
      await ordinaryPath(path, false)
      return file
    } catch (error) { await file.close(); throw error }
  }
  async remove(id: string, check?: () => void): Promise<void> {
    const root = this.task(id)
    try { await ordinaryPath(root, true) } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      check?.()
      return
    }
    // Fully enumerate and verify ownership/no links before any recursive removal.
    await this.list(id)
    if (resolve(root, '..') !== resolve(this.root)) fail('EXPORT_PATH_INVALID', 503)
    check?.()
    await rm(root, { recursive: true })
  }
}
