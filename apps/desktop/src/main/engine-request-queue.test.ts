import assert from 'node:assert/strict'
import test from 'node:test'
import { EngineRequestQueue, engineRequestPriority, engineRequestBlocksStatus, REPORT_EXPORT_RPC_TIMEOUT_MS } from './engine-request-queue.ts'
import type { EngineClientFrame } from '@weflow-lite/protocol/alpha/transport/v1/desktop_engine'

test('a slow export status check and its business RPC can finish within one 180-second window', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let now = 0
  const queue = new EngineRequestQueue<string>(240_000, () => now)
  const deadline = REPORT_EXPORT_RPC_TIMEOUT_MS
  assert.equal(deadline, 180_000)
  const sent: string[] = []
  const status = queue.enqueue(1n, () => sent.push('status'), deadline, 'status', false, 'getApplicationLockStatus', deadline)
  t.mock.timers.tick(35_000)
  now += 35_000
  queue.receive(1n, 'unlocked')
  assert.equal(await status, 'unlocked')
  const start = queue.enqueue(2n, () => sent.push('start'), deadline, 'interactive', false, 'startChatExport', deadline)
  t.mock.timers.tick(140_000)
  now += 140_000
  queue.receive(2n, 'job-id')
  assert.equal(await start, 'job-id')
  assert.deepEqual(sent, ['status', 'start'])
})

test('the long-job budget includes time behind a transition and never sends an expired request', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let now = 0
  const queue = new EngineRequestQueue<string>(240_000, () => now)
  const sent: string[] = []
  const transition = queue.enqueue(1n, () => sent.push('transition'), 240_000, 'interactive', true, 'selectAccount')
  const watch = queue.enqueue(2n, () => sent.push('watch'), 180_000, 'work', false, 'watchAggregateAnalysis', 180_000)
  const rejected = assert.rejects(watch, /ENGINE_REQUEST_TIMEOUT/)
  t.mock.timers.tick(170_000)
  now += 170_000
  queue.receive(1n, 'ready')
  assert.equal(await transition, 'ready')
  assert.deepEqual(sent, ['transition', 'watch'])
  t.mock.timers.tick(10_000)
  now += 10_000
  await rejected
  queue.receive(2n, 'late')
  await assert.rejects(queue.enqueue(3n, () => sent.push('expired'), 180_000,
    'interactive', false, 'startChatExport', 180_000), /ENGINE_REQUEST_QUEUE_TIMEOUT/)
  assert.deepEqual(sent, ['transition', 'watch'])
})

test('network sending passes preparation while earlier account transitions remain ordered', async () => {
  for (const transition of [undefined, 'selectAccount', 'unlockApplication', 'configureAgentCredential']) {
    const queue = new EngineRequestQueue<string>(), written: number[] = []
    const prepare = queue.enqueue(1n, () => { written.push(1) }, 5000, 'interactive', false, 'prepareDeliveredMessageRecord')
    const barrier = transition ? queue.enqueue(2n, () => { written.push(2) }, 5000, 'interactive', false, transition) : undefined
    const message = queue.enqueue(3n, () => { written.push(3) }, 5000, 'message', false, 'startMaterialTextSend')
    assert.deepEqual(written, transition ? [1] : [1, 3])
    if (!transition) { queue.receive(3n, 'sent'); assert.equal(await message, 'sent') }
    queue.receive(1n, 'prepared'); await prepare
    if (transition) {
      assert.deepEqual(written, [1, 2]); queue.receive(2n, 'changed'); await barrier
      assert.deepEqual(written, [1, 2, 3]); queue.receive(3n, 'sent'); await message
    }
  }
})

test('receipt queries pass read-only identity lookups queued behind preparation', async () => {
  const queue = new EngineRequestQueue<string>(), written: number[] = []
  const prepare = queue.enqueue(1n, () => { written.push(1) }, 5000, 'interactive', false, 'prepareDeliveredMessageRecord')
  const locate = queue.enqueue(2n, () => { written.push(2) }, 5000, 'normal', false, 'locateMessage')
  const watch = queue.enqueue(3n, () => { written.push(3) }, 5000, 'message', false, 'watchMessageSend')
  assert.deepEqual(written, [1, 3]); queue.receive(3n, 'delivered'); await watch
  queue.receive(1n, 'prepared'); await prepare
  assert.deepEqual(written, [1, 3, 2]); queue.receive(2n, 'found'); await locate
})

