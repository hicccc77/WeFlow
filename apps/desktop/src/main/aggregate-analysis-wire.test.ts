import assert from 'node:assert/strict'
import test from 'node:test'
import {
  aggregateAnalysisId, aggregateReportFromWire, aggregateSnapshotFromWire, aggregateStartedFromWire, aggregateStartRequest, excludedConversationIds,
  MAX_RANKED_CONVERSATIONS, MAX_RANKED_SENDERS
} from './aggregate-analysis-wire.ts'
import { MAX_REPORT_BYTES } from './aggregate-wire-fields.ts'
import { AGGREGATE_CATEGORY_IDS } from '../shared/aggregate-analysis.ts'
import type { WatchAggregateAnalysisResponse } from '@weflow-lite/protocol/alpha/engine/v1/engine'

const encode = (value: unknown) => new TextEncoder().encode(JSON.stringify(value))
const dir = { sent: 1, received: 2, unknown: 0 }
const wire = (overrides: Record<string, unknown> = {}) => ({
  algorithm_version: 'alpha-aggregate-v1', scope: 'private_chats', utc_offset_minutes: 480, from_unix_ms: null, to_unix_ms: null,
  conversations_analyzed: 3, conversations_with_messages: 2, conversations_failed: 0, conversations_excluded: 1, truncated: false,
  total_messages: 3, sent_messages: 1, received_messages: 2, unknown_direction_messages: 0, system_messages: 4,
  first_message_unix_ms: 1_700_000_000_000, last_message_unix_ms: 1_710_000_000_000, active_days: 1,
  longest_streak_days: 1, longest_streak_start: '2024-01-02', longest_streak_end: '2024-01-02',
  busiest_day: { date: '2024-01-02', messages: 3 },
  categories: AGGREGATE_CATEGORY_IDS.map(category => ({ category, messages: 0, sent: 0, received: 0 })),
  hourly: Array.from({ length: 24 }, (_, hour) => ({ hour, sent: 0, received: 0, unknown: 0 })),
  weekday_hour_counts: Array.from({ length: 7 }, () => Array.from({ length: 24 }, () => 0)),
  monthly: [{ month: '2024-01', ...dir }], daily: [{ date: '2024-01-02', ...dir }],
  top_conversations: [{ conversation_id: 'wxid_a', display_name: '张三', messages: 3, sent: 1, received: 2, active_days: 1,
    first_message_unix_ms: 1_700_000_000_000, last_message_unix_ms: null }],
  top_senders: [], distinct_senders: 0, ...overrides
})
const watch = (overrides: Partial<WatchAggregateAnalysisResponse> = {}): WatchAggregateAnalysisResponse => ({
  analysisId: 'aggregate-1', state: 1, conversationsDone: 50, conversationsTotal: 120, conversationsFailed: 1,
  reportJson: new Uint8Array(), errorCode: '', ...overrides
})

test('private and group requests map to the Engine Start request with int64 bounds as bigint', () => {
  assert.deepEqual(aggregateStartRequest('acct', { scope: 'private', excludedConversationIds: [' wxid_a ', 'wxid_a', 'wxid_b'], utcOffsetMinutes: 480 }), {
    accountId: 'acct', scope: 1, conversationId: '', excludedConversationIds: ['wxid_a', 'wxid_b'], utcOffsetMinutes: 480
  })
  assert.deepEqual(aggregateStartRequest('acct', { scope: 'group', conversationId: 'room@chatroom', fromUnixMs: 0, toUnixMs: 1_700_000_000_000, excludedConversationIds: [] }), {
    accountId: 'acct', scope: 2, conversationId: 'room@chatroom', excludedConversationIds: [], fromUnixMs: 0n, toUnixMs: 1_700_000_000_000n
  })
  assert.equal(aggregateStartRequest('acct', { scope: 'private', conversationId: undefined }).scope, 1)
})

