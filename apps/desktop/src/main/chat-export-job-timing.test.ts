import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { CHAT_EXPORT_MEDIA_KINDS, type ChatExportJobSnapshot } from '../shared/chat-export-v2.ts'
import { CHAT_EXPORT_HTML_TIMING_OPERATION, CHAT_EXPORT_JOB_TIMING_OPERATION, ChatExportJobTiming } from './chat-export-job-timing.ts'
import { DIAGNOSTIC_SCHEMA, diagnosticEvent, diagnosticLine, type DiagnosticEvent } from './diagnostic-event.ts'

const request = { accountId: 'fictional-account' }
const ticket = { jobId: '6a7a671a-2c83-413c-b5d9-12cee3de692f' }
const snapshot = (state: ChatExportJobSnapshot['state']): ChatExportJobSnapshot => ({
  ...ticket, ...request, kind: 'chat', state, format: 'json', directory: 'fictional-private-directory',
  createdAtUnixMs: '1', updatedAtUnixMs: '2', items: []
})

function observer() {
  const events: DiagnosticEvent[] = []
  const timing = new ChatExportJobTiming(event => events.push(diagnosticEvent(event)!))
  const frame = {}
  let current = { frame, engineGeneration: 1, accountEpoch: 1 }
  const scope = () => current
  return { events, timing, scope, replaceEngine: () => { current = { ...current, engineGeneration: 2 } } }
}

test('a registered ticket and typed cancel ACK only become cancellable on a fresh terminal Watch', async () => {
  const { events, timing, scope } = observer()
  assert.equal(await timing.observeStart(scope, request, async () => ticket), ticket)
  await timing.observeCancel(scope, ticket.jobId, async () => true)
  await timing.observeWatch(ticket.jobId, async () => snapshot('canceling'))
  assert.deepEqual(events.map(row => [row.outcome, row.stage]), [
    ['started', 'request'], ['completed', 'prepare'], ['started', 'dispatch'], ['completed', 'response']
  ])
  const terminal = snapshot('canceled')
  assert.equal(await timing.observeWatch(ticket.jobId, async () => terminal), terminal)
  assert.equal(events.at(-1)?.outcome, 'cancelled')
  assert.equal(new Set(events.map(row => row.requestId)).size, 1)
  assert.doesNotMatch(JSON.stringify(events), /fictional|6a7a671a/)
  assert.equal(events.at(-1)?.operation, CHAT_EXPORT_JOB_TIMING_OPERATION)
  assert.equal(diagnosticLine('engine', JSON.stringify({ schema: DIAGNOSTIC_SCHEMA, ...events.at(-1) })), null)
})

test('a pre-ACK Watch returning late or a completed job cannot confirm the measured cancellation', async () => {
  const { events, timing, scope } = observer()
  let resolve!: (snapshot: ChatExportJobSnapshot) => void
  const pending = new Promise<ChatExportJobSnapshot>(done => { resolve = done })
  await timing.observeStart(scope, request, async () => ticket)
  const earlier = timing.observeWatch(ticket.jobId, () => pending)
  await timing.observeCancel(scope, ticket.jobId, async () => true)
  resolve(snapshot('canceled'))
  await earlier
  assert.equal(events.at(-1)?.outcome, 'stopped')
  await timing.observeStart(scope, request, async () => ticket)
  await timing.observeCancel(scope, ticket.jobId, async () => true)
  await timing.observeWatch(ticket.jobId, async () => snapshot('completed'))
  assert.equal(events.at(-1)?.outcome, 'stopped')
  assert.equal(events.some(row => row.outcome === 'cancelled'), false)
})

test('scope changes, missing ACK, stale watch and opt-out leave the normal actions available', async () => {
  const { events, timing, scope, replaceEngine } = observer()
  let canceled = 0
  await timing.observeStart(scope, request, async () => ticket)
  await timing.observeCancel(scope, ticket.jobId, async () => { canceled++; return false })
  assert.equal(events.at(-1)?.outcome, 'failed')
  await timing.observeStart(scope, request, async () => ticket)
  await timing.observeCancel(scope, ticket.jobId, async () => { canceled++; return true })
  await assert.rejects(timing.observeWatch(ticket.jobId, async () => { throw Error('CHAT_EXPORT_JOB_NOT_FOUND') }), /NOT_FOUND/)
  assert.equal(events.at(-1)?.stage, 'commit')
  await timing.observeStart(scope, request, async () => ticket)
  replaceEngine()
  await timing.observeCancel(scope, ticket.jobId, async () => { canceled++; return true })
  await timing.observeWatch(ticket.jobId, async () => snapshot('canceled'))
  assert.equal(events.at(-1)?.stage, 'prepare')
  await timing.observeStart(scope, request, async () => ticket)
  timing.clear()
  await timing.observeCancel(() => undefined, ticket.jobId, async () => { canceled++; return true })
  assert.equal(canceled, 4)
  assert.equal(events.some(row => row.outcome === 'cancelled'), false)
})

test('full-media HTML commit requires the data owner and this exact fresh completed job', async () => {
  const outputDirectory = resolve('fictional-output')
  const input = { ...request, format: 'html', media: [...CHAT_EXPORT_MEDIA_KINDS], conversationIds: ['fictional-thread'], outputDirectory }
  const done: ChatExportJobSnapshot = { ...snapshot('completed'), format: 'html', allMediaHtmlSelected: true,
    finishedAtUnixMs: '3', items: [{ conversationId: 'fictional-thread', name: 'fictional-thread', state: 'completed',
      messagesDone: 3, mediaSaved: 4, mediaFailed: 0, path: resolve(outputDirectory, 'fictional.html'),
      mediaManifestPath: resolve(outputDirectory, 'media-manifest.json') }] }
  const cases: [ChatExportJobSnapshot, boolean][] = [
    [done, true],
    [{ ...done, allMediaHtmlSelected: undefined }, false],
    [{ ...done, state: 'completed_with_errors' }, false],
    [{ ...done, items: [{ ...done.items[0], mediaFailed: 1 }] }, false],
    [{ ...done, items: [{ ...done.items[0], conversationId: 'wrong-thread' }] }, false],
    [{ ...done, items: [{ ...done.items[0], mediaManifestPath: resolve('fictional-other', 'media-manifest.json') }] }, false],
    [{ ...done, items: [{ ...done.items[0], unchanged: true }] }, false]
  ]
  for (const [terminal, eligible] of cases) {
    const { events, timing, scope } = observer()
    await timing.observeStart(scope, input, async () => ticket)
    await timing.observeWatch(ticket.jobId, async () => terminal)
    const html = events.filter(row => row.operation === CHAT_EXPORT_HTML_TIMING_OPERATION)
    assert.deepEqual(html.map(row => [row.outcome, row.stage]), [
      ['started', 'request'], ['completed', 'prepare'], [eligible ? 'completed' : 'failed', 'commit']
    ])
    assert.equal(html[2].itemsCompleted, eligible ? 1 : 0)
    assert.equal(diagnosticLine('data', JSON.stringify({ schema: DIAGNOSTIC_SCHEMA, ...html[2] })), null)
    assert.doesNotMatch(JSON.stringify(html), /fictional|6a7a671a/)
  }
})
