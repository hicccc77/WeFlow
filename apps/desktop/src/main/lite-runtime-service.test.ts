import assert from 'node:assert/strict'
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { EventEmitter, once } from 'node:events'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import { test, type TestContext } from 'node:test'
import { diagnosticNumber } from '../shared/diagnostic-number.ts'
import { AppLog } from './app-log.ts'
import {
  launchRuntimeWithExecutable, runtimeInitialization, withRuntimeReleaseExecutable,
  type RuntimeInitialization
} from './lite-runtime-service.ts'
import { observeStartupAttempt, withStartupDiagnostics } from './startup-diagnostics.ts'

const rejected = /LITE_RUNTIME_COMPONENT_REJECTED/
const rejectedCode = 'LITE_RUNTIME_COMPONENT_REJECTED'
const prepareCatalog = 'LITE_RUNTIME_PREPARE_CATALOG'
const nativeWatchAck = JSON.stringify({
  schema: 'alpha.diagnostic.v1', module: 'runtime', operation: 'watch',
  outcome: 'ready', stage: 'startup', code: 'LITE_RUNTIME_WATCH_READY'
})
const unavailable = (code: string) => JSON.stringify({ state: 'unavailable', errorCode: code }) + '\n'
const preparationPhase = (code: string, extra = {}) => JSON.stringify({
  schema: 'alpha.diagnostic.v1', module: 'runtime', operation: 'prepare', outcome: 'failed', stage: 'startup', code, ...extra
}) + '\n'