test('message control completes while a local mutation holds the data lane', async () => {
  const queue = new EngineRequestQueue<string>(), written: number[] = []
  const mutation = queue.enqueue(1n, () => { written.push(1) }, 5000, 'interactive', false, 'applyMessageMutation')
  const message = queue.enqueue(2n, () => { written.push(2) }, 5000, engineRequestPriority({ startMaterialTextSend: {} }), false, 'startMaterialTextSend')
  const page = queue.enqueue(3n, () => { written.push(3) }, 5000, 'normal', false, 'listMessages')
  assert.deepEqual(written, [1, 2])
  queue.receive(2n, 'delivered')
  assert.equal(await message, 'delivered')
  assert.equal(queue.snapshot().blockingOperation, 'applyMessageMutation')
  queue.receive(1n, 'written'); await mutation
  assert.deepEqual(written, [1, 2, 3])
  queue.receive(3n, 'page'); await page
})

test('already waiting messages are dispatched when a mutation starts, without releasing its lane', async () => {
  const queue = new EngineRequestQueue<string>(), written: number[] = []
  const page = queue.enqueue(1n, () => { written.push(1) }, 5000, 'normal', false, 'listMessages')
  const mutation = queue.enqueue(2n, () => { written.push(2) }, 5000, 'interactive', false, 'applyMessageMutation')
  const message = queue.enqueue(3n, () => { written.push(3) }, 5000, 'message', false, 'watchMessageSend')
  queue.receive(1n, 'page'); await page
  assert.deepEqual(written, [1, 2, 3])
  queue.receive(3n, 'delivered'); await message
  assert.equal(queue.snapshot().blockingRequestId, 2)
  queue.receive(2n, 'written'); await mutation
})

test('message control cannot pass an earlier application-lock transition', async () => {
  const queue = new EngineRequestQueue<string>(), written: number[] = []
  const mutation = queue.enqueue(1n, () => { written.push(1) }, 5000, 'interactive', false, 'applyMessageMutation')
  const lock = queue.enqueue(2n, () => { written.push(2) }, 5000, 'interactive', true, 'lockApplication')
  const message = queue.enqueue(3n, () => { written.push(3) }, 5000, 'message', false, 'startMaterialTextSend')
  assert.deepEqual(written, [1])
  queue.receive(1n, 'written'); await mutation
  assert.deepEqual(written, [1, 2])
  queue.receive(2n, 'locked'); await lock
  assert.deepEqual(written, [1, 2, 3])
  queue.receive(3n, 'denied'); await message
})
test('queue diagnostics identify the actual active blocker without changing serial order',async()=>{
  const queue=new EngineRequestQueue<string>()
  const first=queue.enqueue(41n,()=>{},5000,'normal',false,'listConversations')
  const second=queue.enqueue(42n,()=>{},5000,'normal',false,'listChatExports')
  const snapshot=queue.snapshot()
  assert.equal(snapshot.blockingRequestId,41);assert.equal(snapshot.blockingOperation,'listConversations');assert.equal(snapshot.pendingRequests,1)
  assert.ok(snapshot.blockingMs!>=0)
  queue.receive(41n,'first');await first
  assert.equal(queue.snapshot().blockingRequestId,42)
  queue.receive(42n,'second');await second
  assert.deepEqual(queue.snapshot(),{pendingRequests:0})
  assert.equal(engineRequestPriority({getCdnMediaFetch:{}}),'normal')
})
test('an aborted written request remains the reported blocker until its late response',async()=>{
  const queue=new EngineRequestQueue<string>()
  const first=queue.enqueue(1n,()=>{},5000,'normal',false,'getChatExportStats')
  queue.abort(1n);await assert.rejects(first,/ABORTED/)
  const next=queue.enqueue(2n,()=>{},5000,'normal',false,'listMessages')
  assert.equal(queue.snapshot().blockingOperation,'getChatExportStats');assert.equal(queue.snapshot().pendingRequests,1)
  queue.receive(1n,'late');assert.equal(queue.snapshot().blockingOperation,'listMessages')
  queue.receive(2n,'page');await next
})

