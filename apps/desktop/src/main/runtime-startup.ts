import { statSync } from 'node:fs'
import { dirname, isAbsolute, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { isLiteRuntimeFileFailure, LITE_RUNTIME_FILE_ACCESS_BLOCKED, LITE_RUNTIME_FILE_MISSING } from '../../../../contracts/security/lite-startup.ts'
import { diagnosticNumber, registeredDiagnosticCode } from '../shared/diagnostic-code.ts'

export const LITE_NATIVE_LAUNCHER = process.platform === 'win32' ? 'weflow-lite-launch.exe' : 'weflow-lite-launch'
export const LITE_RUNTIME_STARTUP_TIMEOUT = 'LITE_RUNTIME_STARTUP_TIMEOUT'

// Some Windows x64 machines spend tens of minutes verifying the 233 MiB host
// binary before the watch handshake (~85-125 KB/s, see #1348 / #1377), which
// the 240 s budget can never finish. Give Windows x64 60 minutes; other
// platforms keep 240 s. Engine Hello keeps its own independent 180 s deadline.
export function liteStartupBudgetMs(platform: NodeJS.Platform, arch: string): number {
  return platform === 'win32' && arch === 'x64' ? 60 * 60_000 : 240_000
}

export const LITE_STARTUP_BUDGET_MS = liteStartupBudgetMs(process.platform, process.arch)

const runtimeFailureIds = new Set([
  '557119380130437', '167901501881615', '909881588869998', '238445268715653', '629516520032776',
  '829668204692402', '940867693505835', '268414538656215', '461913749389940', '298958267345728',
  '418157648399161', '948854157381751', '640556983892755', '702393808163352', '370679335620926',
  '408393801456109', '182094276361898', '769630161969085', '815435512990361', '933463650710127',
  '736355768488399', '822842054177442', '488081140134981', '167116182293298', '299571849955344',
  '344473479758504', '347395329646503', '676965536807992', '125491057676203', '732267009452793',
  '824811616596257', '694822274730202', '967319812891423', '133820705284272', '431872962155047',
  '961796963109164', '747945716685980', '829694933042442', '156534253506902', '871895616215737',
  '334907910888598', '973134928952027', '788421977536681', '880172602602713', '123338708004018',
  '625163912543409', '429776217670136', '705744912011041', '134523460253474', '312592056455106',
  '994015870229287', '425853067325457', '699847448802380', '528421803599032', '187347778675403',
  '740077277365851', '255824881022796', '454056932827181', '739875310942552', '930494651112490'
])

const dataPolicyIds = new Set([
  '978228066998591', '979327578626802', '980427090255013', '972730508857536',
  '973830020485747', '974929532113958', '976029043742169'
])

export function runtimeFileFailureCode(error: unknown): string | undefined {
  if (!error || typeof error !== 'object') return undefined
  const failure = error as { code?: unknown; systemCode?: unknown }
  const code = failure.systemCode ?? failure.code
  if (code === 'ENOENT') return LITE_RUNTIME_FILE_MISSING
  if (code === 'EACCES' || code === 'EPERM' || code === 'EBUSY') return LITE_RUNTIME_FILE_ACCESS_BLOCKED
  return undefined
}

export async function retryRuntimeFileAccess<T>(operation: () => Promise<T>, signal?: AbortSignal): Promise<T> {
  for (const wait of [50, 150, 400]) {
    signal?.throwIfAborted()
    try { return await operation() }
    catch (error) {
      if (runtimeFileFailureCode(error) !== LITE_RUNTIME_FILE_ACCESS_BLOCKED) throw error
      await delay(wait, undefined, { signal })
    }
  }
  signal?.throwIfAborted()
  return operation()
}

export function developmentEnginePath(fallback: string, override?: string): string {
  if (override === undefined) return fallback
  if (!isAbsolute(override)) throw new Error('ALPHA_ENGINE_PATH_MUST_BE_ABSOLUTE')
  return override
}

/** Keep a bounded machine code from private-host startup errors, never paths or raw stderr. */
export function runtimeFailureCode(text: string): string | undefined {
  for (const token of text.match(/\b[A-Z][A-Z0-9_]{2,95}\b/g) ?? []) {
    if (token === 'ERROR') continue
    if (runtimeFailureIds.has(diagnosticNumber(token))) return token
  }
  return undefined
}

/** Keep only the code from plain or account-state Engine startup failures. */
export function engineErrorLineCode(text: string): string | undefined {
  const code = /(?:^|\n)Error: (?:account state rejected: )?([A-Z][A-Z0-9_]{2,95}(?:-[0-9]{1,4})?)[ \t]*\r?(?:\n|$)/.exec(text)?.[1]
  return code && registeredDiagnosticCode(code) ? code : undefined
}

export function specificStartupRejection(error: unknown): string | undefined {
  const code = error instanceof Error ? error.message : error
  if (code === 'RUNTIME_SESSION_REJECTED' || code === 'ENGINE_EXITED' || code === 'ENGINE_TRANSPORT_EOF') return undefined
  if (typeof code === 'string' && diagnosticNumber(code) === '288633065331482') return undefined
  return registeredDiagnosticCode(code)
}

/** Consume bounded complete startup lines in their original order, including the final drained line. */
export function engineStartupStderr(remember: (code: string | undefined) => void) {
  const codes: { runtime?: string; data?: string; ordinary?: string; first?: string } = {}
  let pending: string | undefined = ''
  const limit = 4096
  function accept(line: string): void {
    const runtime = runtimeFailureCode(line)
    const symbol = engineErrorLineCode(line)
    const data = symbol && dataPolicyIds.has(diagnosticNumber(symbol)) ? symbol : undefined
    const ordinary = symbol && /^(?:ACCOUNT_|ENGINE_|NATIVE_HOST_)/.test(symbol) ? symbol : undefined
    codes.runtime ??= runtime
    codes.data ??= data
    codes.ordinary ??= ordinary
    const observed = specificStartupRejection(runtime) ?? specificStartupRejection(data) ?? specificStartupRejection(ordinary)
    codes.first ??= observed
    remember(observed)
  }
  return {
    codes,
    push(text: string) {
      const lines = text.split('\n')
      for (const part of lines.slice(0, -1)) {
        if (pending !== undefined && pending.length + part.length <= limit) accept(pending + part)
        pending = ''
      }
      const tail = lines.at(-1)!
      pending = pending !== undefined && pending.length + tail.length <= limit ? pending + tail : undefined
    },
    finish() {
      if (pending) accept(pending)
      pending = undefined
    }
  }
}

/**
 * An Engine that dies before its hello reports no code of its own. Windows
 * loader statuses name the usual causes (a missing VC++ runtime DLL, a wrong
 * architecture); anything else stays a generic exit, never the raw number.
 */
export function engineExitCode(code: number | null, signal: string | null): string {
  if (signal) return 'ENGINE_CRASHED'
  const status = (code ?? 0) >>> 0
  if (status === 0xC0000135 || status === 0xC0000139) return 'ENGINE_RUNTIME_LIBRARY_MISSING'
  if (status === 0xC000007B) return 'ENGINE_BINARY_INVALID'
  if (status >= 0xC0000000) return 'ENGINE_CRASHED'
  return 'ENGINE_EXITED'
}

/** Process metadata only, so unexpected exits remain diagnosable after Hello. */
export function engineExitDiagnostic(code: number | null, signal: string | null, ready: boolean, requested: boolean, startupCause?: string) {
  const cause = ready ? undefined : startupCause
  const failed = !requested || cause !== undefined
  return { module: 'engine', operation: 'lifecycle', outcome: failed ? 'failed' : 'stopped',
    stage: ready ? 'shutdown' : 'startup', ...(failed ? { code: cause ?? engineExitCode(code, signal) } : {}),
    ...(code === null ? {} : { exitCode: code }), ...(signal ? { processSignal: signal } : {}) }
}

/** Data-directory preparation keeps its own codes; a raw fs error (with a path) becomes one. */
export function runtimePreparationCode(error: unknown): string {
  const code = (error as NodeJS.ErrnoException | undefined)?.code
  if (code === 'EPERM' || code === 'EACCES' || code === 'EROFS' || code === 'EBUSY') return 'RUNTIME_DATA_DIR_UNWRITABLE'
  if (code === 'ENOSPC') return 'RUNTIME_DATA_DIR_FULL'
  const message = error instanceof Error ? error.message : ''
  return !code && /^[A-Z][A-Z0-9_]{2,95}$/.test(message) ? message : 'RUNTIME_DATA_DIR_PREPARE_FAILED'
}

/** These are local preparation failures before a native process was spawned. */
export function recoverableRuntimeSetup(code?: string): boolean {
  return isLiteRuntimeFileFailure(code) || code === LITE_RUNTIME_STARTUP_TIMEOUT ||
    code === 'RUNTIME_DATA_DIR_FULL' || code === 'RUNTIME_DATA_DIR_UNWRITABLE' ||
    code === 'NATIVE_VAULT_KEY_PROVIDER_INVALID' || code === 'LITE_ENGINE_REBUILD_REQUIRED'
}

/** spawn() failed: the file vanished or was blocked (typically by security software). */
export function engineSpawnFailureCode(error: NodeJS.ErrnoException): string {
  return error.code === 'ENOENT' ? 'ENGINE_NOT_INSTALLED' : 'ENGINE_SPAWN_FAILED'
}

export function packagedHostEnvironment(nativeHost: string, inherited: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const binary = (name: string) => resolve(dirname(nativeHost), name + (process.platform === 'win32' ? '.exe' : ''))
  return { ...inherited, ALPHA_DATA_HOST_PATH: nativeHost, ALPHA_NATIVE_HOST_PATH: nativeHost,
    ALPHA_SECURITY_HOST_PATH: binary('alpha-security-host'), ALPHA_KEY_WORKER_PATH: binary('alpha-key-worker') }
}

/** Report installation faults before asking for any account or user key. */
export function runtimeStartupError(engine: string, environment: NodeJS.ProcessEnv): string | undefined {
  for (const [path, code] of [
    [engine, 'ENGINE_NOT_INSTALLED'],
    [environment.ALPHA_SECURITY_HOST_PATH, 'SECURITY_HOST_NOT_INSTALLED'],
    [environment.ALPHA_DATA_HOST_PATH, 'DATA_HOST_NOT_INSTALLED']
  ] as const) {
    try { if (!path || !statSync(path).isFile()) return code } catch { return code }
  }
  return undefined
}
