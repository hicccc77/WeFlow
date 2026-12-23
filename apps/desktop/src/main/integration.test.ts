import assert from 'node:assert/strict'
import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from 'node:crypto'
import { lstat, mkdir, mkdtemp, readFile, readdir, realpath, rm, symlink, unlink, writeFile } from 'node:fs/promises'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import test, { type TestContext } from 'node:test'
import { INTEGRATION_OPERATIONS, type IntegrationApplication, type IntegrationApplicationDraft, type IntegrationOperation, type IntegrationTask } from '../shared/integration.ts'
import { IntegrationArtifacts } from './integration-artifacts.ts'
import { integrationEngine } from './integration-engine.ts'
import type { EngineClient } from './engine-client.ts'
import { IntegrationHttpServer } from './integration-http.ts'
import { applicationDraft, fail, IntegrationError, queryInput, type IntegrationInput } from './integration-policy.ts'
import { IntegrationService, type IntegrationBackend, type IntegrationIdentity } from './integration-service.ts'
import { IntegrationFileStore, type IntegrationPersistence } from './integration-store.ts'

// Every account, conversation and message below is invented. No runtime credentials
// or installed application state are loaded by this suite.
const ACCOUNT = 'synthetic-integration-account'
const CHAT = 'synthetic-conversation-a'
const OTHER_CHAT = 'synthetic-conversation-b'
const payload = 'synthetic export content\n'
const tick = () => new Promise<void>(resolve => setTimeout(resolve, 5))
const code = (expected: string) => (error: unknown) => error instanceof IntegrationError && error.message === expected
function latch() { let release!: () => void; const promise = new Promise<void>(resolve => { release = resolve }); return { promise, release } }
async function until(check: () => Promise<boolean> | boolean) {
  for (let count = 0; count < 600; count++) { if (await check()) return; await tick() }
  assert.fail('Synthetic integration operation did not finish within its bound')
}
class MemoryStore implements IntegrationPersistence {
  value: unknown = null
  failWrites = false
  async load() { return structuredClone(this.value) }
  async save(value: unknown) { if (this.failWrites) throw new Error('synthetic storage failure'); this.value = structuredClone(value) }
}
class SyntheticBackend implements IntegrationBackend {
  epoch = 1
  locked = false
  now: () => number = Date.now
  nativeApplications = new Map<string, IntegrationApplication>()
  nativeCredentials = new Map<string, string>()
  supportedOperations: IntegrationOperation[] = [...INTEGRATION_OPERATIONS]
  calls: IntegrationInput[] = []
  cancelCalls: string[] = []
  confirmedCancel = true
  queryGate?: () => Promise<void>
  queryEntered = false
  queryResult: Record<string, unknown> = { items: [{ id: CHAT }, { id: OTHER_CHAT }], nextCursor: 'native-page-2' }
  exportGate?: () => Promise<void>
  exportEntered = false
  exportState = 'completed'
  exportPayload: string | Buffer = payload
  async applications() { return structuredClone([...this.nativeApplications.values()]) }
  async create(draft: IntegrationApplicationDraft) {
    const app = { ...structuredClone(draft), id: randomUUID(), createdAt: this.now() }, token = `wfi_${randomBytes(32).toString('base64url')}`
    this.nativeApplications.set(app.id, app); this.nativeCredentials.set(app.id, token)
    return { application: structuredClone(app), token }
  }
  private authenticated(credential: string) {
    const id = [...this.nativeCredentials].find(([, token]) => token === credential)?.[0]
    const app = id && this.nativeApplications.get(id)
    if (!app) fail('UNAUTHORIZED', 401)
    if (app.revokedAt !== undefined || app.expiresAt <= this.now()) fail('AUTHORIZATION_REVOKED', 401)
    return app
  }
  async authenticate(credential: string) { return structuredClone(this.authenticated(credential)) }
  async revoke(id: string) { const app = this.nativeApplications.get(id); if (!app) fail('APPLICATION_NOT_FOUND', 404); app.revokedAt = this.now() }
  async admit(accountId: string, identity?: IntegrationIdentity) {
    const epoch = this.epoch
    const check = () => {
      if (accountId !== ACCOUNT || epoch !== this.epoch) fail('ACCOUNT_CONTEXT_CHANGED', 409)
      if (this.locked) fail('APPLICATION_LOCKED', 423)
      if (identity) {
        const app = this.authenticated(identity.credential)
        if (app.id !== identity.applicationId || app.accountId !== accountId) fail('UNAUTHORIZED', 401)
      }
    }
    check(); return { binding: String(epoch), check }
  }
  supported() { return this.supportedOperations }
  async query(_op: IntegrationOperation, _account: string, input: IntegrationInput, check: () => void) {
    this.queryEntered = true
    await this.queryGate?.()
    check(); this.calls.push(structuredClone(input)); return structuredClone(this.queryResult)
  }
  async startExport(_account: string, _input: IntegrationInput, directory: string, check: () => void) {
    check(); this.exportEntered = true
    await writeFile(join(directory, 'synthetic.txt'), this.exportPayload)
    await this.exportGate?.()
    return 'synthetic-native-export'
  }
  async watchExport(_id: string, check: () => void) {
    check(); return { state: this.exportState, progress: { messages: 1, mediaSaved: 0, mediaFailed: this.exportState === 'completed_with_errors' ? 1 : 0 } }
  }
  async cancelExport(id: string) { this.cancelCalls.push(id); return this.confirmedCancel }
}
async function ownedDirectory(t: TestContext, beforeCleanup?: () => Promise<void>) {
  const parent = await realpath(tmpdir()), root = await mkdtemp(join(parent, 'weflow-integration-test-'))
  t.after(async () => {
    try { await beforeCleanup?.() } finally {
      assert.equal(dirname(resolve(root)), parent)
      assert.ok(basename(root).startsWith('weflow-integration-test-'))
      assert.equal((await lstat(root)).isSymbolicLink(), false)
      // Tests unlink their deliberately created junctions before this final removal.
      await rm(root, { recursive: true })
    }
  })
  return root
}
function draft(now: number, extra: Partial<IntegrationApplicationDraft> = {}): IntegrationApplicationDraft {
  return { name: 'Synthetic reader', accountId: ACCOUNT, conversationIds: [CHAT], operations: [...INTEGRATION_OPERATIONS], expiresAt: now + 86_400_000, ...extra }
}
async function fixture(t: TestContext) {
  const store = new MemoryStore(), backend = new SyntheticBackend(), clock = { now: Date.now() }
  backend.now = () => clock.now
  const servers: IntegrationHttpServer[] = []
  let service: IntegrationService | undefined
  const root = await ownedDirectory(t, async () => { await Promise.all(servers.map(server => server.close())); await service?.shutdown() })
  const artifacts = new IntegrationArtifacts(join(root, 'exports'))
  service = new IntegrationService(store, backend, artifacts, () => clock.now)
  await service.configure(true, 17870); service.setActive(true)
  const app = await service.create(draft(clock.now))
  return { root, store, backend, clock, artifacts, service, app, servers }
}
const exportRequest = (key = 'synthetic-export') => ({ operation: 'exports.start', input: { conversationIds: [CHAT], format: 'txt', media: [] }, idempotencyKey: key })
const queryRequest = (key = 'synthetic-query') => ({ operation: 'messages.list', input: { conversationId: CHAT, limit: 1 }, idempotencyKey: key })
async function finished(service: IntegrationService, id: string) {
  let task: IntegrationTask | undefined
  await until(async () => { task = (await service.status()).tasks.find(item => item.id === id); return !!task && !['queued', 'running'].includes(task.state) })
  return task!
}

