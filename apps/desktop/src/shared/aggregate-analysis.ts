import type { AggregateReadFailure } from './aggregate-read-failures.ts'

/** Shared with the owner/Engine enumeration bound; report bytes remain bounded. */
export const MAX_ANALYTICS_CONVERSATIONS = 1_000_000

/**
 * Count-only aggregate analysis over every eligible private chat, or over one
 * group chat (alpha-wcdb runtime/contracts/message-aggregate-v1.md). Main
 * validates the Engine's snake_case report and hands the renderer this
 * camelCase view; the renderer never sees message content here.
 */

/**
 * 'private' 私聊分析, 'group' 群聊分析 (one group), 'annual' 年度报告 over every
 * eligible private chat, 'dual' 双人报告 for one private chat, 'mentions' 我的足迹:
 * every group's messages that @ the account, 'footprint' 我的足迹 v2: private
 * sessions plus every group's @-mentions in one run.
 */
export type AggregateScope = 'private' | 'group' | 'annual' | 'dual' | 'mentions' | 'footprint'

export type WeFlowLiteAggregateRequest = {
  scope: AggregateScope
  /** Group scope: the group conversation id; dual scope: the private chat id. */
  conversationId?: string
  /** Private, annual and footprint scopes only: user-chosen exclusions (at most MAX_ANALYTICS_EXCLUDED_CONVERSATIONS). */
  excludedConversationIds?: readonly string[]
  /** Inclusive lower bound on message time. */
  fromUnixMs?: number
  /** Exclusive upper bound on message time. */
  toUnixMs?: number
  /** Minutes east of UTC for day/hour buckets, e.g. 480 for China. */
  utcOffsetMinutes?: number
}

export type WeFlowLiteAggregateStarted = {
  analysisId: string
  conversationsTotal: number
  expiresAtUnixMs: number
}

export type WeFlowLiteAggregateState = 'running' | 'completed' | 'failed' | 'canceled'

export type WeFlowLiteAggregateSnapshot = {
  analysisId: string
  state: WeFlowLiteAggregateState
  conversationsDone: number
  conversationsTotal: number
  conversationsFailed: number
  /** Completed private/group scope only. */
  report?: WeFlowLiteAggregateReport
  /** Completed annual scope only. */
  annualReport?: WeFlowLiteAnnualReportV2
  /** Completed dual scope only. */
  dualReport?: WeFlowLiteDualReport
  /** Completed mentions scope only. */
  mentionReport?: WeFlowLiteMentionReport
  /** Completed footprint scope only. */
  footprintReport?: WeFlowLiteFootprintReport
  /** Present only when state is 'failed'. */
  errorCode?: string
}

/** The kept result of an earlier completed run: its scope's report, and when that run finished. */
export type WeFlowLiteSavedAggregate = Pick<WeFlowLiteAggregateSnapshot, 'report' | 'annualReport' | 'dualReport' | 'mentionReport' | 'footprintReport'> & {
  analyzedAtUnixMs: number
}

/** One group with messages that @ the account (contract message-aggregate-v1 §10). */
export type WeFlowLiteMentionGroup = {
  conversationId: string
  displayName: string
  /** Messages of others naming the account. */
  mentions: number
  /** Messages of others listing @所有人 and not naming the account. */
  mentionsAll: number
  latestUnixMs: number
}

/** One counted message: ids and time only, never its text. */
export type WeFlowLiteMentionItem = {
  conversationId: string
  /** The chat page message id. */
  messageId: string
  sentAtUnixMs: number
  senderId: string
  isAll: boolean
}

/** 我的足迹 群聊 @我 (alpha-mentions-v1). */
export type WeFlowLiteMentionReport = {
  readFailureReasons?: readonly AggregateReadFailure[]
  algorithmVersion: 'alpha-mentions-v1'
  utcOffsetMinutes: number
  fromUnixMs: number | null
  toUnixMs: number | null
  /** Group chats read. */
  conversationsAnalyzed: number
  conversationsWithMentions: number
  conversationsFailed: number
  /** Some groups failed: the totals are a lower bound. */
  truncated: boolean
  mentionTotal: number
  mentionAllTotal: number
  /** Groups with any mention: by mentions, then @所有人, then latest, descending. */
  groups: WeFlowLiteMentionGroup[]
  /** The latest 200 counted messages of all groups, newest first. */
  items: WeFlowLiteMentionItem[]
  /** More messages were counted than `items` lists. */
  itemsTruncated: boolean
}