test('media and message pages share normal FIFO while explicit HD remains interactive', () => {
  assert.equal(engineRequestPriority({ resolveMessageMedia: {} }), 'normal')
  assert.equal(engineRequestPriority({ resolveMessageMedia: { preferLive: false } }), 'normal')
  assert.equal(engineRequestPriority({ resolveMessageMedia: { preferLive: true } }), 'interactive')
  assert.equal(engineRequestPriority({ getDataRevision: {} }), 'background')
  assert.equal(engineRequestPriority({ getDataWatchTargets: {} }), 'background')
  assert.equal(engineRequestPriority({}), 'interactive')
})

test('favorite pages and pictures never preempt chat', () => {
  assert.equal(engineRequestPriority({ listFavorites: {} }), 'normal')
  assert.equal(engineRequestPriority({ resolveFavoriteMedia: {} }), 'normal')
  assert.equal(engineRequestPriority({ listFavoriteMediaSlots: {} }), 'normal')
  assert.equal(engineRequestPriority({ listMomentAuthors: {} }), 'normal')
  assert.equal(engineRequestPriority({ resolveMomentEmoji: {} }), 'normal')
  assert.equal(engineRequestPriority({ getContactProfile: {} }), 'normal')
})

test('aggregate start, watch and cancel use the independent Engine worker lane', () => {
  const frames: Array<[Partial<EngineClientFrame>, string]> = [
    [{ watchAggregateAnalysis: { analysisId: 'a' } }, 'work'],
    [{ startAggregateAnalysis: { accountId: 'a', scope: 1, conversationId: '', excludedConversationIds: [] } }, 'work'],
    [{ cancelAggregateAnalysis: { analysisId: 'a' } }, 'work']
  ]
  for (const [frame, priority] of frames) assert.equal(engineRequestPriority(frame), priority)
})

test('HD queue wait is one active preview rather than the entire automatic preview backlog', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 0 })
  const previewCount = 32
  const previewMs = 250
  const measure = async (classify: typeof engineRequestPriority) => {
    const queue = new EngineRequestQueue<string>()
    const start = Date.now()
    let hdStarted = -1
    const completions: Promise<string>[] = []
    for (let id = 1; id <= previewCount + 1; id++) {
      const hd = id === previewCount + 1
      completions.push(queue.enqueue(BigInt(id), () => {
        if (hd) hdStarted = Date.now() - start
        setTimeout(() => queue.receive(BigInt(id), String(id)), previewMs)
      }, 30_000, classify({ resolveMessageMedia: { preferLive: hd } })))
    }
    for (let id = 0; id <= previewCount; id++) t.mock.timers.tick(previewMs)
    await Promise.all(completions)
    return hdStarted
  }
  const fifoWait = await measure(() => 'normal')
  const interactiveWait = await measure(engineRequestPriority)
  assert.equal(fifoWait, previewCount * previewMs)
  assert.equal(interactiveWait, previewMs)
  t.diagnostic(`32 previews × 250ms: HD dispatch wait ${fifoWait}ms -> ${interactiveWait}ms; one serial operation remains active`)
})

test('a short account request receives its full timeout after slow image-key discovery', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const queue = new EngineRequestQueue<string>()
  const sent: bigint[] = []
  const key = queue.enqueue(1n, () => { sent.push(1n) }, 190_000)
  const accounts = queue.enqueue(2n, () => { sent.push(2n) }, 5_000)
  t.mock.timers.tick(180_000)
  assert.deepEqual(sent, [1n])
  queue.receive(1n, 'key configured')
  assert.deepEqual(sent, [1n, 2n])
  t.mock.timers.tick(4_999)
  queue.receive(2n, 'accounts')
  assert.equal(await key, 'key configured')
  assert.equal(await accounts, 'accounts')
})