test('closed grants and queries refuse scope expansion and native escape fields', () => {
  const now = Date.now(), grant = applicationDraft(draft(now, { startTimeUnixMs: 1000, endTimeUnixMs: 2000 }), now)
  assert.throws(() => applicationDraft(draft(now, { conversationIds: [] }), now), code('INVALID_ARGUMENTS'))
  assert.throws(() => applicationDraft({ ...draft(now), token: 'caller-chosen' }, now), code('UNKNOWN_FIELD'))
  for (const field of ['accountId', 'outputDirectory', 'databasePath', 'key', 'sql']) {
    assert.throws(() => queryInput('messages.list', { conversationId: CHAT, [field]: 'forbidden' }, grant), code('UNKNOWN_FIELD'))
  }
  assert.throws(() => queryInput('messages.list', { conversationId: OTHER_CHAT }, grant), code('CONVERSATION_DENIED'))
  assert.throws(() => queryInput('messages.list', { conversationId: CHAT, startTimeUnixMs: 999 }, grant), code('TIME_RANGE_DENIED'))
  assert.throws(() => queryInput('messages.list', { conversationId: CHAT, endTimeUnixMs: 2001 }, grant), code('TIME_RANGE_DENIED'))
  assert.throws(() => queryInput('messages.list', { conversationId: CHAT, limit: 201 }, grant), code('INVALID_ARGUMENTS'))
  assert.throws(() => queryInput('messages.list', { conversationId: CHAT, startTimeUnixMs: 0 }, grant), code('INVALID_ARGUMENTS'))
  assert.equal(queryInput('contacts.list', { query: '' }, grant).query, undefined)
  assert.deepEqual(queryInput('messages.list', { conversationId: CHAT }, grant), { conversationId: CHAT, limit: 50, startTimeUnixMs: 1000, endTimeUnixMs: 2000 })
  assert.throws(() => queryInput('exports.start', { ...exportRequest().input, conversationIds: [CHAT, OTHER_CHAT] }, grant), code('CONVERSATION_DENIED'))
  assert.throws(() => queryInput('messages.list', { conversationId: CHAT }, { ...grant, operations: ['accounts.list'] }), code('SCOPE_DENIED'))
})

test('native-issued credentials are unique, absent from desktop records and bounded by expiry', async t => {
  const f = await fixture(t), another = await f.service.create(draft(f.clock.now))
  assert.notEqual(f.app.token, another.token)
  assert.equal(await f.service.authenticate(f.app.token), f.app.application.id)
  assert.equal(JSON.stringify(f.store.value).includes(f.app.token), false)
  assert.equal(JSON.stringify(await f.service.status()).includes('tokenHash'), false)
  await assert.rejects(f.service.authenticate('wfi_' + 'a'.repeat(43)), code('UNAUTHORIZED'))
  f.clock.now = f.app.application.expiresAt
  await assert.rejects(f.service.authenticate(f.app.token), code('AUTHORIZATION_REVOKED'))
})

test('capabilities intersect the grant with current backend support and lock state', async t => {
  const f = await fixture(t)
  f.backend.supportedOperations = ['accounts.list']
  const catalog = await f.service.catalog(f.app.application.id)
  assert.deepEqual(catalog.filter(item => item.available).map(item => item.operation), ['accounts.list'])
  await assert.rejects(f.service.query(f.app.application.id, 'messages.list', { conversationId: CHAT }), code('CAPABILITY_UNAVAILABLE'))
  f.backend.locked = true
  assert.ok((await f.service.catalog(f.app.application.id)).every(item => !item.available))
  await assert.rejects(f.service.admission(f.app.application.id), code('APPLICATION_LOCKED'))
})