function serviceFixture(t: TestContext) {
  const temp = realpathSync(tmpdir())
  const root = mkdtempSync(join(temp, 'weflow-runtime-service-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const resources = join(root, 'resources')
  const payload = join(resources, 'runtime-payload')
  const executable = join(payload, process.platform === 'win32' ? 'weflow-lite-runtime-release.exe' : 'weflow-lite-runtime-release')
  const profile = join(root, 'profile')
  mkdirSync(payload, { recursive: true })
  mkdirSync(profile, { recursive: true })
  writeFileSync(executable, 'synthetic runtime executable')
  return { root, resources, payload, executable, profile }
}

function runtimeFixture() {
  const process = Object.assign(new EventEmitter(), {
    stdin: new PassThrough(),
    stdout: new PassThrough(),
    stderr: new PassThrough(),
    exitCode: null as number | null,
    signalCode: null,
    killed: false,
    kill() { this.killed = true; close(); return true }
  })
  function exit(code = 0) {
    if (process.exitCode !== null) return
    process.exitCode = code
    process.emit('exit', code, null)
  }
  function close(code = 0) {
    exit(code)
    process.emit('close', code, null)
  }
  return {
    process,
    exit,
    close,
    launch: (_exe: string, args: string[], _opts: unknown) => {
      assert.deepEqual(args, [])
      return process as unknown as ChildProcessWithoutNullStreams
    }
  }
}

const runtimeFailures = (failures: string[]) => ({ failed: (code: string) => { failures.push(code) }, exited() {} })

test('withRuntimeReleaseExecutable validates layout and surfaces missing executable errors', async t => {
  const supported = (process.platform === 'win32' && process.arch === 'x64') ||
    (process.platform === 'darwin' && process.arch === 'arm64') ||
    (process.platform === 'linux' && process.arch === 'x64')
  if (!supported) return
  const candidate = serviceFixture(t)
  const seen = await withRuntimeReleaseExecutable(candidate.resources, undefined, image => image)
  assert.equal(seen, candidate.executable)
  rmSync(candidate.executable)
  await assert.rejects(() => withRuntimeReleaseExecutable(candidate.resources, undefined, () => undefined),
    /LITE_RUNTIME_FILE_MISSING/)
  await assert.rejects(() => withRuntimeReleaseExecutable('relative/resources', undefined, () => undefined), rejected)
})

test('runtimeInitialization parses progress markers strictly', () => {
  assert.deepEqual(runtimeInitialization('initializing'), { phase: 'unpacking' })
  assert.deepEqual(runtimeInitialization('verifying'), { phase: 'verifying' })
  assert.deepEqual(runtimeInitialization('prepare unpacking 3 11'), { phase: 'unpacking', completed: 3, total: 11 })
  assert.deepEqual(runtimeInitialization('prepare verifying 1 1'), { phase: 'verifying', completed: 1, total: 1 })
  assert.equal(runtimeInitialization('prepare unpacking 2 1'), undefined)
  assert.equal(runtimeInitialization('prepare unpacking 0 0'), undefined)
})

test('direct launch passes zero CLI args and accepts progress, timing, and bounded ready ACK on stderr', async t => {
  for (const detailEnabled of [false, true]) {
    await t.test(detailEnabled ? 'detail-enabled' : 'detail-disabled', async sub => {
      const candidate = serviceFixture(sub)
      const controller = new AbortController()
      sub.after(() => controller.abort())
      const rows: Array<{ operation: string; [key: string]: unknown }> = []
      const progressEvents: RuntimeInitialization[] = []
      const startup = observeStartupAttempt(event => rows.push(event), 3, controller.signal, undefined, detailEnabled)
      const detail = {
        schema: 'alpha.diagnostic.v1', module: 'runtime', operation: 'startup_detail_runtime_probes',
        stage: 'startup', outcome: 'completed', processId: 187, startupOffsetUs: 12000, durationUs: 9000
      }
      const child = runtimeFixture()
      const failures: string[] = []
      const published: string[] = []
      sub.mock.method(process.stderr, 'write', (value: unknown) => { published.push(String(value)); return true })

      const runtime = launchRuntimeWithExecutable(candidate.executable, {
        cwd: candidate.root,
        env: { ALPHA_LITE_STARTUP_DETAIL: detailEnabled ? '0' : '1' },
        signal: controller.signal,
        progress: status => progressEvents.push(status),
        startup
      }, runtimeFailures(failures), (exe, args, options) => {
        assert.equal(exe, candidate.executable)
        assert.deepEqual(args, [])
        assert.equal(options.env?.ALPHA_LITE_STARTUP_DETAIL, detailEnabled ? '1' : undefined)
        return child.launch(exe, args, options)
      })

      child.process.stderr.write('initializing\nprepare unpacking 1 2\nprepare verifying 1 1\nverifying\n')
      child.process.stderr.write(JSON.stringify(detail) + '\n')
      child.process.stderr.write(nativeWatchAck + '\n')
      await runtime.ready
      runtime.assertReady()
      assert.deepEqual(progressEvents, [
        { phase: 'unpacking' },
        { phase: 'unpacking', completed: 1, total: 2 },
        { phase: 'verifying', completed: 1, total: 1 },
        { phase: 'verifying' }
      ])
      const details = rows.filter(row => row.operation === detail.operation)
      const { schema: _schema, ...projected } = detail
      assert.deepEqual(details, detailEnabled ? [{ ...projected, attempt: 3 }] : [])
      assert.deepEqual(published, [])
      runtime.reportReady()
      runtime.reportReady()
      assert.deepEqual(published, [nativeWatchAck + '\n'])
      assert.deepEqual(failures, [])
    })
  }
})

async function recordedDirectFailure(t: TestContext, stderr: string, exitCode = 1, expected = rejected) {
  const candidate = serviceFixture(t)
  const controller = new AbortController()
  const log = new AppLog(join(candidate.profile, 'logs'), join(candidate.profile, 'settings.json'))
  await withStartupDiagnostics(log, async () => {
    const startup = observeStartupAttempt(event => log.record(event), 1, controller.signal)
    const total = startup.begin('startup_attempt', controller.signal)
    let recordedDiag: string | undefined
    let childClose: Promise<unknown> | undefined
    const runtime = launchRuntimeWithExecutable(candidate.executable, {
      cwd: candidate.root,
      env: {},
      signal: controller.signal,
      startup
    }, {
      exited() {},
      failed(code, diagnosticCode) {
        recordedDiag = diagnosticCode ?? code
        startup.remember(recordedDiag)
      }
    }, (exe, args, opts) => {
      assert.equal(exe, candidate.executable)
      assert.deepEqual(args, [])
      const spawned = spawn(process.execPath, ['-e', `process.stderr.write(${JSON.stringify(stderr)}); process.exitCode = ${exitCode};`], opts)
      childClose = once(spawned, 'close').catch(() => undefined)
      return spawned
    })
    await assert.rejects(runtime.ready, expected)
    await runtime.settleExit()
    await childClose
    controller.abort()
    total('failed', recordedDiag ?? 'RUNTIME_SESSION_REJECTED')
  })
  await log.flush()
  const stored = readFileSync(log.file, 'utf8')
  assert.doesNotMatch(stored, /FICTIONAL_PRIVATE|LITE_RUNTIME_|alpha\.diagnostic\.v1.*binDirectory/)
  return stored.trimEnd().split('\n').map(line => JSON.parse(line))
    .filter(row => row.operation === 'startup_attempt')
    .map(row => [row.operation, row.outcome, row.code])
}

test('closed stderr phase diagnostic refines LITE_RUNTIME_COMPONENT_REJECTED without leaking private symbols', async t => {
  assert.deepEqual(await recordedDirectFailure(t, unavailable(rejectedCode)), [
    ['startup_attempt', 'failed', diagnosticNumber(rejectedCode)]
  ])
  assert.deepEqual(await recordedDirectFailure(t, preparationPhase(prepareCatalog) + unavailable(rejectedCode)), [
    ['startup_attempt', 'failed', diagnosticNumber(prepareCatalog)]
  ])
  const missing = 'LITE_RUNTIME_FILE_MISSING'
  assert.deepEqual(await recordedDirectFailure(t, preparationPhase(prepareCatalog) + unavailable(missing), 1, /LITE_RUNTIME_FILE_MISSING/), [
    ['startup_attempt', 'failed', diagnosticNumber(missing)]
  ])
})

test('oversized, duplicate and out-of-contract prepare diagnostics do not refine failure', async t => {
  for (const stderr of [
    'x'.repeat(300) + preparationPhase(prepareCatalog) + unavailable(rejectedCode),
    preparationPhase(prepareCatalog).repeat(2) + unavailable(rejectedCode),
    preparationPhase(prepareCatalog, { privatePath: 'FICTIONAL_PRIVATE' }) + unavailable(rejectedCode),
    preparationPhase('LITE_RUNTIME_PREPARE_FICTIONAL_PRIVATE') + unavailable(rejectedCode)
  ]) {
    assert.deepEqual(await recordedDirectFailure(t, stderr), [
      ['startup_attempt', 'failed', diagnosticNumber(rejectedCode)]
    ])
  }
})

test('direct launch rejects cancelled signal before spawning', () => {
  const scoped = new AbortController()
  const create = () => assert.fail('runtime must not be created')
  const fail = () => assert.fail('no runtime exists to report failure')
  scoped.abort(new Error('CANCELLED_PREVIOUS_GENERATION'))
  assert.throws(() => launchRuntimeWithExecutable('synthetic', { cwd: '.', env: {}, signal: scoped.signal }, { failed: fail, exited: fail }, create),
    /CANCELLED_PREVIOUS_GENERATION/)
})

test('watch ACK requires a complete bounded frame on stderr and denial on stderr revokes immediately', async t => {
  const child = runtimeFixture()
  const scoped = new AbortController()
  t.after(() => scoped.abort())
  t.after(() => child.close())
  const failures: string[] = []
  const runtime = launchRuntimeWithExecutable('synthetic', { cwd: '.', env: {}, signal: scoped.signal },
    runtimeFailures(failures), child.launch)
  child.process.stderr.write('x'.repeat(257))
  child.process.stderr.write(nativeWatchAck + '\n')
  child.process.stderr.write(nativeWatchAck.slice(0, 16))
  assert.throws(runtime.assertReady, /ENGINE_STOPPED/)
  child.process.stderr.write(nativeWatchAck.slice(16))
  await new Promise<void>(done => setImmediate(done))
  assert.throws(runtime.assertReady, /ENGINE_STOPPED/)
  child.process.stderr.write('\n')
  await runtime.ready
  runtime.assertReady()
  const code = '9' + '1'.repeat(39)
  child.process.stderr.write(unavailable(code))
  assert.deepEqual(failures, [code])
  assert.throws(runtime.assertReady, new RegExp(code))
})

test('shutdown diagnostic revokes immediately and forwards stderr line', async t => {
  const child = runtimeFixture()
  const scoped = new AbortController()
  t.after(() => scoped.abort())
  t.after(() => child.close())
  const failures: string[] = []
  const published: string[] = []
  t.mock.method(process.stderr, 'write', (value: unknown) => { published.push(String(value)); return true })
  const runtime = launchRuntimeWithExecutable('synthetic', { cwd: '.', env: {}, signal: scoped.signal },
    runtimeFailures(failures), child.launch)
  const shutdown = JSON.stringify({
    schema: 'alpha.diagnostic.v1', module: 'runtime', operation: 'watch',
    outcome: 'closed', stage: 'shutdown', code: 'LITE_RUNTIME_WATCH_STOPPED'
  })
  child.process.stderr.write(shutdown + '\n')
  await assert.rejects(runtime.ready, rejected)
  assert.deepEqual(failures, [rejectedCode])
  assert.deepEqual(published, [shutdown + '\n'])
})

test('exit during ACK and late stderr denial preserve ordering and drain cleanly', async t => {
  const child = runtimeFixture()
  const scoped = new AbortController()
  const failures: string[] = []
  const runtime = launchRuntimeWithExecutable('synthetic', { cwd: '.', env: {}, signal: scoped.signal },
    runtimeFailures(failures), child.launch)
  child.process.stderr.write(nativeWatchAck + '\n')
  child.close()
  await assert.rejects(runtime.ready, /ENGINE_STOPPED/)
  assert.deepEqual(failures, ['ENGINE_STOPPED'])

  const second = runtimeFixture()
  const observed: string[] = []
  const secondScope = new AbortController()
  t.after(() => secondScope.abort())
  t.after(() => second.close())
  const runtime2 = launchRuntimeWithExecutable('synthetic', { cwd: '.', env: {}, signal: secondScope.signal },
    { ...runtimeFailures(observed), exited: () => { observed.push('closed to new work') } }, second.launch)
  second.process.stderr.write(nativeWatchAck + '\n')
  second.exit()
  assert.deepEqual(observed, ['closed to new work'])
  const code = '9' + '2'.repeat(39)
  second.process.stderr.write(unavailable(code))
  second.close()
  await runtime2.settleExit()
  await assert.rejects(runtime2.ready, new RegExp(code))
  assert.deepEqual(observed, ['closed to new work', code])
})

test('live child pipe splits ACK cleanly on stderr with zero arguments', { timeout: 5000 }, async t => {
  const scoped = new AbortController()
  const failures: string[] = []
  const runtime = launchRuntimeWithExecutable('synthetic', { cwd: '.', env: {}, signal: scoped.signal },
    runtimeFailures(failures), (_exe, args, opts) => {
      assert.deepEqual(args, [])
      const child = spawn(process.execPath, ['-e', `
        process.stderr.write(${JSON.stringify(nativeWatchAck.slice(0, 35))});
        setTimeout(() => process.stderr.write(${JSON.stringify(nativeWatchAck.slice(35) + '\n')}), 20);
        setTimeout(() => process.exit(0), 2_000);
      `], opts)
      const closed = once(child, 'close').catch(() => undefined)
      t.after(async () => { scoped.abort(); await closed })
      return child
    })
  await runtime.ready
  runtime.assertReady()
  assert.deepEqual(failures, [])
})

test('non-zero and crash pre-ready exits preserve classified engineExitCode instead of ENGINE_STOPPED', async t => {
  for (const [exitCode, expectedCode] of [
    [0xC0000135, 'ENGINE_RUNTIME_LIBRARY_MISSING'],
    [0xC000007B, 'ENGINE_BINARY_INVALID'],
    [0xE0040007, 'ENGINE_CRASHED'],
    [1, 'ENGINE_EXITED']
  ] as const) {
    const child = runtimeFixture()
    const scoped = new AbortController()
    t.after(() => scoped.abort())
    const failures: string[] = []
    const runtime = launchRuntimeWithExecutable('synthetic', { cwd: '.', env: {}, signal: scoped.signal },
      runtimeFailures(failures), child.launch)
    child.close(exitCode)
    await assert.rejects(runtime.ready, new RegExp(expectedCode))
    assert.deepEqual(failures, [expectedCode])
  }
})
