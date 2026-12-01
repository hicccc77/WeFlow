import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ChatExportJobRequest, ChatExportJobSnapshot } from '../../shared/chat-export-v2.ts'

type Receipt = { destinationPath: string; format: string; itemCount: number }
type Call = { accountId: string; conversationId: string; format: string; destinationPath: string; includeMedia: boolean; range: unknown; resolve(): void; reject(error: Error): void }
const calls: Call[] = []
const conversations = {
  export: (accountId: string, conversationId: string, format: string, destinationPath: string, includeMedia: boolean, range: unknown) =>
    new Promise<Receipt>((resolve, reject) => {
      calls.push({ accountId, conversationId, format, destinationPath, includeMedia, range, resolve: () => resolve({ destinationPath, format, itemCount: 3 }), reject })
    })
}
const weflowLite: { conversations: typeof conversations; chatExport?: unknown } = { conversations }
;(globalThis as { window?: unknown }).window = { weflowLite }
const store = await import('./features/export/export-tasks.ts')

const tick = async (times = 4) => { for (let index = 0; index < times; index++) await new Promise(resolve => setImmediate(resolve)) }
const spec = (accountId: string, names: string[], extra: Partial<import('./features/export/export-tasks.ts').ExportTaskSpec> = {}) => ({
  accountId, scope: `${accountId}:1`, conversations: names.map(name => ({ id: `wxid_${name}`, name })), format: 'xlsx', directory: 'E:\\导出',
  range: {}, rangeLabel: '全部时间', includeMedia: false, ...extra
})
const find = (id: string, accountId: string) => store.exportTasksOf(accountId).find(task => task.id === id)!

test('tasks of the current engine queue and run one conversation at a time into their own folders', async () => {
  const now = new Date(2026, 9, 5, 15, 30, 12)
  const first = store.enqueueExportTask(spec('acc-q', ['Alice']), now)
  const second = store.enqueueExportTask(spec('acc-q', ['Bob', 'Bob']), now)
  assert.equal(first.folder, 'E:\\导出\\Alice-20261005-153012')
  assert.equal(second.folder, 'E:\\导出\\WeFlow导出-20261005-153012')
  assert.deepEqual(second.rows.map(row => row.destinationPath), [`${second.folder}\\0001-Bob.xlsx`, `${second.folder}\\0002-Bob.xlsx`])
  assert.equal(first.content, '仅消息')
  await tick()
  assert.equal(calls.length, 1, 'one request at a time')
  assert.equal(calls[0].destinationPath, 'E:\\导出\\Alice-20261005-153012\\Alice.xlsx')
  assert.equal(find(second.id, 'acc-q').state, 'queued')
  calls.shift()!.resolve(); await tick()
  assert.equal(find(first.id, 'acc-q').state, 'done')
  assert.equal(find(first.id, 'acc-q').rows[0].receipt?.itemCount, 3)
  assert.equal(find(second.id, 'acc-q').state, 'running', 'the next task starts once the first is done')
  calls.shift()!.resolve(); await tick()
  calls.shift()!.resolve(); await tick()
  assert.deepEqual(find(second.id, 'acc-q').rows.map(row => row.state), ['completed', 'completed'])
  store.clearFinishedExportTasks('acc-q')
  assert.equal(store.exportTasksOf('acc-q').length, 0)
})

test('an unknown result holds the queue until the user checked it, and is never cleared away', async () => {
  const first = store.enqueueExportTask(spec('acc-u', ['A', 'B']))
  const second = store.enqueueExportTask(spec('acc-u', ['C']))
  await tick()
  calls.shift()!.reject(new Error('ENGINE_REQUEST_TIMEOUT')); await tick()
  assert.deepEqual(find(first.id, 'acc-u').rows.map(row => row.state), ['failed', 'stopped'], 'a timeout stops the rest of its task')
  assert.equal(store.exportTaskBlocking(find(first.id, 'acc-u')), true)
  assert.equal(calls.length, 0)
  assert.equal(find(second.id, 'acc-u').state, 'queued', 'the next task waits')
  store.clearFinishedExportTasks('acc-u'); store.removeExportTask(first.id)
  assert.ok(find(first.id, 'acc-u'), 'a result waiting for a check stays')
  store.acknowledgeExportTask(first.id); await tick()
  assert.equal(calls.length, 1)
  assert.equal(calls[0].conversationId, 'wxid_C')
  calls.shift()!.resolve(); await tick()
  store.clearFinishedExportTasks('acc-u')
  assert.equal(store.exportTasksOf('acc-u').length, 0)
})

