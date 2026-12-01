import { lstat, opendir, readdir, realpath, rmdir, unlink } from 'node:fs/promises'
import { isAbsolute, join, relative, sep } from 'node:path'
import type { StorageCategory, StorageClearableCategory } from '../shared/storage-usage.ts'

/**
 * Size accounting and clearing below WeFlow-Lite's data folder. Walks never follow links or junctions,
 * so a link planted inside the folder can neither be measured through nor make a clear reach
 * outside it; links themselves are left in place.
 */

/** Where each clearable kind lives, relative to the data folder. */
export const STORAGE_CATEGORY_PATHS: Record<StorageClearableCategory, readonly (readonly string[])[]> = {
  // Decoded chat pictures, stickers, voice, video and attachment copies (rebuilt on demand).
  'media-cache': [['media-cache']],
  // Copies the local API/MCP tools hand to other programs.
  'api-media': [['api-media']],
  // Chromium's HTTP and script caches of the default session and the main window's session.
  'web-cache': [['Cache'], ['Code Cache'], ['Partitions', 'weflow-lite', 'Cache'], ['Partitions', 'weflow-lite', 'Code Cache']],
  'update-downloads': [['update', 'downloads']],
  // The account search index retired on 2026-09-28; search now reads WeChat's own FTS and the
  // old files were deliberately left for the user to remove.
  'legacy-search': [['search']],
  logs: [['logs']],
  'voice-runtime': [['components', 'transcription-runtime']],
  'voice-models': [['voice', 'models']]
}

const WEB_CACHE_NAMES = new Set(['Cache', 'Code Cache'])

/** The kind a file belongs to, from its path segments below the data folder. */
export function classifyStoragePath(segments: readonly string[]): { category: StorageCategory; item?: string } {
  const [first, second, third, fourth] = segments
  if (first === 'media-cache') return { category: second === 'transcription' ? 'app-data' : 'media-cache' }
  if (first === 'api-media') return { category: 'api-media' }
  if (segments.length > 1 && WEB_CACHE_NAMES.has(first)) return { category: 'web-cache' }
  if (first === 'Partitions' && second === 'weflow-lite' && segments.length > 3 && WEB_CACHE_NAMES.has(third)) return { category: 'web-cache' }
  if (first === 'update' && second === 'downloads') return { category: 'update-downloads' }
  if (first === 'search' && segments.length > 1) return { category: 'legacy-search' }
  if (first === 'logs' && segments.length > 1) return { category: 'logs' }
  if (first === 'components' && second === 'transcription-runtime') return { category: 'voice-runtime' }
  if (first === 'voice' && second === 'models') {
    // A published model directory; staging folders of a running download stay unnamed.
    return third && fourth !== undefined && !third.startsWith('.') ? { category: 'voice-models', item: third } : { category: 'voice-models' }
  }
  if (first === 'component-payloads-v2' || first === 'components') return { category: 'components' }
  return { category: 'app-data' }
}

export type StorageTally = {
  totals: Map<StorageCategory, { bytes: number; files: number }>
  items: Map<string, number>
  incomplete: boolean
}

const LSTAT_BATCH = 64

/**
 * One streaming walk of `starts` (segment paths below `root`), attributing every regular file
 * to its kind. Unreadable or vanished entries mark the tally incomplete instead of failing it.
 */
