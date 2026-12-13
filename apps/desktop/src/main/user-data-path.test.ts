import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { configureApplicationUserData } from './user-data-path.ts'

async function fixture(run: (base: string, paths: Map<string, string>) => Promise<void>) {
  const base = await mkdtemp(join(tmpdir(), 'weflow-lite-profile-'))
  try { await run(await realpath(base), new Map()) }
  finally { await rm(base, { recursive: true, force: true }) }
}

function electron(base: string, paths: Map<string, string>) {
  return { getPath: () => base, setPath: (name: string, path: string) => { paths.set(name, path) } }
}

test('a fresh Lite profile gives Main and Chromium the dedicated product directory', () => fixture(async (base, paths) => {
  const original = join(base, 'Alpha')
  await mkdir(original)
  const registry = join(original, 'alpha-meta.db')
  await writeFile(registry, 'original registry')
  const lite = join(base, 'WeFlow-Lite')
  assert.equal(configureApplicationUserData(electron(base, paths)), lite)
  assert.deepEqual([...paths.values()], [lite, lite])
  assert.equal(await readFile(registry, 'utf8'), 'original registry')
}))

test('an existing Lite profile stays at its own previous path', () => fixture(async (base, paths) => {
  const previous = join(base, 'WeFlow Lite')
  await mkdir(previous)
  await writeFile(join(previous, 'alpha-meta.db'), 'previous Lite registry')
  assert.equal(configureApplicationUserData(electron(base, paths)), previous)
  assert.equal(await readFile(join(previous, 'alpha-meta.db'), 'utf8'), 'previous Lite registry')
}))

test('a Lite profile that redirects into another product is refused before Electron uses it', () => fixture(async (base, paths) => {
  const alpha = join(base, 'Alpha')
  await mkdir(alpha)
  await symlink(alpha, join(base, 'WeFlow-Lite'), process.platform === 'win32' ? 'junction' : 'dir')
  assert.throws(() => configureApplicationUserData(electron(base, paths)), /LITE_PROFILE_PATH_INVALID/)
  assert.equal(paths.size, 0)
}))

test('Unix Chromium ProcessSingleton symlinks are permitted while arbitrary profile symlinks stay refused', () => fixture(async (base, paths) => {
  const lite = join(base, 'WeFlow-Lite')
  await mkdir(lite)
  if (process.platform !== 'win32') {
    await symlink('host.local-12345', join(lite, 'SingletonLock'))
    await symlink('9876543210', join(lite, 'SingletonCookie'))
    await symlink('/tmp/scoped_dir_test/SingletonSocket', join(lite, 'SingletonSocket'))
    assert.equal(configureApplicationUserData(electron(base, paths)), lite)
  }
  const decoy = join(base, 'decoy.db')
  await writeFile(decoy, 'decoy')
  await symlink(decoy, join(lite, 'weflow-lite-meta.db'))
  assert.throws(() => configureApplicationUserData(electron(base, new Map())), /LITE_PROFILE_STORAGE_REDIRECTED/)
}))