test('pagination tokens cannot cross applications, query scopes, epochs, or expiry', async t => {
  const f = await fixture(t), id = f.app.application.id
  const first = await f.service.query(id, 'messages.list', { conversationId: CHAT, limit: 1 }) as { data: { nextCursor: string } }
  const cursor = first.data.nextCursor
  await f.service.query(id, 'messages.list', { conversationId: CHAT, limit: 1, cursor })
  assert.equal(f.backend.calls.at(-1)?.cursor, 'native-page-2')
  const second = await f.service.create(draft(f.clock.now))
  await assert.rejects(f.service.query(second.application.id, 'messages.list', { conversationId: CHAT, limit: 1, cursor }), code('CURSOR_INVALID'))
  await assert.rejects(f.service.query(id, 'messages.list', { conversationId: CHAT, limit: 2, cursor }), code('CURSOR_INVALID'))
  await assert.rejects(f.service.query(id, 'messages.list', { conversationId: CHAT, limit: 1, cursor: cursor + 'x' }), code('CURSOR_INVALID'))
  f.backend.epoch++
  await assert.rejects(f.service.query(id, 'messages.list', { conversationId: CHAT, limit: 1, cursor }), code('CURSOR_INVALID'))
  f.backend.epoch--; f.clock.now += 30 * 60_000
  await assert.rejects(f.service.query(id, 'messages.list', { conversationId: CHAT, limit: 1, cursor }), code('CURSOR_INVALID'))
})

test('conversation discovery filters ungranted rows', async t => {
  const f = await fixture(t)
  const result = await f.service.query(f.app.application.id, 'conversations.list', {}) as { data: { items: unknown[] } }
  assert.deepEqual(result.data.items, [{ id: CHAT }])
})

test('revocation between enqueue and backend send rejects the pending read', async t => {
  const f = await fixture(t), gate = latch(); f.backend.queryGate = () => gate.promise
  const read = f.service.query(f.app.application.id, 'messages.list', { conversationId: CHAT })
  const rejection = assert.rejects(read, code('AUTHORIZATION_REVOKED'))
  try { await until(() => f.backend.queryEntered); await f.service.revoke(f.app.application.id) }
  finally { gate.release() }
  await rejection
  assert.equal(f.backend.calls.length, 0)
})

test('account epoch change after a read starts blocks delivery', async t => {
  const f = await fixture(t), gate = latch(); f.backend.queryGate = () => gate.promise
  const rejection = assert.rejects(f.service.query(f.app.application.id, 'messages.list', { conversationId: CHAT }), code('ACCOUNT_CONTEXT_CHANGED'))
  try { await until(() => f.backend.queryEntered); f.backend.epoch++ } finally { gate.release() }
  await rejection
})

test('background reads have durable idempotent receipts and ownership isolation', async t => {
  const f = await fixture(t), id = f.app.application.id, second = await f.service.create(draft(f.clock.now))
  const [first, replay] = await Promise.all([f.service.submit(id, queryRequest()), f.service.submit(id, queryRequest())])
  assert.equal(first.id, replay.id)
  assert.equal((await finished(f.service, first.id)).state, 'completed')
  assert.equal(f.backend.calls.length, 1)
  await assert.rejects(f.service.submit(id, { ...queryRequest(), input: { conversationId: CHAT, limit: 2 } }), code('IDEMPOTENCY_CONFLICT'))
  await assert.rejects(f.service.task(second.application.id, first.id), code('TASK_NOT_FOUND'))
  await assert.rejects(f.service.cancel(first.id, second.application.id), code('TASK_NOT_FOUND'))
  const original = await f.service.task(id, first.id, true)
  await f.service.shutdown()
  const restarted = new IntegrationService(f.store, f.backend, f.artifacts, () => f.clock.now)
  t.after(() => restarted.shutdown()); await restarted.initialize(); restarted.setActive(true)
  await assert.rejects(restarted.task(id, first.id, true), code('UNAUTHORIZED'))
  await restarted.authenticate(f.app.token)
  assert.deepEqual(await restarted.task(id, first.id, true), original)
  assert.equal((await restarted.submit(id, queryRequest())).id, first.id)
})

test('restart interrupts unfinished work instead of executing it again', async t => {
  const f = await fixture(t), gate = latch(); f.backend.queryGate = () => gate.promise
  const job = await f.service.submit(f.app.application.id, queryRequest())
  try {
    await until(() => f.backend.queryEntered)
    const saved = new MemoryStore(); saved.value = structuredClone(f.store.value)
    const restartedBackend = new SyntheticBackend(), restarted = new IntegrationService(saved, restartedBackend, f.artifacts, () => f.clock.now)
    restartedBackend.nativeApplications = structuredClone(f.backend.nativeApplications)
    restartedBackend.nativeCredentials = structuredClone(f.backend.nativeCredentials)
    restartedBackend.now = () => f.clock.now
    t.after(() => restarted.shutdown()); await restarted.initialize(); restarted.setActive(true)
    const task = (await restarted.status()).tasks.find(item => item.id === job.id)!
    assert.equal(task.state, 'interrupted'); assert.equal(task.errorCode, 'DESKTOP_RESTARTED')
    assert.equal(restartedBackend.calls.length, 0)
    await restarted.authenticate(f.app.token)
    assert.equal((await restarted.submit(f.app.application.id, queryRequest())).id, job.id)
  } finally { gate.release() }
})

test('export receipts expose owned files, preserve partial status, and enforce revoke', async t => {
  const f = await fixture(t); f.backend.exportState = 'completed_with_errors'
  const id = f.app.application.id, job = await f.service.submit(id, exportRequest())
  assert.equal((await finished(f.service, job.id)).state, 'partial')
  const result = await f.service.task(id, job.id, true) as { files: Array<{ id: string; name: string; size: number }> }
  assert.equal(result.files.length, 1); assert.equal(result.files[0].name, 'synthetic.txt')
  assert.equal(JSON.stringify(result).includes(f.root), false)
  const opened = await f.service.file(id, job.id, result.files[0].id)
  try { assert.equal(await opened.file.readFile('utf8'), payload) } finally { await opened.file.close() }
  const another = await f.service.create(draft(f.clock.now))
  await assert.rejects(f.service.file(another.application.id, job.id, result.files[0].id), code('TASK_NOT_FOUND'))
  await f.service.revoke(id)
  await assert.rejects(f.service.file(id, job.id, result.files[0].id), code('AUTHORIZATION_REVOKED'))
  await until(async () => { try { await f.service.deleteTask(job.id); return true } catch (error) { if (code('TASK_STILL_STOPPING')(error)) return false; throw error } })
  await assert.rejects(lstat(join(f.root, 'exports', job.id)), { code: 'ENOENT' })
})

