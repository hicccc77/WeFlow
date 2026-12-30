import assert from 'node:assert/strict'
import type { ChildProcessWithoutNullStreams } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { tmpdir } from 'node:os'
import { extname, join } from 'node:path'
import { PassThrough } from 'node:stream'
import { setImmediate as turn } from 'node:timers/promises'
import { test } from 'node:test'
import { transformSync } from 'esbuild'
import { encodeLengthDelimitedFrame } from './length-delimited-framing.ts'
import { launchRuntimeWithExecutable, type LaunchRuntimeOptions } from './lite-runtime-service.ts'
import { LITE_RUNTIME_STARTUP_TIMEOUT, LITE_STARTUP_BUDGET_MS, liteStartupBudgetMs } from './runtime-startup.ts'
import { diagnosticNumber } from '../shared/diagnostic-number.ts'

const owner = new URL('./engine-client.ts', import.meta.url).href
const repository = new URL('../../../../', import.meta.url)
const protocol = new URL('generated/ts/', repository)
const slot = Symbol.for('weflow.test.engine-launch-order')
const ack = JSON.stringify({ schema: 'alpha.diagnostic.v1', module: 'runtime', operation: 'watch',
  outcome: 'ready', stage: 'startup', code: 'LITE_RUNTIME_WATCH_READY' }) + '\n'
const deny = '{"state":"unavailable","errorCode":"LITE_RUNTIME_COMPONENT_REJECTED"}\n'

class OwnedProcess extends EventEmitter {
  readonly stdin = new PassThrough()
  readonly stdout = new PassThrough()
  readonly stderr = new PassThrough()
  readonly pid = 17
  exitCode: number | null = null
  signalCode = null
  killed = false

  constructor() {
    super()
    this.stdin.once('finish', () => this.exit())
  }

  exit(code = 0) {
    if (this.exitCode !== null) return
    this.exitCode = code
    this.emit('exit', code, null)
    this.stdout.end()
    this.stderr.end()
    this.emit('close', code, null)
  }

  kill() { this.killed = true; queueMicrotask(() => this.exit()); return true }
}

