import { diagnosticNumber, feedbackErrorCode } from '../shared/diagnostic-code.ts'
import { DIAGNOSTIC_STATE_SCHEMA, DIAGNOSTIC_OWNERS, DIAGNOSTIC_CHECKS, diagnosticState, type DiagnosticStateSnapshot } from '../shared/diagnostic-state.ts'
import type { DiagnosticEvent } from './diagnostic-event.ts'

const record = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
const at = (now: number) => new Date(now).toISOString()
const ownerForComponent = (value: unknown) => value === 'data_host' || value === 'data_adapter' || value === 'native_reader' ? 'wcdb'
  : value === 'security_host' || value === 'key_worker' || value === 'xkey_native' ? 'xkey'
    : value === 'wxproto_host' || value === 'transcription_worker' ? 'wxproto' : undefined
const checks = new Map(DIAGNOSTIC_CHECKS.map(name => [diagnosticNumber(`component_${name}_admission`), name]))
const lockMethods = new Set(['getApplicationLockStatus', 'provisionApplicationLock', 'unlockApplication', 'lockApplication', 'configureApplicationLock', 'resetApplicationLock'])

/** Observation only. This store has no Engine/authority client and cannot grant access. */
export class DiagnosticStateStore {
  private readonly components: Record<string, { runtime: string; runtimeObservedAt?: string; runtimeProcessId?: unknown; checks: Record<string, Record<string, unknown>> }> = Object.fromEntries(DIAGNOSTIC_OWNERS.map(owner => [owner, { runtime: 'unknown', checks: {} }]))
  private lock: Record<string, unknown> = {}
  private accounts: Record<string, unknown> = { known: false, entries: [], total: 0, selected: 0 }
  private accountRows: Record<string, unknown>[] = []
  // Process-local ordinals correlate account switches without exporting an ID or an ID hash.
  private readonly accountReferences = new Map<string, number>()
  private generation: number | undefined
  private tasks = new Map<string, string>()
  private transcriptionRuntime = 'unknown'
  private readonly now: () => number

  constructor(now: () => number = Date.now) {
    this.now = now
  }

