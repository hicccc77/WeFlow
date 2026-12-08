import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { CacheDirectory } from './cache-directory.ts'

async function fixture(run: (root: string, parent: string) => Promise<void>) {
  const base = await realpath(await mkdtemp(join(tmpdir(), 'alpha-cache-directory-')))
  const root = join(base, 'userData'), parent = join(base, 'destination')
  await mkdir(root); await mkdir(parent)
  try { await run(root, parent) } finally { await rm(base, { recursive: true, force: true }) }
}

test('a restart copies media and durable transcripts together, keeping the source', () => fixture(async (root, parent) => {
  const original = join(root, 'media-cache')
  await mkdir(join(original, 'transcription', 'results-v1'), { recursive: true })
  for (const name of ['transcription/transcripts.sqlite3', 'transcription/transcripts.sqlite3-wal', 'transcription/results-v1/result.json', 'voice.wav']) {
    await writeFile(join(original, name), name)
  }
  await writeFile(join(original, 'unfinished.partial'), 'partial')
  const selected = new CacheDirectory(root).select(parent)
  assert.match(selected.pendingDirectory, /WeFlow-Lite-Cache-[a-f0-9]{8}$/)
  assert.equal(selected.directory, original)
  assert.equal(selected.restartRequired, true)
  const restarted = new CacheDirectory(root)
  assert.equal(await restarted.applyPending(), selected.pendingDirectory)
  assert.equal(new CacheDirectory(root).status().directory, selected.pendingDirectory)
  assert.equal(await readFile(join(selected.pendingDirectory, 'transcription/transcripts.sqlite3-wal'), 'utf8'), 'transcription/transcripts.sqlite3-wal')
  assert.ok(existsSync(join(original, 'voice.wav')))
  assert.ok(!existsSync(join(selected.pendingDirectory, 'unfinished.partial')))
}))

test('cancel and failed migration keep the active directory and do not lose the pending choice', () => fixture(async (root, parent) => {
  const settings = new CacheDirectory(root)
  const original = settings.status().directory
  settings.select(parent); settings.cancel()
  assert.equal(new CacheDirectory(root).status().restartRequired, false)
  const selected = settings.select(parent)
  await rm(selected.pendingDirectory, { recursive: true })
  await assert.rejects(settings.applyPending())
  assert.equal(settings.status().directory, original)
  assert.equal(settings.status().migrationFailed, true)
  assert.equal(new CacheDirectory(root).status().pendingDirectory, selected.pendingDirectory)
}))

test('migration rejects source junctions instead of copying files outside the cache', () => fixture(async (root, parent) => {
  await mkdir(join(root, 'media-cache'))
  await symlink(parent, join(root, 'media-cache', 'linked'), process.platform === 'win32' ? 'junction' : 'dir')
  const settings = new CacheDirectory(root)
  settings.select(parent)
  await assert.rejects(settings.applyPending(), /CACHE_DIRECTORY_SOURCE_INVALID/)
  assert.equal(settings.status().directory, join(root, 'media-cache'))
}))

test('the installer hint is imported only before per-user preferences exist', () => fixture(async (root, parent) => {
  const hint = join(root, 'installer-choice.txt')
  await writeFile(hint, '\uFEFF' + parent, 'utf16le')
  const settings = new CacheDirectory(root)
  settings.importInstallerChoice(hint)
  assert.equal(settings.status().restartRequired, true)
  settings.cancel()
  const restarted = new CacheDirectory(root)
  restarted.importInstallerChoice(hint)
  assert.equal(restarted.status().restartRequired, false)
}))

test('an older cache setting that points to Alpha falls back without touching its files', () => fixture(async (root) => {
  const alphaCache = join(root, '..', 'Alpha', 'AlphaCache-12345678')
  await mkdir(alphaCache, { recursive: true })
  await mkdir(join(root, 'settings'))
  await writeFile(join(alphaCache, 'marker'), 'original cache')
  await writeFile(join(root, 'settings', 'cache-directory-v1.json'), JSON.stringify({
    schema: 'alpha.cache-directory.v1', active: alphaCache
  }))
  const settings = new CacheDirectory(root)
  assert.equal(await settings.applyPending(), join(root, 'media-cache'))
  assert.equal(settings.status().migrationFailed, true)
  assert.equal(await readFile(join(alphaCache, 'marker'), 'utf8'), 'original cache')
  assert.throws(() => settings.select(alphaCache), /CACHE_DIRECTORY_NOT_LITE_OWNED/)
}))