test('interactive requests pass queued previews while preserving ordering within each group', async () => {
  const queue = new EngineRequestQueue<string>()
  const sent: bigint[] = []
  const calls = [
    queue.enqueue(1n, () => { sent.push(1n) }, 100, true),
    queue.enqueue(2n, () => { sent.push(2n) }, 100, true),
    queue.enqueue(3n, () => { sent.push(3n) }, 100),
    queue.enqueue(4n, () => { sent.push(4n) }, 100),
    queue.enqueue(5n, () => { sent.push(5n) }, 100, true)
  ]
  for (const id of [1n, 3n, 4n, 2n, 5n]) queue.receive(id, String(id))
  assert.deepEqual(sent, [1n, 3n, 4n, 2n, 5n])
  assert.deepEqual(await Promise.all(calls), ['1', '2', '3', '4', '5'])
})

test('a timed-out operation keeps its lane until the late response without replaying writes', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const queue = new EngineRequestQueue<string>()
  const sent: bigint[] = []
  const first = assert.rejects(queue.enqueue(1n, () => { sent.push(1n) }, 10), /ENGINE_REQUEST_TIMEOUT/)
  const next = queue.enqueue(2n, () => { sent.push(2n) }, 10)
  t.mock.timers.tick(100)
  await first
  assert.deepEqual(sent, [1n])
  queue.receive(1n, 'late result')
  assert.deepEqual(sent, [1n, 2n])
  queue.receive(1n, 'duplicate late result')
  queue.receive(2n, 'next result')
  assert.equal(await next, 'next result')
})

test('queued cancellation never invokes the dispatch guard or sends a frame', async () => {
  const queue = new EngineRequestQueue<string>()
  const first = queue.enqueue(1n, () => {}, 100)
  let writes = 0
  const aborted = assert.rejects(queue.enqueue(2n, () => { writes++ }, 100), /ENGINE_REQUEST_ABORTED/)
  queue.abort(2n)
  queue.receive(1n, 'done')
  await Promise.all([first, aborted])
  assert.equal(writes, 0)
})

test('cancelling an in-flight read drops only its waiter and keeps the serial lane', async () => {
  const queue = new EngineRequestQueue<string>()
  let nextSent = false
  const aborted = assert.rejects(queue.enqueue(1n, () => {}, 100), /ENGINE_REQUEST_ABORTED/)
  const next = queue.enqueue(2n, () => { nextSent = true }, 100)
  queue.abort(1n)
  assert.equal(nextSent, false)
  queue.receive(1n, 'cancelled read response')
  assert.equal(nextSent, true)
  queue.receive(2n, 'done')
  await Promise.all([aborted, next])
})

test('a revoked queued mutation is checked at dispatch and cannot block following reads', async () => {
  const queue = new EngineRequestQueue<string>()
  let authorized = true
  let writes = 0
  const first = queue.enqueue(1n, () => {}, 100)
  const revoked = assert.rejects(queue.enqueue(2n, () => {
    if (!authorized) throw new Error('MESSAGE_MUTATION_DISPATCH_REVOKED')
    writes++
  }, 100), /MESSAGE_MUTATION_DISPATCH_REVOKED/)
  const next = queue.enqueue(3n, () => { writes++ }, 100)
  authorized = false
  queue.receive(1n, 'done')
  assert.equal(writes, 1)
  queue.receive(3n, 'next')
  await Promise.all([first, revoked, next])
})

test('an unresponsive Engine cannot leave queued work waiting indefinitely or send expired work', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const queue = new EngineRequestQueue<string>(100)
  let writes = 0
  const expired = assert.rejects(queue.enqueue(1n, () => { writes++ }, 10), /ENGINE_REQUEST_TIMEOUT/)
  const notSent = assert.rejects(queue.enqueue(2n, () => { writes++ }, 10), /ENGINE_REQUEST_QUEUE_TIMEOUT/)
  t.mock.timers.tick(100)
  await Promise.all([expired, notSent])
  queue.receive(1n, 'late')
  assert.equal(writes, 1)
})