test('concurrent deletes reclaim an export once and report the missing task to the second caller', async t => {
  const f = await fixture(t), owner = f.app.application.id, job = await f.service.submit(owner, exportRequest())
  assert.equal((await finished(f.service, job.id)).state, 'completed')
  const directory = join(f.root, 'exports', job.id)
  assert.equal(await readFile(join(directory, 'synthetic.txt'), 'utf8'), payload)
  const results = await Promise.allSettled([f.service.deleteTask(job.id, owner), f.service.deleteTask(job.id, owner)])
  await assert.rejects(lstat(directory), { code: 'ENOENT' })
  assert.deepEqual((await f.service.status()).tasks, [])
  assert.deepEqual(results.map(result => result.status === 'fulfilled' ? 'deleted' : result.reason.message).sort(), ['TASK_NOT_FOUND', 'deleted'])
})

for (const action of ['delete', 'cancel'] as const) {
  test(`a locked account cannot ${action} a running task over HTTP`, async t => {
    const f = await serverFixture(t), gate = latch(); f.backend.queryGate = () => gate.promise
    const job = await f.service.submit(f.app.application.id, queryRequest())
    let response: HttpResult
    try {
      await until(() => f.backend.queryEntered)
      f.backend.locked = true
      const path = `/v1/tasks/${job.id}`
      response = action === 'delete' ? await call(f.url, f.app.token, path, undefined, {}, 'DELETE') : await call(f.url, f.app.token, `${path}/cancel`, {})
    } finally { f.backend.locked = false; gate.release() }
    assert.equal((await finished(f.service, job.id)).state, 'completed')
    assert.equal(response.status, 423); assert.equal(response.json.error.code, 'APPLICATION_LOCKED')
  })
}

test('native revocation denies owner deletion while desktop cleanup remains available', async t => {
  const f = await fixture(t), owner = f.app.application.id, job = await f.service.submit(owner, exportRequest())
  assert.equal((await finished(f.service, job.id)).state, 'completed')
  await f.backend.revoke(owner)
  const directory = join(f.root, 'exports', job.id)
  await assert.rejects(f.service.deleteTask(job.id, owner), code('AUTHORIZATION_REVOKED'))
  assert.equal(await readFile(join(directory, 'synthetic.txt'), 'utf8'), payload)
  assert.equal((await f.service.status()).tasks[0].id, job.id)
  await Promise.all([
    f.service.deleteTask(job.id),
    assert.rejects(f.service.deleteTask(job.id, owner), code('AUTHORIZATION_REVOKED'))
  ])
  await assert.rejects(lstat(directory), { code: 'ENOENT' })
})

test('a failed file check preserves the task and allows a later HTTP delete', async t => {
  const f = await serverFixture(t), job = await f.service.submit(f.app.application.id, exportRequest())
  assert.equal((await finished(f.service, job.id)).state, 'completed')
  const directory = join(f.root, 'exports', job.id), link = join(directory, 'forbidden-junction')
  const remove = () => call(f.url, f.app.token, `/v1/tasks/${job.id}`, undefined, {}, 'DELETE')
  await symlink(f.root, link, process.platform === 'win32' ? 'junction' : 'dir')
  try {
    const denied = await remove()
    assert.equal(denied.status, 503); assert.equal(denied.json.error.code, 'EXPORT_PATH_INVALID')
    assert.equal(await readFile(join(directory, 'synthetic.txt'), 'utf8'), payload)
    assert.equal((await f.service.status()).tasks[0].id, job.id)
  } finally { await unlink(link) }
  assert.deepEqual((await remove()).json, { deleted: true })
  await assert.rejects(lstat(directory), { code: 'ENOENT' })
})

for (const change of ['expiry', 'account switch'] as const) {
  test(`${change} during export validation preserves the file and task`, async t => {
    const f = await fixture(t), owner = f.app.application.id, job = await f.service.submit(owner, exportRequest())
    assert.equal((await finished(f.service, job.id)).state, 'completed')
    const path = join(f.root, 'exports', job.id, 'synthetic.txt')
    assert.equal(await readFile(path, 'utf8'), payload)
    const denied = assert.rejects(f.service.deleteTask(job.id, owner), code(change === 'expiry' ? 'AUTHORIZATION_REVOKED' : 'ACCOUNT_CONTEXT_CHANGED'))
    // Let admission finish and the asynchronous path checks start in this turn.
    await new Promise<void>(resolve => setImmediate(resolve))
    if (change === 'expiry') f.clock.now = f.app.application.expiresAt
    else f.backend.epoch++
    await denied
    assert.equal(await readFile(path, 'utf8'), payload)
    assert.equal((await f.service.status()).tasks[0].id, job.id)
  })
}

test('revoke while native export starts retains its identity and confirms cancellation before cleanup', async t => {
  const f = await fixture(t), gate = latch(); f.backend.exportGate = () => gate.promise
  const job = await f.service.submit(f.app.application.id, exportRequest())
  try { await until(() => f.backend.exportEntered); await f.service.revoke(f.app.application.id) } finally { gate.release() }
  assert.equal((await finished(f.service, job.id)).state, 'canceled')
  await until(() => f.backend.cancelCalls.length === 1)
  assert.deepEqual(f.backend.cancelCalls, ['synthetic-native-export'])
  await until(async () => { try { await f.service.deleteTask(job.id); return true } catch (error) { if (code('TASK_STILL_STOPPING')(error)) return false; throw error } })
})