test('stopping skips what has not started; another scope stops the rest of every other task', async () => {
  const running = store.enqueueExportTask(spec('acc-s', ['A', 'B']))
  const queued = store.enqueueExportTask(spec('acc-s', ['C']))
  await tick()
  store.stopExportTask(queued.id)
  assert.equal(find(queued.id, 'acc-s').state, 'done')
  assert.deepEqual(find(queued.id, 'acc-s').rows.map(row => row.state), ['stopped'])
  store.stopExportTasksOutside('acc-other:1')
  assert.equal(find(running.id, 'acc-s').state, 'stopping')
  calls.shift()!.resolve(); await tick()
  assert.deepEqual(find(running.id, 'acc-s').rows.map(row => row.state), ['completed', 'stopped'], 'the conversation being written finishes')
  assert.equal(calls.length, 0)
  store.clearFinishedExportTasks('acc-s')
})

test('the v2 engine runs each task as an Engine job and reports its items as rows', async () => {
  const listeners = new Map<string, (snapshot: ChatExportJobSnapshot) => void>()
  const started: ChatExportJobRequest[] = []
  const canceled: string[] = []
  weflowLite.chatExport = {
    capabilities: async () => null,
    start: async (request: ChatExportJobRequest) => { started.push(request); return { jobId: `job-${started.length}` } },
    list: async () => [],
    watch: (jobId: string, listener: (snapshot: ChatExportJobSnapshot) => void) => { listeners.set(jobId, listener); return () => { listeners.delete(jobId) } },
    cancel: async (jobId: string) => { canceled.push(jobId) }
  }
  try {
    const task = store.enqueueExportTask(spec('acc-v2', ['Alice', 'Bob'], { engine: { messageTypes: ['text'], media: ['image'], voiceTranscripts: true } }))
    assert.equal(task.folder, '', 'the engine names its own folder')
    await tick()
    assert.deepEqual(started[0], { accountId: 'acc-v2', conversationIds: ['wxid_Alice', 'wxid_Bob'], format: 'xlsx', outputDirectory: 'E:\\导出', range: {}, voiceTranscripts: true, media: ['image'], messageTypes: ['text'] })
    assert.equal(calls.length, 0, 'the current engine is not used')
    const job = (state: ChatExportJobSnapshot['state'], items: ChatExportJobSnapshot['items']): ChatExportJobSnapshot => ({
      jobId: 'job-1', accountId: 'acc-v2', state, format: 'xlsx', directory: 'E:\\导出\\WeFlow导出-20261005-153012', createdAtUnixMs: '1', updatedAtUnixMs: '2', items
    })
    listeners.get('job-1')!(job('running', [
      { conversationId: 'wxid_Alice', name: 'Alice', state: 'completed', messagesDone: 120, mediaSaved: 4, mediaFailed: 1, path: 'E:\\导出\\WeFlow导出-20261005-153012\\0001-Alice\\Alice.xlsx', mediaManifestPath: 'E:\\m.json' },
      { conversationId: 'wxid_Bob', name: 'Bob', state: 'running', phase: 'reading', messagesDone: 50, messagesTotal: 200, mediaSaved: 0, mediaFailed: 0 }
    ]))
    let current = find(task.id, 'acc-v2')
    assert.equal(current.folder, 'E:\\导出\\WeFlow导出-20261005-153012')
    assert.deepEqual(current.rows[0].receipt, { destinationPath: 'E:\\导出\\WeFlow导出-20261005-153012\\0001-Alice\\Alice.xlsx', format: 'xlsx', itemCount: 120, mediaManifestPath: 'E:\\m.json', mediaIncluded: 4, mediaFailed: 1 })
    assert.equal(current.rows[1].phase, 'reading')
    store.stopExportTask(task.id)
    assert.deepEqual(canceled, ['job-1'])
    listeners.get('job-1')!(job('canceled', [
      { conversationId: 'wxid_Alice', name: 'Alice', state: 'completed', messagesDone: 120, mediaSaved: 4, mediaFailed: 1, path: 'E:\\a.xlsx' },
      { conversationId: 'wxid_Bob', name: 'Bob', state: 'canceled', messagesDone: 50, mediaSaved: 0, mediaFailed: 0 }
    ]))
    current = find(task.id, 'acc-v2')
    assert.equal(current.state, 'done')
    assert.equal(current.outcome, 'canceled')
    assert.equal(current.errorCode, undefined)
    assert.deepEqual(current.rows.map(row => row.state), ['completed', 'stopped'])
    assert.equal(listeners.has('job-1'), false, 'a finished job is no longer watched')
    store.clearFinishedExportTasks('acc-v2')
    const restored: ChatExportJobSnapshot = { ...job('running', [{ conversationId: 'wxid_Z', name: 'Zed', state: 'running', messagesDone: 0, mediaSaved: 0, mediaFailed: 0 }]), jobId: 'job-9' }
    ;(weflowLite.chatExport as { list(): Promise<ChatExportJobSnapshot[]> }).list = async () => [restored]
    await store.restoreEngineTasks('acc-v2', 'acc-v2:2')
    await store.restoreEngineTasks('acc-v2', 'acc-v2:2')
    const back = store.exportTasksOf('acc-v2')
    assert.equal(back.length, 1, 'a job comes back once')
    assert.equal(back[0].title, 'Zed')
    assert.ok(listeners.has('job-9'))
    listeners.get('job-9')!({ ...restored, state: 'failed', errorCode: 'ACCOUNT_SWITCHED', items: [] })
    assert.equal(store.exportTasksOf('acc-v2')[0].errorCode, 'ACCOUNT_SWITCHED', 'the code is kept; the card words it')
    store.clearFinishedExportTasks('acc-v2')
  } finally {
    delete weflowLite.chatExport
  }
})