test('annual and dual requests map to Engine scopes 3 and 4', () => {
  assert.deepEqual(aggregateStartRequest('acct', { scope: 'annual', excludedConversationIds: ['wxid_a'], fromUnixMs: 1_704_038_400_000, toUnixMs: 1_735_660_800_000, utcOffsetMinutes: 480 }), {
    accountId: 'acct', scope: 3, conversationId: '', excludedConversationIds: ['wxid_a'], fromUnixMs: 1_704_038_400_000n, toUnixMs: 1_735_660_800_000n, utcOffsetMinutes: 480
  })
  // 全部时间: no bounds at all.
  assert.deepEqual(aggregateStartRequest('acct', { scope: 'annual' }), { accountId: 'acct', scope: 3, conversationId: '', excludedConversationIds: [] })
  assert.deepEqual(aggregateStartRequest('acct', { scope: 'dual', conversationId: ' wxid_a ', excludedConversationIds: [] }), {
    accountId: 'acct', scope: 4, conversationId: 'wxid_a', excludedConversationIds: []
  })
  for (const request of [
    { scope: 'annual', conversationId: 'wxid_a' }, { scope: 'annual', conversationId: '' }, { scope: 'dual' }, { scope: 'dual', conversationId: ' ' },
    { scope: 'dual', conversationId: 'wxid_a', excludedConversationIds: ['wxid_b'] }, { scope: 'dual', conversationId: 'a\u0000b' },
    { scope: 'dual', conversationId: 'x'.repeat(257) }, { scope: 'Annual' }, { scope: 'toString' }, { scope: 3 }
  ]) assert.throws(() => aggregateStartRequest('acct', request), /ANALYSIS_OPTIONS_INVALID/, JSON.stringify(request))
})

test('off-contract requests are rejected before Engine dispatch', () => {
  for (const request of [
    undefined, null, [], 'private', { scope: 'all' }, { scope: 'private', conversationId: 'wxid_a' }, { scope: 'group' },
    { scope: 'group', conversationId: ' ' }, { scope: 'group', conversationId: 'room@chatroom', excludedConversationIds: ['x'] },
    { scope: 'private', extra: true }, { scope: 'private', excludedConversationIds: 'wxid_a' },
    { scope: 'private', excludedConversationIds: [''] }, { scope: 'private', excludedConversationIds: ['a\u0000b'] },
    { scope: 'private', excludedConversationIds: ['a\nb'] }, { scope: 'private', excludedConversationIds: ['x'.repeat(257)] },
    { scope: 'private', excludedConversationIds: [7] }, { scope: 'private', excludedConversationIds: Array.from({ length: 5001 }, (_, i) => `w${i}`) },
    { scope: 'private', fromUnixMs: -1 }, { scope: 'private', fromUnixMs: 1.5 }, { scope: 'private', toUnixMs: '1' },
    { scope: 'private', fromUnixMs: 2 ** 53 }, { scope: 'private', fromUnixMs: 5, toUnixMs: 5 }, { scope: 'private', fromUnixMs: 6, toUnixMs: 5 },
    { scope: 'private', utcOffsetMinutes: 841 }, { scope: 'private', utcOffsetMinutes: -721 }, { scope: 'private', utcOffsetMinutes: 30.5 }
  ]) assert.throws(() => aggregateStartRequest('acct', request), /ANALYSIS_OPTIONS_INVALID/, JSON.stringify(request)?.slice(0, 80))
  for (const account of ['', ' ', 'a\0', 'x'.repeat(257), 7]) assert.throws(() => aggregateStartRequest(account, { scope: 'private' }), /ANALYSIS_REQUEST_INVALID/)
  assert.equal(excludedConversationIds(Array.from({ length: 5000 }, (_, i) => `w${i}`)).length, 5000)
  for (const id of ['aggregate-1', 'a.b_c-9']) assert.equal(aggregateAnalysisId(id), id)
  for (const id of ['', 'a/b', 'a b', 'x'.repeat(257), 1]) assert.throws(() => aggregateAnalysisId(id), /ANALYSIS_REQUEST_INVALID/)
})

test('Start response becomes the renderer handle; expiry stays a safe number', () => {
  assert.deepEqual(aggregateStartedFromWire({ analysisId: 'aggregate-1', conversationsTotal: 471, expiresAtUnixMs: 1_760_000_000_000n }),
    { analysisId: 'aggregate-1', conversationsTotal: 471, expiresAtUnixMs: 1_760_000_000_000 })
  assert.throws(() => aggregateStartedFromWire(undefined), /ANALYSIS_RESPONSE_MISSING/)
  for (const response of [{ analysisId: '', conversationsTotal: 1, expiresAtUnixMs: 1n }, { analysisId: 'a', conversationsTotal: 1, expiresAtUnixMs: 0n },
    { analysisId: 'a', conversationsTotal: 1, expiresAtUnixMs: 2n ** 60n }]) assert.throws(() => aggregateStartedFromWire(response), /ANALYSIS_RESPONSE_INVALID/)
})