test('stale native status cannot reopen delivery while a revoke is waiting', async t => {
  const f = await fixture(t), gate = latch(), nativeRevoke = f.backend.revoke.bind(f.backend)
  let entered = false
  f.backend.revoke = async id => { entered = true; await gate.promise; await nativeRevoke(id) }
  const check = await f.service.admission(f.app.application.id)
  const revocation = f.service.revoke(f.app.application.id)
  try {
    await until(() => entered)
    assert.notEqual((await f.service.status()).applications[0].revokedAt, undefined)
    assert.throws(check, code('AUTHORIZATION_REVOKED'))
    await assert.rejects(f.service.authenticate(f.app.token), code('AUTHORIZATION_REVOKED'))
  } finally { gate.release(); await revocation }
})

test('unconfirmed native cancellation keeps outputs and refuses deletion', async t => {
  const f = await fixture(t), gate = latch(); f.backend.exportGate = () => gate.promise; f.backend.confirmedCancel = false
  const job = await f.service.submit(f.app.application.id, exportRequest())
  try { await until(() => f.backend.exportEntered); await f.service.cancel(job.id) } finally { gate.release() }
  await until(async () => (await f.service.status()).tasks.find(item => item.id === job.id)?.state === 'interrupted')
  await assert.rejects(f.service.deleteTask(job.id), error => code('CANCELLATION_UNCONFIRMED')(error) || code('TASK_STILL_STOPPING')(error))
  assert.equal(await readFile(join(f.root, 'exports', job.id, 'synthetic.txt'), 'utf8'), payload)
  f.backend.confirmedCancel = true
  await until(async () => { try { await f.service.deleteTask(job.id); return true } catch (error) { if (code('TASK_STILL_STOPPING')(error)) return false; throw error } })
})

test('persistence failure disables existing credentials instead of continuing with memory-only authorization', async t => {
  const f = await fixture(t); f.store.failWrites = true
  await assert.rejects(f.service.revoke(f.app.application.id))
  await assert.rejects(f.service.authenticate(f.app.token), code('STORAGE_UNAVAILABLE'))
  assert.equal((await f.service.status()).errorCode, 'STORAGE_UNAVAILABLE')
})

test('native authority revocation denies cached results even before desktop metadata is refreshed', async t => {
  const f = await serverFixture(t), id = f.app.application.id
  const job = await f.service.submit(id, exportRequest())
  assert.equal((await finished(f.service, job.id)).state, 'completed')
  const result = await f.service.task(id, job.id, true) as { files: Array<{ id: string }> }
  // Simulates a separately persisted native revocation, without calling desktop revoke/status.
  await f.backend.revoke(id)
  await assert.rejects(f.service.task(id, job.id, true), code('AUTHORIZATION_REVOKED'))
  await assert.rejects(f.service.file(id, job.id, result.files[0].id), code('AUTHORIZATION_REVOKED'))
  await assert.rejects(f.service.authenticate(f.app.token), code('AUTHORIZATION_REVOKED'))
  assert.equal((await call(f.url, f.app.token, `/v1/tasks/${job.id}/files/${result.files[0].id}`)).status, 401)
})

test('OS cipher adapter encrypts whole records, replaces atomically, and rejects damaged storage', async t => {
  const root = await ownedDirectory(t), directory = join(root, 'store'), key = randomBytes(32)
  const cipher = {
    encrypt(value: string) { const nonce = randomBytes(12), cipher = createCipheriv('aes-256-gcm', key, nonce); return Buffer.concat([nonce, cipher.update(value, 'utf8'), cipher.final(), cipher.getAuthTag()]) },
    decrypt(value: Buffer) { const cipher = createDecipheriv('aes-256-gcm', key, value.subarray(0, 12)); cipher.setAuthTag(value.subarray(-16)); return Buffer.concat([cipher.update(value.subarray(12, -16)), cipher.final()]).toString('utf8') }
  }
  const store = new IntegrationFileStore(directory, cipher)
  assert.equal(await store.load(), null)
  await Promise.all([store.save({ marker: 'invented-private-record-a' }), store.save({ marker: 'invented-private-record-b' })])
  assert.deepEqual(await store.load(), { marker: 'invented-private-record-b' })
  assert.equal((await readFile(join(directory, 'registry.sealed'))).includes(Buffer.from('invented-private-record')), false)
  assert.deepEqual(await readdir(directory), ['registry.sealed'])
  await writeFile(join(directory, 'registry.sealed'), Buffer.from('corrupt synthetic ciphertext'))
  await assert.rejects(store.load(), code('STORAGE_UNAVAILABLE'))
})

test('artifact paths reject traversal, replaced files, and junctions without deleting their targets', async t => {
  const root = await ownedDirectory(t), artifacts = new IntegrationArtifacts(join(root, 'exports')), id = randomUUID()
  const directory = await artifacts.prepare(id)
  await writeFile(join(directory, 'synthetic.txt'), payload)
  const [file] = await artifacts.list(id)
  await assert.rejects(artifacts.open(id, { ...file, name: '../outside.txt' }), code('EXPORT_PATH_INVALID'))
  await writeFile(join(directory, 'synthetic.txt'), payload + 'changed')
  await assert.rejects(artifacts.open(id, file), code('EXPORT_CHANGED'))
  const target = join(root, 'kept-target'), link = join(directory, 'forbidden-junction')
  await mkdir(target); await writeFile(join(target, 'sentinel'), 'keep')
  await symlink(target, link, process.platform === 'win32' ? 'junction' : 'dir')
  try { await assert.rejects(artifacts.remove(id)); assert.equal(await readFile(join(target, 'sentinel'), 'utf8'), 'keep') }
  finally { await unlink(link) }
  await artifacts.remove(id)
})

