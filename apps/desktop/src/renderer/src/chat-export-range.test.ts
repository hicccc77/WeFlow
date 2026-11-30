import assert from 'node:assert/strict'
import { test } from 'node:test'
import { chatExportRange, chatExportRangeLabel } from './chat-export-range.ts'
import { validateExportRange, requireExportRangeSupport } from '../../shared/export-range.ts'
test('blank and one-sided dates map to optional inclusive bounds', () => {
  assert.deepEqual(chatExportRange('', ''), {})
  assert.deepEqual(chatExportRange('2026-09-08T10:20:30', ''), { startTimeUnixMs: String(new Date(2026, 8, 8, 10, 20, 30).getTime()) })
  assert.match(chatExportRangeLabel('', ''), /不限时间/)
})
test('invalid calendar, reversed intervals and invalid wire values are rejected', () => {
  assert.throws(() => chatExportRange('2026-02-30T00:00', ''))
  assert.throws(() => chatExportRange('2026-09-09T00:00', '2026-09-08T00:00'))
  for (const range of [null, { startTimeUnixMs: '0' }, { endTimeUnixMs: '-1' }, { endTimeUnixMs: '9223372036854775808' }, { startTimeUnixMs: 1 }, { unexpected: true }]) assert.throws(() => validateExportRange(range))
  assert.deepEqual(validateExportRange({ startTimeUnixMs: '1', endTimeUnixMs: '1' }), { startTimeUnixMs: '1', endTimeUnixMs: '1' })
})
test('older Engine cannot silently treat a ranged request as a full export', () => {
  assert.throws(() => requireExportRangeSupport({ startTimeUnixMs: '1' }, false), /未提交导出/)
  assert.doesNotThrow(() => requireExportRangeSupport({}, false))
  assert.doesNotThrow(() => requireExportRangeSupport({ endTimeUnixMs: '1' }, true))
})