test('transport failure rejects active and queued work and permits a clean restart', async () => {
  const queue = new EngineRequestQueue<string>()
  const failed = assert.rejects(queue.enqueue(1n, () => {}, 100), /ENGINE_STOPPED/)
  const queued = assert.rejects(queue.enqueue(2n, () => { assert.fail('must not dispatch') }, 100), /ENGINE_STOPPED/)
  queue.failAll(new Error('ENGINE_STOPPED'))
  await Promise.all([failed, queued])
  const fresh = queue.enqueue(3n, () => {}, 100)
  queue.receive(1n, 'old child response')
  queue.receive(3n, 'restarted')
  assert.equal(await fresh, 'restarted')
})

test('an unrelated response cannot resolve a queued request or release the active lane', async () => {
  const queue = new EngineRequestQueue<string>()
  const sent: bigint[] = []
  const first = queue.enqueue(1n, () => { sent.push(1n) }, 100)
  const next = queue.enqueue(2n, () => { sent.push(2n) }, 100)
  queue.receive(2n, 'not dispatched')
  queue.receive(99n, 'event')
  assert.deepEqual(sent, [1n])
  queue.receive(1n, 'first')
  queue.receive(2n, 'second')
  assert.deepEqual(await Promise.all([first, next]), ['first', 'second'])
})

test('repeated message refreshes cannot overtake an already queued visible image', async () => {
  const queue = new EngineRequestQueue<string>()
  const sent: bigint[] = []
  const requests = [queue.enqueue(1n, () => { sent.push(1n) }, 1000, engineRequestPriority({ listMessages: {} }))]
  requests.push(queue.enqueue(2n, () => { sent.push(2n) }, 1000, engineRequestPriority({ resolveMessageMedia: {} })))
  for (let id = 3n; id <= 12n; id++) requests.push(queue.enqueue(id, () => { sent.push(id) }, 1000,
    engineRequestPriority(id % 2n ? { listMessages: {} } : { listConversations: {} })))
  requests.push(queue.enqueue(13n, () => { sent.push(13n) }, 1000, engineRequestPriority({ resolveMessageMedia: { preferLive: true } })))
  requests.push(queue.enqueue(14n, () => { sent.push(14n) }, 1000, engineRequestPriority({ getDataRevision: {} })))
  queue.receive(1n, 'first page')
  assert.deepEqual(sent, [1n, 13n], 'explicit HD remains ahead of automatic reads')
  queue.receive(13n, 'HD')
  assert.deepEqual(sent, [1n, 13n, 2n], 'ten later refreshes must not starve the visible image')
  for (let id = 2n; id <= 12n; id++) queue.receive(id, String(id))
  assert.equal(sent.at(-1), 14n)
  queue.receive(14n, 'poll')
  await Promise.all(requests)
})
test('aged revision polling gets an idle slot under continuous foreground pages', async () => {
  let now = 0
  const queue = new EngineRequestQueue<string>(240_000, () => now), sent: bigint[] = []
  const requests = [queue.enqueue(1n, () => sent.push(1n), 1000, 'foreground')]
  requests.push(queue.enqueue(2n, () => sent.push(2n), 1000, 'background'))
  for (let id = 3n; id <= 12n; id++) requests.push(queue.enqueue(id, () => sent.push(id), 1000, 'foreground'))
  now = 1001
  queue.receive(1n, 'page')
  assert.deepEqual(sent, [1n, 2n])
  queue.receive(2n, 'revision')
  for (let id = 3n; id <= 12n; id++) queue.receive(id, 'page')
  await Promise.all(requests)
})

