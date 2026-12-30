import {diagnosticNumber} from '../shared/diagnostic-number.ts'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { test } from 'node:test'
import { AppLog } from './app-log.ts'
import { DATA_HOST_STARTUP_TIMINGS, observeStartupAttempt, withStartupDiagnostics, MAX_STARTUP_TIMING_MS } from './startup-diagnostics.ts'
import { diagnosticLine, type DiagnosticEvent } from './diagnostic-event.ts'
import { engineStartupStderr, LITE_RUNTIME_STARTUP_TIMEOUT } from './runtime-startup.ts'
import { JOINT_PROTECTION_ERROR } from './joint-protection.ts'
import { readDiagnosticLogs } from './diagnostic-log-reader.ts'
import { selectDiagnosticContext } from './diagnostic-context.ts'

test('the Electron entry loads the saved diagnostics choice before its native startup gate', async () => {
  const entry = await readFile(new URL('./index.ts', import.meta.url), 'utf8')
  assert.match(entry, /await withStartupDiagnostics\(appLog, reconcileEngineGate\)/)
})

test('startup spans retain the first complete rejection through abort and ignore later failures', () => {
  let clock = 400
  const records: DiagnosticEvent[] = []
  const controller = new AbortController()
  const attempt = observeStartupAttempt(row => records.push(row), 7, controller.signal, () => clock)
  const total = attempt.begin('startup_attempt', controller.signal)
  const verify = attempt.begin('startup_runtime_verify', controller.signal)
  clock += 21
  verify('completed')
  const stderr = engineStartupStderr(attempt.remember)
  stderr.push(`FICTIONAL_${'p'.repeat(4096)}Error: ACCOUNT_KEY_REQUIRED\nError: ACCOUNT_NATIVE_OPEN`)
  assert.equal(stderr.codes.first, undefined)
  stderr.push('_FAILED\r\nError: ENGINE_EXITED')
  stderr.finish()
  assert.equal(stderr.codes.ordinary, 'ACCOUNT_NATIVE_OPEN_FAILED')
  assert.equal(stderr.codes.first, diagnosticNumber('ACCOUNT_NATIVE_OPEN_FAILED'))
  controller.abort()
  total('failed', JOINT_PROTECTION_ERROR)
  total('completed')
  assert.deepEqual(records.map(row => [row.operation, row.durationMs, row.outcome, row.code]), [
    ['startup_runtime_verify', 21, 'completed', undefined],
    ['startup_attempt', 21, 'failed', diagnosticNumber('ACCOUNT_NATIVE_OPEN_FAILED')]
  ])
  assert.ok(records.every(row => row.attempt === 7))
})

test('a slow Windows handshake preserves its full diagnostic duration', {
  skip: process.platform !== 'win32' || process.arch !== 'x64'
}, () => {
  const rows: DiagnosticEvent[] = []
  const controller = new AbortController()
  let now = 0
  const attempt = observeStartupAttempt(row => rows.push(row), 1, controller.signal, () => now)
  const finish = attempt.begin('startup_watch_handshake', controller.signal)
  now = 50 * 60_000
  finish('completed')
  assert.equal(rows[0]?.durationMs, now)
})

test('a timed-out or cancelled attempt never emits a completed handshake', () => {
  const rows: DiagnosticEvent[] = []
  const controller = new AbortController()
  const timed = observeStartupAttempt(row => rows.push(row), 1, controller.signal, () => 410)
  const watch = timed.begin('startup_watch_handshake', controller.signal)
  controller.abort(new Error(LITE_RUNTIME_STARTUP_TIMEOUT))
  watch('completed')
  const cancelled = new AbortController()
  const aborted = observeStartupAttempt(row => rows.push(row), 2, cancelled.signal)
  const hello = aborted.begin('startup_engine_hello', cancelled.signal)
  cancelled.abort()
  aborted.remember('ACCOUNT_NATIVE_OPEN_FAILED')
  hello('completed')
  assert.deepEqual(rows.map(row => row.outcome), ['timeout', 'cancelled'])
  assert.equal(rows[1].code, undefined)
})

