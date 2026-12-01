import assert from 'node:assert/strict'
import test from 'node:test'
import { chatExportCapabilitiesFromWire, chatExportJobId, chatExportJobRequest, chatExportSnapshotFromWire, chatExportStatsFromWire, chatExportStatsRequest } from './chat-export-v2-wire.ts'

test('stats requests keep ids exactly, bound the batch and only accept a boolean refresh', () => {
  assert.deepEqual(chatExportStatsRequest(' account ', ['alice', ' room@chatroom'], undefined),
    { accountId: 'account', conversationIds: ['alice', ' room@chatroom'], refresh: false })
  assert.equal(chatExportStatsRequest('account', ['alice'], { refresh: true }).refresh, true)
  const hundred = Array.from({ length: 100 }, (_, index) => `id${index}`)
  assert.equal(chatExportStatsRequest('account', hundred, {}).conversationIds.length, 100)
  for (const [account, ids, options] of [
    ['', ['alice'], undefined], ['account', [], undefined], ['account', ['a', 'a'], undefined],
    ['account', [''], undefined], ['account', ['a\0b'], undefined], ['account', ['x'.repeat(1025)], undefined],
    ['account', [...hundred, 'one more'], undefined], ['account', 'alice', undefined], ['account', [7], undefined],
    ['account', ['alice'], { refresh: 'yes' }], ['account', ['alice'], null], ['account', ['alice'], []]
  ] as const) {
    assert.throws(() => chatExportStatsRequest(account, ids, options), /CHAT_EXPORT_REQUEST_INVALID/)
  }
})

const request = chatExportStatsRequest('account', ['alice', 'quiet', 'stranger'], undefined)
const item = (id: string, overrides: Record<string, unknown> = {}) => ({
  conversationId: id, total: 5n,
  counts: [{ category: 'text', count: 3n }, { category: 'image', count: 1n }, { category: 'red-packet', count: 1n }],
  firstMessageUnixMs: 1_700_000_000_000n, lastMessageUnixMs: 1_700_000_500_000n, ...overrides
})

test('stats responses project counts by category and string times', () => {
  const result = chatExportStatsFromWire({
    items: [item('alice'), item('quiet', { total: 0n, counts: [], firstMessageUnixMs: 0n, lastMessageUnixMs: 0n })],
    failedConversationIds: ['stranger']
  }, request)
  assert.deepEqual(result, {
    items: [
      { conversationId: 'alice', total: 5, counts: { text: 3, image: 1, 'red-packet': 1 }, firstMessageUnixMs: '1700000000000', lastMessageUnixMs: '1700000500000' },
      { conversationId: 'quiet', total: 0, counts: {}, firstMessageUnixMs: '0', lastMessageUnixMs: '0' }
    ],
    failed: ['stranger']
  })
})

test('stats responses that do not answer each requested id once with consistent counts are rejected', () => {
  const all = (items: ReturnType<typeof item>[], failed: string[] = ['stranger']) => () => chatExportStatsFromWire({ items, failedConversationIds: failed } as never, request)
  for (const bad of [
    all([item('alice'), item('alice')], ['stranger']),
    all([item('alice'), item('quiet')], []),
    all([item('alice'), item('quiet'), item('other')]),
    all([item('alice', { total: 6n }), item('quiet')]),
    all([item('alice', { counts: [{ category: 'mini-program', count: 5n }] }), item('quiet')]),
    all([item('alice', { counts: [{ category: 'text', count: 3n }, { category: 'text', count: 2n }] }), item('quiet')]),
    all([item('alice', { firstMessageUnixMs: 0n }), item('quiet')]),
    all([item('alice', { lastMessageUnixMs: 1n }), item('quiet')]),
    all([item('alice', { total: 2n ** 60n, counts: [{ category: 'text', count: 2n ** 60n }] }), item('quiet')])
  ]) assert.throws(bad, /CHAT_EXPORT_RESPONSE_INVALID/)
  assert.throws(() => chatExportStatsFromWire(undefined, request), /CHAT_EXPORT_RESPONSE_INVALID/)
})

