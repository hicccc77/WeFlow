import assert from 'node:assert/strict'
import { test } from 'node:test'
import { chatExportHistoryId, chatExportHistoryList, chatExportHistoryRecord, chatExportHistoryRecords } from './chat-export-history-wire.ts'
const accountId = '11111111-1111-4111-8111-111111111111', scheduleId = '22222222-2222-4222-8222-222222222222', runId = '33333333-3333-4333-8333-333333333333'
const row = () => ({ accountId, scheduleId, runId, conversationId: 'room', state: 'completed', createdAtUnixMs: 100n, updatedAtUnixMs: 200n, finishedAtUnixMs: 200n, artifactCount: 10 })
test('history requests enforce exact identities bounded limits and no extra fields', () => {
  assert.deepEqual(chatExportHistoryList({ accountId, scheduleId: '', limit: 50 }), { accountId, scheduleId: '', limit: 50 })
  assert.deepEqual(chatExportHistoryId({ accountId, runId }), { accountId, runId })
  for (const input of [{ accountId, scheduleId, limit: 101 }, { accountId, scheduleId: '../x', limit: 50 }, { accountId, scheduleId, limit: 50, input: 'secret' }]) assert.throws(() => chatExportHistoryList(input))
})
test('history metadata retains int64 and absence of finish and rejects cross-account data', () => {
  const value = chatExportHistoryRecord({ ...row(), updatedAtUnixMs: 9223372036854775807n, finishedAtUnixMs: undefined }, accountId, runId)
  assert.equal(value.updatedAtUnixMs, '9223372036854775807'); assert.equal(value.finishedAtUnixMs, undefined)
  for (const input of [{ ...row(), accountId: scheduleId }, { ...row(), state: 'made_up' }, { ...row(), createdAtUnixMs: 100 }, { ...row(), artifactCount: -1 }, { ...row(), input: 'private messages' }]) assert.throws(() => chatExportHistoryRecord(input, accountId), /RESPONSE_INVALID/)
})
test('history lists enforce filtering deduplication and truncation shape', () => {
  const request = chatExportHistoryList({ accountId, scheduleId, limit: 2 })
  assert.equal(chatExportHistoryRecords({ records: [row()], truncated: false }, request).records.length, 1)
  for (const raw of [{ records: [row(), row()], truncated: false }, { records: [{ ...row(), scheduleId: runId }], truncated: false }, { records: [], truncated: 'false' }]) assert.throws(() => chatExportHistoryRecords(raw, request), /RESPONSE_INVALID/)
})
