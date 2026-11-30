import type { WeFlowLiteFootprintDelay, WeFlowLiteFootprintReport, WeFlowLiteFootprintSession } from '../shared/aggregate-analysis.ts'
import { MAX_ANALYTICS_CONVERSATIONS } from '../shared/aggregate-analysis.ts'
import { MAX_DAYS, MAX_DISPLAY_NAME, boolean, count, date, directions, id, invalid, list, nullable, nullableMs, object, positive, text, utcOffset } from './aggregate-wire-fields.ts'

export const FOOTPRINT_ALGORITHM_VERSION = 'alpha-footprint-v1'
/** Sessions across friends and mentions across groups, newest first (contract §11.2). */
export const MAX_FOOTPRINT_SESSIONS = 2000
export const MAX_FOOTPRINT_MENTION_ITEMS = 1000
const MAX_PEOPLE = MAX_ANALYTICS_CONVERSATIONS
const MAX_GROUPS = MAX_ANALYTICS_CONVERSATIONS
const MESSAGE_ID = /^-?\d{1,20}$/u
const OPENERS = new Set(['mine', 'peer', 'unknown'])

const rowId = (value: unknown): string => typeof value === 'string' && MESSAGE_ID.test(value) ? value : invalid()
const nullableRowId = (value: unknown): string | null => nullable(value, rowId)

function delay(value: unknown): WeFlowLiteFootprintDelay | null {
  return nullable(value, raw => {
    const item = object(raw)
    const fastestMs = count(item.fastest_ms), slowestMs = count(item.slowest_ms), averageMs = count(item.average_ms)
    if (fastestMs > slowestMs || averageMs < fastestMs || averageMs > slowestMs) invalid()
    return { count: positive(item.count), averageMs, fastestMs, slowestMs }
  })
}

function session(raw: unknown): WeFlowLiteFootprintSession {
  const item = object(raw)
  const startUnixMs = positive(item.start_unix_ms), endUnixMs = positive(item.end_unix_ms)
  const received = count(item.received), sent = count(item.sent), unknown = count(item.unknown)
  const firstReceivedUnixMs = nullableMs(item.first_received_unix_ms), firstReplyUnixMs = nullableMs(item.first_reply_unix_ms)
  if (endUnixMs < startUnixMs || received + sent + unknown === 0 || typeof item.opener !== 'string' || !OPENERS.has(item.opener)
    || (firstReceivedUnixMs === null) !== (received === 0)
    || (firstReceivedUnixMs !== null && (firstReceivedUnixMs < startUnixMs || firstReceivedUnixMs > endUnixMs))
    || (firstReplyUnixMs !== null && (firstReceivedUnixMs === null || firstReplyUnixMs < firstReceivedUnixMs || firstReplyUnixMs > endUnixMs))) invalid()
  return {
    conversationId: id(item.conversation_id),
    startUnixMs,
    endUnixMs,
    received,
    sent,
    unknown,
    firstReceivedUnixMs,
    firstReplyUnixMs,
    opener: item.opener as WeFlowLiteFootprintSession['opener'],
    anchorMessageId: rowId(item.anchor_message_id),
    anchorServerId: nullableRowId(item.anchor_server_id)
  }
}