test('startup timing ingress accepts only bounded native stages from the Engine diagnostic stream', () => {
  const row = { schema: 'alpha.diagnostic.v1', module: 'engine', operation: 'startup_data_host_hello',
    stage: 'startup', outcome: 'completed', durationMs: MAX_STARTUP_TIMING_MS * 2, accountId: 'FICTIONAL_PRIVATE' }
  assert.equal(diagnosticLine('data', JSON.stringify(row)), null)
  assert.equal(diagnosticLine('engine', JSON.stringify({ ...row, stage: 'request' })), null)
  assert.equal(diagnosticLine('engine', JSON.stringify({ ...row, operation: 'startup_watch_handshake' })), null)
  assert.deepEqual(diagnosticLine('engine', JSON.stringify(row)), { module: 'engine', operation: 'startup_data_host_hello',
    stage: 'startup', outcome: 'completed', durationMs: MAX_STARTUP_TIMING_MS })
  for (const operation of DATA_HOST_STARTUP_TIMINGS) {
    const data = { ...row, operation, module: 'data', outcome: 'failed', code: 'NATIVE_HOST_START_FAILED' }
    assert.equal(diagnosticLine('data', JSON.stringify(data)), null)
    assert.equal(diagnosticLine('engine', JSON.stringify({ ...data, module: 'engine' })), null)
    assert.equal(diagnosticLine('engine', JSON.stringify({ ...data, stage: 'request' })), null)
    assert.deepEqual(diagnosticLine('engine', JSON.stringify(data)), {
      module: 'data', operation, stage: 'startup', outcome: 'failed',
      durationMs: MAX_STARTUP_TIMING_MS, code: diagnosticNumber('NATIVE_HOST_START_FAILED')
    })
  }
})

test('detailed host timings keep process-local overlap and reject other sources or fields', () => {
  const dependency = { schema: 'alpha.diagnostic.v1', module: 'data', operation: 'startup_detail_data_dependency',
    processId: 27, stage: 'startup', outcome: 'completed', startupOffsetUs: 48000, durationUs: 42000 }
  const library = { ...dependency, operation: 'startup_detail_data_library', startupOffsetUs: 57000, durationUs: 46000 }
  const accepted = [dependency, library].map(row => diagnosticLine('engine', JSON.stringify(row)))
  assert.deepEqual(accepted.map(row => [row?.processId, Number(row?.startupOffsetUs) - Number(row?.durationUs), row?.startupOffsetUs]),
    [[27, 6000, 48000], [27, 11000, 57000]])
  assert.equal(diagnosticLine('renderer', JSON.stringify(library)), null)
  assert.equal(diagnosticLine('engine', JSON.stringify({ ...library, module: 'runtime' })), null)
  const runtime = { ...library, module: 'runtime', operation: 'startup_detail_runtime_staging_inventory' }
  assert.equal(diagnosticLine('engine', JSON.stringify(runtime)), null)
  assert.equal(diagnosticLine('runtime', JSON.stringify(runtime)), null)
  for (const row of [
    { ...library, operation: 'startup_detail_data_unknown' },
    { ...library, path: 'FICTIONAL_PRIVATE' },
    { ...library, stage: 'request' },
    { ...library, outcome: 'started' },
    { ...library, durationUs: library.startupOffsetUs + 1 },
    { ...library, startupOffsetUs: MAX_STARTUP_TIMING_MS * 1000 + 1 }
  ]) assert.equal(diagnosticLine('engine', JSON.stringify(row)), null)
  const pendingCause = engineStartupStderr(() => undefined)
  pendingCause.push(JSON.stringify({ ...library, outcome: 'failed' }) + '\n')
  pendingCause.finish()
  assert.equal(pendingCause.codes.first, undefined)
})