test('Watch snapshots carry progress, the parsed report on completion and a stable failure code', () => {
  assert.deepEqual(aggregateSnapshotFromWire(watch(), 'aggregate-1'),
    { analysisId: 'aggregate-1', state: 'running', conversationsDone: 50, conversationsTotal: 120, conversationsFailed: 1 })
  const done = aggregateSnapshotFromWire(watch({ state: 2, conversationsDone: 120, reportJson: encode(wire()) }), 'aggregate-1')
  assert.equal(done.state, 'completed')
  assert.equal(done.report?.totalMessages, 3)
  assert.equal(aggregateSnapshotFromWire(watch({ state: 3, errorCode: 'AGGREGATE_COMPONENT_UPGRADE_REQUIRED' }), 'aggregate-1').errorCode, 'AGGREGATE_COMPONENT_UPGRADE_REQUIRED')
  assert.equal(aggregateSnapshotFromWire(watch({ state: 3, errorCode: 'C:\\Users\\x failed' }), 'aggregate-1').errorCode, 'AGGREGATE_ANALYSIS_FAILED')
  assert.equal(Object.hasOwn(aggregateSnapshotFromWire(watch({ state: 4, errorCode: 'IGNORED' }), 'aggregate-1'), 'errorCode'), false)
  assert.throws(() => aggregateSnapshotFromWire(undefined, 'aggregate-1'), /ANALYSIS_RESPONSE_MISSING/)
  for (const response of [watch({ analysisId: 'other' }), watch({ state: 0 }), watch({ state: 9 as WatchAggregateAnalysisResponse['state'] }), watch({ conversationsDone: 121 }),
    watch({ conversationsFailed: 121 }), watch({ state: 2 }), watch({ reportJson: encode(wire()) })]) {
    assert.throws(() => aggregateSnapshotFromWire(response, 'aggregate-1'), /ANALYSIS_RESPONSE_INVALID/)
  }
  assert.throws(() => aggregateSnapshotFromWire(watch({ state: 2, reportJson: encode({}) }), 'aggregate-1'), /ANALYSIS_REPORT_INVALID/)
})

test('report maps snake_case to the camelCase view and tolerates additive keys', () => {
  const report = aggregateReportFromWire(encode(wire({ future_field: { nested: true }, scope: 'group_chat', distinct_senders: 2,
    top_senders: [{ sender_id: 'wxid_b', messages: 2, is_self: false, extra: 1 }, { sender_id: 'me', messages: 1, is_self: true }] })))
  assert.equal(report.scope, 'group')
  assert.equal(report.algorithmVersion, 'alpha-aggregate-v1')
  assert.equal(report.fromUnixMs, null)
  assert.equal(report.categories.length, AGGREGATE_CATEGORY_IDS.length)
  assert.deepEqual(report.categories.map(item => item.category), [...AGGREGATE_CATEGORY_IDS])
  assert.deepEqual(report.hourly[23], { hour: 23, sent: 0, received: 0, unknown: 0 })
  assert.equal(report.weekdayHourCounts.length, 7)
  assert.deepEqual(report.monthly, [{ month: '2024-01', ...dir }])
  assert.deepEqual(report.daily, [{ date: '2024-01-02', ...dir }])
  assert.deepEqual(report.busiestDay, { date: '2024-01-02', messages: 3 })
  assert.deepEqual(report.topConversations[0], { conversationId: 'wxid_a', displayName: '张三', messages: 3, sent: 1, received: 2, activeDays: 1,
    firstMessageUnixMs: 1_700_000_000_000, lastMessageUnixMs: null })
  assert.deepEqual(report.topSenders, [{ senderId: 'wxid_b', messages: 2, isSelf: false }, { senderId: 'me', messages: 1, isSelf: true }])
  assert.equal(Object.hasOwn(report, 'future_field'), false)
  assert.equal(aggregateReportFromWire(encode(wire({ busiest_day: null, longest_streak_start: null, first_message_unix_ms: null }))).busiestDay, null)
})

