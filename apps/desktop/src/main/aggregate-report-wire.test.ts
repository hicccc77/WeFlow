import assert from 'node:assert/strict'
import test from 'node:test'
import { aggregateResultFromWire, aggregateSnapshotFromWire } from './aggregate-analysis-wire.ts'
import { AGGREGATE_CATEGORY_IDS } from '../shared/aggregate-analysis.ts'

const encode = (value: unknown) => new TextEncoder().encode(JSON.stringify(value))
const OFFSET = 480
const yearFrom = (year: number) => Date.UTC(year, 0, 1) - OFFSET * 60_000
const months = (year: number) => Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, '0')}`)
const grid = () => Array.from({ length: 7 }, () => Array.from({ length: 24 }, () => 0))
const peakGrid = () => { const g = grid(); g[4][23] = 9; return g }
const friend = { conversation_id: 'wxid_a', display_name: '张三' }

// Contract §7 sample (alpha-annual-v2), year mode.
const annual = (overrides: Record<string, unknown> = {}) => ({
  algorithm_version: 'alpha-annual-v2', utc_offset_minutes: OFFSET, from_unix_ms: yearFrom(2024), to_unix_ms: yearFrom(2025),
  year: 2024, all_time: false, conversations_analyzed: 3, conversations_with_messages: 2, conversations_failed: 0, conversations_excluded: 1, truncated: false,
  overview: {
    total_messages: 120, sent_messages: 60, received_messages: 59, unknown_direction_messages: 1, friends: 2, active_days: 40,
    first_message_unix_ms: yearFrom(2024) + 1000, last_message_unix_ms: yearFrom(2025) - 1000,
    categories: AGGREGATE_CATEGORY_IDS.map(category => ({ category, messages: category === 'text' ? 120 : 0 }))
  },
  top_friends: [{ ...friend, messages: 100, sent: 50, received: 50 }, { conversation_id: 'wxid_b', display_name: '', messages: 20, sent: 10, received: 9 }],
  monthly_companions: months(2024).map((period, i) => i === 0
    ? { period, period_messages: 30, ...friend, messages: 25 }
    : { period, period_messages: 0, conversation_id: null, display_name: null, messages: null }),
  heatmap: { weekday_hour_counts: peakGrid(), peak: { weekday: 4, hour: 23, messages: 9 } },
  night_companion: { ...friend, night_messages: 6, total_night_messages: 8, share: 0.75 },
  night_share_of_all: 8 / 120,
  initiative: { starts_mine: 3, starts_peer: 1, rate_mine: 0.75, top_initiated: { ...friend, starts_mine: 3, starts_peer: 1 } },
  response: {
    mine: { count: 12, average_ms: 61_000.5, fastest_ms: 2000 }, peer: null,
    fastest_friend: { ...friend, average_ms: 61_000.5, replies: 12 }
  },
  balanced_friend: { ...friend, sent: 50, received: 50, balance: 1 },
  streak: { ...friend, days: 5, start_date: '2024-03-01', end_date: '2024-03-05' },
  account_streak: { days: 7, start_date: '2024-02-28', end_date: '2024-03-05' },
  busiest_day: { date: '2024-03-02', messages: 40, top_friend: { ...friend, messages: 35 } },
  fading_friend: { conversation_id: 'wxid_b', display_name: '李四', early_messages: 90, late_messages: 2,
    early_start: '2024-01-01', early_end: '2024-07-01', late_start: '2024-07-02', late_end: '2024-12-31' },
  phrases: [{ text: '哈哈哈', count: 9 }, { text: '好的', count: 2 }],
  moments: { status: 'ok', available: true, posts: 4, post_types: [{ content_type: 1, count: 3 }, { content_type: 15, count: 1 }],
    likes_received: 10, top_likers: [{ username: 'wxid_a', count: 6 }], likes_given: 3, top_liked_authors: [{ username: 'wxid_b', count: 3 }] },
  ...overrides
})

// Contract §8 sample (alpha-dual-v1), year mode.
const dual = (overrides: Record<string, unknown> = {}) => ({
  algorithm_version: 'alpha-dual-v1', utc_offset_minutes: OFFSET, from_unix_ms: yearFrom(2024), to_unix_ms: yearFrom(2025),
  ...friend, year: 2024, all_time: false,
  first_chat: { date: '2019-05-01', sent_at_unix_ms: 1_556_640_000_000, messages: [
    { direction: 2, sent_at_unix_ms: 1_556_640_000_000, text: '你好' }, { direction: 1, sent_at_unix_ms: 1_556_640_060_000, text: '[图片]' }] },
  range_first_chat: { date: '2024-01-01', sent_at_unix_ms: yearFrom(2024) + 5000, messages: [{ direction: 1, sent_at_unix_ms: yearFrom(2024) + 5000, text: '新年快乐' }] },
  totals: { messages: 100, sent: 50, received: 49, unknown: 1, words_mine: 300, words_peer: 280, text_messages_mine: 40, text_messages_peer: 39,
    images: 5, voices: 2, videos: 1, emojis: 7, active_days: 30, first_message_unix_ms: yearFrom(2024) + 5000, last_message_unix_ms: yearFrom(2025) - 1, night_messages: 4 },
  categories: AGGREGATE_CATEGORY_IDS.map(category => ({ category, messages: 0, sent: 0, received: 0 })),
  heatmap: { weekday_hour_counts: peakGrid(), peak: { weekday: 4, hour: 23, messages: 9 } },
  monthly: months(2024).map(month => ({ month, sent: 1, received: 1, unknown: 0 })),
  initiative: { starts_mine: 0, starts_peer: 0, rate_mine: null },
  response: { mine: { count: 3, average_ms: 1000, fastest_ms: 10, slowest_ms: 86_400_000 }, peer: null },
  streak: { days: 3, start_date: '2024-02-01', end_date: '2024-02-03' },
  busiest_day: { date: '2024-02-02', messages: 20 },
  phrases: { shared: [{ text: '晚安', mine: 3, peer: 4 }], mine_exclusive: [{ text: '收到', mine: 6, peer: 1 }], peer_exclusive: [] },
  ...overrides
})

test('algorithm_version selects the snapshot field; unknown versions are rejected', () => {
  assert.deepEqual(Object.keys(aggregateResultFromWire(encode(annual()))), ['annualReport'])
  assert.deepEqual(Object.keys(aggregateResultFromWire(encode(dual()))), ['dualReport'])
  const snapshot = aggregateSnapshotFromWire({ analysisId: 'aggregate-1', state: 2, conversationsDone: 3, conversationsTotal: 3, conversationsFailed: 0,
    reportJson: encode(annual()), errorCode: '' }, 'aggregate-1')
  assert.equal(snapshot.annualReport?.year, 2024)
  assert.equal(Object.hasOwn(snapshot, 'report') || Object.hasOwn(snapshot, 'dualReport'), false)
  for (const version of ['alpha-annual-v1', 'alpha-annual-v3', 'alpha-dual-v2', '', undefined]) {
    assert.throws(() => aggregateResultFromWire(encode(annual({ algorithm_version: version }))), /ANALYSIS_REPORT_INVALID/, String(version))
  }
  assert.throws(() => aggregateResultFromWire(new Uint8Array([0xff])), /ANALYSIS_REPORT_INVALID/)
})

test('annual report maps snake_case to the camelCase view and ignores additive keys', () => {
  const report = aggregateResultFromWire(encode(annual({ future_card: { x: 1 } }))).annualReport!
  assert.equal(report.algorithmVersion, 'alpha-annual-v2')
  assert.deepEqual([report.year, report.allTime, report.fromUnixMs, report.toUnixMs], [2024, false, yearFrom(2024), yearFrom(2025)])
  assert.equal(report.overview.unknownDirectionMessages, 1)
  assert.deepEqual(report.overview.categories[0], { category: 'text', messages: 120 })
  assert.deepEqual(report.topFriends[1], { conversationId: 'wxid_b', displayName: '', messages: 20, sent: 10, received: 9 })
  assert.deepEqual(report.monthlyCompanions[0], { period: '2024-01', periodMessages: 30, conversationId: 'wxid_a', displayName: '张三', messages: 25 })
  assert.deepEqual(report.monthlyCompanions[1], { period: '2024-02', periodMessages: 0, conversationId: null, displayName: null, messages: null })
  assert.deepEqual(report.heatmap.peak, { weekday: 4, hour: 23, messages: 9 })
  assert.deepEqual(report.nightCompanion, { conversationId: 'wxid_a', displayName: '张三', nightMessages: 6, totalNightMessages: 8, share: 0.75 })
  assert.deepEqual(report.initiative, { startsMine: 3, startsPeer: 1, rateMine: 0.75, topInitiated: { conversationId: 'wxid_a', displayName: '张三', startsMine: 3, startsPeer: 1 } })
  assert.deepEqual(report.response, { mine: { count: 12, averageMs: 61_000.5, fastestMs: 2000 }, peer: null,
    fastestFriend: { conversationId: 'wxid_a', displayName: '张三', averageMs: 61_000.5, replies: 12 } })
  assert.deepEqual(report.streak, { conversationId: 'wxid_a', displayName: '张三', days: 5, startDate: '2024-03-01', endDate: '2024-03-05' })
  assert.deepEqual(report.accountStreak, { days: 7, startDate: '2024-02-28', endDate: '2024-03-05' })
  assert.deepEqual(report.busiestDay, { date: '2024-03-02', messages: 40, topFriend: { conversationId: 'wxid_a', displayName: '张三', messages: 35 } })
  assert.equal(report.fadingFriend?.lateEnd, '2024-12-31')
  assert.deepEqual(report.phrases, [{ text: '哈哈哈', count: 9 }, { text: '好的', count: 2 }])
  assert.deepEqual(report.moments, { status: 'ok', posts: 4, postTypes: [{ contentType: 1, count: 3 }, { contentType: 15, count: 1 }],
    likesReceived: 10, topLikers: [{ username: 'wxid_a', count: 6 }], likesGiven: 3, topLikedAuthors: [{ username: 'wxid_b', count: 3 }] })
  assert.equal(Object.hasOwn(report, 'future_card'), false)
})

test('annual 全部时间 and empty data use nulls, yearly companions and no year', () => {
  const report = aggregateResultFromWire(encode(annual({
    from_unix_ms: null, to_unix_ms: null, year: null, all_time: true,
    monthly_companions: [{ period: '2019', period_messages: 3, ...friend, messages: 3 }, { period: '2020', period_messages: 0, conversation_id: null, display_name: null, messages: null }],
    heatmap: { weekday_hour_counts: grid(), peak: null }, night_companion: null, night_share_of_all: null,
    initiative: { starts_mine: 0, starts_peer: 0, rate_mine: null, top_initiated: null },
    response: { mine: null, peer: null, fastest_friend: null }, balanced_friend: null, streak: null, account_streak: null,
    busiest_day: null, fading_friend: null, phrases: [], moments: null
  }))).annualReport!
  assert.deepEqual([report.year, report.allTime, report.fromUnixMs, report.toUnixMs], [null, true, null, null])
  assert.deepEqual(report.monthlyCompanions.map(item => item.period), ['2019', '2020'])
  assert.equal(report.heatmap.peak, null)
  assert.equal(report.moments, null)
  assert.equal(report.busiestDay, null)
  const custom = aggregateResultFromWire(encode(annual({ year: null, from_unix_ms: yearFrom(2024), to_unix_ms: yearFrom(2024) + 86_400_000 * 40,
    monthly_companions: [{ period: '2024-01', period_messages: 0 }, { period: '2024-02', period_messages: 0 }] }))).annualReport!
  assert.deepEqual([custom.year, custom.allTime], [null, false])
  const unavailable = aggregateResultFromWire(encode(annual({ moments: { status: 'unavailable', available: false, posts: 0, post_types: [],
    likes_received: 0, top_likers: [], likes_given: 0, top_liked_authors: [] } }))).annualReport!
  assert.equal(unavailable.moments?.status, 'unavailable')
})

test('annual shape faults are ANALYSIS_REPORT_INVALID', () => {
  const base = annual()
  const companions = base.monthly_companions
  for (const overrides of [
    { all_time: true }, { all_time: 'false' }, { year: 2023 }, { year: 2024.5 }, { year: null, all_time: true },
    { from_unix_ms: yearFrom(2024) + 1 }, { from_unix_ms: yearFrom(2025), year: null }, { utc_offset_minutes: 0 }, { truncated: null },
    { overview: { ...base.overview, friends: -1 } }, { overview: { ...base.overview, categories: base.overview.categories.slice(1) } },
    { top_friends: Array.from({ length: 11 }, () => base.top_friends[0]) }, { top_friends: [{ ...base.top_friends[0], conversation_id: '' }] },
    { top_friends: [{ ...base.top_friends[0], display_name: 'x'.repeat(1025) }] },
    { monthly_companions: companions.slice(1) }, { monthly_companions: [...companions.slice(1), companions[0]] },
    { monthly_companions: companions.map((item, i) => i === 1 ? { ...item, conversation_id: 'wxid_a' } : item) },
    { monthly_companions: companions.map((item, i) => i === 0 ? { ...item, messages: 31 } : item) },
    { monthly_companions: companions.map((item, i) => i === 0 ? { ...item, conversation_id: null } : item) },
    { heatmap: { weekday_hour_counts: grid(), peak: { weekday: 4, hour: 23, messages: 9 } } },
    { heatmap: { weekday_hour_counts: peakGrid(), peak: null } }, { heatmap: { weekday_hour_counts: peakGrid(), peak: { weekday: 7, hour: 0, messages: 9 } } },
    { heatmap: { weekday_hour_counts: peakGrid().slice(1), peak: { weekday: 4, hour: 23, messages: 9 } } },
    { night_companion: { ...base.night_companion, share: 1.01 } }, { night_companion: { ...base.night_companion, night_messages: 9 } },
    { night_share_of_all: -0.1 }, { night_share_of_all: '0.5' },
    { initiative: { ...base.initiative, rate_mine: null } }, { initiative: { ...base.initiative, starts_mine: 0, starts_peer: 0 } },
    { response: { ...base.response, mine: { count: 0, average_ms: 1, fastest_ms: 1 } } },
    { response: { ...base.response, peer: { count: 1, average_ms: 86_400_001, fastest_ms: 1 } } },
    { balanced_friend: { ...base.balanced_friend, balance: 2 } },
    { streak: { ...base.streak, start_date: '2024-03-06' } }, { account_streak: { days: 0, start_date: '2024-01-01', end_date: '2024-01-01' } },
    { busiest_day: { date: '2024-3-2', messages: 1, top_friend: null } },
    { fading_friend: { ...base.fading_friend, late_start: '2024-07-01' } },
    { phrases: Array.from({ length: 33 }, (_, i) => ({ text: `短句${i}`, count: 2 })) }, { phrases: [{ text: '', count: 2 }] },
    { phrases: [{ text: '好'.repeat(201), count: 2 }] }, { moments: { ...base.moments, status: 'missing' } },
    { moments: { ...base.moments, top_likers: Array.from({ length: 11 }, (_, i) => ({ username: `u${i}`, count: 1 })) } },
    { moments: { ...base.moments, top_liked_authors: [{ username: '', count: 1 }] } }
  ]) assert.throws(() => aggregateResultFromWire(encode(annual(overrides))), /ANALYSIS_REPORT_INVALID/, JSON.stringify(overrides).slice(0, 120))
  // Code points, not UTF-16 units: 200 emoji are 400 units and still fit.
  assert.equal(aggregateResultFromWire(encode(annual({ phrases: [{ text: '😀'.repeat(200), count: 2 }] }))).annualReport?.phrases.length, 1)
})

test('dual report maps snake_case to the camelCase view, including first chats and phrase lists', () => {
  const report = aggregateResultFromWire(encode(dual({ extra: true }))).dualReport!
  assert.equal(report.algorithmVersion, 'alpha-dual-v1')
  assert.deepEqual([report.conversationId, report.displayName, report.year, report.allTime], ['wxid_a', '张三', 2024, false])
  assert.deepEqual(report.firstChat, { date: '2019-05-01', sentAtUnixMs: 1_556_640_000_000, messages: [
    { direction: 2, sentAtUnixMs: 1_556_640_000_000, text: '你好' }, { direction: 1, sentAtUnixMs: 1_556_640_060_000, text: '[图片]' }] })
  assert.equal(report.rangeFirstChat?.messages[0].text, '新年快乐')
  assert.equal(report.totals.wordsPeer, 280)
  assert.equal(report.totals.lastMessageUnixMs, yearFrom(2025) - 1)
  assert.equal(report.monthly.length, 12)
  assert.deepEqual(report.initiative, { startsMine: 0, startsPeer: 0, rateMine: null })
  assert.deepEqual(report.response, { mine: { count: 3, averageMs: 1000, fastestMs: 10, slowestMs: 86_400_000 }, peer: null })
  assert.deepEqual(report.streak, { days: 3, startDate: '2024-02-01', endDate: '2024-02-03' })
  assert.deepEqual(report.busiestDay, { date: '2024-02-02', messages: 20 })
  assert.deepEqual(report.phrases, { shared: [{ text: '晚安', mine: 3, peer: 4 }], mineExclusive: [{ text: '收到', mine: 6, peer: 1 }], peerExclusive: [] })
  assert.equal(Object.hasOwn(report, 'extra'), false)
  const allTime = aggregateResultFromWire(encode(dual({ from_unix_ms: null, to_unix_ms: null, year: null, all_time: true, range_first_chat: null,
    first_chat: null, monthly: [{ month: '2023-12', sent: 0, received: 0, unknown: 0 }, { month: '2024-01', sent: 1, received: 0, unknown: 0 }],
    streak: null, busiest_day: null, heatmap: { weekday_hour_counts: grid(), peak: null } }))).dualReport!
  assert.deepEqual([allTime.year, allTime.allTime, allTime.firstChat, allTime.rangeFirstChat], [null, true, null, null])
  assert.equal(aggregateResultFromWire(encode(dual({ first_chat: { ...dual().first_chat, messages: [{ direction: 0, sent_at_unix_ms: 1, text: '字'.repeat(500) }] } })))
    .dualReport?.firstChat?.messages[0].text.length, 500)
})

test('dual shape faults are ANALYSIS_REPORT_INVALID', () => {
  const base = dual()
  const first = base.first_chat
  for (const overrides of [
    { conversation_id: '' }, { conversation_id: 7 }, { display_name: null },
    { first_chat: { ...first, messages: [...first.messages, ...first.messages] } },
    { first_chat: { ...first, messages: [{ direction: 3, sent_at_unix_ms: 1, text: 'x' }] } },
    { first_chat: { ...first, messages: [{ direction: 1, sent_at_unix_ms: 1, text: '字'.repeat(501) }] } },
    { first_chat: { ...first, messages: [...first.messages].reverse() } }, { first_chat: { ...first, date: '2019-5-1' } },
    { range_first_chat: base.range_first_chat, year: null, from_unix_ms: yearFrom(2024), to_unix_ms: yearFrom(2024) + 1000,
      monthly: [{ month: '2024-01', sent: 0, received: 0, unknown: 0 }] },
    { totals: { ...base.totals, emojis: -1 } }, { totals: { ...base.totals, words_mine: '3' } },
    { categories: base.categories.slice(0, 14) }, { monthly: base.monthly.slice(0, 11) },
    { year: null, all_time: false, range_first_chat: null, monthly: [{ month: '2024-01', sent: 0, received: 0, unknown: 0 }, { month: '2024-03', sent: 0, received: 0, unknown: 0 }] },
    { monthly: base.monthly.map((item, i) => i ? item : { month: '2024-01', sent: 1, received: 1 }) },
    { initiative: { starts_mine: 1, starts_peer: 0, rate_mine: null } }, { initiative: { starts_mine: 1, starts_peer: 1, rate_mine: 1.5 } },
    { response: { mine: { count: 3, average_ms: 1000, fastest_ms: 10 }, peer: null } },
    { streak: { days: 0, start_date: '2024-02-01', end_date: '2024-02-01' } }, { busiest_day: { date: '2024-02-02', messages: 0 } },
    { phrases: { ...base.phrases, shared: Array.from({ length: 21 }, (_, i) => ({ text: `词${i}`, mine: 1, peer: 1 })) } },
    { phrases: { ...base.phrases, peer_exclusive: undefined } }, { phrases: { ...base.phrases, mine_exclusive: [{ text: '好'.repeat(201), mine: 2, peer: 0 }] } }
  ]) assert.throws(() => aggregateResultFromWire(encode(dual(overrides))), /ANALYSIS_REPORT_INVALID/, JSON.stringify(overrides).slice(0, 120))
})
