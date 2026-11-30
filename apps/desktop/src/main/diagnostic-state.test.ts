import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { DiagnosticStateStore, diagnosticStateContext } from './diagnostic-state.ts'
import { diagnosticState, DIAGNOSTIC_STATE_SCHEMA } from '../shared/diagnostic-state.ts'
import { diagnosticNumber } from '../shared/diagnostic-number.ts'
import { diagnosticEvent } from './diagnostic-event.ts'
import { AppLog } from './app-log.ts'
import { collectDiagnosticBundle } from './diagnostic-export-service.ts'
import { registerDiagnosticExportIpc } from './diagnostic-export-ipc.ts'
import { IPC_CHANNELS } from '../shared/bridge.ts'

const now = Date.now()
const state = (extra: Record<string, unknown> = {}) => ({ schema: DIAGNOSTIC_STATE_SCHEMA, capturedAt: new Date(now).toISOString(), ...extra })

test('closed state snapshots keep component and account status without identities or credentials', () => {
  const safe = diagnosticState(state({
    deviceCode: 'FICTIONAL_DEVICE_SECRET',
    application: { phase: 'locked', lock: { locked: true, password: 'FICTIONAL_PASSWORD_SECRET', code: 'APP_LOCK_LOCKED' } },
    components: { wcdb: { checks: { application: { state: 'denied', observedAt: new Date(now).toISOString(), code: 'KEY_SCAN_NO_MATCH', signature: 'FICTIONAL_SIGNATURE_SECRET' } } } },
    accounts: { known: true, total: 1, selected: 1, observedAt: new Date(now).toISOString(), entries: [{ id: 'FICTIONAL_ACCOUNT_SECRET', displayName: 'FICTIONAL_NAME_SECRET', dataSourcePath: 'C:/FICTIONAL_PATH_SECRET', selected: true, state: 'ready', handleState: 'waiting_for_key', code: 'KEY_SCAN_NO_MATCH' }] },
    services: { gateway: 'stopped', mediaGateway: 'ready', baseUrl: 'https://FICTIONAL_URL_SECRET' }, payload: 'FICTIONAL_PAYLOAD_SECRET'
  }), now)!
  assert.equal(safe.application.lock.code, diagnosticNumber('APP_LOCK_LOCKED'))
  assert.equal(safe.components.wcdb.checks.application.state, 'denied')
  assert.equal(safe.accounts.entries[0].handleState, 'waiting_for_key')
  assert.equal(safe.services.gateway, 'stopped'); assert.equal(safe.services.mediaGateway, 'ready')
  assert.doesNotMatch(JSON.stringify(safe), /FICTIONAL_|signature|password"|deviceCode|dataSourcePath|displayName/)
})

test('each owner needs its own actual check; startup, readback and anonymous guards cannot grant readiness', () => {
  let time = now
  const store = new DiagnosticStateStore(() => time)
  store.observeEvent({ module: 'data', operation: 'lifecycle', outcome: 'started', component: 'data_host' })
  store.observeEvent({ module: 'validation', operation: 'operation', outcome: 'completed', component: 'native_guard', nativeStatus: 0 })
  let snapshot = store.snapshot()
  assert.equal(snapshot.components.wcdb.checks.application.state, 'unknown')
  const emit = (component: string, check: string, outcome = 'completed', nativeStatus = 0) => store.observeEvent({ module: 'validation', operation: 'operation', operationId: diagnosticNumber(`component_${check}_admission`), outcome, component, nativeStatus, processId: 42 })
  emit('data_host', 'application'); emit('security_host', 'runtime', 'failed', -107); emit('wxproto_host', 'readback')
  snapshot = store.snapshot()
  assert.equal(snapshot.components.wcdb.checks.application.state, 'allowed')
  assert.equal(snapshot.components.xkey.checks.runtime.state, 'denied')
  assert.equal(snapshot.components.wxproto.checks.readback.state, 'allowed')
  assert.equal(snapshot.components.wxproto.checks.application.state, 'unknown')
  time += 31_000
  assert.equal(store.snapshot().components.wcdb.checks.application.stale, true)
  assert.equal(store.snapshot().components.wcdb.runtimeStale, true)
  store.invalidate()
  assert.equal(store.snapshot().components.wxproto.checks.readback.stale, true)
})

test('cached public replies retain lock/account states and partial replies mark a stale registry', () => {
  const store = new DiagnosticStateStore(() => now)
  store.observeEngine('listAccounts', { listAccounts: { accounts: [{ id: 'FICTIONAL_ACCOUNT_SECRET', state: 2, handleState: 4, selected: true, verified: true }] } })
  store.observeEngine('getApplicationLockStatus', { getApplicationLockStatus: { status: { locked: true, enabled: true, availability: 4, errorCode: 'APP_LOCK_LOCKED' } } })
  const snapshot = store.snapshot({ application: { phase: 'ready' } })
  assert.equal(snapshot.accounts.known, true); assert.equal(snapshot.accounts.entries[0].state, 'ready'); assert.equal(snapshot.accounts.entries[0].handleState, 'open')
  assert.equal(snapshot.application.phase, 'locked'); assert.equal(snapshot.application.lock.availability, 'ready')
  assert.doesNotMatch(JSON.stringify(snapshot), /FICTIONAL_/)
  store.observeEngine('selectAccount', { selectAccount: { account: { selected: true } } })
  assert.equal(store.snapshot().accounts.stale, true)
  store.observeAccounts([{ id: 'FICTIONAL_ACCOUNT_SECRET', selected: true, state: 'ready' }, { id: 'FICTIONAL_SECOND_ACCOUNT_SECRET', selected: false, state: 'locked' }])
  const original = store.snapshot().accounts.entries[0].reference
  store.observeEngine('selectAccount', { selectAccount: { account: { id: 'FICTIONAL_SECOND_ACCOUNT_SECRET', selected: true, state: 'locked' } } })
  assert.notEqual(store.snapshot().accounts.entries[0].reference, original)
  store.observeAccounts([{ id: 'FICTIONAL_SECOND_ACCOUNT_SECRET', selected: false, state: 'locked' }, { id: 'FICTIONAL_ACCOUNT_SECRET', selected: true, state: 'ready' }])
  assert.equal(store.snapshot().accounts.entries[0].reference, original)
  store.snapshot({ backend: { generation: 1 } }); assert.equal(store.snapshot({ backend: { generation: 2 } }).application.lock.stale, true)
})

test('historical fault evidence stays distinct from the recovered export-time state and keeps freshness at capture', () => {
  const failed = state({ application: { phase: 'locked' }, components: { wcdb: { checks: { application: { state: 'denied', observedAt: new Date(now).toISOString() } } } } })
  const recovered = { ...state({ application: { phase: 'ready' } }), capturedAt: new Date(now + 300_000).toISOString() }
  const events = [{ ...diagnosticEvent({ module: 'data', operation: 'request', outcome: 'failed', code: 'KEY_SCAN_NO_MATCH', state: failed })!, at: new Date(now).toISOString() }]
  const context = diagnosticStateContext(events, [{ occurredAt: now + 100, code: 'KEY_SCAN_NO_MATCH' }], recovered, now + 300_000)
  assert.equal(context.atExport?.application.phase, 'ready')
  assert.equal(context.atErrors[0].state?.application.phase, 'locked')
  assert.equal(context.atErrors[0].state?.components.wcdb.checks.application.stale, false)
  assert.equal(context.atErrors[0].source, 'fault-record')
  assert.equal(diagnosticStateContext([], [{ occurredAt: now }], recovered, now + 300_000).atErrors[0].source, 'unavailable')
})

test('quick export includes real failure-time and current snapshots, re-sanitizes both and respects logging off', async () => {
  const root = await mkdtemp(join(process.env.ALPHA_TEST_GENERATED_DIR ?? tmpdir(), 'diagnostic-state-'))
  try {
    const store = new DiagnosticStateStore(), log = new AppLog(join(root, 'logs'), join(root, 'settings.json'))
    store.observeAccounts(Array.from({ length: 64 }, (_, index) => ({ selected: index === 63, state: 'ready', handleState: 'open', detected: true, usable: true, enabled: true, verified: true, ready: true, lastErrorCode: 'KEY_SCAN_NO_MATCH', handleErrorCode: 'KEY_SCAN_NO_MATCH' })))
    log.setStateHooks({ observe: event => { store.observeEvent(event) }, snapshot: () => store.snapshot({ application: { phase: 'starting' } }) })
    await log.load()
    log.record({ module: 'data', operation: 'request', outcome: 'failed', code: 'KEY_SCAN_NO_MATCH' })
    await log.flush()
    const fault = JSON.parse((await readFile(log.file, 'utf8')).trim().split('\n').at(-1)!)
    assert.ok(JSON.stringify(fault).length > 8192)
    assert.equal(fault.state.application.phase, 'starting')
    log.recordFatal({ module: 'engine', operation: 'lifecycle', outcome: 'failed', code: 'ENGINE_CRASHED' })
    const crash = (await readdir(log.directory)).find(name => name.startsWith('weflow-lite-diagnostics-crash-'))!
    assert.equal(JSON.parse(await readFile(join(log.directory, crash), 'utf8')).state.application.phase, 'starting')
    const current = store.snapshot({ application: { phase: 'ready' } })
    const result = await collectDiagnosticBundle(fileURLToPath(new URL('./diagnostic-export-worker.ts', import.meta.url)), log.directory,
      { occurredAt: Date.parse(fault.at) + 100, code: 'KEY_SCAN_NO_MATCH' }, true, log.writeQuality, { ...current, credential: 'FICTIONAL_CREDENTIAL_SECRET' })
    const bundle = JSON.parse(result.text)
    assert.equal(bundle.states.atExport.application.phase, 'ready')
    assert.equal(bundle.states.atErrors[0].state.application.phase, 'starting')
    assert.equal(bundle.states.atErrors[0].state.accounts.total, 64)
    assert.equal(bundle.states.atErrors[0].state.accounts.entries.length, 32)
    assert.equal(bundle.states.atErrors[0].state.accounts.entries[0].selected, true)
    assert.equal(bundle.states.atErrors[0].state.accounts.omitted, 32)
    assert.doesNotMatch(result.text, /FICTIONAL_|KEY_SCAN_NO_MATCH/)
    await log.setEnabled(false)
    const before = await readFile(log.file, 'utf8')
    log.record({ module: 'validation', operation: 'operation', operationId: diagnosticNumber('component_application_admission'), component: 'data_host', outcome: 'completed', nativeStatus: 0 })
    await log.flush()
    assert.equal(await readFile(log.file, 'utf8'), before)
    assert.equal(store.snapshot().components.wcdb.checks.application.state, 'allowed')
  } finally { await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }) }
})

