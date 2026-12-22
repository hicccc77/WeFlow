import assert from 'node:assert/strict'
import { mkdtemp, readFile, realpath, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { registerHooks } from 'node:module'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import type { IpcMain } from 'electron'
import type { EngineClient } from './engine-client.ts'
import { INTEGRATION_CHANNELS, type IntegrationStatus } from '../shared/integration.ts'

// Only the Electron module is replaced: Node cannot load it outside the Electron runtime.
const electron = `data:text/javascript,${encodeURIComponent(`export const safeStorage = {
  isEncryptionAvailable: () => true, getSelectedStorageBackend: () => 'synthetic',
  encryptString: value => Buffer.from(value, 'utf8'), decryptString: value => value.toString('utf8')
}`)}`
const hooks = registerHooks({
  resolve: (specifier, context, next) => specifier === 'electron' ? { url: electron, shortCircuit: true } : next(specifier, context)
})
const { installIntegration } = await import('./integration-main.ts')
hooks.deregister()

async function freePort(): Promise<number> {
  const probe = createServer()
  await new Promise<void>(resolve => probe.listen(0, '127.0.0.1', resolve))
  const { port } = probe.address() as AddressInfo
  await new Promise<void>(resolve => probe.close(() => resolve()))
  return port
}

function install(userData: string, runtime: { ready: boolean }) {
  const handlers = new Map<string, (...args: unknown[]) => Promise<unknown>>()
  const engine = {
    integrationSupports: () => runtime.ready,
    getApplicationLockStatus: async () => ({ locked: false }),
    dispatchIntegrationFrame: async () => {
      if (!runtime.ready) throw new Error('ENGINE_NOT_STARTED')
      return { listIntegrationApplications: { applications: [] } }
    }
  } as unknown as EngineClient
  const integration = installIntegration({
    ipc: { handle: (channel: string, listener: (...args: unknown[]) => Promise<unknown>) => { handlers.set(channel, listener) } } as unknown as IpcMain,
    userData, engine, check: () => undefined, accountEpoch: () => 1
  })
  return {
    integration,
    status: () => handlers.get(INTEGRATION_CHANNELS.status)!({}) as Promise<IntegrationStatus>,
    configure: (enabled: boolean, port: number) => handlers.get(INTEGRATION_CHANNELS.configure)!({}, enabled, port) as Promise<IntegrationStatus>
  }
}

/** The next launch after a run that enabled the integration listener. */
async function relaunch(t: TestContext, runtime: { ready: boolean }) {
  const userData = await mkdtemp(join(await realpath(tmpdir()), 'weflow-integration-main-'))
  const previous = install(userData, { ready: true }), app = install(userData, runtime)
  // Stopping saves state, so the directory has to outlive both runs.
  t.after(async () => {
    try { await previous.integration.stop(); await app.integration.stop() } finally { await rm(userData, { recursive: true }) }
  })
  const port = await freePort()
  assert.equal((await previous.configure(true, port)).baseUrl, `http://127.0.0.1:${port}`)
  await previous.integration.stop()
  return { app, port, url: `http://127.0.0.1:${port}/v1/capabilities` }
}

test('a listener skipped because the runtime failed at launch opens after the runtime recovers', async t => {
  const runtime = { ready: false }, { app, url } = await relaunch(t, runtime)
  await app.integration.start()
  assert.equal((await app.status()).errorCode, 'INTEGRATION_RUNTIME_REQUIRED')
  await assert.rejects(fetch(url))

  runtime.ready = true
  await app.integration.start()
  assert.equal((await app.status()).errorCode, undefined)
  assert.equal((await fetch(url)).status, 401)
})

test('starting again leaves an open listener alone', async t => {
  const { app, url } = await relaunch(t, { ready: true })
  await Promise.all([app.integration.start(), app.integration.start()])
  assert.equal((await app.status()).errorCode, undefined)
  assert.equal((await fetch(url)).status, 401)
})

test('a start still in progress at shutdown does not leave a listener behind', async t => {
  const { app, url } = await relaunch(t, { ready: true })
  const starting = app.integration.start()
  await app.integration.stop(); await starting
  await assert.rejects(fetch(url))
})

test('a listener the user disabled stays closed when the runtime recovers', async t => {
  const { app, port, url } = await relaunch(t, { ready: true })
  await app.configure(false, port)
  await app.integration.start()
  await assert.rejects(fetch(url))
})

test('retrying the runtime reopens the integration listener', async () => {
  const main = await readFile(new URL('./index.ts', import.meta.url), 'utf8')
  const start = main.indexOf('ipcMain.handle(IPC_CHANNELS.retryBackend,')
  assert.match(main.slice(start, main.indexOf('\n  })', start)), /const status = await engine\.start\(\)[\s\S]+if \(status\.state === 'ready'\) void integration\?\.start\(\)\n\s+return status/)
})
