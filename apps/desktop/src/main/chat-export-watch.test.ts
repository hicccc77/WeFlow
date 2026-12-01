import assert from 'node:assert/strict'
import test from 'node:test'
import type { ChatExportJobSnapshot } from '../shared/chat-export-v2.ts'
import { ChatExportWatchers } from './chat-export-watch.ts'

const snapshot = (state: ChatExportJobSnapshot['state'], items: Array<Partial<ChatExportJobSnapshot['items'][number]>> = []): ChatExportJobSnapshot => ({
  jobId: 'job', accountId: 'account', state, format: 'html', directory: 'C:\\out\\WeFlow导出-20261006-120000',
  createdAtUnixMs: '1', updatedAtUnixMs: '2', items: items.map(item => ({
    conversationId: 'alice', name: 'Alice', state: 'running', messagesDone: 0, mediaSaved: 0, mediaFailed: 0, ...item
  }))
})

const settle = (ms = 30) => new Promise(resolve => setTimeout(resolve, ms))
async function finished(watchers: ChatExportWatchers) {
  const deadline = Date.now() + 1000
  while (watchers.watching('job') && Date.now() < deadline) await settle(5)
  assert.equal(watchers.watching('job'), false, 'polling must reach its terminal result')
}

function harness(answers: Array<ChatExportJobSnapshot | Error>) {
  const delivered: Array<[number, ChatExportJobSnapshot]> = []
  const gone = new Set<number>()
  let polls = 0
  const watchers = new ChatExportWatchers({
    watch: async () => {
      polls += 1
      const answer = answers.length > 1 ? answers.shift()! : answers[0]
      if (answer instanceof Error) throw answer
      return answer
    },
    deliver: (sender, value) => {
      if (gone.has(sender)) return false
      delivered.push([sender, value])
      return true
    },
    intervalMs: 2,
    retryMs: 2
  })
  return { watchers, delivered, gone, polls: () => polls }
}

test('one poll per job serves every window until the job finishes', async () => {
  const { watchers, delivered, polls } = harness([snapshot('running'), snapshot('running'), snapshot('completed')])
  watchers.subscribe(1, 'job')
  watchers.subscribe(2, 'job')
  await finished(watchers)
  assert.equal(polls(), 3)
  assert.equal(watchers.watching('job'), false)
  // Both windows saw the final snapshot.
  assert.deepEqual(delivered.filter(([, value]) => value.state === 'completed').map(([sender]) => sender).sort(), [1, 2])
})

test('the last window to stop watching ends the polls; a gone window is dropped', async () => {
  const { watchers, gone, polls } = harness([snapshot('running')])
  watchers.subscribe(1, 'job')
  watchers.subscribe(1, 'job')
  await settle(10)
  watchers.unsubscribe(1, 'job')
  assert.equal(watchers.watching('job'), true)
  watchers.unsubscribe(1, 'job')
  assert.equal(watchers.watching('job'), false)
  const after = polls()
  await settle(10)
  assert.ok(polls() <= after + 1)

  watchers.subscribe(3, 'job')
  gone.add(3)
  await settle(10)
  assert.equal(watchers.watching('job'), false)
})

test('a job the Engine lost fails from its last snapshot; transit errors are retried', async () => {
  const lostJob = harness([
    snapshot('running', [{ conversationId: 'a', state: 'completed', path: 'C:\\out\\a.html' }, { conversationId: 'b', state: 'running', phase: 'media' }]),
    new Error('ENGINE_REQUEST_TIMEOUT'),
    new Error('CHAT_EXPORT_JOB_NOT_FOUND')
  ])
  lostJob.watchers.subscribe(1, 'job')
  await finished(lostJob.watchers)
  const last = lostJob.delivered.at(-1)![1]
  assert.equal(last.state, 'failed')
  assert.equal(last.errorCode, 'CHAT_EXPORT_JOB_NOT_FOUND')
  assert.deepEqual(last.items.map(item => [item.state, item.phase]), [['completed', undefined], ['canceled', undefined]])
  assert.equal(last.items[0].path, 'C:\\out\\a.html')
  assert.equal(lostJob.polls(), 3)
  assert.equal(lostJob.watchers.watching('job'), false)

  // Never seen and unknown: nothing to report, no more polls.
  const unknown = harness([new Error('CHAT_EXPORT_JOB_NOT_FOUND')])
  unknown.watchers.subscribe(1, 'job')
  await finished(unknown.watchers)
  assert.equal(unknown.delivered.length, 0)
  assert.equal(unknown.polls(), 1)
})