const job = {
  accountId: 'account', conversationIds: ['alice', 'room@chatroom'], format: 'html', outputDirectory: process.platform === 'win32' ? 'C:\\exports' : '/exports',
  media: ['image', 'voice'], voiceTranscripts: true
}

test('job requests: omitted types export everything, empty types and unknown values are rejected', () => {
  const request = chatExportJobRequest({ ...job, range: { startTimeUnixMs: '1000', endTimeUnixMs: '2000' } }, 480)
  assert.deepEqual(request.messageTypes, [])
  assert.deepEqual([request.startTimeUnixMs, request.endTimeUnixMs, request.utcOffsetMinutes], [1000n, 2000n, 480])
  assert.deepEqual(chatExportJobRequest({ ...job, messageTypes: ['text', 'red-packet'] }, 0).messageTypes, ['text', 'red-packet'])
  const many = Array.from({ length: 501 }, (_, index) => `id${index}`)
  for (const bad of [
    { ...job, messageTypes: [] }, { ...job, messageTypes: ['sticker'] }, { ...job, media: ['link'] }, { ...job, media: ['image', 'image'] },
    { ...job, format: 'pdf' }, { ...job, outputDirectory: 'relative' }, { ...job, outputDirectory: '' }, { ...job, voiceTranscripts: 'yes' },
    { ...job, range: { startTimeUnixMs: '5', endTimeUnixMs: '4' } }, { ...job, conversationIds: [] }, { ...job, conversationIds: many },
    { ...job, media: undefined }, null, []
  ]) {
    assert.throws(() => chatExportJobRequest(bad, 0), /CHAT_EXPORT_REQUEST_INVALID/)
  }
  assert.throws(() => chatExportJobRequest(job, 900), /CHAT_EXPORT_REQUEST_INVALID/)
})

test('snapshots and capabilities reach the page as plain known values', () => {
  const snapshot = chatExportSnapshotFromWire({
    jobId: 'f3b0c442-98fc-4c1d-9b1a-2f0e5d6c7b8a', accountId: 'account', state: 'completed_with_errors', format: 'html', directory: 'C:\\exports\\WeFlow导出-20261006-120000',
    createdAtUnixMs: 1n, updatedAtUnixMs: 2n, finishedAtUnixMs: 3n, errorCode: '', kind: '',
    items: [
      { conversationId: 'alice', name: 'Alice', state: 'completed', phase: '', messagesDone: 10n, messagesTotal: 10n, mediaSaved: 2n, mediaFailed: 1n, path: 'C:\\exports\\a.html', mediaManifestPath: 'C:\\exports\\m.json', errorCode: '', unchanged: false, mediaIndexing: false, mediaKinds: [] },
      { conversationId: 'room', name: 'Room', state: 'failed', phase: '', messagesDone: 0n, mediaSaved: 0n, mediaFailed: 0n, path: '', mediaManifestPath: '', errorCode: 'CHAT_EXPORT_READ_FAILED', unchanged: true, mediaFound: 7n, mediaSettled: 3n, mediaIndexing: true, mediaKinds: [
        { kind: 'image', expected: 12n, found: 7n, saved: 3n, failed: 0n },
        { kind: 'future', expected: 1n, found: 1n, saved: 0n, failed: 0n }
      ] }
    ]
  })
  assert.deepEqual(snapshot.items[0], { conversationId: 'alice', name: 'Alice', state: 'completed', messagesDone: 10, messagesTotal: 10, mediaSaved: 2, mediaFailed: 1, path: 'C:\\exports\\a.html', mediaManifestPath: 'C:\\exports\\m.json' })
  assert.deepEqual(snapshot.items[1], {
    conversationId: 'room', name: 'Room', state: 'failed', messagesDone: 0, mediaSaved: 0, mediaFailed: 0,
    mediaFound: 7, mediaSettled: 3, mediaIndexing: true,
    mediaKinds: [{ kind: 'image', expected: 12, found: 7, saved: 3, failed: 0 }],
    errorCode: 'CHAT_EXPORT_READ_FAILED', unchanged: true
  })
  assert.equal(snapshot.finishedAtUnixMs, '3')
  // An older Engine names no kind: its jobs are chat jobs.
  assert.equal(snapshot.kind, 'chat')
  assert.equal('errorCode' in snapshot, false)
  assert.throws(() => chatExportSnapshotFromWire({ ...snapshot, cdnFill: undefined, kind: '', createdAtUnixMs: 1n, updatedAtUnixMs: 1n, finishedAtUnixMs: undefined, errorCode: '', state: 'paused', items: [] }), /RESPONSE_INVALID/)
  const capabilities = chatExportCapabilitiesFromWire({ messageTypes: ['text', 'future-kind', 'image'], mediaKinds: ['video'], voiceTranscripts: true, maxConversations: 900,
    options: ['avatars', 'future-option', 'cdn-fill', 'output-layout'], xlsxColumns: ['index', 'future-column', 'content'] })
  assert.deepEqual(capabilities, { messageTypes: ['text', 'image'], mediaKinds: ['video'], voiceTranscripts: true, maxConversations: 500,
    options: ['output-layout', 'avatars'], xlsxColumns: ['index', 'content'] })
  // An Engine from before the options offers none.
  const older = chatExportCapabilitiesFromWire({ messageTypes: [], mediaKinds: [], voiceTranscripts: false, maxConversations: 10 } as never)
  assert.deepEqual([older.options, older.xlsxColumns], [[], []])
  assert.equal(chatExportJobId('f3b0c442-98fc-4c1d-9b1a-2f0e5d6c7b8a'), 'f3b0c442-98fc-4c1d-9b1a-2f0e5d6c7b8a')
  assert.throws(() => chatExportJobId('../x'), /REQUEST_INVALID/)
})

