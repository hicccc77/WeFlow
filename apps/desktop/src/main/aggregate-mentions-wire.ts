import type { WeFlowLiteMentionReport } from '../shared/aggregate-analysis.ts'
import { MAX_ANALYTICS_CONVERSATIONS } from '../shared/aggregate-analysis.ts'
import { MAX_DISPLAY_NAME, boolean, count, id, invalid, list, nullableMs, object, positive, text, utcOffset } from './aggregate-wire-fields.ts'

export const MENTION_ALGORITHM_VERSION = 'alpha-mentions-v1'
/** Items across all groups, newest first. */
export const MAX_MENTION_ITEMS = 200
/** One entry per analysed group, within the shared enumeration and byte bounds. */
const MAX_MENTION_GROUPS = MAX_ANALYTICS_CONVERSATIONS
const MAX_MESSAGE_ID = 64

/** Engine alpha-mentions-v1 report (contract message-aggregate-v1 §10, snake_case) → renderer DTO. Counts and ids only. */
export function mentionReportFromWire(report: Record<string, unknown>): WeFlowLiteMentionReport {
  if (report.algorithm_version !== MENTION_ALGORITHM_VERSION) invalid()
  const fromUnixMs = nullableMs(report.from_unix_ms), toUnixMs = nullableMs(report.to_unix_ms)
  if (fromUnixMs !== null && toUnixMs !== null && fromUnixMs >= toUnixMs) invalid()
  const groups = list(report.groups, MAX_MENTION_GROUPS).map(raw => {
    const item = object(raw)
    const mentions = count(item.mentions), mentionsAll = count(item.mentions_all)
    if (mentions + mentionsAll === 0) invalid()
    return {
      conversationId: id(item.conversation_id),
      displayName: text(item.display_name, MAX_DISPLAY_NAME),
      mentions,
      mentionsAll,
      latestUnixMs: positive(item.latest_unix_ms)
    }
  })
  let previous = Number.MAX_SAFE_INTEGER
  const items = list(report.items, MAX_MENTION_ITEMS).map(raw => {
    const item = object(raw)
    const sentAtUnixMs = positive(item.sent_at_unix_ms)
    if (sentAtUnixMs > previous) invalid()
    previous = sentAtUnixMs
    const messageId = text(item.message_id, MAX_MESSAGE_ID)
    if (!messageId) invalid()
    return {
      conversationId: id(item.conversation_id),
      messageId,
      sentAtUnixMs,
      senderId: text(item.sender_id, MAX_DISPLAY_NAME),
      isAll: boolean(item.is_all)
    }
  })
  const mentionTotal = count(report.mention_total), mentionAllTotal = count(report.mention_all_total)
  const conversationsFailed = count(report.conversations_failed)
  const truncated = boolean(report.truncated)
  const itemsTruncated = boolean(report.items_truncated)
  if (truncated !== conversationsFailed > 0 || items.length > mentionTotal + mentionAllTotal
    || itemsTruncated !== mentionTotal + mentionAllTotal > items.length) invalid()
  return {
    algorithmVersion: MENTION_ALGORITHM_VERSION,
    utcOffsetMinutes: utcOffset(report.utc_offset_minutes),
    fromUnixMs,
    toUnixMs,
    conversationsAnalyzed: count(report.conversations_analyzed),
    conversationsWithMentions: count(report.conversations_with_mentions),
    conversationsFailed,
    truncated,
    mentionTotal,
    mentionAllTotal,
    groups,
    items,
    itemsTruncated
  }
}