export async function measureStorage(root: string, options: { starts?: readonly (readonly string[])[]; signal?: AbortSignal; category?: StorageCategory; exclude?: string; classify?: (segments: readonly string[]) => StorageCategory | undefined } = {}): Promise<StorageTally> {
  if (!isAbsolute(root)) throw new Error('STORAGE_PATH_INVALID')
  const tally: StorageTally = { totals: new Map(), items: new Map(), incomplete: false }
  const add = (segments: readonly string[], bytes: number) => {
    const override = options.classify?.(segments) ?? options.category
    const { category, item } = override ? { category: override, item: undefined } : classifyStoragePath(segments)
    const total = tally.totals.get(category) ?? { bytes: 0, files: 0 }
    total.bytes += bytes
    total.files += 1
    tally.totals.set(category, total)
    if (item) tally.items.set(item, (tally.items.get(item) ?? 0) + bytes)
  }
  const stack: string[][] = []
  for (const start of options.starts ?? [[]]) {
    if (!start.length) { stack.push([]); continue }
    // A kind whose folder is missing holds nothing; one reached through a link is not measured.
    const path = await resolveInside(root, start).catch(() => { tally.incomplete = true; return null })
    if (path) stack.push([...start])
  }
  while (stack.length) {
    if (options.signal?.aborted) throw new Error('STORAGE_MEASURE_CANCELED')
    const segments = stack.pop()!
    const directory = join(root, ...segments)
    if (options.exclude && relative(options.exclude, directory) === "") continue
    const files: string[] = []
    try {
      const handle = await opendir(directory, { bufferSize: 256 })
      for await (const entry of handle) {
        if (entry.isSymbolicLink()) continue
        if (entry.isDirectory()) stack.push([...segments, entry.name])
        else if (entry.isFile()) files.push(entry.name)
      }
    } catch (error) {
      if (options.signal?.aborted) throw new Error('STORAGE_MEASURE_CANCELED')
      // A folder removed during the walk simply holds nothing; anything else is unreadable.
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') tally.incomplete = true
    }
    for (let index = 0; index < files.length; index += LSTAT_BATCH) {
      if (options.signal?.aborted) throw new Error('STORAGE_MEASURE_CANCELED')
      const batch = files.slice(index, index + LSTAT_BATCH)
      const sizes = await Promise.all(batch.map(name => lstat(join(directory, name)).then(info => info.isFile() ? info.size : null, () => null)))
      sizes.forEach((size, offset) => {
        if (size === null) tally.incomplete = true
        else add([...segments, batch[offset]], size)
      })
    }
  }
  return tally
}

/**
 * `root/segments...` when every step below `root` is a real directory (not a link or
 * junction) and the result resolves inside `root`; null when it does not exist.
 */
export async function resolveInside(root: string, segments: readonly string[]): Promise<string | null> {
  if (!isAbsolute(root) || !segments.length) throw new Error('STORAGE_PATH_INVALID')
  if (segments.some(part => !part || part === '.' || part === '..' || /[\\/\0]/.test(part))) throw new Error('STORAGE_PATH_INVALID')
  const base = await realpath(root)
  let current = base
  for (const part of segments) {
    current = join(current, part)
    const info = await lstat(current).catch(error => {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
      throw error
    })
    if (!info) return null
    if (info.isSymbolicLink() || !info.isDirectory()) throw new Error('STORAGE_PATH_INVALID')
  }
  const resolved = await realpath(current)
  const inside = relative(base, resolved)
  if (!inside || inside.startsWith('..') || isAbsolute(inside) || inside.split(sep)[0] === '..') throw new Error('STORAGE_PATH_INVALID')
  return resolved
}

export type ClearOptions = {
  /** Also remove `target` itself once empty. */
  removeRoot?: boolean
  /** Remove files only and keep every folder, for caches whose writers expect their folders. */
  keepDirectories?: boolean
  /** Files to leave in place, e.g. a cache write in progress. */
  keep?(path: string, name: string): boolean
  signal?: AbortSignal
}

/** Removes what `target` holds; a file that is in use or protected is kept and counted. */
export async function clearTree(target: string, options: ClearOptions = {}): Promise<{ freedBytes: number; keptFiles: number }> {
  const result = { freedBytes: 0, keptFiles: 0 }
  const visit = async (directory: string, removeSelf: boolean) => {
    let entries
    try { entries = await readdir(directory, { withFileTypes: true }) } catch { result.keptFiles += 1; return }
    for (const entry of entries) {
      if (options.signal?.aborted) throw new Error('STORAGE_CLEAR_CANCELED')
      const path = join(directory, entry.name)
      if (entry.isSymbolicLink()) { result.keptFiles += 1; continue }
      if (entry.isDirectory()) { await visit(path, !options.keepDirectories); continue }
      if (options.keep?.(path, entry.name)) { result.keptFiles += 1; continue }
      try {
        const info = await lstat(path)
        if (!info.isFile()) { result.keptFiles += 1; continue }
        await unlink(path)
        result.freedBytes += info.size
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') result.keptFiles += 1
      }
    }
    if (removeSelf) await rmdir(directory).catch(() => undefined)
  }
  await visit(target, Boolean(options.removeRoot))
  return result
}