test('a watch that stays silent is read back from the job list, and a job the Engine lost ends', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let jobs: ChatExportJobSnapshot[] = []
  weflowLite.chatExport = {
    capabilities: async () => null,
    start: async () => ({ jobId: `job-s${jobs.length}` }),
    list: async () => jobs,
    watch: () => () => undefined,
    cancel: async () => undefined
  }
  try {
    const first = store.enqueueExportTask(spec('acc-w', ['Ann'], { engine: { media: [], voiceTranscripts: false } }))
    await tick()
    jobs = [{ jobId: 'job-s0', accountId: 'acc-w', state: 'completed', format: 'xlsx', directory: 'E:\\导出\\WeFlow导出-1', createdAtUnixMs: '1', updatedAtUnixMs: '2',
      items: [{ conversationId: 'wxid_Ann', name: 'Ann', state: 'completed', messagesDone: 9, mediaSaved: 0, mediaFailed: 0, path: 'E:\\x.xlsx' }] }]
    t.mock.timers.tick(store.WATCH_SILENCE_MS)
    await tick()
    assert.equal(find(first.id, 'acc-w').state, 'done', 'the list answered for the silent watch')
    assert.equal(find(first.id, 'acc-w').rows[0].receipt?.itemCount, 9)
    jobs = []
    const second = store.enqueueExportTask(spec('acc-w', ['Bea'], { engine: { media: [], voiceTranscripts: false } }))
    await tick()
    t.mock.timers.tick(store.WATCH_SILENCE_MS)
    await tick()
    const lost = find(second.id, 'acc-w')
    assert.equal(lost.state, 'done')
    assert.equal(lost.errorCode, 'CHAT_EXPORT_JOB_NOT_FOUND')
    assert.deepEqual(lost.rows.map(row => row.state), ['stopped'], 'what had not finished did not finish')
    store.clearFinishedExportTasks('acc-w')
  } finally {
    delete weflowLite.chatExport
  }
})