/** Reply delays inside 我的足迹 sessions, in ms. */
export type WeFlowLiteFootprintDelay = { count: number; averageMs: number; fastestMs: number; slowestMs: number }

/** One friend with messages in the range. */
export type WeFlowLiteFootprintPerson = {
  conversationId: string
  displayName: string
  sent: number
  received: number
  unknown: number
  firstUnixMs: number
  lastUnixMs: number
  activeDays: number
  /** Sessions: runs of messages at most 5 minutes apart. */
  sessions: number
  /** Sessions where both sides wrote. */
  repliedSessions: number
  openedMine: number
  openedPeer: number
  /** First message I sent after their first one, per session. */
  myReply: WeFlowLiteFootprintDelay | null
  /** Their first message in sessions I opened. */
  peerReply: WeFlowLiteFootprintDelay | null
}

export type WeFlowLiteFootprintSession = {
  conversationId: string
  startUnixMs: number
  endUnixMs: number
  received: number
  sent: number
  unknown: number
  firstReceivedUnixMs: number | null
  firstReplyUnixMs: number | null
  opener: 'mine' | 'peer' | 'unknown'
  /** The chat page message id (local_id) of the session's anchor row. */
  anchorMessageId: string
  /** Its WeChat server_id, which locates the exact message; null when it has none. */
  anchorServerId: string | null
}

export type WeFlowLiteFootprintMentionItem = WeFlowLiteMentionItem & { serverId: string | null }

/** 我的足迹 v2 (alpha-footprint-v1, contract message-aggregate-v1 §11). Counts, times and ids only. */
export type WeFlowLiteFootprintReport = {
  readFailureReasons?: readonly AggregateReadFailure[]
  algorithmVersion: 'alpha-footprint-v1'
  utcOffsetMinutes: number
  fromUnixMs: number | null
  toUnixMs: number | null
  /** Some chat could not be read: counts are lower bounds. */
  truncated: boolean
  private: {
    conversationsAnalyzed: number
    conversationsFailed: number
    conversationsExcluded: number
    inboundPeople: number
    repliedPeople: number
    outboundPeople: number
    sentMessages: number
    receivedMessages: number
    unknownMessages: number
    sessions: number
    repliedSessions: number
    openedMine: number
    openedPeer: number
    openedUnknown: number
    myReply: WeFlowLiteFootprintDelay | null
    peerReply: WeFlowLiteFootprintDelay | null
    /** Latest message first. */
    people: WeFlowLiteFootprintPerson[]
    /** 24 entries, hour 0 first. */
    hourly: Array<{ hour: number } & AggregateDirectionCounts>
    /** Days with messages, ascending. */
    daily: Array<{ date: string } & AggregateDirectionCounts>
  }
  /** The latest 2000 sessions across friends, newest first. */
  sessions: WeFlowLiteFootprintSession[]
  sessionsTruncated: boolean
  mentions: {
    conversationsAnalyzed: number
    conversationsWithMentions: number
    conversationsFailed: number
    mentionTotal: number
    mentionAllTotal: number
    groups: WeFlowLiteMentionGroup[]
    /** The latest 1000, newest first. */
    items: WeFlowLiteFootprintMentionItem[]
    itemsTruncated: boolean
  }
}

export const AGGREGATE_CATEGORY_IDS = [
  'text', 'image', 'voice', 'video', 'emoji', 'link', 'file', 'mini_program',
  'location', 'call', 'transfer', 'red_packet', 'card', 'pat', 'other'
] as const

export type AggregateCategoryId = typeof AGGREGATE_CATEGORY_IDS[number]

export type AggregateDirectionCounts = { sent: number; received: number; unknown: number }

