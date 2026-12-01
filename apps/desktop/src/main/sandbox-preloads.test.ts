import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createRequire } from 'node:module'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { build } from 'vite'
import { sandboxPreloadEntries } from '../../tools/sandbox-preload-plugin.ts'

const { checkSandboxPreloads } = createRequire(import.meta.url)('../../tools/check-sandbox-preloads.cjs')
test('shared imports stay inside sandbox entries, including after a development watch update', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'weflow-lite-sandbox-preloads-'))
  t.after(() => rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }))
  const entries: Record<string, string> = {}
  const names = ['index', 'diagnostic']
  for (const name of names) {
    entries[name] = join(directory, name + '.ts')
    await writeFile(entries[name], `import { channel } from './shared'; import { ipcRenderer } from 'electron'; ipcRenderer.send(channel)`)
  }
  const shared = join(directory, 'shared.ts'), out = join(directory, 'out')
  await mkdir(out)
  await writeFile(shared, 'export const channel = "fixture:one"')
  const watcher = await build({ configFile: false, logLevel: 'silent', plugins: [sandboxPreloadEntries(entries)],
    build: { outDir: out, watch: {}, rollupOptions: { input: entries } } })
  if (Array.isArray(watcher) || !('on' in watcher)) throw Error('watcher required')
  let completed = 0
  const errors: unknown[] = []
  watcher.on('event', event => { if (event.code === 'END') completed++; if (event.code === 'ERROR') errors.push(event.error) })
  const waitFor = async (count: number) => {
    for (let i = 0; i < 300 && completed < count && !errors.length; i++) await new Promise(r => setTimeout(r, 10))
    assert.deepEqual(errors, []); assert.ok(completed >= count, 'watch build completed')
  }
  try {
    await waitFor(1)
    assert.equal(checkSandboxPreloads(out).length, names.length)
    for (const name of names) assert.match(await readFile(join(out, name + '.js'), 'utf8'), /fixture:one/)
    await writeFile(shared, 'export const channel = "fixture:two"')
    await waitFor(2)
    for (const name of names) assert.match(await readFile(join(out, name + '.js'), 'utf8'), /fixture:two/)
    assert.equal(checkSandboxPreloads(out).length, names.length)
    await writeFile(join(out, 'index.js'), 'require("./shared.js")')
    assert.throws(() => checkSandboxPreloads(out), /SANDBOX_PRELOAD_EXTERNAL_IMPORT/)
    await writeFile(join(out, 'index.js'), 'import("./shared.js")')
    assert.throws(() => checkSandboxPreloads(out), /SANDBOX_PRELOAD_DYNAMIC_IMPORT/)
  } finally { await watcher.close() }
})
