import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { sep } from 'node:path'
import { test } from 'node:test'
import { QueryClient, QueryObserver } from '@tanstack/react-query'
import type { WeFlowLiteAggregateSnapshot, WeFlowLiteAnnualReportV2, WeFlowLiteDualReport } from '../../shared/aggregate-analysis.ts'
import { AGGREGATE_CANCELED, AGGREGATE_LIMIT, AGGREGATE_REPORT_LIMIT, aggregateErrorView, completedResult } from './features/analytics/aggregate-run.ts'
import {
  ANNUAL_CHAPTERS, annualSummaryLines, balanceLead, categoryRows, closingLead, closingQuestion, companionCells, companionChampion, companionLead, companionRuns,
  companionUnit, fadingLead, fastestFriendLead, initiativeLead, initiativeVerdict, momentsLead, nightCompanionLead, nightShareLine, overviewDirectionLine,
  overviewLead, overviewSpan, overviewTiles, peakLead, phraseLead, postTypeLabel, postTypeRows, rankListLabel, reportPartialFailure, responseLead, responseVerdict,
  spanWord, topFriendLead, topFriendRows
} from './features/annual/annual-report/annual-chapters.ts'
import { annualViewStateOptions, backView, DEFAULT_ANNUAL_VIEW, dualView, withPeriod } from './features/annual/annual-view-state.ts'
import {
  bubbleSide, coverLead, coverQuestion, DUAL_CHAPTERS, dualClosingLead, dualClosingQuestion, dualSummaryLines, firstChatLead, monthlySeries, nightLead, PHRASE_TABS,
  phraseCount, phraseList, phrasesLead, replyFacts, totalsLead, versusRows
} from './features/annual/dual-report/dual-chapters.ts'
import { filterPickerRows, pickerRows } from './features/annual/picker/friend-picker.ts'
import {
  annualFolderName, annualHeading, annualTitle, dualFolderName, dualHeading, dualTitle, effectivePeriod, fallbackYears, generateLabel, messagesPerYear,
  NO_YEAR_COUNTS, parsePeriod, periodChoices, periodCount, periodLabel, periodRange, periodSelectOptions, periodValue, safeFolderPart, switcherChoices, withCurrentYear,
  yearsWithData
} from './features/annual/report-period.ts'
import {
  captureSlice, chapterFileName, exportOutcomeCopy, exportProgressCopy, SLICE_ATTEMPTS, sliceCount, sliceRect, sliceScrollDelta
} from './features/annual/report-shell/report-export.ts'
import { splitLeadNumbers } from './features/annual/report-shell/lead-text.ts'
import {
  dateLabel, dateRangeLabel, dateSpanLabel, daysInYear, daysSince, formatCompact, formatDuration, formatPercent, reportDayRange, shortDateLabel, unixDate,
  unixDateTimeLabel, weekdayHourLabel, withUnit
} from './features/annual/report-shell/report-format.ts'
import { dualProgressCopy, pickerFailureMessage, reportFailureMessage } from './features/annual/report-shell/run-copy.ts'

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
const local = (y: number, m: number, d: number) => new Date(y, m - 1, d).getTime()
const grid = (fill = 0) => Array.from({ length: 7 }, () => Array(24).fill(fill) as number[])

function annual(overrides: Partial<WeFlowLiteAnnualReportV2> = {}): WeFlowLiteAnnualReportV2 {
  return {
    algorithmVersion: 'alpha-annual-v2', utcOffsetMinutes: 480, fromUnixMs: Date.UTC(2024, 11, 31, 16), toUnixMs: Date.UTC(2025, 11, 31, 16), year: 2025, allTime: false,
    conversationsAnalyzed: 40, conversationsWithMessages: 12, conversationsFailed: 0, conversationsExcluded: 0, truncated: false,
    overview: {
      totalMessages: 1234, sentMessages: 600, receivedMessages: 630, unknownDirectionMessages: 4, friends: 12, activeDays: 200,
      firstMessageUnixMs: Date.UTC(2025, 0, 1, 1), lastMessageUnixMs: Date.UTC(2025, 11, 30, 12),
      categories: [{ category: 'text', messages: 900 }, { category: 'image', messages: 200 }, { category: 'voice', messages: 50 }, { category: 'link', messages: 0 }, { category: 'other', messages: 4 }]
    },
    topFriends: [
      { conversationId: 'wxid_a', displayName: '阿甲', messages: 600, sent: 300, received: 300 },
      { conversationId: 'wxid_b', displayName: '', messages: 150, sent: 0, received: 150 }
    ],
    monthlyCompanions: [],
    heatmap: { weekdayHourCounts: grid(), peak: { weekday: 2, hour: 22, messages: 88 } },
    nightCompanion: { conversationId: 'wxid_a', displayName: '阿甲', nightMessages: 40, totalNightMessages: 100, share: 0.4 },
    nightShareOfAll: 100 / 1234,
    initiative: { startsMine: 30, startsPeer: 70, rateMine: 0.3, topInitiated: { conversationId: 'wxid_a', displayName: '阿甲', startsMine: 12, startsPeer: 20 } },
    response: { mine: { count: 80, averageMs: 90_000, fastestMs: 2000 }, peer: { count: 70, averageMs: 600_000, fastestMs: 1000 }, fastestFriend: { conversationId: 'wxid_a', displayName: '阿甲', averageMs: 45_000, replies: 12 } },
    balancedFriend: { conversationId: 'wxid_a', displayName: '阿甲', sent: 300, received: 240, balance: 0.8 },
    streak: { conversationId: 'wxid_a', displayName: '阿甲', days: 9, startDate: '2025-03-02', endDate: '2025-03-10' },
    accountStreak: { days: 30, startDate: '2025-03-01', endDate: '2025-03-30' },
    busiestDay: { date: '2025-02-14', messages: 120, topFriend: { conversationId: 'wxid_a', displayName: '阿甲', messages: 90 } },
    fadingFriend: { conversationId: 'wxid_c', displayName: '阿丙', earlyMessages: 200, lateMessages: 0, earlyStart: '2025-01-01', earlyEnd: '2025-07-01', lateStart: '2025-07-02', lateEnd: '2025-12-31' },
    phrases: [{ text: '好的', count: 30 }, { text: '哈哈哈', count: 12 }],
    moments: { status: 'ok', posts: 5, postTypes: [{ contentType: 1, count: 3 }, { contentType: 15, count: 1 }, { contentType: 999, count: 1 }], likesReceived: 20, topLikers: [{ username: 'wxid_a', count: 6 }], likesGiven: 7, topLikedAuthors: [] },
    ...overrides
  }
}

function dual(overrides: Partial<WeFlowLiteDualReport> = {}): WeFlowLiteDualReport {
  return {
    algorithmVersion: 'alpha-dual-v1', utcOffsetMinutes: 480, fromUnixMs: null, toUnixMs: null, conversationId: 'wxid_a', displayName: '阿甲', year: null, allTime: true,
    firstChat: { date: '2020-05-01', sentAtUnixMs: Date.UTC(2020, 3, 30, 16, 5), messages: [{ direction: 1, sentAtUnixMs: Date.UTC(2020, 3, 30, 16, 5), text: '你好' }, { direction: 2, sentAtUnixMs: Date.UTC(2020, 3, 30, 16, 6), text: '[图片]' }] },
    rangeFirstChat: null,
    totals: {
      messages: 500, sent: 240, received: 250, unknown: 10, wordsMine: 3000, wordsPeer: 3500, textMessagesMine: 200, textMessagesPeer: 210,
      images: 20, voices: 5, videos: 2, emojis: 30, activeDays: 120, firstMessageUnixMs: Date.UTC(2020, 3, 30, 16, 5), lastMessageUnixMs: Date.UTC(2025, 8, 1, 4), nightMessages: 0
    },
    categories: [],
    heatmap: { weekdayHourCounts: grid(), peak: null },
    monthly: [{ month: '2024-12', sent: 3, received: 4, unknown: 0 }, { month: '2025-01', sent: 1, received: 0, unknown: 0 }],
    initiative: { startsMine: 5, startsPeer: 5, rateMine: 0.5 },
    response: { mine: { count: 10, averageMs: 60_000, fastestMs: 1000, slowestMs: 3_600_000 }, peer: null },
    streak: { days: 4, startDate: '2025-01-01', endDate: '2025-01-04' },
    busiestDay: { date: '2025-01-02', messages: 80 },
    phrases: { shared: [{ text: '晚安', mine: 4, peer: 6 }], mineExclusive: [{ text: '收到', mine: 8, peer: 1 }], peerExclusive: [] },
    ...overrides
  }
}

test('periods: a local calendar year or 全部时间, with WeFlow\'s chip order and the 年年 typo fixed', () => {
  assert.deepEqual(periodRange(2025), { year: 2025 })
  assert.deepEqual(periodRange('all'), { preset: 'all' })
  assert.equal(generateLabel(2025), '生成 2025 年报告')
  assert.equal(generateLabel('all'), '生成全部时间报告')
  assert.equal(periodLabel('all'), '全部时间')
  assert.equal(annualTitle(2025), '2025 年度报告')
  assert.equal(dualTitle('阿甲', 'all'), '与阿甲的全部时间双人报告')
  assert.deepEqual(periodChoices([2025, 2023]), ['all', 2025, 2023])
  assert.equal(parsePeriod(periodValue('all')), 'all')
  assert.equal(parsePeriod(periodValue(2024)), 2024)
  assert.deepEqual(switcherChoices([2025, 2023], 2019), ['all', 2025, 2023, 2019], 'the shown year stays selectable')
  assert.deepEqual(switcherChoices([2025], 'all'), ['all', 2025])
})