test('full-media selection comes from an explicit optional owner value', () => {
  const wire = {
    jobId: 'f3b0c442-98fc-4c1d-9b1a-2f0e5d6c7b8a', accountId: 'account', state: 'completed', format: 'html',
    directory: 'fixture-output', createdAtUnixMs: 1n, updatedAtUnixMs: 2n, finishedAtUnixMs: 2n,
    errorCode: '', kind: '', items: []
  }
  assert.equal('allMediaHtmlSelected' in chatExportSnapshotFromWire(wire), false)
  for (const allMediaHtmlSelected of [false, true]) {
    assert.equal(chatExportSnapshotFromWire({ ...wire, allMediaHtmlSelected }).allMediaHtmlSelected, allMediaHtmlSelected)
  }
})

test('job options: a fixed folder with a policy, names, columns and avatars; defaults travel as empty', () => {
  const plain = chatExportJobRequest(job, 0)
  assert.deepEqual([plain.outputLayout, plain.conflictPolicy, plain.displayNamePreference, plain.xlsxColumns, plain.avatars], ['', '', '', [], false])
  const fixed = chatExportJobRequest({ ...job, outputLayout: 'fixed', displayNamePreference: 'group-nickname', xlsxColumns: ['index', 'content'], avatars: true }, 0)
  assert.deepEqual([fixed.outputLayout, fixed.conflictPolicy, fixed.displayNamePreference, fixed.xlsxColumns, fixed.avatars], ['fixed', 'keep-copies', 'group-nickname', ['index', 'content'], true])
  assert.equal(chatExportJobRequest({ ...job, outputLayout: 'fixed', conflictPolicy: 'incremental' }, 0).conflictPolicy, 'incremental')
  for (const bad of [
    { ...job, outputLayout: 'flat' }, { ...job, conflictPolicy: 'overwrite' }, { ...job, outputLayout: 'fixed', conflictPolicy: 'skip' },
    { ...job, displayNamePreference: 'wechat-id' }, { ...job, xlsxColumns: ['index', 'index'] }, { ...job, xlsxColumns: ['avatar'] }, { ...job, avatars: 'yes' },
    { ...job, cdnFillMissing: 'yes' }
  ]) assert.throws(() => chatExportJobRequest(bad, 0), /CHAT_EXPORT_REQUEST_INVALID/)
})

test('online attachment fetch is refused while regular export remains available', () => {
  assert.equal(chatExportJobRequest(job, 0).cdnFillMissing, false)
  assert.throws(() => chatExportJobRequest({ ...job, cdnFillMissing: true }, 0), /CHAT_EXPORT_REQUEST_INVALID/)
})