test('the Engine launches zero-arg runtime supervisor, waits for ACK before Hello, and revokes immediately on denial', async t => {
  const root = mkdtempSync(join(tmpdir(), 'weflow-engine-launch-order-'))
  const state = globalThis as Record<PropertyKey, unknown>
  const stub = (exports: string) => `data:text/javascript,${encodeURIComponent(`const f=globalThis[Symbol.for('weflow.test.engine-launch-order')];${exports}`)}`
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      if (context.parentURL === owner) {
        if (specifier === 'electron') return { url: stub('export const app=f.app'), shortCircuit: true }
        if (specifier === 'node:child_process') return { url: stub('export const spawn=f.spawn'), shortCircuit: true }
        if (specifier === './lite-runtime-service') return { url: stub('export const launchLiteRuntime=f.launchRuntime'), shortCircuit: true }
        if (specifier === './runtime-config') return { url: stub('export const runtimeEnvironment=f.environment,prepareRuntimeEnvironment=f.prepareEnvironment'), shortCircuit: true }
      }
      if (specifier.startsWith('@weflow-lite/protocol/')) {
        return next(new URL(specifier.slice('@weflow-lite/protocol/'.length) + '.ts', protocol).href, context)
      }
      if (specifier === '@bufbuild/protobuf' || specifier.startsWith('@bufbuild/protobuf/')) {
        return next(specifier, { ...context, parentURL: import.meta.url })
      }
      if (context.parentURL?.startsWith(repository.href) && specifier.startsWith('.') && !extname(specifier)) {
        const url = new URL(specifier + '.ts', context.parentURL)
        if (existsSync(url)) return next(url.href, context)
      }
      return next(specifier, context)
    },
    load(url, context, next) {
      if (url.startsWith(repository.href) && url.endsWith('.ts')) {
        const source = transformSync(readFileSync(new URL(url), 'utf8'), { loader: 'ts', format: 'esm', target: 'es2023' }).code
        return { format: 'module', source, shortCircuit: true }
      }
      return next(url, context)
    }
  })
  let trace: string[] = []
  let activeProcess: OwnedProcess | undefined
  let helloFrames = 0
  const run = () => {
    trace = []
    activeProcess = undefined
    helloFrames = 0
  }
  state[slot] = {
    app: { isPackaged: false, getAppPath: () => root, getPath: () => root, getVersion: () => '0.0.0-test' },
    environment: (_root: string, _native: string, _profile: string, input: NodeJS.ProcessEnv) => input,
    prepareEnvironment: async () => undefined,
    launchRuntime: async (_resources: string, options: LaunchRuntimeOptions,
      events: Parameters<typeof launchRuntimeWithExecutable>[2]) => {
      trace.push('runtime-start')
      const finish = options.startup?.begin('startup_watch_handshake', options.signal)
      const runtime = launchRuntimeWithExecutable('synthetic', options, {
        exited: events.exited,
        failed(code, diagnosticCode) {
          finish?.('failed', diagnosticCode ?? code)
          events.failed(code, diagnosticCode)
        }
      }, (_exe, args) => {
        assert.deepEqual(args, [])
        const child = activeProcess = new OwnedProcess()
        child.stdin.on('data', () => { helloFrames += 1; trace.push('hello-sent') })
        return child as unknown as ChildProcessWithoutNullStreams
      })
      void runtime.ready.then(() => finish?.('completed'), error => finish?.('failed', error))
      return { ...runtime, reportReady() { runtime.assertReady(); trace.push('public-ready') } }
    },
    spawn: () => {
      trace.push('pinned-launcher')
      const child = activeProcess = new OwnedProcess()
      child.stdin.on('data', () => { helloFrames += 1; trace.push('hello-sent') })
      return child
    }
  }
  try {
    const exeExt = process.platform === 'win32' ? '.exe' : ''
    for (const leaf of [`alpha-engine${exeExt}`, `alpha-data-host${exeExt}`, `alpha-security-host${exeExt}`]) {
      writeFileSync(join(root, leaf), 'synthetic')
    }
    const { EngineClient } = await import('./engine-client.ts')
    const { EngineServerFrame } = await import('@weflow-lite/protocol/alpha/transport/v1/desktop_engine')
    const receiveHello = () => {
      assert.ok(activeProcess)
      const response = EngineServerFrame.fromPartial({ requestId: 1n, hello: { supportsExportTimeRange: true } })
      activeProcess.stdout.write(encodeLengthDelimitedFrame(EngineServerFrame.encode(response).finish()))
    }

    await t.test('valid ACK admits Hello; only same-generation Hello publishes ready; stderr denial stops it', async sub => {
      run()
      const client = new EngineClient()
      sub.after(() => client.stop())
      const start = client.start()
      await turn()
      assert.deepEqual(trace, ['runtime-start'])
      assert.equal(helloFrames, 0)
      assert.ok(activeProcess)
      activeProcess.stderr.write(ack)
      await turn()
      await turn()
      assert.deepEqual(trace, ['runtime-start', 'hello-sent'])
      assert.equal(client.getStatus().state, 'unavailable')
      receiveHello()
      assert.equal((await start).state, 'ready')
      assert.deepEqual(trace, ['runtime-start', 'hello-sent', 'public-ready'])
      activeProcess.stderr.write(deny)
      await turn()
      assert.equal(client.getStatus().state, 'unavailable')
      assert.equal(client.diagnosticSnapshot().connected, false)
      await client.stop()
    })

    await t.test('only Windows x64 has the longer startup deadline', () => {
      assert.equal(liteStartupBudgetMs('win32', 'x64'), 3_600_000)
      assert.equal(liteStartupBudgetMs('linux', 'x64'), 240_000)
      assert.equal(liteStartupBudgetMs('darwin', 'arm64'), 240_000)
      assert.equal(liteStartupBudgetMs('win32', 'arm64'), 240_000)
    })

    await t.test('a late ACK still requires a valid Hello before ready', async sub => {
      run()
      sub.mock.timers.enable({ apis: ['setTimeout'] })
      const client = new EngineClient()
      sub.after(() => client.stop())
      const start = client.start()
      await turn()
      assert.ok(activeProcess)
      sub.mock.timers.tick(Math.min(50 * 60_000, LITE_STARTUP_BUDGET_MS - 1000))
      await turn()
      assert.equal(client.diagnosticSnapshot().state, 'starting')
      assert.equal(helloFrames, 0)
      activeProcess.stderr.write(ack)
      await turn()
      await turn()
      assert.equal(helloFrames, 1)
      assert.equal(trace.includes('public-ready'), false)
      receiveHello()
      assert.equal((await start).state, 'ready')
      sub.mock.timers.tick(LITE_STARTUP_BUDGET_MS)
      assert.equal(client.getStatus().state, 'ready')
    })

    await t.test('an ended Engine reports an unexplained process exit', async sub => {
      run()
      const client = new EngineClient()
      sub.after(() => client.stop())
      const start = client.start()
      await turn()
      assert.ok(activeProcess)
      activeProcess.stderr.write(ack)
      await turn()
      await turn()
      receiveHello()
      assert.equal((await start).state, 'ready')
      activeProcess.exit(1)
      assert.equal(client.getStatus().errorCode, 'ENGINE_EXITED')
    })

    for (const failure of ['denied', 'phase refined denial', 'nonzero exit', 'exit with ACK', 'denial with ACK', 'cancelled', 'timeout'] as const) {
      await t.test(`${failure} before Hello leaves no ready event`, async sub => {
        run()
        if (failure === 'timeout') sub.mock.timers.enable({ apis: ['setTimeout'] })
        const client = new EngineClient()
        const summaries: { code?: string; operation: string; outcome: string }[] = []
        client.diagnosticEvent = event => { summaries.push(event) }
        sub.after(() => client.stop())
        const start = client.start()
        await turn()
        if (failure === 'denied') activeProcess?.stderr.write(deny)
        if (failure === 'phase refined denial') {
          activeProcess?.stderr.write('{"schema":"alpha.diagnostic.v1","module":"runtime","operation":"prepare","outcome":"failed","stage":"startup","code":"LITE_RUNTIME_PREPARE_CLOCK"}\n')
          activeProcess?.stderr.write(deny)
        }
        if (failure === 'nonzero exit') activeProcess?.exit(1)
        if (failure === 'exit with ACK') { activeProcess?.stderr.write(ack); activeProcess?.exit(1) }
        if (failure === 'denial with ACK') { activeProcess?.stderr.write(ack); activeProcess?.stderr.write(deny) }
        if (failure === 'cancelled') await client.stop()
        if (failure === 'timeout') {
          sub.mock.timers.tick(LITE_STARTUP_BUDGET_MS - 1)
          await turn()
          assert.equal(client.diagnosticSnapshot().state, 'starting')
          sub.mock.timers.tick(1)
        }
        const result = await start
        assert.equal(result.state, 'unavailable')
        if (failure === 'timeout') assert.equal(result.errorCode, LITE_RUNTIME_STARTUP_TIMEOUT)
        if (failure === 'phase refined denial') {
          assert.equal(summaries.find(event => event.operation === 'startup_attempt')?.code, diagnosticNumber('LITE_RUNTIME_PREPARE_CLOCK'))
        }
        assert.equal(helloFrames, 0)
        assert.equal(trace.includes('public-ready'), false)
        await client.stop()
        await turn()
        activeProcess?.exit()
      })
    }

    await t.test('revocation between ACK and Hello cannot publish ready', async sub => {
      run()
      const client = new EngineClient()
      sub.after(() => client.stop())
      const start = client.start()
      await turn()
      activeProcess?.stderr.write(ack)
      await turn()
      await turn()
      assert.equal(helloFrames, 1)
      activeProcess?.stderr.write(deny)
      assert.equal((await start).state, 'unavailable')
      assert.equal(trace.includes('public-ready'), false)
      await client.stop()
      activeProcess?.exit()
    })

    for (const failure of ['ENGINE_TRANSPORT_EOF', 'NATIVE_TRANSPORT_INTERRUPTED'] as const) {
      await t.test(`an in-flight read retains ${failure} and the Engine becomes unavailable`, async sub => {
        run()
        const client = new EngineClient({ workspaceRoot: root, binRoot: root, environment: {} })
        let trips = 0
        let stopped: Promise<void> | undefined
        client.protectionFailure = () => {
          trips++
          stopped = client.stop('protection')
        }
        sub.after(() => client.stop())
        const start = client.start()
        await turn()
        receiveHello()
        assert.equal((await start).state, 'ready')
        const pending = client.listAccounts()
        const rejected = assert.rejects(pending, new RegExp(failure))
        await turn()
        assert.ok(activeProcess)
        if (failure === 'ENGINE_TRANSPORT_EOF') {
          activeProcess.stdout.end()
          await rejected
          activeProcess.exit(1)
        } else {
          const denied = EngineServerFrame.fromPartial({ requestId: 2n, error: { code: failure } })
          const late = EngineServerFrame.fromPartial({ requestId: 2n, listAccounts: { accounts: [] } })
          activeProcess.stdout.write(Buffer.concat([
            encodeLengthDelimitedFrame(EngineServerFrame.encode(denied).finish()),
            encodeLengthDelimitedFrame(EngineServerFrame.encode(late).finish())
          ]))
        }
        await rejected
        await stopped
        assert.equal(trips, failure === 'NATIVE_TRANSPORT_INTERRUPTED' ? 1 : 0)
        assert.equal(client.getStatus().state, 'unavailable')
        assert.equal(client.diagnosticSnapshot().connected, false)
      })
    }

    await t.test('the pinned development runner keeps its path without a package supervisor', async sub => {
      run()
      const client = new EngineClient({ workspaceRoot: root, binRoot: root, environment: {} })
      sub.after(() => client.stop())
      const start = client.start()
      await turn()
      assert.deepEqual(trace, ['pinned-launcher', 'hello-sent'])
      assert.equal(client.getStatus().state, 'unavailable')
      receiveHello()
      assert.equal((await start).state, 'ready')
      assert.deepEqual(trace, ['pinned-launcher', 'hello-sent'])
    })
  } finally {
    hooks.deregister()
    delete state[slot]
    rmSync(root, { recursive: true, force: true })
  }
})