test('a first-boot failure survives recording, disk read and contextual export', async () => {
  const root = await mkdtemp(join(tmpdir(), 'alpha-startup-diagnostics-'))
  try {
    const log = new AppLog(join(root, 'logs'), join(root, 'settings.json'))
    const now = Date.now()
    await withStartupDiagnostics(log, async () => {
      log.record({ module:'desktop', operation:'lifecycle', outcome:'failed', stage:'startup', code: JOINT_PROTECTION_ERROR })
      const signal = new AbortController().signal
      const attempt = observeStartupAttempt(event => log.record(event), 1, signal)
      attempt.begin('startup_runtime_verify', signal)('failed', new Error('FICTIONAL_PRIVATE_PATH'))
    })
    await log.flush()
    const { records } = await readDiagnosticLogs(log.directory, now + 1000)
    const result = selectDiagnosticContext(records, { occurredAt: now }, now + 1000)
    assert.ok(result.incidents.some(row => row.code === diagnosticNumber(JOINT_PROTECTION_ERROR)))
    assert.ok(result.events.some(row => row.stage === 'startup' && row.outcome === 'failed'))
    assert.ok(result.events.some(row => row.operation === 'startup_runtime_verify' && typeof row.durationMs === 'number'))
    assert.doesNotMatch(await readFile(log.file, 'utf8'), /deviceCode|credential|FICTIONAL_PRIVATE_PATH/i)
    await log.setEnabled(false)
    const disabled = new AppLog(log.directory, join(root, 'settings.json'))
    const before = await readFile(log.file, 'utf8')
    await withStartupDiagnostics(disabled, async () => {
      const signal = new AbortController().signal
      observeStartupAttempt(event => disabled.record(event), 2, signal).begin('startup_runtime_verify', signal)('completed')
    })
    await disabled.flush()
    assert.equal(await readFile(log.file, 'utf8'), before)
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('a split DataHost failure keeps its query phase and complete code through export', async () => {
  const root = await mkdtemp(join(tmpdir(), 'alpha-data-diagnostics-'))
  try {
    const log = new AppLog(join(root, 'logs'), join(root, 'settings.json'))
    const now = Date.now()
    const code = 'ACCOUNT_NATIVE_OPEN_FAILED'
    await withStartupDiagnostics(log, async () => {
      const pipe = log.pipe('engine')
      const send = (row: Record<string, unknown>) => pipe(Buffer.from(`${JSON.stringify({ schema: 'alpha.diagnostic.v1', ...row })}\n`))
      send({ module: 'data', operation: 'hello', stage: 'dispatch', outcome: 'completed' })
      send({ module: 'data', operation: 'open_account', stage: 'dispatch', outcome: 'completed' })
      const query = JSON.stringify({ schema: 'alpha.diagnostic.v1', module: 'data', operation: 'list_messages',
        stage: 'dispatch', outcome: 'failed', code, requestId: 3, eventData: 'FICTIONAL_PRIVATE' })
      const split = query.indexOf(code) + 'ACCOUNT_NATIVE_'.length
      pipe(Buffer.from(query.slice(0, split)))
      pipe(Buffer.from(`${query.slice(split)}\n`))
      // A synchronous parent event can be queued before its asynchronous pipe is drained.
      log.record({ module: 'engine', operation: 'lifecycle', stage: 'shutdown', outcome: 'failed', code: 'ENGINE_EXITED' })
    })
    await log.flush()
    const { records } = await readDiagnosticLogs(log.directory, now + 1000)
    const result = selectDiagnosticContext(records, { occurredAt: now }, now + 1000)
    const dataEvents = result.events.filter(row => row.module === 'data')
    assert.deepEqual(dataEvents.map(row => row.operation), ['hello', 'open_account', 'list_messages'])
    assert.equal(dataEvents[2].code, diagnosticNumber(code))
    assert.equal(dataEvents[2].stage, 'dispatch')
    assert.equal(dataEvents[2].requestId, 3)
    assert.ok(result.events.some(row => row.stage === 'shutdown' && row.code === diagnosticNumber('ENGINE_EXITED')))
    assert.doesNotMatch(await readFile(log.file, 'utf8'), /FICTIONAL_PRIVATE|ACCOUNT_NATIVE_/)
  } finally { await rm(root, { recursive: true, force: true }) }
})
