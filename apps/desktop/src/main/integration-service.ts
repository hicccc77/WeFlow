import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto'
import type { IntegrationApplication, IntegrationApplicationDraft, IntegrationCapability, IntegrationOperation, IntegrationStatus, IntegrationTask } from '../shared/integration.ts'
import { INTEGRATION_CATALOG } from '../shared/integration.ts'
import { IntegrationArtifacts, type IntegrationArtifact } from './integration-artifacts.ts'
import { applicationDraft, closed, fail, IntegrationError, integer, operation, queryInput, record, text, type IntegrationInput } from './integration-policy.ts'
import type { IntegrationPersistence } from './integration-store.ts'

export type IntegrationAdmission = { binding: string; check(): void }
export type IntegrationIdentity = { applicationId: string; credential: string }
export interface IntegrationBackend {
  applications(): Promise<IntegrationApplication[]>
  create(draft: IntegrationApplicationDraft): Promise<{ application: IntegrationApplication; token: string }>
  authenticate(credential: string): Promise<IntegrationApplication>
  revoke(id: string): Promise<void>
  admit(accountId: string, identity?: IntegrationIdentity): Promise<IntegrationAdmission>
  supported(): IntegrationOperation[]
  query(op: IntegrationOperation, accountId: string, input: IntegrationInput, check: () => void, identity: IntegrationIdentity): Promise<Record<string, unknown>>
  startExport(accountId: string, input: IntegrationInput, directory: string, check: () => void, identity: IntegrationIdentity): Promise<string>
  watchExport(id: string, check: () => void, identity: IntegrationIdentity): Promise<{ state: string; progress: NonNullable<IntegrationTask['progress']> }>
  cancelExport(id: string): Promise<boolean>
}
type StoredApplication = IntegrationApplication
type StoredTask = IntegrationTask & { input: IntegrationInput; idempotencyKey: string; fingerprint: string; result?: unknown; artifacts?: IntegrationArtifact[]; nativeId?: string; cleanupPending?: boolean }
type State = { schema: 'weflow-lite.integration.v1'; enabled: boolean; port: number; applications: StoredApplication[]; tasks: StoredTask[] }
const terminal = (task: IntegrationTask) => !['queued', 'running'].includes(task.state)
const hash = (value: string) => createHash('sha256').update(value).digest('hex')
const publicApp = (app: StoredApplication): IntegrationApplication => structuredClone(app)
const publicTask = ({ input: _input, idempotencyKey: _key, fingerprint: _fingerprint, result: _result, artifacts: _artifacts, nativeId: _native, cleanupPending: _cleanup, ...task }: StoredTask): IntegrationTask => structuredClone(task)
const delay = (signal: AbortSignal) => new Promise<void>(resolve => {
  if (signal.aborted) return resolve()
  const finish = () => { clearTimeout(timer); signal.removeEventListener('abort', finish); resolve() }
  const timer = setTimeout(finish, 500); signal.addEventListener('abort', finish, { once: true })
})

export class IntegrationService {
  private state: State = { schema: 'weflow-lite.integration.v1', enabled: false, port: 17870, applications: [], tasks: [] }
  private initialized?: Promise<void>
  private failed = false
  private active = false
  private controllers = new Map<string, AbortController>()
  private running = new Map<string, Promise<void>>()
  private mutations: Promise<unknown> = Promise.resolve()
  // Credentials come from authenticated requests, never from persisted metadata.
  private credentials = new Map<string, string>()
  // Deny-only tombstones also cover an in-flight native revoke and stale status replies.
  private revoked = new Map<string, number>()
  private store: IntegrationPersistence
  private backend: IntegrationBackend
  private artifacts: IntegrationArtifacts
  private now: () => number
  constructor(store: IntegrationPersistence, backend: IntegrationBackend, artifacts: IntegrationArtifacts, now = Date.now) {
    this.store = store; this.backend = backend; this.artifacts = artifacts; this.now = now
  }