test('2737 selected conversations export in six serial jobs with every option and receipt retained', async () => {
  const started: ChatExportJobRequest[] = []
  const listeners = new Map<string, (snapshot: ChatExportJobSnapshot) => void>()
  const jobs: ChatExportJobSnapshot[] = []
  weflowLite.chatExport = {
    start: async (request: ChatExportJobRequest) => { started.push(request); return { jobId: `batch-${started.length}` } },
    watch: (id: string, listener: (snapshot: ChatExportJobSnapshot) => void) => { listeners.set(id, listener); return () => { listeners.delete(id) } },
    list: async () => jobs, cancel: async () => undefined
  }
  try {
    const input = spec('acc-many', Array.from({ length: 2737 }, (_, i) => `Fictional-${i}`), {
      format: 'sql', maxConversationsPerJob: 500, range: { startTimeUnixMs: '1000' },
      engine: { messageTypes: ['image', 'voice'], media: ['image', 'voice'], voiceTranscripts: true },
      options: { outputLayout: 'fixed', conflictPolicy: 'overwrite', displayNamePreference: 'remark', avatars: true }
    })
    const task = store.enqueueExportTask(input)
    for (let i = 0; i < 6; i++) {
      await tick()
      assert.equal(started.length, i + 1, 'only the current batch has been submitted')
      const { conversationIds, ...options } = started[i]
      assert.deepEqual(conversationIds, input.conversations.slice(i * 500, (i + 1) * 500).map(item => item.id))
      assert.deepEqual(options, { accountId: input.accountId, format: 'sql', outputDirectory: input.directory, range: input.range,
        messageTypes: ['image', 'voice'], media: ['image', 'voice'], voiceTranscripts: true, ...input.options })
      const current = find(task.id, input.accountId)
      assert.equal(current.rows.length, 2737)
      assert.deepEqual(current.batch, { index: i + 1, total: 6 })
      const snapshot: ChatExportJobSnapshot = { jobId: `batch-${i + 1}`, accountId: input.accountId, state: i === 0 ? 'completed_with_errors' : 'completed',
        format: 'sql', directory: `E:\\batch-${i}`, createdAtUnixMs: '1', updatedAtUnixMs: '2', items: conversationIds.map(id => ({
          conversationId: id, name: id, state: 'completed', messagesDone: 3, mediaSaved: 2, mediaFailed: i === 0 ? 1 : 0, path: `E:\\batch-${i}\\${id}.sql`
        })) }
      const deliver = listeners.get(snapshot.jobId)!
      jobs.push(snapshot)
      deliver(snapshot)
      deliver(snapshot) // A late terminal snapshot cannot resubmit the next batch.
      await store.restoreEngineTasks(input.accountId, input.scope)
      assert.equal(store.exportTasksOf(input.accountId).length, 1, 'restoring never duplicates earlier batches')
    }
    await tick()
    const done = find(task.id, input.accountId)
    assert.equal(done.state, 'done')
    assert.equal(done.outcome, 'completed_with_errors', 'an earlier attachment failure remains visible')
    assert.equal(done.rows.filter(row => row.state === 'completed').length, 2737)
    assert.equal(done.rows[0].receipt?.destinationPath, 'E:\\batch-0\\wxid_Fictional-0.sql')
    assert.equal(done.rows.at(-1)?.receipt?.destinationPath, 'E:\\batch-5\\wxid_Fictional-2736.sql')
    assert.deepEqual(started.map(job => job.conversationIds.length), [500, 500, 500, 500, 500, 237])
    assert.equal(calls.length, 0, 'never falls back to the old per-conversation exporter')
    assert.equal(listeners.size, 0)
    store.clearFinishedExportTasks(input.accountId)
  } finally { delete weflowLite.chatExport }
})

