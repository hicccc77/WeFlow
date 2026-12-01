import type { WeFlowLiteAnnualReportV2 } from '../shared/aggregate-analysis.ts'
import {
  MAX_DISPLAY_NAME, MAX_MONTHS, MAX_YEARS, boolean, categories, codePoints, count, dateRun, date, friend, heatmap, id,
  invalid, list, month, monthSeries, nullable, nullableMs, object, positive, ratio, replyMs, replyStats, reportPeriod, text, yearSeries
} from './aggregate-wire-fields.ts'

export const ANNUAL_ALGORITHM_VERSION = 'alpha-annual-v2'
const MAX_TOP_FRIENDS = 10
const MAX_PHRASES = 32
const MAX_PHRASE_CHARS = 200
const MAX_MOMENT_RANKED = 10
const MAX_POST_TYPES = 256

const ranked = (value: unknown) => list(value, MAX_MOMENT_RANKED).map(raw => {
  const item = object(raw)
  return { username: id(item.username), count: positive(item.count) }
})

function moments(value: unknown): WeFlowLiteAnnualReportV2['moments'] {
  return nullable(value, raw => {
    const item = object(raw)
    if (item.status !== 'ok' && item.status !== 'unavailable') invalid()
    return {
      status: item.status as 'ok' | 'unavailable',
      posts: count(item.posts),
      postTypes: list(item.post_types, MAX_POST_TYPES).map(entry => {
        const type = object(entry)
        return { contentType: count(type.content_type), count: positive(type.count) }
      }),
      likesReceived: count(item.likes_received),
      topLikers: ranked(item.top_likers),
      likesGiven: count(item.likes_given),
      topLikedAuthors: ranked(item.top_liked_authors)
    }
  })
}

/** Year: the year's 12 months; 全部时间: one 'YYYY' per year; otherwise consecutive months. Friend fields are null exactly for empty periods. */
function monthlyCompanions(value: unknown, year: number | null, allTime: boolean): WeFlowLiteAnnualReportV2['monthlyCompanions'] {
  const rows = list(value, allTime ? MAX_YEARS : MAX_MONTHS).map(raw => {
    const item = object(raw)
    const period = allTime ? text(item.period, 4) : month(item.period)
    const periodMessages = count(item.period_messages)
    if (periodMessages === 0) {
      if ([item.conversation_id, item.display_name, item.messages].some(field => field !== null && field !== undefined)) invalid()
      return { period, periodMessages, conversationId: null, displayName: null, messages: null }
    }
    const messages = positive(item.messages)
    if (messages > periodMessages) invalid()
    return { period, periodMessages, conversationId: id(item.conversation_id), displayName: text(item.display_name, MAX_DISPLAY_NAME), messages }
  })
  const periods = rows.map(row => row.period)
  if (allTime) yearSeries(periods)
  else monthSeries(periods, year)
  return rows
}

/** Engine alpha-annual-v2 report (contract §7, snake_case) → renderer DTO. */
export function annualReportFromWire(report: Record<string, unknown>): WeFlowLiteAnnualReportV2 {
  if (report.algorithm_version !== ANNUAL_ALGORITHM_VERSION) invalid()
  const period = reportPeriod(report)
  const overview = object(report.overview)
  const initiative = object(report.initiative)
  const startsMine = count(initiative.starts_mine), startsPeer = count(initiative.starts_peer)
  const rateMine = nullable(initiative.rate_mine, ratio)
  if ((rateMine === null) !== (startsMine + startsPeer === 0)) invalid()
  const response = object(report.response)
  const busiest = nullable(report.busiest_day, object)
  return {
    algorithmVersion: ANNUAL_ALGORITHM_VERSION,
    ...period,
    conversationsAnalyzed: count(report.conversations_analyzed),
    conversationsWithMessages: count(report.conversations_with_messages),
    conversationsFailed: count(report.conversations_failed),
    conversationsExcluded: count(report.conversations_excluded),
    truncated: boolean(report.truncated),
    overview: {
      totalMessages: count(overview.total_messages),
      sentMessages: count(overview.sent_messages),
      receivedMessages: count(overview.received_messages),
      unknownDirectionMessages: count(overview.unknown_direction_messages),
      friends: count(overview.friends),
      activeDays: count(overview.active_days),
      firstMessageUnixMs: nullableMs(overview.first_message_unix_ms),
      lastMessageUnixMs: nullableMs(overview.last_message_unix_ms),
      categories: categories(overview.categories, item => ({ messages: count(item.messages) }))
    },
    topFriends: list(report.top_friends, MAX_TOP_FRIENDS).map(raw => {
      const item = object(raw)
      return { ...friend(item), messages: count(item.messages), sent: count(item.sent), received: count(item.received) }
    }),
    monthlyCompanions: monthlyCompanions(report.monthly_companions, period.year, period.allTime),
    heatmap: heatmap(report.heatmap),
    nightCompanion: nullable(report.night_companion, raw => {
      const item = object(raw)
      const nightMessages = positive(item.night_messages), totalNightMessages = count(item.total_night_messages)
      if (nightMessages > totalNightMessages) invalid()
      return { ...friend(item), nightMessages, totalNightMessages, share: ratio(item.share) }
    }),
    nightShareOfAll: nullable(report.night_share_of_all, ratio),
    initiative: {
      startsMine,
      startsPeer,
      rateMine,
      topInitiated: nullable(initiative.top_initiated, raw => {
        const item = object(raw)
        return { ...friend(item), startsMine: positive(item.starts_mine), startsPeer: count(item.starts_peer) }
      })
    },
    response: {
      mine: nullable(response.mine, replyStats),
      peer: nullable(response.peer, replyStats),
      fastestFriend: nullable(response.fastest_friend, raw => {
        const item = object(raw)
        return { ...friend(item), averageMs: replyMs(item.average_ms), replies: positive(item.replies) }
      })
    },
    balancedFriend: nullable(report.balanced_friend, raw => {
      const item = object(raw)
      return { ...friend(item), sent: count(item.sent), received: count(item.received), balance: ratio(item.balance) }
    }),
    streak: nullable(report.streak, raw => {
      const item = object(raw)
      return { ...friend(item), ...dateRun(item) }
    }),
    accountStreak: nullable(report.account_streak, raw => dateRun(object(raw))),
    busiestDay: busiest && {
      date: date(busiest.date),
      messages: positive(busiest.messages),
      topFriend: nullable(busiest.top_friend, raw => {
        const item = object(raw)
        return { ...friend(item), messages: positive(item.messages) }
      })
    },
    fadingFriend: nullable(report.fading_friend, raw => {
      const item = object(raw)
      const earlyStart = date(item.early_start), earlyEnd = date(item.early_end), lateStart = date(item.late_start), lateEnd = date(item.late_end)
      if (earlyStart > earlyEnd || earlyEnd >= lateStart || lateStart > lateEnd) invalid()
      return { ...friend(item), earlyMessages: positive(item.early_messages), lateMessages: count(item.late_messages), earlyStart, earlyEnd, lateStart, lateEnd }
    }),
    phrases: list(report.phrases, MAX_PHRASES).map(raw => {
      const item = object(raw)
      return { text: codePoints(item.text, MAX_PHRASE_CHARS, 1), count: positive(item.count) }
    }),
    moments: moments(report.moments)
  }
}
