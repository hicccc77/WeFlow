import { spawn, type ChildProcessWithoutNullStreams, type SpawnOptionsWithStdioTuple, type StdioPipe } from 'node:child_process'
import { lstatSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import type { Readable } from 'node:stream'
import { isLiteRuntimeFileFailure, isNativeReference } from '../../../../contracts/security/lite-startup.ts'
import { runtimePreparationDiagnosticCode, runtimePreparationPhaseCode } from '../shared/diagnostic-code.ts'
import { engineExitCode, retryRuntimeFileAccess, runtimeFileFailureCode } from './runtime-startup.ts'
import { nativeStartupDetail, STARTUP_DETAIL_ENV, type StartupObservation } from './startup-diagnostics.ts'

export type RuntimeInitialization =
  | { phase: 'unpacking' | 'verifying'; completed?: undefined; total?: undefined }
  | { phase: 'unpacking' | 'verifying'; completed: number; total: number }

export type LaunchRuntimeOptions = {
  cwd: string
  env: NodeJS.ProcessEnv
  signal: AbortSignal
  progress?: (status: RuntimeInitialization) => void
  startup?: StartupObservation
}

export type DirectLiteRuntime = {
  child: ChildProcessWithoutNullStreams
  ready: Promise<void>
  settleExit(): Promise<void>
  assertReady(): void
  reportReady(): void
}

type RuntimeEvents = {
  failed(code: string, diagnosticCode?: string): void
  exited(): void
}

type SpawnDirectRuntime = (
  executable: string,
  args: string[],
  options: SpawnOptionsWithStdioTuple<StdioPipe, StdioPipe, StdioPipe>
) => ChildProcessWithoutNullStreams

const watchDiagnostic = (event: { outcome: string; stage: string; code: string }) =>
  JSON.stringify({ schema: 'alpha.diagnostic.v1', module: 'runtime', operation: 'watch', ...event })
const watchReady = watchDiagnostic({ outcome: 'ready', stage: 'startup', code: 'LITE_RUNTIME_WATCH_READY' })
const runtimeExecutableName = process.platform === 'win32' ? 'weflow-lite-runtime-release.exe' : 'weflow-lite-runtime-release'
const rejectedCode = 'LITE_RUNTIME_COMPONENT_REJECTED'

function isSupportedLiteHost(): boolean {
  return (process.platform === 'win32' && process.arch === 'x64') ||
    (process.platform === 'darwin' && process.arch === 'arm64') ||
    (process.platform === 'linux' && process.arch === 'x64')
}

function runtimeFailure(error?: unknown): Error {
  const code = error instanceof Error ? error.message : undefined
  return Error(runtimeFileFailureCode(error) ?? (isLiteRuntimeFileFailure(code) || isNativeReference(code) ? code : rejectedCode))
}

function isWatchShutdownFrame(line: string): boolean {
  if (!line.startsWith('{')) return false
  try {
    const frame = serviceResponse(line)
    return frame.schema === 'alpha.diagnostic.v1' && frame.module === 'runtime' &&
      frame.operation === 'watch' && frame.stage === 'shutdown'
  } catch {
    return false
  }
}

export async function withRuntimeReleaseExecutable<T>(
  resources: string,
  signal: AbortSignal | undefined,
  launch: (executable: string) => T
): Promise<Awaited<T>> {
  let executable: string
  try {
    if (!isSupportedLiteHost() || !isAbsolute(resources)) {
      throw Error(rejectedCode)
    }
    executable = join(resources, 'runtime-payload', runtimeExecutableName)
    await retryRuntimeFileAccess(async () => {
      const info = lstatSync(executable)
      if (!info.isFile() || info.isSymbolicLink() || info.size < 1) throw Error(rejectedCode)
    }, signal)
  } catch (error) {
    signal?.throwIfAborted()
    throw runtimeFailure(error)
  }
  return await launch(executable)
}

export function runtimeInitialization(line: string): RuntimeInitialization | undefined {
  if (line === 'initializing') return { phase: 'unpacking' }
  if (line === 'verifying') return { phase: 'verifying' }
  const match = /^prepare (unpacking|verifying) (\d{1,2}) (\d{1,2})$/.exec(line)
  if (!match) return undefined
  const completed = Number(match[2])
  const total = Number(match[3])
  if (total === 0 || completed > total) return undefined
  return { phase: match[1] === 'unpacking' ? 'unpacking' : 'verifying', completed, total }
}

function serviceResponse(line: string): Record<string, unknown> {
  const result = JSON.parse(line)
  if (!result || typeof result !== 'object' || Array.isArray(result) || JSON.stringify(result) !== line) {
    throw runtimeFailure()
  }
  return result
}

function preparationPhaseFrame(line: string): string | undefined {
  if (!line.startsWith('{')) return undefined
  try {
    const frame = serviceResponse(line)
    if (Object.keys(frame).sort().join() !== 'code,module,operation,outcome,schema,stage' ||
        frame.schema !== 'alpha.diagnostic.v1' || frame.module !== 'runtime' || frame.operation !== 'prepare' ||
        frame.outcome !== 'failed' || frame.stage !== 'startup') return undefined
    return runtimePreparationPhaseCode(frame.code)
  } catch {
    return undefined
  }
}

function boundedRuntimeLines(stream: Readable, onLine: (line: string) => void, limit = 256, onOverflow?: () => void): void {
  let pending: string | undefined = ''
  stream.setEncoding('utf8').on('data', (chunk: string) => {
    const lines = chunk.split('\n')
    for (const part of lines.slice(0, -1)) {
      if (pending !== undefined && pending.length + part.length <= limit) {
        onLine((pending + part).replace(/\r$/, ''))
      } else onOverflow?.()
      pending = ''
    }
    const tail = lines.at(-1)!
    pending = pending !== undefined && pending.length + tail.length <= limit ? pending + tail : undefined
  })
}

function buildDirectEnvironment(env: NodeJS.ProcessEnv, startup?: StartupObservation): NodeJS.ProcessEnv {
  const cleaned = { ...env }
  for (const name of Object.keys(cleaned)) {
    if (name.toUpperCase() === STARTUP_DETAIL_ENV) delete cleaned[name]
  }
  if (startup?.detailEnabled) cleaned[STARTUP_DETAIL_ENV] = '1'
  return cleaned
}

export function launchRuntimeWithExecutable(
  executable: string,
  options: LaunchRuntimeOptions,
  events: RuntimeEvents,
  launch: SpawnDirectRuntime = spawn
): DirectLiteRuntime {
  const { signal, progress, startup } = options
  signal.throwIfAborted()
  const child = launch(executable, [], {
    cwd: options.cwd,
    env: buildDirectEnvironment(options.env, startup),
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'pipe']
  })
  let resolveReady!: () => void
  let rejectReady!: (error: unknown) => void
  const ready = new Promise<void>((resolve, reject) => { resolveReady = resolve; rejectReady = reject })
  let resolveStopped!: () => void
  const stopped = new Promise<void>(resolve => { resolveStopped = resolve })
  void ready.catch(() => undefined)
  let acknowledged = false
  let active = false
  let reported = false
  let exited = false
  let nativePhase: string | null | undefined
  let failure: Error | undefined
  let settleReady: NodeJS.Immediate | undefined
  let finishChild: NodeJS.Timeout | undefined
  let drainExit: NodeJS.Timeout | undefined
  const running = () => !exited && child.exitCode === null && child.signalCode === null && !child.killed
  const kill = () => { if (running()) child.kill() }
  const fail = (error: Error, drainChild = false, diagnosticCode?: string) => {
    if (failure || signal.aborted) return
    failure = error
    clearImmediate(settleReady)
    clearTimeout(drainExit)
    rejectReady(error)
    resolveStopped()
    if (drainChild && running()) finishChild = setTimeout(kill, 1500)
    events.failed(error.message, diagnosticCode)
  }
  const cancel = () => {
    clearImmediate(settleReady)
    clearTimeout(drainExit)
    rejectReady(signal.reason)
    resolveStopped()
    if (!failure) kill()
  }
  signal.addEventListener('abort', cancel, { once: true })
  child.on('error', error => fail(new Error(runtimeFileFailureCode(error) ?? 'ENGINE_SPAWN_FAILED'), true))
  const exitFailureCode = (code: number | null, sig: NodeJS.Signals | null): string =>
    !sig && (code === null || code === 0) ? 'ENGINE_STOPPED' : engineExitCode(code, sig)
  child.once('exit', (code, sig) => {
    exited = true
    clearImmediate(settleReady)
    if (failure || signal.aborted) return
    events.exited()
    const errorCode = exitFailureCode(code, sig)
    drainExit = setTimeout(() => fail(new Error(errorCode), false, nativePhase ?? undefined), 250)
  })
  child.once('close', (code, sig) => {
    clearTimeout(finishChild)
    signal.removeEventListener('abort', cancel)
    fail(new Error(exitFailureCode(code, sig)), false, nativePhase ?? undefined)
  })
  boundedRuntimeLines(child.stderr, line => {
    const status = runtimeInitialization(line.trim())
    if (status) {
      progress?.(status)
      return
    }
    const phaseCode = preparationPhaseFrame(line)
    if (phaseCode) {
      nativePhase = nativePhase === undefined ? phaseCode : null
      return
    }
    if (startup?.detailEnabled && line.startsWith('{')) {
      try {
        const detail = nativeStartupDetail(serviceResponse(line), 'runtime')
        if (detail) startup.recordPreparationDetail(detail)
      } catch { /* Ignore non-protocol diagnostic lines. */ }
    }
    if (line === watchReady && !acknowledged && !failure && !signal.aborted && running()) {
      acknowledged = true
      settleReady = setImmediate(() => {
        if (!failure && !signal.aborted && running()) {
          active = true
          resolveReady()
        }
      })
      return
    }
    if (isWatchShutdownFrame(line)) {
      process.stderr.write(line + '\n')
      fail(runtimeFailure(), false, nativePhase ?? undefined)
      return
    }
    if (line.startsWith('{')) {
      try {
        const frame = serviceResponse(line)
        if (frame.state === 'unavailable' && typeof frame.errorCode === 'string' &&
            Object.keys(frame).sort().join() === 'errorCode,state') {
          const parsedCode = runtimePreparationDiagnosticCode(frame.errorCode)
          const resolvedError = runtimeFailure(Error(parsedCode ?? frame.errorCode))
          const diag = resolvedError.message === rejectedCode ? nativePhase ?? resolvedError.message : resolvedError.message
          fail(resolvedError, true, diag)
        }
      } catch { /* Only fixed protocol frames are actionable. */ }
    }
  })
  if (signal.aborted) cancel()
  const assertReady = () => {
    signal.throwIfAborted()
    if (failure || !active || !running()) throw failure ?? new Error('ENGINE_STOPPED')
  }
  return {
    child,
    ready,
    settleExit: () => exited ? stopped : Promise.resolve(),
    assertReady,
    reportReady() {
      assertReady()
      if (reported) return
      reported = true
      process.stderr.write(watchReady + '\n')
    }
  }
}

export function launchLiteRuntime(
  resources: string,
  options: LaunchRuntimeOptions,
  events: RuntimeEvents
): Promise<DirectLiteRuntime> {
  const verifyFinish = options.startup?.begin('startup_runtime_verify', options.signal)
  let handoffFinish: ReturnType<StartupObservation['begin']> | undefined
  return withRuntimeReleaseExecutable(resources, options.signal, executable => {
    verifyFinish?.('completed')
    handoffFinish = options.startup?.begin('startup_watch_handshake', options.signal)
    const wrappedEvents: RuntimeEvents = {
      exited: events.exited,
      failed(code, diagnosticCode) {
        handoffFinish?.('failed', diagnosticCode ?? code)
        events.failed(code, diagnosticCode)
      }
    }
    const runtime = launchRuntimeWithExecutable(executable, options, wrappedEvents)
    if (handoffFinish) {
      void runtime.ready.then(() => handoffFinish?.('completed'), error => handoffFinish?.('failed', error))
    }
    return runtime
  }).catch(error => {
    verifyFinish?.('failed', error)
    throw error
  })
}