type HttpResult = { status: number; headers: import('node:http').IncomingHttpHeaders; text: string; json: Record<string, any> }
async function call(baseUrl: string, token: string, path: string, body?: unknown, headers: Record<string, string> = {}, method?: string): Promise<HttpResult> {
  return new Promise((resolveCall, reject) => {
    const encoded = body === undefined ? undefined : JSON.stringify(body)
    const req = request(baseUrl + path, { method: method ?? (body === undefined ? 'GET' : 'POST'), headers: {
      authorization: `Bearer ${token}`, ...(encoded ? { 'content-type': 'application/json', 'content-length': String(Buffer.byteLength(encoded)) } : {}), ...headers
    } }, response => {
      const chunks: Buffer[] = []
      response.on('data', chunk => chunks.push(Buffer.from(chunk)))
      response.on('error', reject)
      response.on('end', () => { const text = Buffer.concat(chunks).toString('utf8'); let json = {}; try { json = JSON.parse(text) } catch {} resolveCall({ status: response.statusCode!, headers: response.headers, text, json }) })
    })
    req.setTimeout(5000, () => req.destroy(new Error('Synthetic HTTP request timed out')))
    req.on('error', reject); req.end(encoded)
  })
}
async function serverFixture(t: TestContext) {
  const f = await fixture(t), server = new IntegrationHttpServer(f.service); f.servers.push(server)
  await server.listen(0); return { ...f, server, url: server.baseUrl! }
}
test('real loopback HTTP rejects origin/host/token escapes and enforces closed queries', async t => {
  const f = await serverFixture(t), token = f.app.token
  assert.equal(new URL(f.url).hostname, '127.0.0.1')
  assert.equal((await call(f.url, token, '/v1/capabilities')).status, 200)
  assert.equal((await call(f.url, '', '/v1/capabilities')).status, 401)
  assert.equal((await call(f.url, token, '/v1/capabilities', undefined, { origin: 'https://synthetic.invalid' })).status, 403)
  assert.equal((await call(f.url, token, '/v1/capabilities', undefined, { host: 'synthetic.invalid' })).status, 403)
  assert.equal((await call(f.url, token, '/v1/capabilities?token=ignored')).status, 400)
  const forbidden = await call(f.url, token, '/v1/query', { operation: 'messages.list', input: { conversationId: CHAT, sql: 'synthetic' } })
  assert.equal(forbidden.status, 400); assert.equal(forbidden.json.error.code, 'UNKNOWN_FIELD')
  const response = await call(f.url, token, '/v1/query', { operation: 'messages.list', input: { conversationId: CHAT } })
  assert.equal(response.status, 200); assert.equal(response.headers['cache-control'], 'no-store')
  await f.service.revoke(f.app.application.id)
  assert.equal((await call(f.url, token, '/v1/capabilities')).status, 401)
})

test('real loopback HTTP export lifecycle supports receipt, polling, result, and authenticated download', async t => {
  const f = await serverFixture(t), started = await call(f.url, f.app.token, '/v1/tasks', exportRequest())
  assert.equal(started.status, 202)
  const id = String(started.json.id); assert.equal((await finished(f.service, id)).state, 'completed')
  assert.equal((await call(f.url, f.app.token, `/v1/tasks/${id}`)).json.state, 'completed')
  const result = await call(f.url, f.app.token, `/v1/tasks/${id}/result`)
  const path = `/v1/tasks/${id}/files/${result.json.files[0].id}`
  const downloaded = await call(f.url, f.app.token, path)
  assert.equal(downloaded.status, 200); assert.equal(downloaded.text, payload)
  assert.match(String(downloaded.headers['content-disposition']), /attachment/)
  const another = await f.service.create(draft(f.clock.now))
  assert.equal((await call(f.url, another.token, path)).status, 404)
  await f.service.revoke(f.app.application.id)
  assert.equal((await call(f.url, f.app.token, path)).status, 401)
})

test('a full task history is reported apart from the concurrency limit and its owner can clear it over HTTP', async t => {
  const f = await serverFixture(t), token = f.app.token, id = f.app.application.id
  const exported = await f.service.submit(id, exportRequest())
  assert.equal((await finished(f.service, exported.id)).state, 'completed')
  for (let index = 1; index < 100; index++) await finished(f.service, (await f.service.submit(id, queryRequest(`synthetic-${index}`))).id)

  const full = await call(f.url, token, '/v1/tasks', queryRequest('synthetic-overflow'))
  assert.equal(full.status, 409); assert.equal(full.json.error.code, 'TASK_HISTORY_FULL')
  assert.equal(full.headers['retry-after'], undefined)

  const path = `/v1/tasks/${exported.id}`, another = await f.service.create(draft(f.clock.now))
  assert.equal((await call(f.url, another.token, path, undefined, {}, 'DELETE')).status, 404)
  assert.equal((await call(f.url, token, `${path}/result`, undefined, {}, 'DELETE')).status, 405)
  assert.equal((await call(f.url, token, `${path}/result`)).status, 200)

  await until(async () => {
    const deleted = await call(f.url, token, path, undefined, {}, 'DELETE')
    if (deleted.status === 409 && deleted.json.error.code === 'TASK_STILL_STOPPING') return false
    assert.equal(deleted.status, 200); assert.deepEqual(deleted.json, { deleted: true }); return true
  })
  await assert.rejects(lstat(join(f.root, 'exports', exported.id)), { code: 'ENOENT' })
  assert.equal((await call(f.url, token, path)).status, 404)
  assert.equal((await call(f.url, token, '/v1/tasks', queryRequest('synthetic-overflow'))).status, 202)
})

test('too many unfinished tasks stay a retryable limit', async t => {
  const f = await serverFixture(t), gate = latch(); f.backend.queryGate = () => gate.promise
  try {
    for (let index = 0; index < 4; index++) await f.service.submit(f.app.application.id, queryRequest(`synthetic-${index}`))
    const limited = await call(f.url, f.app.token, '/v1/tasks', queryRequest('synthetic-overflow'))
    assert.equal(limited.status, 429); assert.equal(limited.json.error.code, 'TASK_LIMIT')
    assert.equal(limited.headers['retry-after'], '5')
  } finally { gate.release() }
})