test('aged revision polling still waits for an earlier credential transition acknowledgement', async () => {
  let now = 0
  const queue = new EngineRequestQueue<string>(240_000, () => now), sent: bigint[] = []
  const page = queue.enqueue(1n, () => sent.push(1n), 1000, 'foreground')
  const transition = queue.enqueue(2n, () => sent.push(2n), 1000, 'interactive', true, 'selectAccount')
  const poll = queue.enqueue(3n, () => sent.push(3n), 1000, 'background')
  now = 2000
  queue.receive(1n, 'page')
  assert.deepEqual(sent, [1n, 2n])
  queue.receive(2n, 'selected')
  assert.deepEqual(sent, [1n, 2n, 3n])
  queue.receive(3n, 'revision')
  await Promise.all([page, transition, poll])
})

test('new chat pages pass the media backlog with a bounded burst, while canceled stale pages never send', async () => {
  const queue = new EngineRequestQueue<string>(), sent: bigint[] = []
  const waiting = [queue.enqueue(1n, () => sent.push(1n), 1000, 'normal')]
  waiting.push(queue.enqueue(2n, () => sent.push(2n), 1000, 'normal'))
  for (let id = 3n; id <= 7n; id++) waiting.push(queue.enqueue(id, () => sent.push(id), 1000, 'foreground').catch(error => error.message))
  queue.abort(4n)
  for (const id of [1n, 3n, 5n, 6n, 2n, 7n]) queue.receive(id, String(id))
  assert.deepEqual(sent, [1n, 3n, 5n, 6n, 2n, 7n])
  assert.ok((await Promise.all(waiting)).includes('ENGINE_REQUEST_ABORTED'))
})

test('a database-key progress poll is sent at once and never waits behind a running acquisition', async () => {
  const queue = new EngineRequestQueue<string>()
  const sent: bigint[] = []
  const acquisition = queue.enqueue(1n, () => { sent.push(1n) }, 300_000, engineRequestPriority({ acquireDatabaseKey: {} }))
  const poll = queue.enqueue(2n, () => { sent.push(2n) }, 5_000, engineRequestPriority({ watchDatabaseKeyAcquisition: {} }))
  const queuedBehindAcquisition = queue.enqueue(3n, () => { sent.push(3n) }, 5_000)
  assert.equal(engineRequestPriority({ watchDatabaseKeyAcquisition: {} }), 'bypass')
  assert.deepEqual(sent, [1n, 2n], 'the poll is written while acquisition holds the lane')
  queue.receive(2n, 'progress')
  assert.equal(await poll, 'progress')
  assert.deepEqual(sent, [1n, 2n], 'the lane is still held by the acquisition')
  queue.receive(1n, 'acquired')
  assert.equal(await acquisition, 'acquired')
  assert.deepEqual(sent, [1n, 2n, 3n])
  queue.receive(3n, 'next')
  assert.equal(await queuedBehindAcquisition, 'next')
})

test('lock status passes a running read without releasing its business lane', async () => {
  const queue = new EngineRequestQueue<string>(), sent: bigint[] = []
  const business = queue.enqueue(1n, () => sent.push(1n), 1000, 'normal')
  const status = queue.enqueue(2n, () => sent.push(2n), 1000, engineRequestPriority({ getApplicationLockStatus: {} }))
  const following = queue.enqueue(3n, () => sent.push(3n), 1000, 'normal')
  assert.deepEqual(sent, [1n, 2n])
  queue.receive(2n, 'current status')
  assert.equal(await status, 'current status')
  assert.deepEqual(sent, [1n, 2n])
  queue.receive(1n, 'read'); queue.receive(3n, 'next')
  assert.deepEqual(await Promise.all([business, following]), ['read', 'next'])
})