/** Engine alpha-footprint-v1 report (contract message-aggregate-v1 §11.2, snake_case) → renderer DTO. Counts and ids only. */
export function footprintReportFromWire(report: Record<string, unknown>): WeFlowLiteFootprintReport {
  if (report.algorithm_version !== FOOTPRINT_ALGORITHM_VERSION) invalid()
  const fromUnixMs = nullableMs(report.from_unix_ms), toUnixMs = nullableMs(report.to_unix_ms)
  if (fromUnixMs !== null && toUnixMs !== null && fromUnixMs >= toUnixMs) invalid()
  const privateChats = object(report.private)
  const people = list(privateChats.people, MAX_PEOPLE).map(raw => {
    const item = object(raw)
    const firstUnixMs = positive(item.first_unix_ms), lastUnixMs = positive(item.last_unix_ms)
    if (firstUnixMs > lastUnixMs) invalid()
    return {
      conversationId: id(item.conversation_id),
      displayName: text(item.display_name, MAX_DISPLAY_NAME),
      ...directions(item),
      firstUnixMs,
      lastUnixMs,
      activeDays: positive(item.active_days),
      sessions: positive(item.sessions),
      repliedSessions: count(item.replied_sessions),
      openedMine: count(item.opened_mine),
      openedPeer: count(item.opened_peer),
      myReply: delay(item.my_reply),
      peerReply: delay(item.peer_reply)
    }
  })
  let newest = Number.MAX_SAFE_INTEGER
  const sessions = list(report.sessions, MAX_FOOTPRINT_SESSIONS).map(raw => {
    const value = session(raw)
    if (value.startUnixMs > newest) invalid()
    newest = value.startUnixMs
    return value
  })
  const mentions = object(report.mentions)
  const groups = list(mentions.groups, MAX_GROUPS).map(raw => {
    const item = object(raw)
    const mentionCount = count(item.mentions), mentionsAll = count(item.mentions_all)
    if (mentionCount + mentionsAll === 0) invalid()
    return { conversationId: id(item.conversation_id), displayName: text(item.display_name, MAX_DISPLAY_NAME), mentions: mentionCount, mentionsAll, latestUnixMs: positive(item.latest_unix_ms) }
  })
  let latest = Number.MAX_SAFE_INTEGER
  const items = list(mentions.items, MAX_FOOTPRINT_MENTION_ITEMS).map(raw => {
    const item = object(raw)
    const sentAtUnixMs = positive(item.sent_at_unix_ms)
    if (sentAtUnixMs > latest) invalid()
    latest = sentAtUnixMs
    return {
      conversationId: id(item.conversation_id),
      messageId: rowId(item.message_id),
      serverId: nullableRowId(item.server_id),
      sentAtUnixMs,
      senderId: text(item.sender_id, MAX_DISPLAY_NAME),
      isAll: boolean(item.is_all)
    }
  })
  const mentionTotal = count(mentions.mention_total), mentionAllTotal = count(mentions.mention_all_total)
  const itemsTruncated = boolean(mentions.items_truncated)
  if (items.length > mentionTotal + mentionAllTotal || itemsTruncated !== mentionTotal + mentionAllTotal > items.length) invalid()
  const sessionTotal = count(privateChats.sessions)
  const sessionsTruncated = boolean(report.sessions_truncated)
  if (sessions.length > sessionTotal || sessionsTruncated !== sessionTotal > sessions.length) invalid()
  const conversationsFailed = count(privateChats.conversations_failed), groupsFailed = count(mentions.conversations_failed)
  const truncated = boolean(report.truncated)
  if (truncated !== (conversationsFailed + groupsFailed > 0)) invalid()
  return {
    algorithmVersion: FOOTPRINT_ALGORITHM_VERSION,
    utcOffsetMinutes: utcOffset(report.utc_offset_minutes),
    fromUnixMs,
    toUnixMs,
    truncated,
    private: {
      conversationsAnalyzed: count(privateChats.conversations_analyzed),
      conversationsFailed,
      conversationsExcluded: count(privateChats.conversations_excluded),
      inboundPeople: count(privateChats.inbound_people),
      repliedPeople: count(privateChats.replied_people),
      outboundPeople: count(privateChats.outbound_people),
      sentMessages: count(privateChats.sent_messages),
      receivedMessages: count(privateChats.received_messages),
      unknownMessages: count(privateChats.unknown_messages),
      sessions: sessionTotal,
      repliedSessions: count(privateChats.replied_sessions),
      openedMine: count(privateChats.opened_mine),
      openedPeer: count(privateChats.opened_peer),
      openedUnknown: count(privateChats.opened_unknown),
      myReply: delay(privateChats.my_reply),
      peerReply: delay(privateChats.peer_reply),
      people,
      hourly: list(privateChats.hourly, 24, true).map((raw, hour) => {
        const item = object(raw)
        if (item.hour !== hour) invalid()
        return { hour, ...directions(item) }
      }),
      daily: list(privateChats.daily, MAX_DAYS).map(raw => {
        const item = object(raw)
        return { date: date(item.date), ...directions(item) }
      })
    },
    sessions,
    sessionsTruncated,
    mentions: {
      conversationsAnalyzed: count(mentions.conversations_analyzed),
      conversationsWithMentions: count(mentions.conversations_with_mentions),
      conversationsFailed: groupsFailed,
      mentionTotal,
      mentionAllTotal,
      groups,
      items,
      itemsTruncated
    }
  }
}