for (const ending of ['cancel', 'failed', 'start-timeout'] as const) test(`a batched export preserves completed files and stops later batches on ${ending}`, async () => {
  const started: ChatExportJobRequest[] = [], canceled: string[] = []
  const listeners = new Map<string, (snapshot: ChatExportJobSnapshot) => void>()
  weflowLite.chatExport = {
    start: async (request: ChatExportJobRequest) => {
      started.push(request)
      if (ending === 'start-timeout' && started.length === 2) throw Error('ENGINE_REQUEST_TIMEOUT')
      return { jobId: `stop-${started.length}` }
    },
    watch: (id: string, listener: (snapshot: ChatExportJobSnapshot) => void) => { listeners.set(id, listener); return () => { listeners.delete(id) } },
    cancel: async (id: string) => { canceled.push(id) }, list: async () => []
  }
  const accountId = `acc-batch-${ending}`
  try {
    const task = store.enqueueExportTask(spec(accountId, ['A', 'B', 'C'], { maxConversationsPerJob: 1, engine: { media: ['image'], voiceTranscripts: false } }))
    await tick()
    const finish = (index: number, state: ChatExportJobSnapshot['state']) => listeners.get(`stop-${index}`)!({ jobId: `stop-${index}`, accountId,
      state, format: 'xlsx', directory: 'E:\\batch', createdAtUnixMs: '1', updatedAtUnixMs: '2', items: [{
        conversationId: started[index - 1].conversationIds[0], name: 'Fictional', state: state === 'completed' ? 'completed' : state === 'failed' ? 'failed' : 'canceled',
        messagesDone: 3, mediaSaved: 1, mediaFailed: 0, path: 'E:\\batch\\saved.xlsx'
      }] })
    finish(1, 'completed'); await tick()
    assert.equal(started.length, 2)
    if (ending === 'cancel') {
      store.stopExportTasksOutside('another-account:2')
      assert.deepEqual(canceled, ['stop-2'])
      finish(2, 'canceled')
    } else if (ending === 'failed') finish(2, 'failed')
    await tick()
    const done = find(task.id, accountId)
    assert.equal(done.state, 'done')
    assert.ok(done.rows[0].receipt, 'an earlier accepted result stays intact')
    assert.equal(done.rows[2].state, 'stopped')
    assert.equal(started.length, 2, 'the third batch never starts')
    if (ending === 'start-timeout') assert.match(done.error!, /尚未确认导出任务是否已开始/)
    store.clearFinishedExportTasks(accountId)
  } finally { delete weflowLite.chatExport }
})

test('terminal snapshots delivered during watch registration continue batches once and dispose every watcher', async () => {
  const requests: ChatExportJobRequest[] = [], unwatched: string[] = []
  weflowLite.chatExport = {
    start: async (request: ChatExportJobRequest) => { requests.push(request); return { jobId: `immediate-${requests.length}` } },
    watch: (jobId: string, listener: (snapshot: ChatExportJobSnapshot) => void) => {
      const request = requests.at(-1)!
      listener({ jobId, accountId: request.accountId, state: 'completed', format: request.format, directory: 'E:\\immediate', createdAtUnixMs: '1', updatedAtUnixMs: '2',
        items: request.conversationIds.map(id => ({ conversationId: id, name: id, state: 'completed', messagesDone: 1, mediaSaved: 0, mediaFailed: 0, path: `E:\\immediate\\${id}.xlsx` })) })
      return () => { unwatched.push(jobId) }
    }, list: async () => [], cancel: async () => undefined
  }
  try {
    const task = store.enqueueExportTask(spec('acc-immediate', ['A', 'B', 'C'], { maxConversationsPerJob: 2, engine: { media: [], voiceTranscripts: false } }))
    await tick()
    const done = find(task.id, task.accountId)
    assert.equal(done.state, 'done')
    assert.deepEqual(done.rows.map(row => row.state), ['completed', 'completed', 'completed'])
    assert.equal(requests.length, 2)
    assert.deepEqual(unwatched, ['immediate-1', 'immediate-2'])
    store.clearFinishedExportTasks(task.accountId)
  } finally { delete weflowLite.chatExport }
})