test('status cannot pass an earlier queued or active credential transition', async () => {
  const queue = new EngineRequestQueue<string>(), sent: bigint[] = []
  const business = queue.enqueue(1n, () => sent.push(1n), 1000, 'normal')
  const lock = queue.enqueue(2n, () => sent.push(2n), 1000, 'interactive', engineRequestBlocksStatus({ lockApplication: {} }))
  const status = queue.enqueue(3n, () => sent.push(3n), 1000, engineRequestPriority({ getApplicationLockStatus: {} }))
  assert.deepEqual(sent, [1n])
  queue.receive(1n, 'read')
  assert.deepEqual(sent, [1n, 2n])
  const duringLock = queue.enqueue(4n, () => sent.push(4n), 1000, engineRequestPriority({ getApplicationLockStatus: {} }))
  assert.deepEqual(sent, [1n, 2n])
  queue.receive(2n, 'locked'); queue.receive(3n, 'locked'); queue.receive(4n, 'locked')
  assert.deepEqual(await Promise.all([business, lock, status, duringLock]), ['read', 'locked', 'locked', 'locked'])
  for (const field of ['provisionApplicationLock', 'unlockApplication', 'lockApplication', 'configureApplicationLock', 'resetApplicationLock'])
    assert.equal(engineRequestBlocksStatus({ [field]: {} }), true)
  assert.equal(engineRequestBlocksStatus({}), false)
})

test('HTTP pages finish while independent export counts are still outstanding', async () => {
  const queue = new EngineRequestQueue<string>(), sent: bigint[] = []
  const jobs = [queue.enqueue(1n, () => sent.push(1n), 1000, engineRequestPriority({ getChatExportStats: {} })),
    queue.enqueue(2n, () => sent.push(2n), 1000, engineRequestPriority({ getChatExportStats: {} })),
    queue.enqueue(3n, () => sent.push(3n), 1000, engineRequestPriority({ listMessages: {} }))]
  assert.deepEqual(sent, [1n, 2n, 3n])
  queue.receive(3n, 'messages'); assert.equal(await jobs[2], 'messages')
  queue.receive(1n, 'counts'); queue.receive(2n, 'counts')
  await Promise.all(jobs)
})

test('a bypassed poll that times out or is aborted never holds or releases the serial lane', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const queue = new EngineRequestQueue<string>()
  const sent: bigint[] = []
  const acquisition = queue.enqueue(1n, () => { sent.push(1n) }, 300_000)
  const poll = queue.enqueue(2n, () => { sent.push(2n) }, 5_000, 'bypass')
  t.mock.timers.tick(5_000)
  await assert.rejects(poll, /ENGINE_REQUEST_TIMEOUT/)
  const aborted = queue.enqueue(3n, () => { sent.push(3n) }, 5_000, 'bypass')
  queue.abort(3n)
  await assert.rejects(aborted, /ENGINE_REQUEST_ABORTED/)
  const next = queue.enqueue(4n, () => { sent.push(4n) }, 5_000)
  assert.deepEqual(sent, [1n, 2n, 3n], 'the normal request still waits for the acquisition')
  queue.receive(1n, 'acquired')
  assert.equal(await acquisition, 'acquired')
  assert.deepEqual(sent, [1n, 2n, 3n, 4n])
  queue.receive(4n, 'after')
  assert.equal(await next, 'after')
})

test('independent work cannot overtake an unacknowledged account or license transition', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  for (const field of ['selectAccount', 'removeAccount', 'importDatabaseKey', 'acquireDatabaseKey', 'activateLicense', 'refreshLicense', 'deactivateLicense'])
    assert.equal(engineRequestBlocksStatus({ [field]: {} }), true)
  const queue = new EngineRequestQueue<string>(), sent: number[] = []
  const transition = queue.enqueue(1n, () => { sent.push(1) }, 20, 'interactive', true, 'selectAccount')
  const work = queue.enqueue(2n, () => { sent.push(2) }, 1000, 'work', false, 'watchAggregateAnalysis')
  t.mock.timers.tick(20)
  await assert.rejects(transition, /ENGINE_REQUEST_TIMEOUT/)
  const page = queue.enqueue(3n, () => { sent.push(3) }, 1000, 'normal', false, 'listMessages')
  assert.deepEqual(sent, [1], 'a timeout does not acknowledge the transition')
  queue.receive(1n, 'late acknowledgement')
  assert.deepEqual(sent, [1, 2, 3], 'work releases the serial lane after the barrier')
  queue.receive(3n, 'page'); assert.equal(await page, 'page')
  queue.receive(2n, 'progress'); assert.equal(await work, 'progress')
})