test('available years come from non-zero days; the fallback runs from this year back to 2011', () => {
  assert.deepEqual(yearsWithData([{ date: '2019-03-01' }, { date: '2024-12-31' }, { date: '2019-05-05' }, { date: 'bad' }]), [2024, 2019])
  assert.deepEqual(yearsWithData([]), [])
  // Days before WeChat existed are malformed timestamps: no chip (1970 would need a negative bound east of UTC).
  assert.deepEqual(yearsWithData([{ date: '1970-01-01' }, { date: '2010-12-31' }, { date: '2011-01-01' }, { date: '2024-05-01' }]), [2024, 2011])
  // A count kept from last year cannot know this year yet, so this year is offered too.
  const now = new Date(2027, 0, 3)
  assert.deepEqual(withCurrentYear([2026, 2025], new Date(2026, 11, 30).getTime(), now), [2027, 2026, 2025])
  assert.deepEqual(withCurrentYear([2026, 2025], new Date(2027, 0, 2).getTime(), now), [2026, 2025], 'counted this year: the data says it all')
  assert.deepEqual(withCurrentYear([2027, 2026], new Date(2026, 11, 30).getTime(), now), [2027, 2026])
  assert.deepEqual(withCurrentYear([2026], null, now), [2026])
  const fallback = fallbackYears(new Date(2026, 4, 1))
  assert.equal(fallback[0], 2026)
  assert.equal(fallback.at(-1), 2011)
  assert.equal(fallback.length, 16)
  assert.equal(effectivePeriod(null, [2025, 2024]), 2025, 'the newest year with data by default')
  assert.equal(effectivePeriod(2024, [2025, 2024]), 2024)
  assert.equal(effectivePeriod(2019, [2025, 2024]), 2025, 'a choice no longer offered falls back')
  assert.equal(effectivePeriod('all', []), 'all')
  assert.equal(effectivePeriod(null, []), 'all')
})