test('the actual quick-export IPC captures trusted Main state even on onboarding and rejects injected renderer state', async () => {
  const root = await mkdtemp(join(process.env.ALPHA_TEST_GENERATED_DIR ?? tmpdir(), 'diagnostic-state-ipc-'))
  const handlers = new Map<string, (...args: any[]) => any>(), trusted = {}
  let captures = 0, disposed: (() => void) | undefined
  try {
    const log = new AppLog(join(root, 'logs'), join(root, 'settings.json'))
    await log.load()
    const output = join(root, 'chosen.json')
    disposed = registerDiagnosticExportIpc({
      ipc: { handle: (channel: string, handler: any) => handlers.set(channel, handler), removeHandler: (channel: string) => handlers.delete(channel) } as never,
      log, workerPath: fileURLToPath(new URL('./diagnostic-export-worker.ts', import.meta.url)), allowed: event => event === trusted,
      choose: async () => output, reveal: () => {}, snapshot: () => {
        captures++
        return state({
          application: { phase: 'onboarding', lock: { locked: false } },
          components: { xkey: { checks: { application: { state: 'denied', observedAt: new Date(now).toISOString() } } } }
        })
      }
    })
    const exportReport = handlers.get(IPC_CHANNELS.exportRecentDiagnostics)!
    await assert.rejects(exportReport({}, { occurredAt: now }), /CALLER/)
    assert.equal(captures, 0)
    const result = await exportReport(trusted, { occurredAt: now, state: state({ application: { phase: 'ready' } }) })
    assert.equal(result.status, 'saved'); assert.equal(captures, 1)
    const report = JSON.parse(await readFile(output, 'utf8'))
    assert.equal(report.states.atExport.application.phase, 'onboarding')
    assert.equal(report.states.atExport.components.xkey.checks.application.state, 'denied')
    assert.ok(report.incompleteReasons.includes('fault_state_unavailable'))
  } finally { disposed?.(); await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }) }
})

test('a broken state observer or snapshot cannot change or suppress the original fault', async () => {
  const root = await mkdtemp(join(process.env.ALPHA_TEST_GENERATED_DIR ?? tmpdir(), 'diagnostic-state-fault-'))
  try {
    const log = new AppLog(join(root, 'logs'), join(root, 'settings.json'))
    log.setStateHooks({ observe: () => { throw Error('fixture observer') }, snapshot: () => { throw Error('fixture snapshot') } })
    await log.load(); log.record({ module: 'engine', operation: 'request', outcome: 'failed', code: 'ENGINE_REQUEST_TIMEOUT' }); await log.flush()
    assert.ok((await readFile(log.file, 'utf8')).includes(diagnosticNumber('ENGINE_REQUEST_TIMEOUT')))
  } finally { await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }) }
})
