import type { WeFlowLiteDualReport, DualPhrase, ReportFirstChat } from '../shared/aggregate-analysis.ts'
import {
  MAX_DISPLAY_NAME, MAX_MONTHS, codePoints, categories, count, date, dateRun, directions, heatmap, id, invalid, list, month, monthSeries,
  nullable, nullableMs, object, positive, ratio, replyMs, replyStats, reportPeriod, text
} from './aggregate-wire-fields.ts'

export const DUAL_ALGORITHM_VERSION = 'alpha-dual-v1'
const MAX_FIRST_MESSAGES = 3
const MAX_FIRST_TEXT_CHARS = 500
const MAX_PHRASES = 20
const MAX_PHRASE_CHARS = 200

/** `{date, sent_at_unix_ms, messages}`; at most 3 messages, oldest first. */
function firstChat(value: unknown): ReportFirstChat {
  const item = object(value)
  let previous = 0
  const messages = list(item.messages, MAX_FIRST_MESSAGES).map(raw => {
    const message = object(raw)
    const direction = count(message.direction)
    const sentAtUnixMs = count(message.sent_at_unix_ms)
    if (direction > 2 || sentAtUnixMs < previous) invalid()
    previous = sentAtUnixMs
    return { direction, sentAtUnixMs, text: codePoints(message.text, MAX_FIRST_TEXT_CHARS) }
  })
  return { date: date(item.date), sentAtUnixMs: count(item.sent_at_unix_ms), messages }
}

const phrases = (value: unknown): DualPhrase[] => list(value, MAX_PHRASES).map(raw => {
  const item = object(raw)
  return { text: codePoints(item.text, MAX_PHRASE_CHARS, 1), mine: count(item.mine), peer: count(item.peer) }
})

const dualReply = (value: unknown) => {
  const item = object(value)
  return { ...replyStats(item), slowestMs: replyMs(item.slowest_ms) }
}

/** Engine alpha-dual-v1 report (contract §8, snake_case) → renderer DTO. */
export function dualReportFromWire(report: Record<string, unknown>): WeFlowLiteDualReport {
  if (report.algorithm_version !== DUAL_ALGORITHM_VERSION) invalid()
  const period = reportPeriod(report)
  const rangeFirstChat = nullable(report.range_first_chat, firstChat)
  // range_first_chat exists only in year mode (contract §8).
  if (rangeFirstChat && period.year === null) invalid()
  const totals = object(report.totals)
  const initiative = object(report.initiative)
  const startsMine = count(initiative.starts_mine), startsPeer = count(initiative.starts_peer)
  const rateMine = nullable(initiative.rate_mine, ratio)
  if ((rateMine === null) !== (startsMine + startsPeer === 0)) invalid()
  const response = object(report.response)
  const monthly = list(report.monthly, MAX_MONTHS).map(raw => {
    const item = object(raw)
    return { month: month(item.month), ...directions(item) }
  })
  monthSeries(monthly.map(item => item.month), period.year)
  const phraseLists = object(report.phrases)
  const busiest = nullable(report.busiest_day, object)
  return {
    algorithmVersion: DUAL_ALGORITHM_VERSION,
    utcOffsetMinutes: period.utcOffsetMinutes,
    fromUnixMs: period.fromUnixMs,
    toUnixMs: period.toUnixMs,
    conversationId: id(report.conversation_id),
    displayName: text(report.display_name, MAX_DISPLAY_NAME),
    year: period.year,
    allTime: period.allTime,
    firstChat: nullable(report.first_chat, firstChat),
    rangeFirstChat,
    totals: {
      messages: count(totals.messages),
      sent: count(totals.sent),
      received: count(totals.received),
      unknown: count(totals.unknown),
      wordsMine: count(totals.words_mine),
      wordsPeer: count(totals.words_peer),
      textMessagesMine: count(totals.text_messages_mine),
      textMessagesPeer: count(totals.text_messages_peer),
      images: count(totals.images),
      voices: count(totals.voices),
      videos: count(totals.videos),
      emojis: count(totals.emojis),
      activeDays: count(totals.active_days),
      firstMessageUnixMs: nullableMs(totals.first_message_unix_ms),
      lastMessageUnixMs: nullableMs(totals.last_message_unix_ms),
      nightMessages: count(totals.night_messages)
    },
    categories: categories(report.categories, item => ({ messages: count(item.messages), sent: count(item.sent), received: count(item.received) })),
    heatmap: heatmap(report.heatmap),
    monthly,
    initiative: { startsMine, startsPeer, rateMine },
    response: { mine: nullable(response.mine, dualReply), peer: nullable(response.peer, dualReply) },
    streak: nullable(report.streak, raw => dateRun(object(raw))),
    busiestDay: busiest && { date: date(busiest.date), messages: positive(busiest.messages) },
    phrases: {
      shared: phrases(phraseLists.shared),
      mineExclusive: phrases(phraseLists.mine_exclusive),
      peerExclusive: phrases(phraseLists.peer_exclusive)
    }
  }
}