export type WeFlowLiteAggregateReport = {
  readFailureReasons?: readonly AggregateReadFailure[]
  algorithmVersion: string
  scope: AggregateScope
  utcOffsetMinutes: number
  fromUnixMs: number | null
  toUnixMs: number | null
  conversationsAnalyzed: number
  conversationsWithMessages: number
  conversationsFailed: number
  conversationsExcluded: number
  /** True when some conversations failed; totals are then lower bounds. */
  truncated: boolean
  /** sent + received + unknown; system notices are counted separately. */
  totalMessages: number
  sentMessages: number
  receivedMessages: number
  unknownDirectionMessages: number
  systemMessages: number
  firstMessageUnixMs: number | null
  lastMessageUnixMs: number | null
  activeDays: number
  longestStreakDays: number
  /** Local dates 'YYYY-MM-DD'. */
  longestStreakStart: string | null
  longestStreakEnd: string | null
  busiestDay: { date: string; messages: number } | null
  /** Every category in AGGREGATE_CATEGORY_IDS order, zeros included. */
  categories: Array<{ category: AggregateCategoryId; messages: number; sent: number; received: number }>
  /** Always 24 entries, hour 0 first. */
  hourly: Array<{ hour: number } & AggregateDirectionCounts>
  /** 7 × 24 totals, index 0 = Monday. */
  weekdayHourCounts: number[][]
  /** Every month between the first and last message ('YYYY-MM'), zeros filled. */
  monthly: Array<{ month: string } & AggregateDirectionCounts>
  /** Non-zero local days ('YYYY-MM-DD'), ascending. */
  daily: Array<{ date: string } & AggregateDirectionCounts>
  /** Descending by messages; private scope lists every chat with messages within the shared report bounds, group scope the one group. */
  topConversations: Array<{
    conversationId: string
    displayName: string
    messages: number
    sent: number
    received: number
    activeDays: number
    firstMessageUnixMs: number | null
    lastMessageUnixMs: number | null
  }>
  /** Group scope only, descending by messages (at most 200). */
  topSenders: Array<{ senderId: string; messages: number; isSelf: boolean }>
  distinctSenders: number
}

/** App-owned, per-account analytics preferences (never secrets). */
export type AnalyticsPreferences = {
  accountId: string
  /** Optimistic-concurrency revision; writes must quote the revision they read. */
  revision: number
  /** Private chats left out of 私聊分析. */
  excludedConversationIds: string[]
}

export const MAX_ANALYTICS_EXCLUDED_CONVERSATIONS = 5000

/** A friend the report names; displayName may be empty (resolve it from contacts). */
export type ReportFriend = { conversationId: string; displayName: string }

export type ReportHeatmap = {
  /** 7 × 24, index 0 = Monday. */
  weekdayHourCounts: number[][]
  /** Busiest cell; null when every cell is zero. */
  peak: { weekday: number; hour: number; messages: number } | null
}

export type ReplyStats = { count: number; averageMs: number; fastestMs: number }