test('pre-scanned initialStats appear on rows at t=0 and survive early polls until backend totals arrive', async () => {
  const listeners = new Map<string, (snapshot: ChatExportJobSnapshot) => void>()
  weflowLite.chatExport = {
    start: async () => ({ jobId: 'job-pre' }),
    watch: (id: string, listener: (snapshot: ChatExportJobSnapshot) => void) => { listeners.set(id, listener); return () => { listeners.delete(id) } },
    list: async () => [], cancel: async () => undefined
  }
  try {
    const task = store.enqueueExportTask(spec('acc-pre', ['Alice'], {
      engine: { media: ['image', 'voice'], voiceTranscripts: false },
      initialStats: {
        wxid_Alice: {
          messagesTotal: 240972,
          mediaKinds: [
            { kind: 'image', expected: 6175, found: 0, saved: 0, failed: 0 },
            { kind: 'voice', expected: 7690, found: 0, saved: 0, failed: 0 }
          ]
        }
      }
    }))
    assert.equal(task.rows[0].messagesTotal, 240972)
    assert.deepEqual(task.rows[0].selectedMediaKinds, ['image', 'voice'])
    assert.equal(task.rows[0].mediaKinds?.length, 2)
    await tick()
    listeners.get('job-pre')!({
      jobId: 'job-pre', accountId: 'acc-pre', state: 'running', format: 'html', directory: 'E:\\pre', createdAtUnixMs: '1', updatedAtUnixMs: '2',
      items: [{ conversationId: 'wxid_Alice', name: 'Alice', state: 'running', phase: 'reading', messagesDone: 0, mediaSaved: 0, mediaFailed: 0 }]
    })
    const early = find(task.id, 'acc-pre')
    assert.equal(early.rows[0].messagesTotal, 240972)
    assert.equal(early.rows[0].mediaKinds?.[0].expected, 6175)
    listeners.get('job-pre')!({
      jobId: 'job-pre', accountId: 'acc-pre', state: 'completed', format: 'html', directory: 'E:\\pre', createdAtUnixMs: '1', updatedAtUnixMs: '3',
      items: [{
        conversationId: 'wxid_Alice', name: 'Alice', state: 'completed', messagesDone: 240972, messagesTotal: 240972, mediaSaved: 13800, mediaFailed: 65,
        mediaKinds: [
          { kind: 'image', expected: 6175, found: 6175, saved: 6150, failed: 25 },
          { kind: 'voice', expected: 7690, found: 7690, saved: 7650, failed: 40 }
        ],
        path: 'E:\\pre\\Alice.html'
      }]
    })
    const done = find(task.id, 'acc-pre')
    assert.equal(done.state, 'done')
    assert.equal(done.rows[0].mediaKinds?.[0].saved, 6150)
    store.clearFinishedExportTasks('acc-pre')
  } finally { delete weflowLite.chatExport }
})