test('MCP clients can delete their own finished task and no one else\'s', async t => {
  const f = await serverFixture(t), job = await f.service.submit(f.app.application.id, queryRequest())
  assert.equal((await finished(f.service, job.id)).state, 'completed')
  const another = await f.service.create(draft(f.clock.now))
  const connect = async (token: string) => {
    const accept = { accept: 'application/json, text/event-stream' }
    const initialized = await call(f.url, token, '/mcp', { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'synthetic-client', version: '1' } } }, accept)
    const headers = { ...accept, 'mcp-session-id': String(initialized.headers['mcp-session-id']), 'mcp-protocol-version': '2025-11-25' }
    await call(f.url, token, '/mcp', { jsonrpc: '2.0', method: 'notifications/initialized' }, headers)
    return (method: string, params: unknown) => call(f.url, token, '/mcp', { jsonrpc: '2.0', id: 2, method, params }, headers)
  }
  const owner = await connect(f.app.token), stranger = await connect(another.token)
  const remove = { name: 'task_delete', arguments: { taskId: job.id } }
  const listed = await owner('tools/list', {})
  assert.equal(listed.json.result.tools.find((tool: { name: string }) => tool.name === 'task_delete').annotations.destructiveHint, true)
  const denied = await stranger('tools/call', remove)
  assert.equal(denied.json.result.isError, true); assert.equal(denied.json.result.content[0].text, 'TASK_NOT_FOUND')
  await until(async () => {
    const { result } = (await owner('tools/call', remove)).json
    if (result.isError && result.content[0].text === 'TASK_STILL_STOPPING') return false
    assert.deepEqual(result.structuredContent, { deleted: true }); return true
  })
  assert.equal((await f.service.status()).tasks.length, 0)
})

test('MCP initialization, discovery, tool calls, session isolation, and protocol checks use the live HTTP transport', async t => {
  const f = await serverFixture(t), token = f.app.token, accept = { accept: 'application/json, text/event-stream' }
  const initialized = await call(f.url, token, '/mcp', { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'synthetic-client', version: '1' } } }, accept)
  assert.equal(initialized.status, 200); assert.equal(initialized.json.result.protocolVersion, '2025-11-25')
  const headers = { ...accept, 'mcp-session-id': String(initialized.headers['mcp-session-id']), 'mcp-protocol-version': '2025-11-25' }
  const early = await call(f.url, token, '/mcp', { jsonrpc: '2.0', id: 2, method: 'tools/list' }, headers)
  assert.equal(early.json.error.code, -32000)
  assert.equal((await call(f.url, token, '/mcp', { jsonrpc: '2.0', method: 'notifications/initialized' }, headers)).status, 202)
  const listed = await call(f.url, token, '/mcp', { jsonrpc: '2.0', id: 3, method: 'tools/list' }, headers)
  const names = listed.json.result.tools.map((tool: { name: string }) => tool.name)
  assert.ok(names.includes('messages_list')); assert.ok(names.includes('query_start')); assert.equal(names.includes('exports_start'), false)
  const read = await call(f.url, token, '/mcp', { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'messages_list', arguments: { conversationId: CHAT } } }, headers)
  assert.equal(read.json.result.isError, false); assert.equal(read.json.result.structuredContent.operation, 'messages.list')
  const forbidden = await call(f.url, token, '/mcp', { jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'messages_list', arguments: { conversationId: OTHER_CHAT } } }, headers)
  assert.equal(forbidden.json.result.isError, true)
  const another = await f.service.create(draft(f.clock.now))
  assert.equal((await call(f.url, another.token, '/mcp', { jsonrpc: '2.0', id: 6, method: 'tools/list' }, headers)).status, 404)
  assert.equal((await call(f.url, token, '/mcp', { jsonrpc: '2.0', id: 7, method: 'tools/list' }, { ...headers, 'mcp-protocol-version': 'invalid' })).status, 400)
  assert.equal((await call(f.url, token, '/mcp', undefined, headers)).status, 405)
})

test('live HTTP bounds per-application concurrency before allowing another backend call', async t => {
  const f = await serverFixture(t), gate = latch(); let entered = 0
  f.backend.queryGate = async () => { entered++; await gate.promise }
  const body = { operation: 'messages.list', input: { conversationId: CHAT } }
  const first = call(f.url, f.app.token, '/v1/query', body), second = call(f.url, f.app.token, '/v1/query', body)
  try { await until(() => entered === 2); assert.equal((await call(f.url, f.app.token, '/v1/query', body)).status, 429) }
  finally { gate.release() }
  assert.equal((await first).status, 200); assert.equal((await second).status, 200)
})

test('live HTTP bounds native authentication before application identity is known', async t => {
  const f = await serverFixture(t), gate = latch(), authenticate = f.backend.authenticate.bind(f.backend)
  let entered = 0
  f.backend.authenticate = async token => { entered++; await gate.promise; return authenticate(token) }
  const pending = Array.from({ length: 8 }, () => call(f.url, f.app.token, '/v1/capabilities'))
  try {
    await until(() => entered === 8)
    assert.equal((await call(f.url, f.app.token, '/v1/capabilities')).status, 429)
    assert.equal(entered, 8)
  } finally { gate.release(); await Promise.all(pending) }
})

