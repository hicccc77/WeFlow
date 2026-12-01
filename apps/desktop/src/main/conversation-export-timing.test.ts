import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CONVERSATION_EXPORT_TIMING_OPERATION, ConversationExportTiming } from './conversation-export-timing.ts'
import { DIAGNOSTIC_SCHEMA, diagnosticEvent, diagnosticLine, type DiagnosticEvent } from './diagnostic-event.ts'

const scope = () => ({ frame: {}, engineGeneration: 3, accountEpoch: 7 })
const result = { format: 'json', destinationPath: 'private result path', itemCount: 4 }

function deferredResult() {
  let complete!: (value: typeof result) => void
  const promise = new Promise<typeof result>(resolve => { complete = resolve })
  return { promise, complete }
}

function recorder() {
  const events: DiagnosticEvent[] = []
  let monotonic = 1
  const timing = new ConversationExportTiming(event => events.push(diagnosticEvent(event)!), () => monotonic++)
  return { events, timing }
}

test('records begin and a matched commit only after the normal export promise returns a nonempty result', async () => {
  const { events, timing } = recorder()
  const current = scope()
  const completed = deferredResult()
  const pending = timing.observe(() => current, () => completed.promise)
  assert.deepEqual(events.map(row => row.outcome), ['started'])
  completed.complete(result)
  assert.equal(await pending, result)
  assert.deepEqual(events.map(row => [row.outcome, row.stage, row.processId, row.requestId, row.monotonicMs]),
    [['started', 'request', process.pid, 1, 1], ['completed', 'commit', process.pid, 1, 2]])
  assert.doesNotMatch(JSON.stringify(events), /private result path|destinationPath|itemCount|accountEpoch|engineGeneration/)
  assert.equal(diagnosticLine('engine', JSON.stringify({ schema: DIAGNOSTIC_SCHEMA, ...events[1] })), null)
  assert.equal(events[1].operation, CONVERSATION_EXPORT_TIMING_OPERATION)
})

test('records no successful commit for empty exports, failures or revoked consent', async () => {
  const { events, timing } = recorder()
  const current = scope()
  assert.equal(await timing.observe(() => undefined, async () => result), result)
  assert.equal(events.length, 0)
  const empty = { ...result, itemCount: 0 }
  assert.equal(await timing.observe(() => current, async () => empty), empty)
  const preciseError = Error('private payload')
  await assert.rejects(() => timing.observe(() => current, async () => { throw preciseError }), error => error === preciseError)
  assert.equal(await timing.observe(() => current, async () => { timing.clear(); return result }), result)
  assert.deepEqual(events.map(row => row.outcome), ['started', 'stopped', 'started', 'failed', 'started'])
  assert.doesNotMatch(JSON.stringify(events), /private payload/)
})

test('keeps concurrent request identifiers separate and drops stale frame, Engine or account completions', async () => {
  const { events, timing } = recorder()
  const current = scope()
  let active = current
  for (const changed of [scope(), { ...current, engineGeneration: 4 }, { ...current, accountEpoch: 8 }]) {
    await timing.observe(() => active, async () => { active = changed; return result })
    active = current
  }
  const first = deferredResult()
  const pending = timing.observe(() => active, () => first.promise)
  await timing.observe(() => active, async () => result)
  first.complete(result)
  await pending
  assert.deepEqual(events.map(row => [row.outcome, row.requestId]), [
    ['started', 1], ['started', 2], ['started', 3], ['started', 4], ['started', 5], ['completed', 5], ['completed', 4]
  ])
})