test('report shape faults are ANALYSIS_REPORT_INVALID', () => {
  const swapped = [...wire().categories]; [swapped[0], swapped[1]] = [swapped[1], swapped[0]]
  const hours = wire().hourly
  for (const overrides of [
    { algorithm_version: 'alpha-aggregate-v2' }, { scope: 'private' }, { utc_offset_minutes: 900 }, { truncated: 0 },
    { total_messages: -1 }, { sent_messages: 1.5 }, { received_messages: Number.MAX_SAFE_INTEGER + 2 }, { system_messages: '4' },
    { categories: swapped }, { categories: wire().categories.slice(1) }, { categories: [...wire().categories, wire().categories[0]] },
    { hourly: hours.slice(1) }, { hourly: hours.map((item, i) => i === 3 ? { ...item, hour: 4 } : item) },
    { hourly: hours.map((item, i) => i === 3 ? { ...item, unknown: -1 } : item) },
    { weekday_hour_counts: wire().weekday_hour_counts.slice(1) }, { weekday_hour_counts: wire().weekday_hour_counts.map(row => row.slice(1)) },
    { monthly: [{ month: '2024-13', ...dir }] }, { monthly: [{ month: '2024-1', ...dir }] }, { daily: [{ date: '2024/01/02', ...dir }] },
    { daily: [{ date: '2024-01-02', sent: 1, received: 1 }] }, { longest_streak_end: 'yesterday' }, { busiest_day: { date: '2024-01-02' } },
    { first_message_unix_ms: -5 }, { top_conversations: [{ conversation_id: 7 }] },
    { top_conversations: new Array(MAX_RANKED_CONVERSATIONS + 1) },
    { scope: 'group_chat', top_senders: Array.from({ length: MAX_RANKED_SENDERS + 1 }, (_, i) => ({ sender_id: `w${i}`, messages: 1, is_self: false })) },
    { top_senders: [{ sender_id: 'x', messages: 1, is_self: 'no' }] }, { distinct_senders: null }
  ]) assert.throws(() => aggregateReportFromWire(encode(wire(overrides))), /ANALYSIS_REPORT_INVALID/, JSON.stringify(overrides).slice(0, 80))
  assert.throws(() => aggregateReportFromWire(new Uint8Array([0xff])), /ANALYSIS_REPORT_INVALID/)
  assert.throws(() => aggregateReportFromWire(encode([])), /ANALYSIS_REPORT_INVALID/)
})

test('private ranking crosses the legacy 20000 limit; group senders stay at 200', () => {
  // Worst realistic 全部时间 report: 25-char ids, 30-character CJK names, ~15 years of days.
  const name = (i: number) => Array.from({ length: 30 }, (_, k) => String.fromCodePoint(0x4E00 + (i * 31 + k) % 20_000)).join('')
  const rankCount = 25_001
  assert.ok(rankCount < MAX_RANKED_CONVERSATIONS)
  const ranked = Array.from({ length: rankCount }, (_, i) => ({
    conversation_id: `wxid_${String(i).padStart(20, '0')}`, display_name: name(i), messages: 3_580_246 - i, sent: 1_234_567, received: 2_345_678,
    active_days: 5500, first_message_unix_ms: 1_300_000_000_000, last_message_unix_ms: 1_790_000_000_000
  }))
  const start = Date.UTC(2011, 8, 1)
  const daily = Array.from({ length: 5500 }, (_, i) => ({ date: new Date(start + i * 86_400_000).toISOString().slice(0, 10), sent: 4_938_268, received: 9_382_712, unknown: 4 }))
  const json = encode(wire({ top_conversations: ranked, daily, conversations_analyzed: rankCount, conversations_with_messages: rankCount }))
  assert.ok(json.byteLength <= MAX_REPORT_BYTES - 1024 * 1024, `${json.byteLength} bytes`)
  const report = aggregateReportFromWire(json)
  assert.equal(report.topConversations.length, rankCount)
  assert.equal(report.topConversations[rankCount - 1].conversationId, `wxid_${String(rankCount - 1).padStart(20, '0')}`)
  assert.equal(report.topConversations[0].displayName, name(0))
  assert.equal(report.daily.length, 5500)
  const senders = Array.from({ length: MAX_RANKED_SENDERS }, (_, i) => ({ sender_id: `w${i}`, messages: 1, is_self: false }))
  assert.equal(aggregateReportFromWire(encode(wire({ scope: 'group_chat', top_senders: senders }))).topSenders.length, MAX_RANKED_SENDERS)
})

test('partial reports preserve closed failure reasons and reject fabricated metadata', () => {
  const reasons = [{ code: 'NATIVE_AGGREGATE_BUDGET_EXCEEDED', count: 1 }, { code: 'NATIVE_QUERY_SOURCE_UNAVAILABLE', count: 2 }]
  const report = aggregateReportFromWire(encode(wire({ conversations_failed: 3, truncated: true, read_failure_reasons: reasons })))
  assert.deepEqual(report.readFailureReasons, reasons)
  for (const invalid of [
    [{ code: 'UNDECLARED_FAKE_REASON', count: 3 }],
    [{ code: reasons[0].code, count: 0 }],
    [{ code: reasons[0].code, count: 2 }],
    [{ code: reasons[0].code, count: 1 }, { code: reasons[0].code, count: 2 }]
  ]) assert.throws(() => aggregateReportFromWire(encode(wire({ conversations_failed: 3, read_failure_reasons: invalid }))), /ANALYSIS_REPORT_INVALID/)
})