  initialize(): Promise<void> {
    return this.initialized ??= (async () => {
      const loaded = await this.store.load()
      if (loaded !== null) {
        const value = record(loaded)
        if (value.schema !== this.state.schema || typeof value.enabled !== 'boolean' || !Array.isArray(value.applications) || !Array.isArray(value.tasks) || value.applications.length > 64 || value.tasks.length > 100) fail('STORAGE_INVALID', 503)
        integer(value.port, 1024, 65535)
        for (const raw of value.applications) {
          const app = record(raw)
          if (!/^[a-f0-9-]{36}$/.test(String(app.id))) fail('STORAGE_INVALID', 503)
          applicationDraft({ name: app.name, accountId: app.accountId, conversationIds: app.conversationIds, operations: app.operations,
            startTimeUnixMs: app.startTimeUnixMs, endTimeUnixMs: app.endTimeUnixMs, expiresAt: app.expiresAt }, integer(app.createdAt, 0, Number.MAX_SAFE_INTEGER))
          if (app.revokedAt !== undefined) this.revoked.set(String(app.id), integer(app.revokedAt, 0, Number.MAX_SAFE_INTEGER))
        }
        for (const raw of value.tasks) {
          const task = record(raw)
          if (!/^[a-f0-9-]{36}$/.test(String(task.id)) || !value.applications.some(app => app.id === task.applicationId)
            || !['queued', 'running', 'completed', 'partial', 'failed', 'canceled', 'interrupted'].includes(String(task.state))) fail('STORAGE_INVALID', 503)
        }
        this.state = loaded as State
        for (const task of this.state.tasks) if (!terminal(task)) {
          task.state = 'interrupted'; task.errorCode = 'DESKTOP_RESTARTED'; task.updatedAt = this.now()
          task.cleanupPending = Boolean(task.nativeId); delete task.result
        }
        await this.persist()
      }
    })().catch(error => { this.failed = true; throw error })
  }
  private async persist(): Promise<void> {
    try { await this.store.save(this.state) } catch (error) {
      this.failed = true; this.active = false
      for (const controller of this.controllers.values()) controller.abort()
      throw error
    }
  }
  private serial<T>(work: () => Promise<T>): Promise<T> {
    const next = this.mutations.catch(() => undefined).then(work)
    this.mutations = next
    return next
  }
  async status(): Promise<IntegrationStatus> {
    await this.initialize()
    let errorCode: string | undefined
    try { this.state.applications = (await this.backend.applications()).map(app => this.revoked.has(app.id) ? { ...app, revokedAt: this.revoked.get(app.id) } : app) }
    catch (error) { errorCode = error instanceof IntegrationError ? error.message : 'BACKEND_UNAVAILABLE' }
    return { enabled: this.state.enabled, port: this.state.port, errorCode: this.failed ? 'STORAGE_UNAVAILABLE' : errorCode,
      applications: this.state.applications.map(publicApp), tasks: this.state.tasks.map(publicTask).reverse() }
  }
  async configure(enabled: boolean, port: number): Promise<void> {
    await this.initialize()
    if (typeof enabled !== 'boolean') fail('INVALID_ARGUMENTS')
    integer(port, 1024, 65535)
    await this.serial(async () => { this.state.enabled = enabled; this.state.port = port; await this.persist() })
  }
  setActive(active: boolean): void {
    this.active = active
    if (!active) for (const controller of this.controllers.values()) controller.abort()
    else this.pump()
  }
  async create(value: unknown): Promise<{ application: IntegrationApplication; token: string }> {
    await this.initialize()
    const draft = applicationDraft(value, this.now())
    return this.serial(async () => {
      if (this.failed) fail('STORAGE_UNAVAILABLE', 503)
      if (this.state.applications.length >= 64) fail('APPLICATION_LIMIT', 429)
      if (Buffer.byteLength(JSON.stringify([...this.state.applications, draft])) > 8 * 1024 * 1024) fail('APPLICATION_LIMIT', 429)
      const { application, token } = await this.backend.create(draft)
      this.state.applications.push(application)
      this.credentials.set(application.id, token)
      await this.persist()
      return { application: publicApp(application), token }
    })
  }
  async revoke(id: unknown): Promise<void> {
    await this.initialize()
    const app = this.application(text(id, 36))
    app.revokedAt ??= this.now()
    this.revoked.set(app.id, app.revokedAt)
    this.credentials.delete(app.id)
    for (const task of this.state.tasks.filter(task => task.applicationId === app.id)) {
      this.controllers.get(task.id)?.abort()
      if (task.state === 'queued') { task.state = 'canceled'; task.errorCode = 'AUTHORIZATION_REVOKED' }
      delete task.result
    }
    // Local delivery closes immediately; native revocation closes execution and survives restarts.
    try { await this.backend.revoke(app.id) }
    catch (error) { this.failed = true; this.setActive(false); throw error }
    finally { await this.persist() }
    // Existing HTTP responses and downloads check the grant again before every delivery.
  }
  private application(id: string): StoredApplication {
    return this.state.applications.find(app => app.id === id) ?? fail('APPLICATION_NOT_FOUND', 404)
  }
  private check(app: StoredApplication): void {
    if (this.failed) fail('STORAGE_UNAVAILABLE', 503)
    if (!this.active || !this.state.enabled) fail('SERVICE_STOPPED', 503)
    if (this.revoked.has(app.id) || app.revokedAt !== undefined || app.expiresAt <= this.now()) fail('AUTHORIZATION_REVOKED', 401)
  }
  async authenticate(token: string): Promise<string> {
    await this.initialize()
    if (this.failed) fail('STORAGE_UNAVAILABLE', 503)
    if (!this.active || !this.state.enabled) fail('SERVICE_STOPPED', 503)
    if (!/^wfi_[A-Za-z0-9_-]{43}$/.test(token)) fail('UNAUTHORIZED', 401)
    const app = await this.backend.authenticate(token)
    this.check(app)
    const index = this.state.applications.findIndex(item => item.id === app.id)
    if (index === -1) this.state.applications.push(app); else this.state.applications[index] = app
    this.check(app)
    this.credentials.set(app.id, token)
    return app.id
  }
  private identity(id: string): IntegrationIdentity {
    return { applicationId: id, credential: this.credentials.get(id) ?? fail('UNAUTHORIZED', 401) }
  }
  async admission(id: string): Promise<() => void> {
    const app = this.application(id); this.check(app)
    const admission = await this.backend.admit(app.accountId, this.identity(id))
    const check = () => { this.check(this.application(id)); admission.check() }; check(); return check
  }
  async catalog(id: string, management = false): Promise<IntegrationCapability[]> {
    await this.initialize()
    const app = this.application(id)
    let reason: string | undefined
    try { if (!management) this.check(app); (await this.backend.admit(app.accountId, management ? undefined : this.identity(id))).check() }
    catch (error) { reason = error instanceof IntegrationError ? error.message : 'BACKEND_UNAVAILABLE' }
    if (app.revokedAt !== undefined || app.expiresAt <= this.now()) reason = 'AUTHORIZATION_REVOKED'
    const supported = this.backend.supported()
    return INTEGRATION_CATALOG.filter(item => app.operations.includes(item.operation)).map(item => ({ ...structuredClone(item),
      available: !reason && supported.includes(item.operation), reason: reason ?? (supported.includes(item.operation) ? undefined : 'CAPABILITY_UNAVAILABLE') }))
  }
  private async context(id: string, op: IntegrationOperation, input: unknown) {
    const app = this.application(id); this.check(app)
    const parsed = queryInput(op, input, app)
    if (!this.backend.supported().includes(op)) fail('CAPABILITY_UNAVAILABLE', 409)
    const identity = this.identity(id), admission = await this.backend.admit(app.accountId, identity)
    const check = () => { this.check(this.application(id)); admission.check() }; check()
    return { app, parsed, admission, check, identity }
  }
  private cursor(app: StoredApplication, op: IntegrationOperation, input: IntegrationInput, binding: string, next?: string): string {
    const { cursor: _cursor, ...scope } = input
    const scopeHash = hash(JSON.stringify([app.id, op, scope, binding]))
    if (next !== undefined) {
      if (!next) return ''
      const body = Buffer.from(JSON.stringify({ scope: scopeHash, value: next, expires: this.now() + 30 * 60_000 })).toString('base64url')
      return `${body}.${createHmac('sha256', hash(this.identity(app.id).credential)).update(body).digest('base64url')}`
    }
    if (!input.cursor) return ''
    try {
      const [body, signature, extra] = input.cursor.split('.')
      const expected = createHmac('sha256', hash(this.identity(app.id).credential)).update(body).digest('base64url')
      if (extra || !signature || signature.length !== expected.length || !timingSafeEqual(Buffer.from(signature), Buffer.from(expected))) fail('CURSOR_INVALID')
      const decoded = JSON.parse(Buffer.from(body, 'base64url').toString())
      if (decoded.scope !== scopeHash || decoded.expires <= this.now() || typeof decoded.value !== 'string') fail('CURSOR_INVALID')
      return decoded.value
    } catch { fail('CURSOR_INVALID') }
  }
  async query(id: string, name: unknown, value: unknown, signal?: AbortSignal): Promise<unknown> {
    const op = operation(name)
    if (op === 'exports.start') fail('BACKGROUND_TASK_REQUIRED', 409)
    const { app, parsed, admission, check, identity } = await this.context(id, op, value)
    const guard = () => { check(); if (signal?.aborted) fail('TASK_CANCELED', 409) }
    const result = await this.backend.query(op, app.accountId, { ...parsed, cursor: this.cursor(app, op, parsed, admission.binding) }, guard, identity)
    guard()
    if (op === 'conversations.list' && app.conversationIds && Array.isArray(result.items)) result.items = result.items.filter(item => app.conversationIds!.includes(String(record(item).id)))
    if (typeof result.nextCursor === 'string') result.nextCursor = this.cursor(app, op, parsed, admission.binding, result.nextCursor)
    if (Buffer.byteLength(JSON.stringify(result)) > 1024 * 1024) fail('RESULT_TOO_LARGE', 413)
    return { schema: 'weflow-lite.integration.result.v1', operation: op, observedAt: this.now(), data: result }
  }
  async submit(id: string, raw: unknown): Promise<IntegrationTask> {
    const value = closed(raw, ['operation', 'input', 'idempotencyKey'])
    const op = operation(value.operation), key = text(value.idempotencyKey, 128)
    const { parsed } = await this.context(id, op, value.input)
    const fingerprint = hash(JSON.stringify([op, parsed]))
    return this.serial(async () => {
      this.check(this.application(id))
      const previous = this.state.tasks.find(task => task.applicationId === id && task.idempotencyKey === key)
      if (previous) { if (previous.fingerprint !== fingerprint) fail('IDEMPOTENCY_CONFLICT', 409); return publicTask(previous) }
      // Finished tasks keep their slot until deleted, so waiting cannot clear this the way it clears TASK_LIMIT.
      if (this.state.tasks.length >= 100) fail('TASK_HISTORY_FULL', 409)
      if (this.state.tasks.filter(task => !terminal(task)).length >= 16
        || this.state.tasks.filter(task => task.applicationId === id && !terminal(task)).length >= 4) fail('TASK_LIMIT', 429)
      const task: StoredTask = { id: randomUUID(), applicationId: id, operation: op, input: parsed, idempotencyKey: key, fingerprint, state: 'queued', createdAt: this.now(), updatedAt: this.now() }
      this.state.tasks.push(task); await this.persist(); this.pump(); return publicTask(task)
    })
  }
  private pump(): void {
    if (!this.active || this.failed || this.running.size >= 2) return
    for (const task of this.state.tasks) {
      if (this.running.size >= 2) break
      if (task.state !== 'queued' || this.running.has(task.id)) continue
      if (task.operation === 'exports.start' && this.state.tasks.some(other => other.operation === 'exports.start' && this.running.has(other.id))) continue
      const controller = new AbortController(); this.controllers.set(task.id, controller)
      const work = Promise.resolve().then(() => this.run(task, controller)).catch(() => { this.failed = true; this.active = false })
        .finally(() => { this.running.delete(task.id); this.controllers.delete(task.id); this.pump() })
      this.running.set(task.id, work)
    }
  }
  private async run(task: StoredTask, controller: AbortController): Promise<void> {
    let nativeFinished = false, partial = false
    try {
      if (task.state !== 'queued' || controller.signal.aborted) fail('TASK_CANCELED', 409)
      task.state = 'running'; task.updatedAt = this.now(); await this.persist()
      if (task.operation !== 'exports.start') task.result = await this.query(task.applicationId, task.operation, task.input, controller.signal)
      else {
        const { app, parsed, check, identity } = await this.context(task.applicationId, task.operation, task.input)
        const guard = () => { check(); if (controller.signal.aborted) fail('TASK_CANCELED', 409) }
        const directory = await this.artifacts.prepare(task.id); guard()
        // Retain the returned identity before checking cancellation, including a revoke during start.
        task.nativeId = await this.backend.startExport(app.accountId, parsed, directory, guard, identity)
        task.cleanupPending = true; await this.persist()
        const deadline = this.now() + 60 * 60_000
        for (;;) {
          guard()
          if (this.now() >= deadline) fail('TASK_DEADLINE', 408)
          const snapshot = await this.backend.watchExport(task.nativeId, guard, identity)
          guard(); task.progress = snapshot.progress
          if (['completed', 'completed_with_errors', 'failed', 'canceled'].includes(snapshot.state)) {
            nativeFinished = true; task.cleanupPending = false
            if (snapshot.state === 'failed') fail('EXPORT_FAILED', 502)
            if (snapshot.state === 'canceled') fail('TASK_CANCELED', 409)
            task.artifacts = await this.artifacts.list(task.id); guard()
            task.result = { schema: 'weflow-lite.integration.export.v1', files: task.artifacts, progress: task.progress }
            partial = snapshot.state === 'completed_with_errors'
            break
          }
          await delay(controller.signal)
        }
      }
      ;(await this.admission(task.applicationId))()
      if (controller.signal.aborted) fail('TASK_CANCELED', 409)
      if (Buffer.byteLength(JSON.stringify(this.state.tasks)) > 20 * 1024 * 1024) fail('RESULT_STORAGE_LIMIT', 507)
      task.state = partial ? 'partial' : 'completed'
    } catch (error) {
      delete task.result; delete task.artifacts
      task.state = controller.signal.aborted ? 'canceled' : 'failed'
      task.errorCode = error instanceof IntegrationError ? error.message : 'BACKEND_UNAVAILABLE'
    } finally {
      if (task.nativeId && !nativeFinished && task.cleanupPending) {
        try { if (!(await this.backend.cancelExport(task.nativeId))) throw Error(); task.cleanupPending = false }
        catch { task.state = 'interrupted'; task.errorCode = 'CANCELLATION_UNCONFIRMED' }
      }
      task.updatedAt = this.now(); await this.persist()
    }
  }
  private owned(id: string, taskId: string): StoredTask {
    this.check(this.application(id))
    return this.state.tasks.find(task => task.id === taskId && task.applicationId === id) ?? fail('TASK_NOT_FOUND', 404)
  }
  async task(id: string, taskId: string, result = false): Promise<unknown> {
    const task = this.owned(id, taskId), check = await this.admission(id); check()
    if (!result) return publicTask(task)
    if (!['completed', 'partial'].includes(task.state)) fail('RESULT_NOT_READY', 409)
    return structuredClone(task.result)
  }
  cancel(id: string, owner?: string): Promise<void> {
    return this.stopTask(id, owner, 'cancel')
  }
  deleteTask(id: string, owner?: string): Promise<void> {
    return this.stopTask(id, owner, 'delete')
  }
  private async stopTask(id: string, owner: string | undefined, action: 'cancel' | 'delete'): Promise<void> {
    await this.initialize()
    // Desktop management can clean up after revocation. Bind each client request to its account before waiting.
    const check = owner === undefined ? undefined : await this.admission(owner)
    return this.serial(async () => {
      check?.()
      const task = owner === undefined ? this.state.tasks.find(task => task.id === id) ?? fail('TASK_NOT_FOUND', 404) : this.owned(owner, id)
      this.controllers.get(id)?.abort()
      if (task.state === 'queued') { task.state = 'canceled'; task.updatedAt = this.now() }
      if (!this.running.has(id) && task.cleanupPending && task.nativeId) {
        if (!await this.backend.cancelExport(task.nativeId)) fail('CANCELLATION_UNCONFIRMED', 409)
        task.cleanupPending = false
      }
      await this.persist()
      if (action === 'cancel') return
      if (this.running.has(id)) fail('TASK_STILL_STOPPING', 409)
      if (task.cleanupPending) fail('CANCELLATION_UNCONFIRMED', 409)
      await this.artifacts.remove(id, check)
      this.state.tasks = this.state.tasks.filter(task => task.id !== id); await this.persist()
    })
  }
  async file(id: string, taskId: string, artifactId: string) {
    const task = this.owned(id, taskId), check = await this.admission(id); check()
    if (!['completed', 'partial'].includes(task.state)) fail('RESULT_NOT_READY', 409)
    const artifact = task.artifacts?.find(item => item.id === artifactId) ?? fail('FILE_NOT_FOUND', 404)
    const file = await this.artifacts.open(taskId, artifact)
    try { check(); return { artifact, file, check } } catch (error) { await file.close(); throw error }
  }
  async shutdown(): Promise<void> {
    this.setActive(false)
    for (const task of this.state.tasks) if (task.state === 'queued') {
      task.state = 'canceled'; task.errorCode = 'SERVICE_STOPPED'; task.updatedAt = this.now()
    }
    await Promise.allSettled(this.running.values())
    this.credentials.clear()
    if (this.initialized && !this.failed) await this.persist()
  }
}
