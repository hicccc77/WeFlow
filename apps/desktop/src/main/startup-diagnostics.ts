import { registeredDiagnosticCode } from '../shared/diagnostic-code.ts'
import type { DiagnosticEvent } from './diagnostic-event.ts'
import { LITE_RUNTIME_STARTUP_BUDGET_MS, LITE_RUNTIME_STARTUP_TIMEOUT, specificStartupRejection } from './runtime-startup.ts'

export const MAIN_STARTUP_TIMINGS = [
  'startup_attempt', 'startup_runtime_verify', 'startup_runtime_prepare',
  'startup_watch_verify', 'startup_watch_handshake', 'startup_engine_hello'
] as const
export const NATIVE_STARTUP_TIMINGS = [
  'startup_data_host_hello', 'startup_data_host_launch', 'startup_data_host_handshake', 'startup_account_restore'
] as const
export const DATA_HOST_STARTUP_TIMINGS = [
  'startup_data_host_parent', 'startup_data_host_inventory', 'startup_data_host_dependency',
  'startup_data_host_runtime', 'startup_data_host_load', 'startup_data_host_request_gate'
] as const
// Do not clip the reported startup_attempt duration before the watchdog fires.
export const MAX_STARTUP_TIMING_MS = LITE_RUNTIME_STARTUP_BUDGET_MS
export const STARTUP_DETAIL_ENV = 'ALPHA_LITE_STARTUP_DETAIL'
const detailOperations = {
  runtime: new Set([
    'startup_detail_runtime_catalog', 'startup_detail_runtime_parent', 'startup_detail_runtime_clock',
    'startup_detail_runtime_existing_inventory', 'startup_detail_runtime_staging_members',
    'startup_detail_runtime_staging_inventory', 'startup_detail_runtime_publish',
    'startup_detail_runtime_published_inventory', 'startup_detail_runtime_probes'
  ]),
  data: new Set([
    'startup_detail_data_parent', 'startup_detail_data_inventory', 'startup_detail_data_dependency',
    'startup_detail_data_runtime', 'startup_detail_data_load', 'startup_detail_data_request_gate',
    'startup_detail_data_library', 'startup_detail_data_get_api', 'startup_detail_data_create_context',
    'startup_detail_data_health'
  ])
}

export function startupDetailOperation(operation: string): boolean {
  return operation.startsWith('startup_detail_')
}

/** Offsets are local to one child process. Subtraction recovers that child's
 * start tick even when asynchronous forwarding changes arrival order. */
export function projectStartupDetail(value: Record<string, unknown>): DiagnosticEvent | null {
  const { module, operation, stage, outcome, processId, startupOffsetUs, durationUs, attempt } = value
  const validInteger = (input: unknown, maximum: number, minimum = 0): input is number =>
    typeof input === 'number' && Number.isSafeInteger(input) && input >= minimum && input <= maximum
  if ((module !== 'runtime' && module !== 'data') || typeof operation !== 'string' ||
      !detailOperations[module].has(operation) || stage !== 'startup' ||
      (outcome !== 'completed' && outcome !== 'failed') || !validInteger(processId, 0xffffffff, 1) ||
      !validInteger(startupOffsetUs, MAX_STARTUP_TIMING_MS * 1000) ||
      !validInteger(durationUs, startupOffsetUs)) return null
  return { module, operation, stage, outcome, processId, startupOffsetUs, durationUs,
    ...(module === 'runtime' && validInteger(attempt, Number.MAX_SAFE_INTEGER, 1) ? { attempt } : {}) }
}

export function nativeStartupDetail(value: Record<string, unknown>, module: keyof typeof detailOperations): DiagnosticEvent | null {
  if (Object.keys(value).length !== 8 || value.schema !== 'alpha.diagnostic.v1' || value.module !== module) return null
  return projectStartupDetail(value)
}

export function observeStartupAttempt(record: (event: DiagnosticEvent) => void, attempt: number, attemptSignal: AbortSignal,
  now: () => number = () => performance.now(), detailEnabled = false) {
  let firstRejection: string | undefined
  const remember = (error: unknown) => {
    if (attemptSignal.aborted) return
    firstRejection ??= specificStartupRejection(error)
  }
  return {
    remember,
    detailEnabled,
    recordPreparationDetail(event: DiagnosticEvent) {
      if (!detailEnabled || attemptSignal.aborted) return
      try { record({ ...event, attempt }) } catch { /* Recording cannot change startup. */ }
    },
    begin(operation: typeof MAIN_STARTUP_TIMINGS[number], signal: AbortSignal, rememberFailure = true) {
      const started = now()
      let settled = false
      return (outcome: 'completed' | 'failed', error?: unknown) => {
        if (settled) return
        settled = true
        if (rememberFailure && outcome === 'failed' && !signal.aborted) remember(error)
        const reason = signal.aborted ? signal.reason : error
        const code = reason instanceof Error ? reason.message : reason
        const observedRejection = operation === 'startup_attempt' ? firstRejection : undefined
        const result = !signal.aborted ? outcome : code === LITE_RUNTIME_STARTUP_TIMEOUT ? 'timeout'
          : observedRejection ? 'failed' : 'cancelled'
        const completedAt = now()
        const duration = completedAt - started
        if (!Number.isFinite(duration)) return
        const failure = result === 'failed' ? observedRejection ?? code : code
        try {
          record({ module: 'desktop', operation, stage: 'startup', outcome: result, attempt,
            monotonicMs: completedAt, durationMs: Math.min(MAX_STARTUP_TIMING_MS, Math.max(0, duration)),
            ...(result === 'failed' || result === 'timeout' ? { code: registeredDiagnosticCode(failure) } : {}) })
        } catch { /* Recording cannot change startup. */ }
      }
    }
  }
}

export type StartupObservation = ReturnType<typeof observeStartupAttempt>

/** Respect the saved logging choice before any fallible native bootstrap. */
export async function withStartupDiagnostics<T>(log: { load(): Promise<boolean> }, bootstrap: () => Promise<T>): Promise<T> {
  await log.load().catch(() => false)
  return bootstrap()
}