test('export folders are plain names: no separators, no trailing dots', () => {
  assert.equal(annualFolderName(2025), '2025年度报告')
  assert.equal(annualFolderName('all'), '全部时间年度报告')
  assert.equal(dualFolderName('阿甲', 2025), '与阿甲的2025双人报告')
  assert.equal(dualFolderName('a/b:c', 'all'), '与a_b_c的全部时间双人报告')
  assert.equal(safeFolderPart('  ..  '), '好友')
  assert.equal(safeFolderPart('名字...'), '名字')
  assert.equal([...safeFolderPart('长'.repeat(60))].length, 40)
  for (const name of [annualFolderName(2025), dualFolderName('x\\y\u0001', 2024)]) assert.doesNotMatch(name, /[\\/:*?"<>|\u0000-\u001f]/)
})

test('the page remembers its view per account; 关闭 / 返回 go report → picker → home', () => {
  const picker = { kind: 'picker' as const, period: 2025 }
  const report = dualView(picker, 'wxid_a', '阿甲')
  assert.deepEqual(report, { kind: 'dual', period: 2025, pickerPeriod: 2025, conversationId: 'wxid_a', displayName: '阿甲' })
  assert.deepEqual(dualView({ kind: 'home' }, 'wxid_a', '阿甲'), { kind: 'home' }, 'only the friend list opens a 双人报告')
  assert.deepEqual(backView(report), picker)
  assert.deepEqual(backView(picker), { kind: 'home' })
  assert.deepEqual(backView({ kind: 'annual', period: 'all' }), { kind: 'home' })
  assert.deepEqual(withPeriod(report, 'all'), { ...report, period: 'all' }, 'the friend stays when the year changes')
  assert.deepEqual(backView(withPeriod(report, 'all')), picker, 'the list underneath keeps its own year')
  assert.deepEqual(withPeriod({ kind: 'home' }, 2024), { kind: 'home' })
  const client = new QueryClient()
  try {
    const first = new QueryObserver(client, annualViewStateOptions('account-a'))
    assert.equal(first.getCurrentResult().data, DEFAULT_ANNUAL_VIEW)
    client.setQueryData(annualViewStateOptions('account-a').queryKey, { ...DEFAULT_ANNUAL_VIEW, view: report, dualPeriod: 2025 })
    first.destroy()
    const returned = new QueryObserver(client, annualViewStateOptions('account-a'))
    assert.deepEqual(returned.getCurrentResult().data?.view, report)
    assert.equal(returned.getCurrentResult().fetchStatus, 'idle', 'restoring the view starts nothing')
    assert.equal(new QueryObserver(client, annualViewStateOptions('account-b')).getCurrentResult().data, DEFAULT_ANNUAL_VIEW)
  } finally { client.clear() }
})

test('numbers carry units, dates their year, and times the offset the report was computed in', () => {
  assert.equal(withUnit(1234, '条'), '1,234 条')
  assert.equal(formatPercent(0.2), '20%')
  assert.equal(formatPercent(0.045), '4.5%')
  assert.equal(formatPercent(0.996), '99%', 'never rounds a part up to the whole')
  assert.equal(formatPercent(1), '100%')
  assert.equal(formatPercent(0), '0%')
  assert.equal(formatPercent(3 / 80000), '<0.1%', 'never rounds a part down to nothing')
  assert.equal(formatPercent(1 / 2001), '<0.1%')
  assert.equal(formatPercent(1 / 1999), '0.1%', 'one decimal still shows from 0.05%')
  assert.equal(formatPercent(0.004), '0.4%')
  assert.equal(formatDuration(45_000), '45 秒')
  assert.equal(formatDuration(200_000), '3 分 20 秒')
  assert.equal(formatDuration(720_000), '12 分钟')
  assert.equal(formatDuration(7_500_000), '2 小时 5 分')
  assert.equal(formatDuration(7_170_000), '2 小时')
  assert.equal(dateLabel('2025-03-02'), '2025年3月2日')
  assert.equal(dateRangeLabel('2025-03-02', '2025-03-02'), '2025年3月2日')
  assert.equal(dateRangeLabel('2025-03-02', '2025-03-20'), '2025年3月2日 至 2025年3月20日')
  assert.equal(unixDate(Date.UTC(2024, 11, 31, 20), 480), '2025-01-01')
  assert.equal(unixDate(null, 480), null)
  assert.equal(unixDateTimeLabel(Date.UTC(2024, 11, 31, 20, 7), 480), '2025年1月1日 04:07')
  assert.equal(daysSince('2026-10-01', new Date(2026, 9, 4, 23, 0)), 3)
  assert.equal(daysSince('bad'), null)
  assert.equal(weekdayHourLabel(2, 22), '周三 22:00–23:00')
  assert.equal(weekdayHourLabel(6, 23), '周日 23:00–00:00')
  assert.equal(dateSpanLabel('2025-05-01', '2025-06-10'), '2025年5月1日 至 6月10日', 'the end drops the year it shares with the start')
  assert.equal(dateSpanLabel('2024-12-30', '2025-01-02'), '2024年12月30日 至 2025年1月2日')
  assert.equal(dateSpanLabel('2025-05-01', '2025-05-01'), '2025年5月1日')
  assert.equal(shortDateLabel('2025-08-09', 2025), '8月9日')
  assert.equal(shortDateLabel('2025-08-09', null), '2025年8月9日', '全部时间 keeps the year')
  assert.deepEqual([daysInYear(2024), daysInYear(2025), daysInYear(1900), daysInYear(2000)], [366, 365, 365, 366])
  assert.deepEqual(reportDayRange({ year: 2025, utcOffsetMinutes: 480 }, null, null), { start: '2025-01-01', end: '2025-12-31' }, 'a year spans the whole year')
  assert.deepEqual(reportDayRange({ year: null, utcOffsetMinutes: 480 }, Date.UTC(2020, 3, 30, 16, 5), Date.UTC(2025, 8, 1, 4)), { start: '2020-05-01', end: '2025-09-01' })
  assert.equal(reportDayRange({ year: null, utcOffsetMinutes: 480 }, null, Date.UTC(2025, 8, 1, 4)), null, 'no message, no timeline')
})

test('counts in chips and menus are compact; every year carries its message count', () => {
  assert.equal(formatCompact(0), '0')
  assert.equal(formatCompact(8213), '8,213')
  assert.equal(formatCompact(9999), '9,999')
  assert.equal(formatCompact(10_000), '1万', 'no ".0"')
  assert.equal(formatCompact(38_000), '3.8万')
  assert.equal(formatCompact(394_123), '39.4万')
  assert.equal(formatCompact(99_999_999), '1亿', 'rounding up to 10000万 moves to 亿')
  assert.equal(formatCompact(120_000_000), '1.2亿')
  assert.equal(formatCompact(Number.NaN), '0')
  const counts = messagesPerYear([
    { date: '2010-12-31', sent: 1, received: 0, unknown: 0 },
    { date: '2024-01-01', sent: 2, received: 3, unknown: 1 },
    { date: '2024-12-31', sent: 4, received: 0, unknown: 0 },
    { date: '2025-03-02', sent: 0, received: 7, unknown: 0 }
  ])
  assert.deepEqual([...counts.byYear], [[2024, 10], [2025, 7]], 'unknown direction counts too')
  assert.equal(counts.total, 18, 'a malformed early day still counts under 全部时间')
  assert.deepEqual(messagesPerYear([]), { byYear: new Map(), total: 0 })
  assert.equal(periodCount('all', counts), 18)
  assert.equal(periodCount(2025, counts), 7)
  assert.equal(periodCount(2019, counts), undefined)
  assert.equal(periodCount('all', NO_YEAR_COUNTS), undefined)
  const options = periodSelectOptions([2025, 2024], 2025, counts)
  assert.deepEqual(options, [
    { value: 'all', label: '全部时间', meta: '18 条', dividerAfter: true },
    { value: '2025', label: '2025 年', meta: '7 条', dividerAfter: false },
    { value: '2024', label: '2024 年', meta: '10 条', dividerAfter: false }
  ])
  assert.deepEqual(periodSelectOptions([2025], 2019, NO_YEAR_COUNTS).map(option => [option.value, option.meta]), [['all', undefined], ['2025', undefined], ['2019', undefined]],
    'the shown year stays selectable; unknown counts print nothing')
  assert.equal(periodSelectOptions([], 'all', NO_YEAR_COUNTS)[0].dividerAfter, false, 'no divider under a lone 全部时间')
  assert.equal(annualHeading(2025), '年度报告')
  assert.equal(dualHeading('阿甲'), '与阿甲的双人报告')
})

test('leads emphasise counts with their units, never dates, times or quoted phrases', () => {
  const emphasised = (text: string) => splitLeadNumbers(text).filter(segment => segment.number).map(segment => segment.text)
  assert.deepEqual(emphasised('2025 年，你和 12 位好友在私聊里收发了 1,234 条消息。'), ['12 位', '1,234 条'], 'a year is a date, not a count')
  assert.deepEqual(emphasised('你回复好友平均用时 1 分 30 秒（80 次）；好友回复你平均用时 10 分钟（70 次）。'), ['1 分', '30 秒', '80 次', '10 分钟', '70 次'])
  assert.deepEqual(emphasised('你的私聊里，深夜消息一共 100 条，占全部的 8.1%。'), ['100 条', '8.1%'])
  assert.deepEqual(emphasised('深夜（00:00–05:59）陪你聊天最多的是 阿甲：40 条，占所有深夜私聊的 <0.1%。'), ['40 条', '0.1%'], 'clock times stay plain')
  assert.deepEqual(emphasised('你和 阿甲 从2025年3月2日到2025年3月10日，连续 9 天每天都有聊天。'), ['9 天'])
  assert.deepEqual(emphasised('你发出的消息里，「3天」出现了 30 次，其次是「好的」（12 次）。'), ['30 次', '12 次'], 'a quoted phrase is never emphasised')
  assert.deepEqual(emphasised('在有私聊的 4 个月里，阿甲 有 3 个月是和你聊得最多的人。'), ['4 个月', '3 个月'], 'the noun stays with its measure word')
  assert.deepEqual(emphasised('收到 20 个赞；文字消息里你打了 3,000 个字。'), ['20 个赞', '3,000 个字'])
  const text = '你开启了 30 段对话，好友开启了 70 段。'
  assert.equal(splitLeadNumbers(text).map(segment => segment.text).join(''), text, 'nothing is lost or reordered')
  assert.deepEqual(splitLeadNumbers('没有足够的回复记录。'), [{ text: '没有足够的回复记录。', number: false }])
  assert.deepEqual(splitLeadNumbers(''), [])
})

test('年度报告 follows the WeFlow X scene order and builds its copy from the data', () => {
  assert.deepEqual(ANNUAL_CHAPTERS.map(chapter => chapter.title), [
    '年度报告', '消息报告', '深夜', '聊天排行', '时间的长河', '有来有往', '我的风格',
    '聊天火花', '渐渐少聊的人', '我的词云', '旅程的终点'
  ])
  const report = annual()
  assert.equal(spanWord(report), '这一年')
  assert.equal(spanWord(annual({ year: null, allTime: true })), '这些年')
  assert.equal(overviewLead(report), '2025 年，你和 12 位好友在私聊里收发了 1,234 条消息。')
  assert.equal(overviewLead(annual({ overview: { ...report.overview, totalMessages: 0 } })), '这段时间没有可统计的私聊消息。')
  assert.equal(overviewDirectionLine(report), '其中你发出 600 条，收到 630 条。', 'messages of unknown direction are not a technical aside in the lead')
  const tiles = overviewTiles(report)
  assert.deepEqual(tiles.map(tile => [tile.label, tile.value, tile.unit, tile.accent]), [
    ['我发出', '600', '条', 'quantity'], ['我收到', '630', '条', 'quantity'], ['聊过的好友', '12', '位', 'people'], ['活跃天数', '200', '天', 'time']
  ])
  assert.ok(tiles.slice(0, 3).every(tile => tile.hint === undefined), 'no definitions under the figures')
  assert.equal(tiles[3].hint, '全年 365 天')
  assert.equal(overviewTiles(annual({ year: 2024 }))[3].hint, '全年 366 天')
  assert.equal(overviewTiles(annual({ year: null, allTime: true }))[3].hint, undefined, '全部时间 has no whole year')
  assert.deepEqual(overviewSpan(report), { first: '2025-01-01', last: '2025-12-30' })
  assert.equal(overviewSpan(annual({ overview: { ...report.overview, firstMessageUnixMs: null, lastMessageUnixMs: null } })), null)
  assert.deepEqual(categoryRows(report.overview.categories), [{ label: '文字', value: 900 }, { label: '图片', value: 200 }, { label: '语音', value: 50 }, { label: '其他', value: 4 }])
  assert.deepEqual(categoryRows(report.overview.categories, 1).map(row => [row.label, row.value]), [['文字', 900], ['其他', 254]], 'the long tail folds into 其他')
  const rows = topFriendRows(report)
  assert.deepEqual(rows.map(row => [row.rank, row.barPercent, row.sentPercent]), [[1, 100, 50], [2, 25, 0]])
  assert.equal(topFriendLead('阿甲', report.topFriends[0], 1234), '你和 阿甲 聊得最多：一共 600 条，其中你发了 300 条，TA 发了 300 条，占你全部私聊消息的 49%。')
  // The list under the podium is named by the ranks it holds: a short ranking is not "第 4 到第 10 名".
  const ranks = (count: number) => Array.from({ length: count }, (_, index) => ({ rank: index + 1 }))
  assert.deepEqual([4, 5, 10].map(count => rankListLabel(ranks(count))), ['第 4 名', '第 4 到第 5 名', '第 4 到第 10 名'])
  assert.match(read('./features/annual/annual-report/chapters/TopFriendsChapter.tsx'), /start=\{4\} aria-label=\{rankListLabel\(rows\)\}/)
  assert.equal(peakLead(report.heatmap.peak, '你'), '你最常在周三 22:00–23:00聊天，这个时段累计 88 条消息。')
  assert.equal(peakLead(null, '你'), '没有可以统计时段的消息。')
  assert.equal(nightCompanionLead('阿甲', report.nightCompanion!), '深夜（00:00–05:59）陪你聊天最多的是 阿甲：40 条，占所有深夜私聊的 40%。')
  assert.equal(nightShareLine(report), '你的私聊里，深夜消息一共 100 条，占全部的 8.1%。')
  assert.equal(nightShareLine(annual({ nightCompanion: null, nightShareOfAll: null })), null)
  assert.equal(nightShareLine(annual({ nightCompanion: { ...report.nightCompanion!, nightMessages: 2, totalNightMessages: 3 }, nightShareOfAll: 3 / 80000 })),
    '你的私聊里，深夜消息一共 3 条，占全部的 <0.1%。', 'a non-zero count never sits beside 0%')
})

test('who speaks first and who replies faster are worded by the actual values, never a fixed claim', () => {
  assert.equal(initiativeVerdict(0.2, '好友'), '多数时候是好友先开口。', 'WeFlow said 大多由你发起 even at 20%')
  assert.equal(initiativeVerdict(0.6, '好友'), '多数时候是你先开口。')
  assert.equal(initiativeVerdict(0.5, '阿甲'), '你和阿甲先开口的次数差不多。')
  assert.equal(initiativeVerdict(null, '好友'), '没有足够的对话来判断谁先开口。')
  assert.equal(initiativeLead(30, 70, 0.3, '好友'), '你开启了 30 段对话，好友开启了 70 段，多数时候是好友先开口。')
  assert.equal(responseVerdict(90_000, 600_000, '好友'), '你通常比好友回得快。')
  assert.equal(responseVerdict(600_000, 90_000, '好友'), '好友通常比你回得快。')
  assert.equal(responseVerdict(100_000, 110_000, '好友'), '你和好友的回复速度差不多。')
  assert.equal(responseVerdict(null, 1, '好友'), null)
  const report = annual()
  assert.equal(responseLead(report.response, '好友'), '你回复好友平均用时 1 分 30 秒（80 次）；好友回复你平均用时 10 分钟（70 次）。你通常比好友回得快。')
  assert.equal(responseLead({ mine: null, peer: null, fastestFriend: null }, '好友'), '没有足够的回复记录。')
  assert.match(fastestFriendLead('阿甲', report.response.fastestFriend!), /至少 10 次.*平均 45 秒，共 12 次/)
  assert.equal(balanceLead('阿甲', report.balancedFriend!), '你给 阿甲 发了 300 条，TA 给你发了 240 条，较少的一方是较多一方的 80%，是收发最接近的一位。')
  assert.equal(fadingLead('阿丙', report.fadingFriend!),
    '2025年1月1日 至 2025年7月1日，你和 阿丙 聊了 200 条；2025年7月2日 至 2025年12月31日，没有再聊过。想念的话，可以打个招呼。')
  assert.match(fadingLead('阿丙', { ...report.fadingFriend!, lateMessages: 3 }), /只聊了 3 条/)
  const fading = read('./features/annual/annual-report/chapters/FadingChapter.tsx')
  assert.match(fading, /、并且超过后段 5 倍的好友里，/, 'the owner requires early > 5 × late, so exactly 5× does not qualify')
  assert.doesNotMatch(fading, /5 倍以上/)
})

test('每个月陪你最多的人: a cell per period, future months apart from empty ones, per year for 全部时间', () => {
  const months = Array.from({ length: 12 }, (_, index) => {
    const period = `2026-${String(index + 1).padStart(2, '0')}`
    if (index < 3) return { period, periodMessages: 100, conversationId: 'wxid_a', displayName: '阿甲', messages: 40 }
    if (index === 3) return { period, periodMessages: 50, conversationId: 'wxid_b', displayName: '阿乙', messages: 50 }
    return { period, periodMessages: 0, conversationId: null, displayName: null, messages: null }
  })
  const report = annual({ year: 2026, monthlyCompanions: months })
  const cells = companionCells(report, new Date(2026, 5, 15))
  assert.deepEqual(cells.slice(0, 7).map(cell => [cell.label, cell.state, cell.share]), [
    ['1月', 'friend', 0.4], ['2月', 'friend', 0.4], ['3月', 'friend', 0.4], ['4月', 'friend', 1], ['5月', 'empty', 0], ['6月', 'empty', 0], ['7月', 'future', 0]
  ])
  const summary = companionChampion(cells)
  assert.deepEqual([summary.champion?.conversationId, summary.champion?.wins, summary.distinct, summary.filled], ['wxid_a', 3, 2, 4])
  const unit = companionUnit(report)
  assert.equal(companionLead(summary, '阿甲', unit), '在有私聊的 4 个月里，阿甲 有 3 个月是和你聊得最多的人；另有 1 位好友各在某些时候排第一。')
  const yearly = annual({ year: null, allTime: true, monthlyCompanions: [
    { period: '2023', periodMessages: 10, conversationId: 'wxid_a', displayName: '阿甲', messages: 5 },
    { period: '2024', periodMessages: 10, conversationId: 'wxid_b', displayName: '阿乙', messages: 5 }
  ] })
  assert.deepEqual(companionUnit(yearly), { count: '年', each: '当年' })
  const yearlyCells = companionCells(yearly)
  assert.deepEqual(yearlyCells.map(cell => cell.label), ['2023年', '2024年'])
  assert.equal(companionLead(companionChampion(yearlyCells), '阿甲', companionUnit(yearly)), '在有私聊的 2 年里，每一段陪你聊得最多的人都不一样，一共 2 位。')
  // One period with messages: one leader, nothing that "differs".
  const march = annual({ year: 2025, monthlyCompanions: Array.from({ length: 12 }, (_, index) => {
    const period = `2025-${String(index + 1).padStart(2, '0')}`
    return index === 2 ? { period, periodMessages: 30, conversationId: 'wxid_a', displayName: '阿甲', messages: 20 } : { period, periodMessages: 0, conversationId: null, displayName: null, messages: null }
  }) })
  const marchSummary = companionChampion(companionCells(march, new Date(2026, 0, 1)))
  assert.deepEqual([marchSummary.filled, marchSummary.distinct, marchSummary.champion?.wins], [1, 1, 1])
  assert.equal(companionLead(marchSummary, '阿甲', companionUnit(march)), '只有 1 个月有私聊，那个月和你聊得最多的是 阿甲。')
  const oneYear = annual({ year: null, allTime: true, monthlyCompanions: [{ period: '2024', periodMessages: 10, conversationId: 'wxid_a', displayName: '阿甲', messages: 6 }] })
  assert.equal(companionLead(companionChampion(companionCells(oneYear)), '阿甲', companionUnit(oneYear)), '只有 1 年有私聊，那一年和你聊得最多的是 阿甲。')
  assert.match(read('./features/annual/annual-report/chapters/CompanionsChapter.tsx'), /headline=\{champion && \(champion\.wins >= 2 \|\| summary\.filled === 1\n\s+\? <ReportPerson/,
    'the single leader is shown as a person, not as "1 位不同的好友"')
  // A run line joins consecutive periods led by the same friend; empty and future periods break it.
  assert.deepEqual(companionRuns(cells), [false, true, true, false, false, false, false, false, false, false, false, false])
  assert.deepEqual(companionRuns(yearlyCells), [false, false])
  assert.deepEqual(companionRuns([]), [])
  assert.match(read('./features/annual/annual-report/chapters/CompanionsChapter.tsx'), /continues=\{runs\[cellIndex\] && columns > 0 && cellIndex % columns !== 0\}/,
    'the line never crosses a row break')
  // The avatars are 32 px whatever ReportPerson's size rules or the stylesheets' order, and the run line follows their centre.
  const companionsCss = read('./features/annual/annual-report/annual-report.css')
  assert.ok(companionsCss.includes('.report-companions .report-person[data-size] .report-avatar { position: relative; z-index: 1; width: var(--companion-avatar); height: var(--companion-avatar); }'))
  assert.match(companionsCss, /top: calc\(37px \+ var\(--companion-avatar\) \/ 2 - 1px\); left: calc\(var\(--companion-avatar\) \/ 2 - 100% - var\(--companion-gap\)\)/)
})

test('口头禅, 朋友圈 and 尾声 say what is there and name what is missing', () => {
  const report = annual({ conversationsExcluded: 3, conversationsFailed: 2 })
  assert.equal(phraseLead(report.phrases), '你发出的消息里，「好的」出现了 30 次，其次是「哈哈哈」（12 次）。')
  assert.equal(phraseLead([]), '没有重复出现 2 次以上的短句。')
  assert.equal(postTypeLabel(999), '其他', 'no type code in the report')
  assert.deepEqual(postTypeRows([...report.moments!.postTypes, { contentType: 777, count: 2 }]),
    [{ label: '图片', value: 3 }, { label: '其他', value: 3 }, { label: '视频', value: 1 }], 'unknown kinds merge into one 其他')
  assert.equal(momentsLead(report.moments!), '你发了 5 条朋友圈，收到 20 个赞；你给别人点了 7 个赞。')
  assert.equal(momentsLead({ ...report.moments!, status: 'unavailable' }), '没有读取到朋友圈数据。')
  assert.equal(closingLead(report), '2025 年，你和 12 位好友留下了 1,234 条私聊消息。')
  assert.equal(closingQuestion(report), '2025 年的私聊，一页看完')
  assert.equal(closingQuestion(annual({ year: null, allTime: true })), '这些年的私聊，一页看完')
  // A failed read is a banner above the report (never in an image); exclusions and versions are not mentioned.
  assert.equal(reportPartialFailure(report), '有 2 个会话读取失败，报告里的数字不包含这些会话。')
  assert.equal(reportPartialFailure(annual()), null)
  assert.deepEqual(annualSummaryLines(report).map(line => [line.label, line.value, line.person?.conversationId ?? null]), [
    ['私聊消息', '1,234 条', null], ['聊过的好友', '12 位', null], ['聊得最多', '600 条', 'wxid_a'], ['最常聊天', '周三 22:00–23:00', null], ['你先开口', '30%', null],
    ['你的平均回复', '1 分 30 秒', null], ['最长连续', '9 天', 'wxid_a'], ['私聊最多的一天', '2025年2月14日 · 120 条', null], ['口头禅', '「好的」 30 次', null], ['朋友圈', '5 条', null]
  ])
  const sparse = annual({
    overview: { ...report.overview, totalMessages: 0, sentMessages: 0, receivedMessages: 0, unknownDirectionMessages: 0, friends: 0 },
    topFriends: [], heatmap: { weekdayHourCounts: grid(), peak: null }, initiative: { startsMine: 0, startsPeer: 0, rateMine: null, topInitiated: null },
    response: { mine: null, peer: null, fastestFriend: null }, streak: null, busiestDay: null, phrases: [], moments: { ...report.moments!, status: 'unavailable' }
  })
  assert.deepEqual(annualSummaryLines(sparse), [], 'a line only when its data exists')
  for (const path of ['./features/annual/annual-report/annual-chapters.ts', './features/annual/dual-report/dual-chapters.ts']) {
    assert.doesNotMatch(read(path), /annualFootnotes|dualFootnotes|periodFootnote|rangeSentence|totalsTiles|算法版本|UTC\+|无法判断是谁发的/, path)
  }
})

test('双人报告 copy: me on the right, the friend on the left, both directions always named', () => {
  assert.deepEqual(DUAL_CHAPTERS.map(chapter => chapter.title), ['封面', '故事的开始', '作息波纹', '谁先开口', '回应的速度', '聊天火花', '专属词典', '数据归档', '尾声'])
  const report = dual()
  assert.equal(coverLead(report, '阿甲'), '从2020年5月1日到2025年9月1日，你和 阿甲 一共聊了 500 条消息。')
  assert.equal(coverLead(dual({ year: 2025, allTime: false }), '阿甲'), '2025 年，你和 阿甲 一共聊了 500 条消息。')
  assert.equal(coverQuestion(report, '阿甲'), '你和 阿甲，全部时间')
  assert.equal(coverQuestion(dual({ year: 2025, allTime: false, fromUnixMs: Date.UTC(2024, 11, 31, 16), toUnixMs: Date.UTC(2025, 11, 31, 16) }), '阿甲'), '2025 年，你和 阿甲')
  assert.equal(coverQuestion(dual({ year: null, allTime: false, fromUnixMs: Date.UTC(2025, 2, 31, 16), toUnixMs: Date.UTC(2025, 5, 30, 16) }), '阿甲'),
    '你和 阿甲，2025年4月1日至2025年6月30日', 'a bounded range that is not a year is never called 全部时间')
  assert.match(read('./features/annual/dual-report/chapters/CoverChapter.tsx'), /question=\{coverQuestion\(report, name\)\}/)
  assert.equal(firstChatLead(report.firstChat!, '阿甲', new Date(2020, 4, 11)), '你们的第一条消息在2020年5月1日，距今 10 天。第一句话是阿甲发的。')
  assert.deepEqual([2, 1, 0].map(bubbleSide), ['mine', 'peer', 'unknown'])
  // 你 vs TA by measure; a measure neither side has is left out, and each row keeps its own scale.
  assert.deepEqual(versusRows(report), [{ label: '消息', unit: '条', mine: 240, peer: 250 }, { label: '字数', unit: '字', mine: 3000, peer: 3500 }])
  assert.deepEqual(versusRows(dual({ categories: [
    { category: 'image', messages: 9, sent: 4, received: 5 }, { category: 'voice', messages: 0, sent: 0, received: 0 },
    { category: 'emoji', messages: 2, sent: 0, received: 2 }, { category: 'text', messages: 400, sent: 200, received: 200 }
  ] })).map(row => [row.label, row.unit, row.mine, row.peer]), [['消息', '条', 240, 250], ['字数', '字', 3000, 3500], ['图片', '张', 4, 5], ['表情', '个', 0, 2]])
  assert.deepEqual(monthlySeries(report).map(item => [item.label, item.first, item.second]), [['24/12', 3, 4], ['25/1', 1, 0]])
  assert.equal(monthlySeries(dual({ year: 2025, monthly: [{ month: '2025-03', sent: 1, received: 2, unknown: 0 }] }))[0].label, '3月')
  assert.equal(totalsLead(report, '阿甲'), '你发了 240 条，阿甲 发了 250 条；文字消息里你打了 3,000 个字，TA 打了 3,500 个字。')
  // Voice, pictures and calls only: no 字数 row, so the lead and the hint say nothing about words.
  const wordless = dual({ totals: { ...report.totals, wordsMine: 0, wordsPeer: 0 } })
  assert.equal(totalsLead(wordless, '阿甲'), '你发了 240 条，阿甲 发了 250 条。')
  assert.deepEqual(versusRows(wordless).map(row => row.label), ['消息'])
  assert.equal(totalsLead(dual({ totals: { ...report.totals, wordsMine: 0 } }), '阿甲'), '你发了 240 条，阿甲 发了 250 条；文字消息里你打了 0 个字，TA 打了 3,500 个字。',
    'one side at 0 still has its 字数 row')
  assert.match(read('./features/annual/dual-report/chapters/TotalsChapter.tsx'), /hint=\{hasWords\(report\) \? WORDS_HINT : undefined\}/)
  assert.equal(nightLead(0), '你们在深夜（00:00–05:59）没有聊过天。')
  assert.equal(nightLead(12), '深夜（00:00–05:59）你们一共聊了 12 条。')
  assert.deepEqual(replyFacts(report.response.mine)?.map(fact => fact.value), ['1 分钟', '1 秒', '1 小时', '10 次'])
  assert.equal(replyFacts(null), null)
  assert.deepEqual(PHRASE_TABS.map(tab => tab.label), ['共同', '我的专属', 'TA的专属'])
  assert.equal(phraseList(report.phrases, 'mine')[0].text, '收到')
  assert.equal(phraseCount(report.phrases.shared[0], 'shared'), '你 4 次 · TA 6 次')
  assert.equal(phraseCount(report.phrases.mineExclusive[0], 'mine'), '8 次')
  assert.equal(phrasesLead(report.phrases, '阿甲'), '你们都说过的话里，「晚安」最常出现：你说了 4 次，阿甲 说了 6 次。')
  assert.equal(phrasesLead({ shared: [], mineExclusive: [], peerExclusive: [] }, '阿甲'), '没有重复出现的短句。')
  assert.equal(dualClosingQuestion(report, '阿甲'), '你和 阿甲，一页看完')
  assert.equal(dualClosingQuestion(dual({ year: 2025, allTime: false }), '阿甲'), '你和 阿甲 的 2025 年，一页看完')
  assert.equal(dualClosingLead(report, '阿甲'), '这些年，你和 阿甲 在 120 天里留下了 500 条消息。')
  assert.equal(dualClosingLead(dual({ totals: { ...report.totals, messages: 0 } }), '阿甲'), '这段时间你和 阿甲 没有可统计的私聊消息。')
  assert.deepEqual(dualSummaryLines(report, '阿甲').map(line => [line.label, line.value]), [
    ['第一条消息', '2020年5月1日'], ['消息', '500 条（你 240 · TA 250）'], ['你先开口', '50%'], ['你回 阿甲', '1 分钟'], ['最长连续', '4 天'],
    ['聊得最多的一天', '2025年1月2日 · 80 条'], ['最常说', '「晚安」']
  ], 'no peak, no reply from TA: those lines are left out')
  assert.deepEqual(dualSummaryLines(dual({ heatmap: { weekdayHourCounts: grid(), peak: { weekday: 4, hour: 21, messages: 9 } }, response: { mine: null, peer: { count: 3, averageMs: 30_000, fastestMs: 1000, slowestMs: 60_000 } } }), '阿甲')
    .filter(line => /最常聊天|回/.test(line.label)).map(line => [line.label, line.value]), [['最常聊天', '周五 21:00–22:00'], ['阿甲 回你', '30 秒']])
})

test('the friend picker ranks the period\'s private chats and searches name or wxid without renumbering', () => {
  const rows = pickerRows([
    { conversationId: 'wxid_A1', displayName: '旧名', messages: 9, sent: 4, received: 5, activeDays: 2, firstMessageUnixMs: null, lastMessageUnixMs: null },
    { conversationId: 'wxid_b', displayName: '', messages: 3, sent: 1, received: 2, activeDays: 1, firstMessageUnixMs: null, lastMessageUnixMs: null },
    { conversationId: 'wxid_zero', displayName: 'zero', messages: 0, sent: 0, received: 0, activeDays: 0, firstMessageUnixMs: null, lastMessageUnixMs: null }
  ], new Map([['wxid_A1', { id: 'wxid_A1', name: 'Alice', avatarUri: 'a.jpg' }]]))
  assert.deepEqual(rows.map(row => [row.rank, row.name, row.avatarUri ?? null]), [[1, 'Alice', 'a.jpg'], [2, 'wxid_b', null]])
  assert.deepEqual(filterPickerRows(rows, 'a1').map(row => row.rank), [1], 'wxid, case-insensitive')
  assert.deepEqual(filterPickerRows(rows, 'WXID_B').map(row => row.rank), [2], 'ranks stay those of the full list')
  assert.deepEqual(filterPickerRows(rows, 'alice').map(row => row.conversationId), ['wxid_A1'])
  assert.equal(filterPickerRows(rows, '  ').length, 2)
  // A 微信号 only the contact directory knows adds its row; the rank stays.
  const directory = { aliases: new Map([['wxid_b', 'bob_2020'], ['wxid_not_ranked', 'bob_2021']]) }
  assert.deepEqual(filterPickerRows(rows, 'bob_20', directory).map(row => row.rank), [2], 'intersected with the ranking')
  assert.deepEqual(filterPickerRows(rows, 'alice', directory).map(row => row.rank), [1, 2], 'local and directory matches merge in rank order')
  assert.deepEqual(filterPickerRows(rows, 'bob_20').map(row => row.rank), [], 'without the directory only name and wxid match')
  // Both searches say they match 微信号; the 200 cap and its copy are gone.
  const picker = read('./features/annual/picker/FriendPicker.tsx')
  assert.match(picker, /placeholder="搜索好友（名称或微信号）"/)
  assert.doesNotMatch(picker, /微信ID|200/)
  assert.match(picker, /useFriendSearch\(\{ accountId, accountEpoch, search \}\)/)
  assert.match(picker, /filterPickerRows\(rows, friendSearch\.needle, friendSearch\.matches\)/)
  assert.doesNotMatch(read('./features/annual/picker/friend-picker.ts'), /200/)
})

test('the friend picker virtualizes the uncapped ranking and reads no contact per row for search', () => {
  const list = read('./features/annual/picker/FriendRankList.tsx')
  assert.match(list, /useVirtualizer\(\{/)
  assert.match(list, /virtualizer\.getVirtualItems\(\)\.map/)
  assert.doesNotMatch(list, /rows\.map\(/, 'never renders the whole ranking')
  assert.match(list, /useSearchListNavigation\(scroller, virtualizer, rows\.length, scope\)/, 'keys and Tab still walk unmounted rows')
  // The 微信号 comes from the search's directory result or the exact contact ChatAvatar shares, never a per-row directory search.
  assert.match(list, /directoryAlias=\{directory\?\.aliases\.get\(row\.conversationId\)\}/)
  assert.match(list, /wechatIdLabel\(row\.conversationId, alias\)/)
  for (const path of ['./features/annual/picker/FriendRankList.tsx', './features/annual/picker/FriendPicker.tsx']) {
    assert.doesNotMatch(read(path), /contactDirectory|window\.weflowLite\.data\.contacts/, path)
  }
  const hook = read('./features/analytics/hooks/use-friend-search.ts')
  assert.equal(hook.match(/window\.weflowLite\.data\.contactDirectory\(/g)?.length, 1, 'one paginated directory read path for the search')
  assert.match(hook, /queryKey: \['friend-directory-search', accountId, accountEpoch, text\]/)
  assert.match(hook, /useDebouncedValue\(search, FRIEND_SEARCH_DEBOUNCE_MS\)/)
  assert.match(hook, /queryKey: senderContactQueryKey\(accountId, accountEpoch, username\)/)
  assert.match(hook, /queryFn: \(\) => window\.weflowLite\.data\.contacts\(accountId, `\$\{CONTACT_EXACT_PREFIX\}\$\{username\}`, 1, 0\)/, 'same request as ChatAvatar')
  assert.match(hook, /enabled: directoryAlias === undefined && idle &&/, 'no exact read while the directory knows the row or the list scrolls')
  assert.match(read('./features/annual/picker/friend-picker.css'), /\.annual-picker-scroll \{[^}]*overflow-y: auto/)
})

test('导出图片 cuts tall chapters into viewport-tall slices clipped to the visible area', () => {
  assert.equal(sliceCount(500, 800), 1)
  assert.equal(sliceCount(800.4, 800), 1, 'sub-pixel overflow is no extra slice')
  assert.equal(sliceCount(1700, 800), 3)
  assert.equal(sliceCount(100, 0), 1)
  const viewport = { top: 60, left: 200, width: 900, height: 800 }
  const chapter = { top: 460, left: 232, width: 836, height: 1700 }
  assert.equal(sliceScrollDelta(chapter, viewport, 0), 400)
  assert.equal(sliceScrollDelta({ ...chapter, top: 60 }, viewport, 1), 800)
  assert.deepEqual(sliceRect({ ...chapter, top: 60 }, viewport, 0), { x: 232, y: 60, width: 836, height: 800 })
  assert.deepEqual(sliceRect({ ...chapter, top: 60 - 1600 }, viewport, 2), { x: 232, y: 60, width: 836, height: 100 }, 'the last slice ends with the chapter')
  assert.deepEqual(sliceRect({ ...chapter, top: 300.4, height: 200.2 }, viewport, 0), { x: 232, y: 300, width: 836, height: 201 })
  assert.equal(sliceRect({ ...chapter, top: 2000 }, viewport, 0), null, 'nothing on screen, nothing captured')
  assert.equal(chapterFileName(0, '概览', 0, 1), '01-概览.png')
  assert.equal(chapterFileName(3, '什么时候最常聊天', 1, 2), '04-什么时候最常聊天-2.png')
  assert.equal(chapterFileName(9, 'a/b', 0, 1), '10-a_b.png')
  assert.equal(exportProgressCopy(2, 11), '正在导出 3/11')
  assert.equal(exportProgressCopy(11, 11), '正在导出 11/11')
  assert.equal(exportOutcomeCopy({ kind: 'saved', directory: 'D:\\报告' }), '已导出到 D:\\报告')
  assert.equal(exportOutcomeCopy({ kind: 'canceled' }), '已取消导出。')
  assert.equal(exportOutcomeCopy({ kind: 'dismissed' }), '没有选择保存位置，图片未保存。')
  assert.equal(exportOutcomeCopy({ kind: 'partial', directory: 'D:\\报告', missing: 2 }), '已导出到 D:\\报告，但有 2 张没能截取，可以重新导出。')
  assert.equal(exportOutcomeCopy({ kind: 'partial', missing: 1 }), '已导出图片，但有 1 张没能截取，可以重新导出。')
})

test('导出图片 keeps a slice only when the view held still, and never drops one silently', async () => {
  const rect = { x: 0, y: 60, width: 800, height: 600 }
  let placed = 0
  assert.equal(await captureSlice({ place: async () => { placed++ }, scrollTop: () => 0, measure: () => rect, capture: async () => 'png' }), 'png')
  assert.equal(placed, 1, 'a steady view is captured once')
  // A click scrolls the report while the capture is in flight: that image may show another chapter.
  let top = 0, captures = 0
  const retaken = await captureSlice({
    place: async () => { top = 400 }, scrollTop: () => top, measure: () => rect,
    capture: async () => { captures++; if (captures === 1) top = 1600; return `png${captures}` }
  })
  assert.equal(retaken, 'png2', 'the slice is put back in place and taken again')
  assert.equal(captures, 2)
  let moving = 0
  assert.equal(await captureSlice({ place: async () => {}, scrollTop: () => moving, measure: () => rect, capture: async () => { moving++; return 'x' } }), null)
  assert.equal(moving, SLICE_ATTEMPTS, 'a view that never holds still gives up after a bounded number of attempts')
  assert.equal(await captureSlice({ place: async () => {}, scrollTop: () => 0, measure: () => null, capture: async () => assert.fail('nothing on screen is never captured') }), null)
  await assert.rejects(captureSlice({ place: async () => { throw new Error('REPORT_EXPORT_CANCELED') }, scrollTop: () => 0, measure: () => rect, capture: async () => 'x' }), /REPORT_EXPORT_CANCELED/)
  const exporter = read('./features/annual/report-shell/use-report-export.ts')
  assert.doesNotMatch(exporter, /if \(!rect\) continue/)
  assert.match(exporter, /if \(data\) files\.push\(\{ name: chapterFileName\(index, chapter\.title, slice, slices\), data \}\)\s+else missing \+= 1/)
  assert.match(exporter, /if \(!element\) \{ missing \+= 1; continue \}/)
  assert.match(exporter, /if \(!files\.length\) throw new Error\(FAILED\)/)
  assert.match(exporter, /: missing \? \{ kind: 'partial', directory: result\.directory, missing \}/, 'a missing image is named, not reported as a clean 已导出')
  // The chapter dots are inert while capturing, and kept off the images.
  const shell = read('./features/annual/report-shell/ReportShell.tsx')
  assert.match(shell, /const select = \(id: string\) => \{\n\s+\/\/[^\n]*\n\s+if \(exporting\) return\n/)
  assert.match(shell, /<ChapterDots chapters=\{chapters\} active=\{active\} disabled=\{exporting\} onSelect=\{select\} \/>/)
  assert.match(shell, /kind === 'failed' \|\| exporter\.state\.outcome\.kind === 'partial' \? 'analytics-error/)
  assert.match(read('./features/annual/report-shell/ChapterDots.tsx'), /disabled=\{disabled\} onClick=\{\(\) => onSelect\(chapter\.id\)\}/)
  assert.match(read('./features/annual/report-shell/report-shell.css'), /\.report-shell\[data-exporting='true'\] \.report-dots \{ visibility: hidden; pointer-events: none; \}/)
})

test('a report opens over the whole window like WeFlow\'s: ✕ or Esc closes it back to what opened it, and dots replace the 目录', () => {
  const shell = read('./features/annual/report-shell/ReportShell.tsx')
  // A native modal <dialog> covers the sidebar and page; menus and tooltips portal into it (overlayHost).
  assert.match(shell, /return createPortal\(<MotionDialog ref=\{dialog\} className="report-dialog" aria-label=\{title\}/)
  assert.match(shell, /scroller\.current\?\.setAttribute\('autofocus', ''\)\n\s+element\?\.showModal\(\)\n\s+return \(\) => \{ if \(element\?\.open\) element\.close\(\) \}/,
    'focus lands on the report so the keys scroll it; closing returns focus to the opener')
  assert.match(shell, /onCancel=\{\(event: SyntheticEvent<HTMLDialogElement>\) => \{\n\s+event\.preventDefault\(\)\n\s+if \(exporting\) exporter\.cancel\(\)\n\s+else close\(\)/, 'Esc stops an export before it closes anything')
  assert.match(shell, /if \(exporting\) event\.currentTarget\.showModal\(\)\n\s+else close\(\)/, 'a forced close never strands a running export')
  assert.match(shell, /if \(closing\.current\) return\n\s+closing\.current = true\n\s+onClose\(\)/, 'closing twice never skips the friend list')
  assert.match(shell, /<Tooltip content="关闭（Esc）" placement="bottom" describe=\{false\}>\n\s+<button type="button" className="report-close" aria-label="关闭" aria-keyshortcuts="Escape" disabled=\{exporting\} onClick=\{close\}>/)
  assert.doesNotMatch(shell, /返回|ArrowLeft/, '✕ at the top right replaces 返回')
  assert.match(read('./components/ui/overlay/overlay-host.ts'), /closest<HTMLElement>\('dialog\[open\]'\)/)
  const css = read('./features/annual/report-shell/report-shell.css')
  // The whole window below WeFlow-Lite's title bar, which stays in reach above the report.
  assert.match(css, /\.report-dialog \{ inset: var\(--titlebar-height\) 0 0; width: auto; max-width: none; height: auto; max-height: none; margin: 0;/)
  assert.match(css, /\.report-scroll \{[^}]*scrollbar-width: none; \}/, 'no scrollbar: the dots show the place')
  assert.match(css, /\.report-dot\[aria-current='location'\] \.report-dot-mark \{ height: 20px; background: var\(--primary\); \}/, 'the current dot stretches into a bar')
  assert.match(css, /\.report-dots:hover \.report-dot-label,\n\.report-dots:has\(:focus-visible\) \.report-dot-label \{ position: static; opacity: 1;/, 'hovering or arrowing names every chapter')
  assert.match(css, /\.report-dot-label \{ position: absolute; right: 100%;[^}]*opacity: 0;/, 'hidden names stay in the accessibility tree as each dot\'s label')
  const dots = read('./features/annual/report-shell/ChapterDots.tsx')
  assert.match(dots, /<nav className="report-dots" aria-label="章节">/)
  assert.match(dots, /tabIndex=\{index === tabStop \? 0 : -1\}/, 'one Tab stop, resting on the current chapter')
  assert.match(dots, /ArrowUp: index => Math\.max\(0, index - 1\)/)
  // The opener stays mounted (inert) underneath, so closing returns to the same cards or list.
  const workspace = read('./features/annual/components/AnnualWorkspace.tsx')
  assert.match(workspace, /const pickerPeriod = view\.kind === 'picker' \? view\.period : view\.kind === 'dual' \? view\.pickerPeriod : null/)
  assert.match(workspace, /\{view\.kind === 'annual' && <AnnualReportView [^\n]*\n[^\n]*onClose=\{back\} \/>\}/)
  assert.match(workspace, /\{view\.kind === 'dual' && <DualReportView key=\{view\.conversationId\}/)
  assert.doesNotMatch(workspace, /if \(view\.kind === 'annual'\) return/, 'a report never replaces the page under it')
})

test('report runs take their own result from the snapshot and explain failures without blaming the account for a busy Engine', () => {
  const base = { analysisId: 'r', state: 'completed' as const, conversationsDone: 1, conversationsTotal: 1, conversationsFailed: 0 }
  const annualReport = annual()
  const dualReport = dual()
  assert.equal(completedResult('annual', { ...base, annualReport } satisfies WeFlowLiteAggregateSnapshot), annualReport)
  assert.equal(completedResult('dual', { ...base, dualReport }), dualReport)
  assert.throws(() => completedResult('annual', { ...base, dualReport }), /AGGREGATE_REPORT_INVALID/)
  assert.equal(aggregateErrorView('AGGREGATE_COMPONENT_UPGRADE_REQUIRED').kind, 'upgrade')
  assert.match(reportFailureMessage(aggregateErrorView('ENGINE_REQUEST_TIMEOUT')), /读取超时/)
  assert.match(reportFailureMessage(aggregateErrorView(AGGREGATE_LIMIT)), /其他统计仍在进行/)
  assert.doesNotMatch(reportFailureMessage(aggregateErrorView('ENGINE_REQUEST_QUEUE_TIMEOUT')), /账号/)
  assert.match(reportFailureMessage(aggregateErrorView('X')), /请确认当前账号可以正常读取聊天记录/)
  // Engine's capacity limit fails the same input again: honest copy, no 重试, a single year only suggested for 全部时间.
  const limit = aggregateErrorView(AGGREGATE_REPORT_LIMIT)
  assert.equal(limit.kind, 'limit')
  assert.equal(reportFailureMessage(limit, 2025), '聊天记录数据量超过单份报告的处理上限，无法生成这份报告。')
  assert.equal(reportFailureMessage(limit, 'all'), '聊天记录数据量超过单份报告的处理上限，无法生成这份报告。可以试试按单个年份生成。')
  for (const period of [2025, 'all'] as const) {
    assert.doesNotMatch(reportFailureMessage(limit, period), /账号|重试/)
    assert.doesNotMatch(pickerFailureMessage(limit, period), /账号|重试/)
  }
  assert.equal(pickerFailureMessage(limit, 'all'), '聊天记录数据量超过单次统计的处理上限，无法列出好友排行。可以试试改选单个年份。')
  assert.equal(pickerFailureMessage(aggregateErrorView(AGGREGATE_CANCELED), 2025), '已取消统计好友排行。')
  assert.equal(pickerFailureMessage(aggregateErrorView('X'), 2025), reportFailureMessage(aggregateErrorView('X')))
  const status = read('./features/annual/report-shell/ReportRunStatus.tsx')
  assert.match(status, /reportFailureMessage\(failure, run\.period\)/)
  assert.match(status, /\{failure\.kind !== 'limit' && <button type="button" className="analytics-button" onClick=\{run\.rerun\}>重试<\/button>\}/)
  assert.match(read('./features/annual/hooks/use-report-run.ts'), /phase, failure,\n[^\n]*\n\s+period,/)
  const pickerView = read('./features/annual/picker/FriendPicker.tsx')
  assert.match(pickerView, /<p>\{pickerFailureMessage\(failure, period\)\}<\/p>/)
  assert.match(pickerView, /\{failure\.kind !== 'limit' && <button type="button" className="analytics-button" onClick=\{analysis\.rerun\}>重试<\/button>\}/)
  assert.equal(dualProgressCopy(undefined), '正在准备…')
  assert.equal(dualProgressCopy({ done: 0, total: 1, failed: 0 }), '正在统计你们的聊天…')
  assert.equal(dualProgressCopy({ done: 1, total: 1, failed: 0 }), '正在生成报告…')
  assert.deepEqual(periodRange(2025), { year: 2025 }, 'a year report is local Jan 1 to the next Jan 1')
  assert.ok(local(2025, 1, 1) < local(2026, 1, 1))
})

test('the 年度报告 page runs scopes annual and dual on the stepwise aggregate, shares the years with 私聊分析 and feature-detects every bridge', () => {
  const page = read('./features/annual/AnnualPage.tsx')
  assert.match(page, /key=\{`\$\{activeAccountId\}:\$\{accountEpoch\}`\}/)
  const workspace = read('./features/annual/components/AnnualWorkspace.tsx')
  assert.match(workspace, /<Masthead title="年度报告" actions=\{<AnnualSettings \/>\} \/>/)
  assert.match(workspace, /typeof api\?\.start === 'function' && typeof api\.watch === 'function' && typeof api\.cancel === 'function'/)
  const years = read('./features/annual/hooks/use-report-years.ts')
  assert.match(years, /useAggregateAnalysis\(\{ accountId, accountEpoch, scope: 'private', range: ALL_TIME, excludedIds: preferences\.excludedIds, enabled: ready \}\)/,
    'the same query key as 私聊分析 全部时间')
  const home = read('./features/annual/home/AnnualHome.tsx')
  assert.match(home, /正在查找有聊天记录的年份…/)
  assert.equal(home.match(/role="status"/g)?.length, 1, 'both panels show the note; one live region announces it')
  assert.match(home, /<p className="ui-visually-hidden" role="status">\{years\.status === 'loading' \? YEARS_LOADING : ''\}<\/p>/, 'mounted before the text arrives')
  // Stopping the shared all-time count (picker or 私聊分析) is not a read failure and lists no year it has not seen.
  assert.match(years, /const canceled = settledError && detailFailureCode\(analysis\.query\.error, ''\) === AGGREGATE_CANCELED/)
  assert.match(years, /\(settledError && !canceled\)/)
  assert.match(years, /if \(failed\) return \{ years: fallbackYears\(\), status: 'fallback', retry \}\n\s+if \(canceled\) return \{ years: \[\], status: 'canceled', retry \}/)
  assert.match(read('./features/annual/home/AnnualHome.tsx'),
    /if \(years\.status === 'canceled'\) return <p className="analytics-hint annual-years-note">\n\s+已停止查找有聊天记录的年份。\n\s+<button type="button" className="annual-link-button" onClick=\{years\.retry\}>重新查找<\/button>/)
  const run = read('./features/annual/hooks/use-report-run.ts')
  assert.match(run, /scope, conversationId, range: periodRange\(period\)/)
  assert.match(run, /failure\?\.kind === 'upgrade' \? 'upgrade'/)
  // A report generated earlier is read back without a 正在生成 flash and says when it was generated.
  assert.match(run, /: analysis\.running \? 'running'\n\s+: analysis\.loading \? 'loading'/)
  assert.match(read('./features/annual/report-shell/ReportShell.tsx'), /\{!exporting && generated && <span className="report-generated" role="status">生成于 \{generated\}<\/span>\}/)
  assert.match(read('./features/annual/dual-report/DualReportView.tsx'), /regenerating=\{run\.phase === 'running' \|\| run\.phase === 'loading'\}\n\s+generatedAt=\{run\.phase === 'ready' \? run\.generatedAt : null\}/)
  assert.match(read('./features/annual/annual-report/AnnualReportView.tsx'), /onClick=\{run\.rerun\}/)
  assert.match(read('./features/annual/report-shell/ReportRunStatus.tsx'), /title="需要更新组件"/)
  const picker = read('./features/annual/picker/FriendPicker.tsx')
  assert.match(picker, /scope: 'private', range: periodRange\(period\), excludedIds: preferences\.excludedIds, enabled: ready/)
  assert.match(picker, /<Select[\s\S]*?label="切换年份"/, 'the year can change in the picker, unlike WeFlow')
  assert.match(picker, /periodSelectOptions\(years, period, counts\)/)
  // The per-year counts cover every private chat; beside one friend's name they would read as messages with that friend.
  assert.match(read('./features/annual/dual-report/DualReportView.tsx'), /<ReportShell [^\n]*counts=\{NO_YEAR_COUNTS\}/)
  assert.doesNotMatch(read('./features/annual/components/AnnualWorkspace.tsx'), /<DualReportView[^>]*counts=/)
  const shell = read('./features/annual/report-shell/ReportShell.tsx')
  assert.match(shell, /!exporting && exporter\.supported && chapters\.length > 0 && <button/, '导出图片 hides without the bridge')
  for (const label of ['关闭', '重新生成', '导出图片', '取消导出']) assert.ok(shell.includes(label), label)
  const exporter = read('./features/annual/report-shell/use-report-export.ts')
  assert.match(exporter, /typeof bridge\?\.capture === 'function' && typeof bridge\.save === 'function'/)
  assert.match(exporter, /capture: rect => api\.capture\(rect\)/)
  assert.match(exporter, /await api\.save\(folderName, files\)/)
  assert.match(read('./features/annual/report-shell/use-active-chapter.ts'), /IntersectionObserver/)
  assert.match(read('./features/annual/report-shell/ChapterDots.tsx'), /aria-current=\{chapter\.id === active \? 'location' : undefined\}/)
  // Reading and exporting show the same: the three 常用语 lists are columns, never tabs.
  const phrases = read('./features/annual/dual-report/chapters/DualPhrasesChapter.tsx')
  assert.match(phrases, /\{PHRASE_TABS\.map\(column => \{/)
  assert.doesNotMatch(phrases, /components\/ui\/tabs|<Tabs|useExporting|exporting \?/)
})

test('导出图片 never captures a floating layer, a hint icon, a hover state or a focus ring, and prints folios', () => {
  const shell = read('./features/annual/report-shell/ReportShell.tsx')
  assert.match(shell, /<OverlaySuppressedContext\.Provider value=\{exporting\}>\n\s+<div className="report-shell"/, 'toolbar and body both suppressed')
  assert.match(shell, /<ChapterFolioContext\.Provider value=\{folio\}>/)
  assert.match(shell, /const folio = useMemo\(\(\) => \(\{ title, total: chapters\.length \}\)/)
  assert.match(shell, /<Select variant="quiet" size="lg" label="切换年份"[^>]*disabled=\{exporting\}/)
  assert.match(shell, /<TruncatedText as="h1" focusable/)
  assert.match(shell, /inert=\{exporting\}/)
  assert.match(shell, /if \(wasExporting\.current && !exporting\) exportButton\.current\?\.focus/, 'focus returns to 导出图片')
  const exporter = read('./features/annual/report-shell/use-report-export.ts')
  assert.match(exporter, /markExporting\(true\)\n[^\n]*\n\s+if \(focused instanceof HTMLElement && root\.contains\(focused\)\) focused\.blur\(\)\n\s+update\(\{ running: true/,
    'the root flag and the blur come before the first export frame')
  assert.match(exporter, /document\.documentElement\.dataset\.reportExporting = 'true'/)
  assert.match(exporter, /\} finally \{\n[^\n]*\n\s+markExporting\(false\)/)
  const css = read('./features/annual/report-shell/report-shell.css')
  for (const rule of [
    ".report-shell[data-exporting='true'] .ui-info-hint { visibility: hidden; }",
    ".report-shell[data-exporting='true'] .report-scroll { overflow: hidden; pointer-events: none; }",
    ".report-shell[data-exporting='true'] .chart [data-index] { opacity: 1 !important; outline: none !important; }",
    ".report-shell[data-exporting='true'] .report-chapter-folio { display: block; }"
  ]) assert.ok(css.includes(rule), rule)
  assert.match(css, /\.report-chapter-folio \{ display: none;/, 'folios only in images')
  assert.doesNotMatch(css, /data-exporting='true'\][^{]*\.report-chapters \{[^}]*animation/, 'a changed animation would replay the fade when the export ends')
  const chapter = read('./features/annual/report-shell/Chapter.tsx')
  assert.match(chapter, /<p className="report-chapter-folio" aria-hidden="true">\{folio\.title\} · \{index \+ 1\} \/ \{folio\.total\}<\/p>/)
  assert.match(chapter, /<InfoHint label=\{title\} title="怎么算的">\{hint\}<\/InfoHint>/)
})

test('the 年度报告 pages use the shared Select, hints and truncation: no native select, no title attribute, no retired pieces', () => {
  const root = new URL('./features/annual/', import.meta.url)
  const files = readdirSync(root, { recursive: true }).map(String).filter(name => /\.tsx?$/.test(name))
  for (const name of files) {
    const source = readFileSync(new URL(name.split(sep).join('/'), root), 'utf8')
    assert.doesNotMatch(source, /<select\b/, name)
    assert.doesNotMatch(source, /<[a-z][\w-]*(?:\s[^<>]*?)?\stitle=/, `${name}: native title tooltips are replaced by Tooltip / TruncatedText`)
    assert.doesNotMatch(source, /caption=/, `${name}: 怎么算的 is an InfoHint`)
  }
  for (const removed of ['home/YearChips.tsx', 'report-shell/ReportTiles.tsx']) assert.equal(existsSync(new URL(removed, root)), false, removed)
  const css = readdirSync(root, { recursive: true }).map(String).filter(name => name.endsWith('.css'))
    .map(name => readFileSync(new URL(name.split(sep).join('/'), root), 'utf8')).join('\n')
  assert.doesNotMatch(css, /\.report-period-select|\.report-chapter-caption|\.report-footnotes|\.report-tiles|\.annual-card-badge|\.annual-card-icon|\.annual-year-chips/)
  const ribbon = read('./features/annual/home/YearRibbon.tsx')
  assert.match(ribbon, /role="group" aria-label=\{label\}/)
  assert.match(ribbon, /<Select variant="bare" className="annual-ribbon-more" label="更早的年份" placeholder="更早"/)
  assert.match(ribbon, /if \(event\.defaultPrevented/, 'an open 更早 menu keeps its own keys')
  assert.match(ribbon, /nextRovingIndex\(event\.key, current, controls\.length\)/)
  assert.match(ribbon, /role="group" aria-label=\{label\} onKeyDown=\{onKeyDown\} \{\.\.\.focusProps\}>/, 'the tab stop follows focus, so Tab leaves from where arrowing stopped')
  assert.match(ribbon, /const \{ tabStop, focusProps \} = useRovingTabStop\(/)
  assert.match(read('./features/annual/home/AnnualHome.tsx'), /<YearRibbon label="年度报告的时间范围" years=\{years\.years\} counts=\{years\.counts\}/)
  assert.doesNotMatch(read('./features/annual/home/AnnualHome.tsx'), /好友按这段时间的私聊消息数排序/)
  assert.match(read('./features/annual/hooks/use-report-years.ts'), /messagesPerYear\(report\.daily\)/)
  const picker = read('./features/annual/picker/FriendPicker.tsx')
  assert.match(picker, /`找到 \$\{formatCount\(visible\.length\)\} 位` : `共 \$\{formatCount\(rows\.length\)\} 位`/)
  assert.doesNotMatch(picker, /点一位好友生成你们的双人报告/)
  assert.match(read('./features/annual/picker/FriendRankList.tsx'), /\{periodLabel\}消息数/)
})

test('the old streaming annual scan is gone from the renderer and the report styles use tokens only', () => {
  const root = new URL('./features/annual/', import.meta.url)
  const files = readdirSync(root, { recursive: true }).map(String).filter(name => /\.(tsx?|css)$/.test(name))
  assert.ok(files.length > 20)
  for (const name of files) {
    const source = readFileSync(new URL(name.split(sep).join('/'), root), 'utf8')
    assert.doesNotMatch(source, /analysis\.annual\(|analysis\?\.annual(?![A-Za-z])/, name)
    if (name.endsWith('.css') && !name.endsWith('annual-window.css')) assert.doesNotMatch(source, /#[0-9a-f]{3,8}(?![0-9a-f])|rgba?\(/i, name)
  }
  for (const removed of ['annual-report.ts', 'annual-year-selection.ts', 'hooks/use-annual-report.ts', 'components/AnnualReportBody.tsx', 'components/AnnualHighlights.tsx', 'components/AnnualTopContacts.tsx']) {
    assert.equal(existsSync(new URL(removed, root)), false, removed)
  }
})