test('reopening the same conversation after closing allows another export with a different range', async () => {
  const dialogStore = await import('./features/export/export-dialog-store.ts')
  const listeners = new Map<string, (snapshot: ChatExportJobSnapshot) => void>()
  const started: ChatExportJobRequest[] = []
  weflowLite.chatExport = {
    start: async (request: ChatExportJobRequest) => { started.push(request); return { jobId: `job-re-${started.length}` } },
    watch: (id: string, listener: (snapshot: ChatExportJobSnapshot) => void) => { listeners.set(id, listener); return () => { listeners.delete(id) } },
    list: async () => [], cancel: async () => undefined
  }
  try {
    dialogStore.openExportDialog({ accountId: 'acc-re', conversations: [{ id: 'wxid_Alice', name: 'Alice', kind: 'direct' }] })
    const firstTask = store.enqueueExportTask(spec('acc-re', ['Alice'], {
      range: { startTimeUnixMs: '1700000000000' }, rangeLabel: '最近 7 天',
      engine: { media: ['image'], voiceTranscripts: false }
    }))
    await tick()
    dialogStore.closeExportDialog(1)
    dialogStore.openExportDialog({ accountId: 'acc-re', conversations: [{ id: 'wxid_Alice', name: 'Alice', kind: 'direct' }] })
    const secondTask = store.enqueueExportTask(spec('acc-re', ['Alice'], {
      range: { startTimeUnixMs: '1600000000000', endTimeUnixMs: '1700000000000' }, rangeLabel: '自定义',
      engine: { media: ['image'], voiceTranscripts: false }
    }))
    await tick()
    assert.equal(started.length, 2)
    assert.notEqual(firstTask.id, secondTask.id)
    assert.deepEqual(started[1].range, { startTimeUnixMs: '1600000000000', endTimeUnixMs: '1700000000000' })
    for (const [idx, jobId] of ['job-re-1', 'job-re-2'].entries()) {
      listeners.get(jobId)?.({
        jobId, accountId: 'acc-re', state: 'completed', format: 'xlsx', directory: `E:\\re-${idx}`, createdAtUnixMs: '1', updatedAtUnixMs: '2',
        items: [{ conversationId: 'wxid_Alice', name: 'Alice', state: 'completed', messagesDone: 10, messagesTotal: 10, mediaSaved: 0, mediaFailed: 0, path: `E:\\re-${idx}\\Alice.xlsx` }]
      })
    }
    store.clearFinishedExportTasks('acc-re')
  } finally { delete weflowLite.chatExport }
})

test('removing a canceled or finished task allows immediate re-export from the same account', async () => {
  const listeners = new Map<string, (snapshot: ChatExportJobSnapshot) => void>()
  const started: ChatExportJobRequest[] = []
  weflowLite.chatExport = {
    start: async (request: ChatExportJobRequest) => { started.push(request); return { jobId: `job-rm-${started.length}` } },
    watch: (id: string, listener: (snapshot: ChatExportJobSnapshot) => void) => { listeners.set(id, listener); return () => { listeners.delete(id) } },
    list: async () => [], cancel: async () => undefined
  }
  try {
    const first = store.enqueueExportTask(spec('acc-rm', ['Alice'], { range: { startTimeUnixMs: '1700000000000' }, rangeLabel: '最近一年', engine: { media: [], voiceTranscripts: false } }))
    await tick()
    store.stopExportTask(first.id)
    listeners.get('job-rm-1')?.({
      jobId: 'job-rm-1', accountId: 'acc-rm', state: 'canceled', format: 'xlsx', directory: 'E:\\rm-1', createdAtUnixMs: '1', updatedAtUnixMs: '2',
      items: [{ conversationId: 'wxid_Alice', name: 'Alice', state: 'canceled', messagesDone: 1, messagesTotal: 10, mediaSaved: 0, mediaFailed: 0 }]
    })
    assert.equal(find(first.id, 'acc-rm').state, 'done')
    store.removeExportTask(first.id)
    assert.equal(find(first.id, 'acc-rm'), undefined)
    const second = store.enqueueExportTask(spec('acc-rm', ['Alice'], { range: { startTimeUnixMs: '1710000000000' }, rangeLabel: '最近 7 天', engine: { media: [], voiceTranscripts: false } }))
    await tick()
    assert.equal(started.length, 2)
    assert.equal(find(second.id, 'acc-rm').jobId, 'job-rm-2')
    listeners.get('job-rm-2')?.({
      jobId: 'job-rm-2', accountId: 'acc-rm', state: 'completed', format: 'xlsx', directory: 'E:\\rm-2', createdAtUnixMs: '1', updatedAtUnixMs: '2',
      items: [{ conversationId: 'wxid_Alice', name: 'Alice', state: 'completed', messagesDone: 5, messagesTotal: 5, mediaSaved: 0, mediaFailed: 0, path: 'E:\\rm-2\\Alice.xlsx' }]
    })
    store.clearFinishedExportTasks('acc-rm')
  } finally { delete weflowLite.chatExport }
})