test('loopback transport benchmark records 100 pages and an 8 MiB download without unstable timing thresholds', async t => {
  const f = await serverFixture(t), latencies: number[] = [], pages = 100
  let cursor = ''
  const start = performance.now()
  for (let index = 0; index < pages; index++) {
    const before = performance.now()
    const response = await call(f.url, f.app.token, '/v1/query', { operation: 'messages.list', input: { conversationId: CHAT, limit: 1, ...(cursor ? { cursor } : {}) } })
    latencies.push(performance.now() - before)
    assert.equal(response.status, 200)
    cursor = String(response.json.data.nextCursor)
  }
  const pageElapsed = performance.now() - start, sorted = [...latencies].sort((a, b) => a - b)
  const bytes = 8 * 1024 * 1024
  f.backend.exportPayload = Buffer.alloc(bytes, 120)
  const receipt = await call(f.url, f.app.token, '/v1/tasks', exportRequest('synthetic-throughput'))
  assert.equal(receipt.status, 202)
  const id = String(receipt.json.id)
  assert.equal((await finished(f.service, id)).state, 'completed')
  const result = await call(f.url, f.app.token, `/v1/tasks/${id}/result`)
  assert.equal(result.json.files[0].size, bytes)
  const downloadStart = performance.now()
  const response = await call(f.url, f.app.token, `/v1/tasks/${id}/files/${result.json.files[0].id}`)
  const downloadElapsed = performance.now() - downloadStart
  assert.equal(response.status, 200); assert.equal(Buffer.byteLength(response.text), bytes)
  const rounded = (value: number) => Number(value.toFixed(3))
  // The quiet runner retains this measurement only in its private output channel.
  // Synthetic backend timing does not claim native/database or packaged-app speed.
  console.log(JSON.stringify({ schema: 'weflow-lite.integration.transport-benchmark.v1', syntheticBackend: true,
    pages, pageElapsedMs: rounded(pageElapsed), pageP50Ms: rounded(sorted[49]), pageP95Ms: rounded(sorted[94]),
    pagesPerSecond: rounded(pages * 1000 / pageElapsed), downloadBytes: bytes,
    downloadElapsedMs: rounded(downloadElapsed), downloadMiBPerSecond: rounded(8 * 1000 / downloadElapsed) }))
})

test('Engine adapter preserves request guards, bounds, DTO projection, and selected-account admission', async () => {
  let epoch = 1, locked = false, unsupported = -1
  const identity = { applicationId: randomUUID(), credential: `wfi_${randomBytes(32).toString('base64url')}` }
  const now = Date.now(), nativeGrant = { ...draft(now), conversationIds: [CHAT], allConversations: false, expiresAt: BigInt(now + 86_400_000) }
  const nativeApplication = { id: identity.applicationId, createdAt: BigInt(now), grant: nativeGrant }
  const sent: Record<string, any>[] = []
  const engine = {
    integrationSupports: (ids: readonly number[]) => !ids.includes(unsupported), diagnosticSnapshot: () => ({ generation: 1 }), getStatus: () => ({ state: 'ready' }),
    getApplicationLockStatus: async () => ({ locked }),
    dispatchIntegrationFrame: async (frame: Record<string, any>, check: () => void) => {
      check(); sent.push(frame)
      if (frame.createIntegrationApplication) return { createIntegrationApplication: { application: nativeApplication, credential: identity.credential } }
      if (frame.listIntegrationApplications) return { listIntegrationApplications: { applications: [nativeApplication] } }
      if (frame.authenticateIntegrationApplication) return { authenticateIntegrationApplication: { application: nativeApplication, activeHandleGeneration: 9n } }
      if (frame.revokeIntegrationApplication) return { revokeIntegrationApplication: { revoked: true } }
      if (frame.listAccounts) return { listAccounts: { accounts: [{ id: ACCOUNT, selected: true, ready: true, activeHandleGeneration: 9, displayName: 'Synthetic', databasePath: 'never-projected' }] } }
      if (frame.listMessages) return { listMessages: { items: [{ id: 'synthetic-message', conversationId: CHAT, sentAtUnixMs: 1000n, senderId: 'synthetic-sender', kind: 1, text: 'Invented example', direction: 1, voiceTranscript: '', sourceToken: 'never-projected', mediaPath: 'never-projected' }], nextCursor: new Uint8Array() } }
      if (frame.listContacts) return { listContacts: { response: { items: [{ username: 'synthetic-contact', displayName: 'Synthetic', alias: '', remark: '', nickname: '', avatarPath: 'never-projected' }] } } }
      throw new Error('Unexpected synthetic frame')
    }
  }
  const adapter = integrationEngine(engine as unknown as EngineClient, () => undefined, () => epoch)
  assert.equal((await adapter.create(draft(now))).token, identity.credential)
  assert.equal(sent.at(-1)?.createIntegrationApplication.grant.allConversations, false)
  assert.equal((await adapter.applications())[0].id, identity.applicationId)
  assert.equal((await adapter.authenticate(identity.credential)).id, identity.applicationId)
  await adapter.revoke(identity.applicationId)
  assert.equal(sent.at(-1)?.revokeIntegrationApplication.applicationId, identity.applicationId)
  assert.equal(adapter.supported().length, INTEGRATION_OPERATIONS.length)
  unsupported = 154; assert.equal(adapter.supported().length, 0); unsupported = -1
  const admission = await adapter.admit(ACCOUNT, identity)
  assert.equal(sent.at(-1)?.authenticateIntegrationApplication.credential, identity.credential)
  assert.equal(admission.binding, '1:1:9')
  const result = await adapter.query('messages.list', ACCOUNT, { conversationId: CHAT, startTimeUnixMs: 1000, endTimeUnixMs: 1000, limit: 1 }, admission.check, identity)
  assert.deepEqual(sent.at(-1)?.integration, identity)
  assert.equal(sent.at(-1)?.listMessages.afterUnixMs, 999n)
  assert.equal(sent.at(-1)?.listMessages.beforeUnixMs, 1001n)
  assert.equal(sent.at(-1)?.listMessages.deferMedia, true)
  assert.equal(JSON.stringify(result).includes('never-projected'), false)
  await adapter.query('contacts.list', ACCOUNT, { limit: 1, cursor: '17' }, admission.check, identity)
  assert.equal(sent.at(-1)?.listContacts.offset, 17)
  await assert.rejects(adapter.query('messages.list', ACCOUNT, { conversationId: OTHER_CHAT }, admission.check, identity), code('BACKEND_SCOPE_MISMATCH'))
  epoch++; assert.throws(admission.check, code('ACCOUNT_CONTEXT_CHANGED'))
  locked = true; await assert.rejects(adapter.admit(ACCOUNT), code('APPLICATION_LOCKED'))
})