  invalidate(): void {
    for (const component of Object.values(this.components)) {
      component.runtime = 'unknown'
      for (const check of Object.values(component.checks)) check.stale = true
    }
    this.accounts.stale = true
    this.lock.stale = true
    this.tasks.clear()
  }
  private admission(owner: string, check: string, event: DiagnosticEvent): boolean {
    const previous = this.components[owner].checks[check]
    const state = event.outcome === 'completed' ? 'allowed' : event.nativeStatus === -2 || event.nativeStatus === -107 || event.nativeStatus === -101 ? 'denied' : 'failed'
    const next = { state, code: event.code, nativeStatus: event.nativeStatus, processId: event.processId, catalogId: event.catalogId, stale: false }
    const changed = JSON.stringify(previous && { ...previous, observedAt: undefined }) !== JSON.stringify(next)
    this.components[owner].checks[check] = { ...next, observedAt: at(this.now()) }
    return changed
  }
  observeEvent(event: DiagnosticEvent): boolean {
    if (event.operation === 'runtime_state') return false
    const check = typeof event.operationId === 'string' ? checks.get(event.operationId) : undefined
    if (!check && event.operation !== 'lifecycle' && event.operation !== 'process_exit' && !event.activityId) return false
    let changed = false
    const owner = ownerForComponent(event.component)
    if (owner && ['data_host', 'security_host', 'wxproto_host'].includes(String(event.component)) && (event.operation === 'lifecycle' || event.operation === 'process_exit')) {
      this.components[owner].runtimeObservedAt = at(this.now())
      this.components[owner].runtimeProcessId = event.processId
      if (event.outcome === 'stopped' || event.outcome === 'failed') {
        this.components[owner].runtime = 'stopped'
        for (const check of Object.values(this.components[owner].checks)) check.stale = true
        changed = true
      } else if (event.outcome === 'started') { this.components[owner].runtime = 'running'; changed = true }
    }
    if (owner && check && ['completed', 'failed', 'timeout'].includes(event.outcome)) {
      this.components[owner].runtime = 'running'
      this.components[owner].runtimeObservedAt = at(this.now())
      this.components[owner].runtimeProcessId = event.processId
      changed = this.admission(owner, check, event) || changed
    }
    if (typeof event.activityId === 'string' && typeof event.taskState === 'string') {
      changed = this.tasks.get(event.activityId) !== event.taskState || changed
      this.tasks.delete(event.activityId); this.tasks.set(event.activityId, event.taskState)
      if (this.tasks.size > 256) this.tasks.delete(this.tasks.keys().next().value!)
    }
    return changed
  }
  private accountRow(item: unknown): Record<string, unknown> {
      const input = record(item)
      let reference = 0
      if (typeof input.id === 'string' && input.id.length > 0 && input.id.length <= 512) {
        if (!this.accountReferences.has(input.id) && this.accountReferences.size < 4096) this.accountReferences.set(input.id, this.accountReferences.size + 1)
        reference = this.accountReferences.get(input.id) ?? 0
      }
      const states = ['discovered', 'ready', 'locked', 'degraded', 'disabled']
      const handles = ['inactive', 'waiting_for_probe', 'waiting_for_key', 'open', 'error']
      return { reference, observedAt: at(this.now()), selected: input.selected, state: typeof input.state === 'number' ? states[input.state - 1] : input.state,
        handleState: typeof input.handleState === 'number' ? handles[input.handleState - 1] : input.handleState,
        detected: input.detected, usable: input.usable, enabled: input.enabled, verified: input.verified, ready: input.ready,
        code: input.lastErrorCode, handleCode: input.handleErrorCode }
  }
  private accountEntries() {
    const selected = this.accountRows.filter(item => item.selected === true)
    return { selected: selected.length, entries: [...selected, ...this.accountRows.filter(item => item.selected !== true)].slice(0, 32) }
  }
  observeAccounts(value: unknown): void {
    if (!Array.isArray(value)) return
    this.accountRows = value.slice(0, 4096).map(item => this.accountRow(item))
    // Selected rows stay visible even in a registry larger than the bounded support snapshot.
    this.accounts = { known: value.length <= 4096, observedAt: at(this.now()), total: value.length, ...this.accountEntries(), stale: false }
  }
  observeLock(value: unknown): void {
    const input = record(value)
    if (typeof this.lock.locked === 'boolean' && this.lock.locked !== input.locked) this.accounts.stale = true
    const availability = ['unknown', 'unsupported-platform', 'provider-unavailable', 'not-provisioned', 'ready', 'inconsistent']
    this.lock = { observedAt: at(this.now()), stale: false, locked: input.locked, enabled: input.enabled, usable: input.usable,
      verified: input.verified, availability: typeof input.availability === 'number' ? availability[input.availability] : input.availability,
      helloConfigured: input.helloConfigured, passwordConfigured: input.passwordConfigured, code: input.errorCode }
  }
  observeEngine(operation: string, response: unknown): void {
    const envelope = record(response), body = record(envelope[operation])
    if (envelope.error) {
      if(record(envelope.error).code==='APP_LOCK_LOCKED') { this.lock={...this.lock,locked:true,observedAt:at(this.now()),stale:false};this.accounts.stale=true }
      return
    }
    if (operation === 'listAccounts' && Array.isArray(body.accounts)) this.observeAccounts(body.accounts)
    if (['selectAccount', 'importDatabaseKey', 'acquireDatabaseKey'].includes(operation) && body.account) {
      // A partial account reply must never be presented as a complete registry.
      this.accounts.stale = true
      const account=this.accountRow(body.account)
      const index=this.accountRows.findIndex(item=>account.reference!==0&&item.reference===account.reference)
      if(index>=0){
        this.accountRows[index]=account
        if(operation==='selectAccount'&&account.selected===true)for(const item of this.accountRows)if(item!==account)item.selected=false
        Object.assign(this.accounts,this.accountEntries())
      }
    }
    if (lockMethods.has(operation) && body.status) this.observeLock(body.status)
  }
  observeIpc(channel: string, result: unknown): void {
    if (channel === 'weflow-lite:voice:runtime-status') {
      const value = record(result)
      this.transcriptionRuntime = value.installed === true || value.state === 'installed' ? 'available'
        : value.state === 'not-installed' ? 'missing' : ['downloading','verifying','publishing','unsupported','failed'].includes(String(value.state)) ? String(value.state) : value.errorCode ? 'failed' : 'unknown'
    }
  }
  snapshot(main: unknown = {}): DiagnosticStateSnapshot {
    const input = record(main), application = record(input.application), backend = record(input.backend)
    if (typeof backend.generation === 'number' && this.generation !== backend.generation) {
      if (this.generation !== undefined) this.invalidate()
      this.generation = backend.generation
    }
    const states: Record<string, number> = {}
    for (const state of this.tasks.values()) states[state] = (states[state] ?? 0) + 1
    return diagnosticState({ schema: DIAGNOSTIC_STATE_SCHEMA, capturedAt: at(this.now()),
      application: { ...application, phase: application.phase === 'ready' && this.lock.locked === true ? 'locked' : application.phase, lock: this.lock }, backend,
      components: this.components, accounts: this.accounts,
      services: { transcriptionRuntime: this.transcriptionRuntime, ...record(input.services) },
      activity: { ...record(input.activity), observedTasks: this.tasks.size, taskStates: states } }, this.now())!
  }
}

/** Separate error-time evidence from the later export-time state. */
export function diagnosticStateContext(events: readonly DiagnosticEvent[], anchors: readonly { occurredAt: number; code?: string }[], current: unknown, now: number) {
  const snapshots = events.map((event, index) => ({ event, index, at: Date.parse(String(event.at)), state: diagnosticState(event.state, now) }))
    .filter(item => item.state && Number.isFinite(item.at))
  const atExport = diagnosticState(current, now)
  const atErrors = anchors.map(anchor => {
    const numeric = anchor.code ? feedbackErrorCode(anchor.code) : undefined
    const before = snapshots.filter(item => item.at <= anchor.occurredAt && Date.parse(item.state!.capturedAt) <= anchor.occurredAt)
    const fault = before.filter(item => ['failed', 'timeout'].includes(item.event.outcome) && (!numeric || item.event.code === numeric) && anchor.occurredAt - item.at <= 60_000).at(-1)
    const chosen = fault ?? before.at(-1)
    const ageMs = chosen ? Math.max(0, anchor.occurredAt - Date.parse(chosen.state!.capturedAt)) : undefined
    return { occurredAt: at(anchor.occurredAt), code: numeric, source: chosen ? fault ? 'fault-record' : 'last-observed-before-fault' : 'unavailable',
      eventIndex: chosen?.index, ageMs, snapshotStale: ageMs === undefined || ageMs > 30_000, state: chosen?.state }
  })
  return { atExport, atErrors, timelineEventIndices: snapshots.filter(item => item.event.operation === 'runtime_state').map(item => item.index),
    incomplete: !atExport || atErrors.some(item => !item.state),
    note: '状态来自已观察的本机结果；组件通过结果只说明最近一次真实校验，unknown/stale不能视为就绪状态。账号reference仅在相同application.logSession内关联，不是账号标识。' }
}