/** 年度报告 (contract §7, alpha-annual-v2): every eligible private chat in one year or 全部时间. */
export type WeFlowLiteAnnualReportV2 = {
  readFailureReasons?: readonly AggregateReadFailure[]
  algorithmVersion: string
  utcOffsetMinutes: number
  fromUnixMs: number | null
  toUnixMs: number | null
  /** The local calendar year the range covers exactly; null for 全部时间 or a custom range. */
  year: number | null
  allTime: boolean
  conversationsAnalyzed: number
  conversationsWithMessages: number
  conversationsFailed: number
  conversationsExcluded: number
  truncated: boolean
  overview: {
    totalMessages: number
    sentMessages: number
    receivedMessages: number
    unknownDirectionMessages: number
    /** Private chats with at least one message in range. */
    friends: number
    activeDays: number
    firstMessageUnixMs: number | null
    lastMessageUnixMs: number | null
    categories: Array<{ category: AggregateCategoryId; messages: number }>
  }
  /** At most 10, messages descending. */
  topFriends: Array<ReportFriend & { messages: number; sent: number; received: number }>
  /** Year: 12 months 'YYYY-MM'; 全部时间: one per year 'YYYY'. Friend fields are null for empty periods. */
  monthlyCompanions: Array<{ period: string; periodMessages: number; conversationId: string | null; displayName: string | null; messages: number | null }>
  heatmap: ReportHeatmap
  /** 00:00–05:59 local, both directions. */
  nightCompanion: (ReportFriend & { nightMessages: number; totalNightMessages: number; share: number }) | null
  nightShareOfAll: number | null
  initiative: {
    startsMine: number
    startsPeer: number
    /** startsMine / (startsMine + startsPeer); null without samples. */
    rateMine: number | null
    topInitiated: (ReportFriend & { startsMine: number; startsPeer: number }) | null
  }
  response: {
    /** My replies to friends (0 < gap ≤ 24 h). */
    mine: ReplyStats | null
    /** Friends' replies to me. */
    peer: ReplyStats | null
    /** Among chats where I replied at least 10 times, my fastest average. */
    fastestFriend: (ReportFriend & { averageMs: number; replies: number }) | null
  }
  /** Both sides ≥ 50 messages; balance = min / max (0..1). */
  balancedFriend: (ReportFriend & { sent: number; received: number; balance: number }) | null
  streak: (ReportFriend & { days: number; startDate: string; endDate: string }) | null
  /** Consecutive days on which I talked with at least one friend. */
  accountStreak: { days: number; startDate: string; endDate: string } | null
  busiestDay: { date: string; messages: number; topFriend: (ReportFriend & { messages: number }) | null } | null
  fadingFriend: (ReportFriend & { earlyMessages: number; lateMessages: number; earlyStart: string; earlyEnd: string; lateStart: string; lateEnd: string }) | null
  /** My whole-message phrases (count ≥ 2), at most 32. */
  phrases: Array<{ text: string; count: number }>
  /** Null when the 朋友圈 statistics could not be read. */
  moments: {
    status: 'ok' | 'unavailable'
    posts: number
    postTypes: Array<{ contentType: number; count: number }>
    likesReceived: number
    topLikers: Array<{ username: string; count: number }>
    likesGiven: number
    topLikedAuthors: Array<{ username: string; count: number }>
  } | null
}

export type ReportFirstChat = {
  /** Local 'YYYY-MM-DD'. */
  date: string
  sentAtUnixMs: number
  /** At most 3, oldest first; direction 2 = me, 1 = friend, 0 = unknown. */
  messages: Array<{ direction: number; sentAtUnixMs: number; text: string }>
}

export type DualPhrase = { text: string; mine: number; peer: number }

/** 双人报告 (contract §8, alpha-dual-v1): one private chat in one year or 全部时间. */
export type WeFlowLiteDualReport = {
  readFailureReasons?: readonly AggregateReadFailure[]
  algorithmVersion: string
  utcOffsetMinutes: number
  fromUnixMs: number | null
  toUnixMs: number | null
  conversationId: string
  displayName: string
  year: number | null
  allTime: boolean
  /** The chat's very first messages (all time). */
  firstChat: ReportFirstChat | null
  /** Year mode only: the year's first messages when they differ from firstChat. */
  rangeFirstChat: ReportFirstChat | null
  totals: {
    messages: number
    sent: number
    received: number
    unknown: number
    wordsMine: number
    wordsPeer: number
    textMessagesMine: number
    textMessagesPeer: number
    images: number
    voices: number
    videos: number
    emojis: number
    activeDays: number
    firstMessageUnixMs: number | null
    lastMessageUnixMs: number | null
    nightMessages: number
  }
  categories: Array<{ category: AggregateCategoryId; messages: number; sent: number; received: number }>
  heatmap: ReportHeatmap
  monthly: Array<{ month: string } & AggregateDirectionCounts>
  initiative: { startsMine: number; startsPeer: number; rateMine: number | null }
  response: {
    /** My replies to the friend. */
    mine: (ReplyStats & { slowestMs: number }) | null
    /** The friend's replies to me. */
    peer: (ReplyStats & { slowestMs: number }) | null
  }
  streak: { days: number; startDate: string; endDate: string } | null
  busiestDay: { date: string; messages: number } | null
  phrases: { shared: DualPhrase[]; mineExclusive: DualPhrase[]; peerExclusive: DualPhrase[] }
}

/** A region of the calling window in CSS pixels, for report image export. */
export type ReportCaptureRect = { x: number; y: number; width: number; height: number }

export type ReportImageFile = { name: string; data: Uint8Array }
