import {validate} from './runtime.ts'
import {EngineClient} from './apps/desktop/src/main/engine-client.ts'
import {integrationEngine} from './apps/desktop/src/main/integration-engine.ts'
import {fail} from './apps/desktop/src/main/integration-policy.ts'
import {listen} from './listen.ts'

const engine = new EngineClient()
let server: Awaited<ReturnType<typeof listen>> | undefined
let stopping = false
async function stop() {
  if (stopping) return
  stopping = true
  try { await server?.close() } finally { await engine.stop() }
}
function abort(error: unknown) {
  process.exitCode = 1
  console.error(error instanceof Error && /^[A-Z0-9_]+$/.test(error.message) ? error.message : 'START_FAILED')
  void stop().catch(() => { process.exitCode = 1 })
}
engine.protectionFailure = code => abort(Error(code))
try {
  validate()
  const port = Number(process.env.WEFLOW_PORT ?? 17870)
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw Error('INVALID_PORT')
  const status = await engine.start()
  if (status.state !== 'ready') throw Error(status.errorCode || 'ENGINE_UNAVAILABLE')
  if ((await engine.getApplicationLockStatus()).locked) throw Error('APPLICATION_LOCKED')
  const backend = integrationEngine(engine, () => {
    if (stopping || engine.getStatus().state !== 'ready') fail('RUNTIME_UNAVAILABLE',503)
  }, () => 0)
  if (!backend.supported().includes('messages.list')) throw Error('INTEGRATION_RUNTIME_REQUIRED')
  server = await listen(backend,port)
  console.log('WeFlow read-only API',server.baseUrl)
  for (const signal of ['SIGINT','SIGTERM'] as const) process.once(signal, () => void stop().catch(abort))
} catch (error) { abort(error) }
