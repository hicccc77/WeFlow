/**
 * Chat navigation reads: a group's pinned messages, locating one message by
 * its WeChat server id, and per-day message counts for the date calendar.
 * All are read-only; the data owner is alpha-wcdb.
 */

/** One entry of a group's 置顶消息, from contact.db chat_room_info_detail.ext_buffer_ (field 1 → repeated 1). */
export type WeFlowLiteGroupPinnedMessage = {
  /** Pin sequence (sub-field 1); a later pin has a larger value. */
  seq: number
  /** Original sender's username (sub-field 2). */
  senderId: string
  /** The pinned message's server_id as a decimal u64 string (sub-field 3). */
  serverId: string
  /** WeChat base local_type of the pinned message (sub-field 4), e.g. 1 text, 3 image. */
  localType: number
  /** WeChat's own one-line preview (sub-field 5), e.g. "[图片]"; may contain newlines. */
  preview: string
  /** Username of whoever pinned it (sub-field 6); empty when absent. */
  pinnedBy: string
}

/** Per-day counts for one conversation in [fromUnixMs, toUnixMs), bucketed in the given offset. */
export type WeFlowLiteConversationDayCounts = {
  conversationId: string
  utcOffsetMinutes: number
  /** Local calendar days 'YYYY-MM-DD' with at least one message, ascending. */
  days: Array<{ date: string; count: number }>
}

export type WeFlowLiteConversationDayCountsRequest = {
  /** Inclusive lower bound, Unix ms. */
  fromUnixMs: string
  /** Exclusive upper bound, Unix ms; at most 62 days after fromUnixMs. */
  toUnixMs: string
  /** Minutes east of UTC, e.g. 480 for China. */
  utcOffsetMinutes: number
}
