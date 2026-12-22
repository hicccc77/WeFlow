import { safeStorage, type IpcMain } from 'electron'
import { join } from 'node:path'
import { INTEGRATION_CHANNELS, type IntegrationStatus } from '../shared/integration.ts'
import { IntegrationService } from './integration-service.ts'
import { IntegrationHttpServer } from './integration-http.ts'
import { IntegrationFileStore } from './integration-store.ts'
import { IntegrationArtifacts } from './integration-artifacts.ts'
import { integrationEngine } from './integration-engine.ts'
import { fail, IntegrationError, integer, text } from './integration-policy.ts'
import type { EngineClient } from './engine-client.ts'

export function installIntegration(options: { ipc: IpcMain; userData: string; engine: EngineClient; check(): void; accountEpoch(): number }) {
  const root = join(options.userData, 'integration-center')
  const encryption = () => {
    if (!safeStorage.isEncryptionAvailable() || process.platform === 'linux' && safeStorage.getSelectedStorageBackend() === 'basic_text') fail('SYSTEM_ENCRYPTION_UNAVAILABLE', 503)
  }
  const service = new IntegrationService(new IntegrationFileStore(root, {
    encrypt(value) { encryption(); return safeStorage.encryptString(value) },
    decrypt(value) { encryption(); return safeStorage.decryptString(value) }
  }), integrationEngine(options.engine, options.check, options.accountEpoch), new IntegrationArtifacts(join(root, 'exports')))
  const server = new IntegrationHttpServer(service)
  const requireRuntime = () => {
    if (!options.engine.integrationSupports([150, 151, 152, 153, 154])) fail('INTEGRATION_RUNTIME_REQUIRED', 409)
  }
  let listenerError: string | undefined, closing = false, changes: Promise<unknown> = Promise.resolve()
  const status = async (): Promise<IntegrationStatus> => ({ ...await service.status(), baseUrl: server.baseUrl, ...(listenerError ? { errorCode: listenerError } : {}) })
  const manage = async () => {
    options.check()
    if ((await options.engine.getApplicationLockStatus()).locked) fail('APPLICATION_LOCKED', 423)
    options.check()
    if (closing) fail('SERVICE_STOPPED', 503)
  }
  const configure = (enabled: unknown, port: unknown) => {
    const work = changes.catch(() => undefined).then(async () => {
      await manage()
      if (typeof enabled !== 'boolean') fail('INVALID_ARGUMENTS')
      const selectedPort = integer(port, 1024, 65535)
      if (enabled) requireRuntime()
      await server.close()
      await service.configure(enabled, selectedPort)
      listenerError = undefined
      if (enabled) {
        try { await server.listen(selectedPort) } catch (error) { listenerError = error instanceof IntegrationError ? error.message : 'LISTENER_UNAVAILABLE' }
      }
      return status()
    })
    changes = work; return work
  }
  options.ipc.handle(INTEGRATION_CHANNELS.status, async () => { await manage(); return status() })
  options.ipc.handle(INTEGRATION_CHANNELS.configure, (_event, enabled: unknown, port: unknown) => configure(enabled, port))
  options.ipc.handle(INTEGRATION_CHANNELS.create, async (_event, draft: unknown) => { await manage(); return service.create(draft) })
  options.ipc.handle(INTEGRATION_CHANNELS.revoke, async (_event, id: unknown) => { await manage(); return service.revoke(id) })
  options.ipc.handle(INTEGRATION_CHANNELS.capabilities, async (_event, id: unknown) => { await manage(); return service.catalog(text(id, 36), true) })
  options.ipc.handle(INTEGRATION_CHANNELS.cancelTask, async (_event, id: unknown) => { await manage(); return service.cancel(text(id, 36)) })
  options.ipc.handle(INTEGRATION_CHANNELS.deleteTask, async (_event, id: unknown) => { await manage(); return service.deleteTask(text(id, 36)) })
  return {
    /** Opens the saved listener unless it is already open, so it can run again once a failed runtime recovers. */
    start(): Promise<void> {
      const work = changes.catch(() => undefined).then(async () => {
        try {
          const saved = await service.status()
          if (!saved.enabled || closing || server.baseUrl) return
          requireRuntime()
          await server.listen(saved.port)
          listenerError = undefined
        } catch (error) { listenerError = error instanceof IntegrationError ? error.message : 'STORAGE_UNAVAILABLE' }
      })
      changes = work; return work
    },
    async stop() { closing = true; await changes.catch(() => undefined); await server.close() }
  }
}
