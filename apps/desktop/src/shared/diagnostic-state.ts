import { diagnosticCode } from './diagnostic-code.ts'

export const DIAGNOSTIC_STATE_SCHEMA = 'alpha.diagnostic-state.v1'
export const DIAGNOSTIC_OWNERS = ['wcdb', 'xkey', 'wxproto'] as const
export const DIAGNOSTIC_CHECKS = ['application', 'runtime', 'operation', 'readback'] as const
const object = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
const choice = <T extends string>(value: unknown, values: readonly T[], fallback: T): T => values.includes(value as T) ? value as T : fallback
const bool = (value: unknown): boolean | null => typeof value === 'boolean' ? value : null
const count = (value: unknown, max = 1_000_000): number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= max ? value : 0
const timestamp = (value: unknown, now: number): string | undefined => {
  const time = typeof value === 'string' ? Date.parse(value) : NaN
  return Number.isFinite(time) && time >= 0 && time <= now + 30_000 ? new Date(time).toISOString() : undefined
}
const code = (value: unknown): string | undefined => typeof value === 'string' && value ? diagnosticCode(value) : undefined
const nativeStatus = (value: unknown): number | undefined => typeof value === 'number' && Number.isInteger(value) && value >= -2147483648 && value <= 2147483647 ? value : undefined
function observation(value: unknown, now: number) {
  const input = object(value), observedAt = timestamp(input.observedAt, now)
  return {
    state: choice(input.state, ['unknown', 'allowed', 'denied', 'failed'] as const, 'unknown'), observedAt,
    stale: observedAt === undefined || now - Date.parse(observedAt) > 30_000 || input.stale === true,
    code: code(input.code), nativeStatus: nativeStatus(input.nativeStatus),
    processId: count(input.processId),
    catalogId: typeof input.catalogId === 'string' && /^[1-9]\d{14}$/.test(input.catalogId) ? input.catalogId : undefined
  }
}

/** Rebuild a closed support DTO at both collection and export boundaries.
 * No caller-supplied text, identity, path, credential or arbitrary property is copied. */
export function diagnosticState(value: unknown, now = Date.now()) {
  const input = object(value), capturedAt = timestamp(input.capturedAt, now)
  if (input.schema !== DIAGNOSTIC_STATE_SCHEMA || !capturedAt) return undefined
  const reference = Date.parse(capturedAt)
  const application = object(input.application), lock = object(application.lock)
  const backend = object(input.backend), services = object(input.services), activity = object(input.activity), accounts = object(input.accounts)
  const entries = Array.isArray(accounts.entries) ? accounts.entries.slice(0, 32).map((item, index) => {
    const account = object(item)
    return { slot: index + 1, reference: count(account.reference, 4096), observedAt: timestamp(account.observedAt, reference), selected: bool(account.selected),
      state: choice(account.state, ['unknown', 'discovered', 'ready', 'locked', 'degraded', 'disabled'] as const, 'unknown'),
      handleState: choice(account.handleState, ['unknown', 'inactive', 'waiting_for_probe', 'waiting_for_key', 'open', 'error'] as const, 'unknown'),
      detected: bool(account.detected), usable: bool(account.usable), enabled: bool(account.enabled), verified: bool(account.verified), ready: bool(account.ready),
      code: code(account.code), handleCode: code(account.handleCode) }
  }) : []
  const components = DIAGNOSTIC_OWNERS.map(owner => {
    const item = object(object(input.components)[owner]), checks = object(item.checks)
    return [owner, { runtime: choice(item.runtime, ['unknown', 'running', 'stopped'] as const, 'unknown'),
      runtimeObservedAt: timestamp(item.runtimeObservedAt, reference), runtimeProcessId: count(item.runtimeProcessId),
      runtimeStale: item.runtime === 'unknown' || !timestamp(item.runtimeObservedAt, reference) || reference - Date.parse(String(item.runtimeObservedAt)) > 30_000,
      checks: Object.fromEntries(DIAGNOSTIC_CHECKS.map(check => [check, observation(checks[check], reference)])) }] as const
  })
  return { schema: DIAGNOSTIC_STATE_SCHEMA, capturedAt,
    application: {
      version: typeof application.version === 'string' && /^\d+\.\d+\.\d+$/.test(application.version) ? application.version : 'unknown',
      platform: choice(application.platform, ['unknown','win32','darwin','linux'] as const, 'unknown'),
      arch: choice(application.arch, ['unknown','x64','arm64','ia32','arm'] as const, 'unknown'),
      logSession: typeof application.logSession === 'string' && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(application.logSession) ? application.logSession : undefined,
      phase: choice(application.phase, ['unknown', 'starting', 'onboarding', 'locked', 'ready', 'stopping', 'failed'] as const, 'unknown'),
      packaged: bool(application.packaged), loggingEnabled: bool(application.loggingEnabled), updateGate: bool(application.updateGate),
      protectionTripped: bool(application.protectionTripped), lockTransition: bool(application.lockTransition),
      lock: { observedAt: timestamp(lock.observedAt, reference), stale: lock.stale === true || !timestamp(lock.observedAt, reference) || reference - Date.parse(String(lock.observedAt)) > 30_000,
        locked: bool(lock.locked), enabled: bool(lock.enabled), usable: bool(lock.usable), verified: bool(lock.verified),
        availability: choice(lock.availability, ['unknown', 'unsupported-platform', 'provider-unavailable', 'not-provisioned', 'ready', 'inconsistent'] as const, 'unknown'),
        helloConfigured: bool(lock.helloConfigured), passwordConfigured: bool(lock.passwordConfigured), code: code(lock.code) }
    },
    backend: { state: choice(backend.state, ['unknown', 'starting', 'ready', 'degraded', 'unavailable'] as const, 'unknown'),
      connected: bool(backend.connected), maintenanceOnly: bool(backend.maintenanceOnly), generation: count(backend.generation), processId: count(backend.processId), code: code(backend.code) },
    components: Object.fromEntries(components),
    accounts: { known: accounts.known === true, stale: accounts.stale === true || !timestamp(accounts.observedAt, reference) || reference - Date.parse(String(accounts.observedAt)) > 30_000,
      observedAt: timestamp(accounts.observedAt, now), total: count(accounts.total), selected: count(accounts.selected), entries,
      omitted: Math.max(0, count(accounts.total) - entries.length) },
    services: { gateway: choice(services.gateway, ['unknown', 'starting', 'ready', 'stopping', 'stopped'] as const, 'unknown'),
      mediaGateway: choice(services.mediaGateway, ['unknown', 'starting', 'ready', 'stopping', 'stopped'] as const, 'unknown'),
      httpApi: choice(services.httpApi, ['unknown', 'disabled', 'starting', 'running', 'locked', 'suspended', 'stopped', 'blocked', 'error'] as const, 'unknown'),
      transcriptionRuntime: choice(services.transcriptionRuntime, ['unknown', 'available', 'missing', 'downloading', 'verifying', 'publishing', 'unsupported', 'failed'] as const, 'unknown') },
    activity: { pendingRequests: count(activity.pendingRequests), captures: count(activity.captures), cachedTextConnections: count(activity.cachedTextConnections),
      transcriptions: count(activity.transcriptions), observedTasks: count(activity.observedTasks),
      taskStates: Object.fromEntries(['queued', 'scanning', 'downloading', 'running', 'completed', 'failed', 'canceled', 'cancelled'].map(state => [state, count(object(activity.taskStates)[state])])) }
  }
}
export type DiagnosticStateSnapshot = NonNullable<ReturnType<typeof diagnosticState>>
