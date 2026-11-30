/**
 * The export center's v2 contract: per-conversation statistics and multi-conversation
 * export jobs run by the WeFlow-Lite welive export engine (alpha-wcdb's data runtime).
 * Main validates against the id lists; the sandboxed preload never imports this module.
 */
import type { MomentExportRequest, RecordExportRequest } from './dataset-export.ts'

/** Every message falls into exactly one category; the counts of a conversation sum to its total. */
export const CHAT_EXPORT_MESSAGE_TYPES = [
  'text', 'image', 'voice', 'video', 'emoji', 'file', 'link', 'chat-record',
  'quote', 'transfer', 'red-packet', 'call', 'location', 'card', 'system', 'other'
] as const
export type ChatExportMessageType = typeof CHAT_EXPORT_MESSAGE_TYPES[number]

/** Attachment files an export can save next to its document. */
export const CHAT_EXPORT_MEDIA_KINDS = ['image', 'voice', 'video', 'emoji', 'file'] as const
export type ChatExportMediaKind = typeof CHAT_EXPORT_MEDIA_KINDS[number]

/** Ids per `exportStats` call. */
export const CHAT_EXPORT_STATS_BATCH_LIMIT = 100

/** Optional job fields an Engine may honour; a desktop only offers the ones its Engine lists. */
export const CHAT_EXPORT_OPTIONS = ['output-layout', 'conflict-policy', 'display-name', 'xlsx-columns', 'avatars'] as const
export type ChatExportOption = typeof CHAT_EXPORT_OPTIONS[number]

/** job-folder: a new 「Alpha导出-时间」 folder per export; fixed: straight into the chosen folder, one stable folder per conversation. */
export const CHAT_EXPORT_OUTPUT_LAYOUTS = ['job-folder', 'fixed'] as const
export type ChatExportOutputLayout = typeof CHAT_EXPORT_OUTPUT_LAYOUTS[number]
/** What a fixed folder does with an earlier export of the same conversation (WeFlow's 同名文件处理). */
export const CHAT_EXPORT_CONFLICT_POLICIES = ['keep-copies', 'overwrite', 'incremental'] as const
export type ChatExportConflictPolicy = typeof CHAT_EXPORT_CONFLICT_POLICIES[number]
/** '' keeps the classic names. */
export const CHAT_EXPORT_NAME_PREFERENCES = ['', 'remark', 'group-nickname', 'nickname'] as const
export type ChatExportNamePreference = typeof CHAT_EXPORT_NAME_PREFERENCES[number]
/** XLSX columns in their default order. */
export const CHAT_EXPORT_XLSX_COLUMNS = ['index', 'time', 'sender', 'sender_id', 'sender_nickname', 'sender_remark', 'group_nickname', 'type', 'content', 'attachment'] as const
export type ChatExportXlsxColumn = typeof CHAT_EXPORT_XLSX_COLUMNS[number]
/** The sheet without a column choice. */
export const CHAT_EXPORT_XLSX_DEFAULT_COLUMNS: readonly ChatExportXlsxColumn[] = ['index', 'time', 'sender', 'sender_id', 'type', 'content', 'attachment']
/** WeFlow's 精简列. */
export const CHAT_EXPORT_XLSX_COMPACT_COLUMNS: readonly ChatExportXlsxColumn[] = ['index', 'time', 'sender', 'type', 'content']

export type ChatExportStats = {
  conversationId: string
  /** Every message, system messages included. */
  total: number
  counts: Partial<Record<ChatExportMessageType, number>>
  /** Unix ms; '0' when the conversation has no messages. */
  firstMessageUnixMs: string
  lastMessageUnixMs: string
}
/** Ids that are not in the account, or could not be counted, are listed in `failed`. */
export type ChatExportStatsResult = { items: ChatExportStats[]; failed: string[] }

export type ChatExportCapabilities = {
  messageTypes: ChatExportMessageType[]
  mediaKinds: ChatExportMediaKind[]
  /** Voice messages can carry their existing transcripts (never a new WeChat ASR call). */
  voiceTranscripts: boolean
  maxConversations: number
  /** Optional fields this Engine honours; empty for an Engine from before them. */
  options: ChatExportOption[]
  xlsxColumns: ChatExportXlsxColumn[]
}

export type ChatExportJobRequest = {
  accountId: string
  /** In order, unique, 1..maxConversations. */
  conversationIds: string[]
  format: string
  /** An existing absolute directory; the job creates its own new folder inside. */
  outputDirectory: string
  /** Inclusive Unix-ms bounds; omitted means unbounded. */
  range?: { startTimeUnixMs?: string; endTimeUnixMs?: string }
  /** Omitted means every category; an empty list is rejected. */
  messageTypes?: ChatExportMessageType[]
  /** [] saves no attachment files. */
  media: ChatExportMediaKind[]
  voiceTranscripts: boolean
  /** Omitted: a new job folder. */
  outputLayout?: ChatExportOutputLayout
  /** Fixed layout only; omitted keeps copies. */
  conflictPolicy?: ChatExportConflictPolicy
  /** Omitted or '': the classic names. */
  displayNamePreference?: ChatExportNamePreference
  /** XLSX columns in order; omitted is the default sheet. */
  xlsxColumns?: ChatExportXlsxColumn[]
  /** Save the local avatars of the conversation and its senders. */
  avatars?: boolean
}

export type ChatExportJobState = 'queued' | 'running' | 'canceling' | 'canceled' | 'completed' | 'completed_with_errors' | 'failed'
export type ChatExportJobItemState = 'pending' | 'running' | 'completed' | 'failed' | 'canceled'

export type ChatExportMediaKindProgress = {
  kind: ChatExportMediaKind
  expected?: number
  found: number
  saved: number
  failed: number
}

export type ChatExportJobItem = {
  conversationId: string
  name: string
  state: ChatExportJobItemState
  phase?: 'reading' | 'media' | 'writing'
  messagesDone: number
  messagesTotal?: number
  mediaSaved: number
  mediaFailed: number
  /** Live, while running: attachments found in what was read so far and those already saved or
   *  failed, the batch in progress included. Absent from an older data component. */
  mediaFound?: number
  mediaSettled?: number
  /** Attachments wait for the one-time scan of the account's local files. */
  mediaIndexing?: boolean
  /** Per-resource-type progress (`image`, `voice`, `video`, `emoji`, `file`). */
  mediaKinds?: ChatExportMediaKindProgress[]
  /** The written document. */
  path?: string
  /** Readable through `conversations.readExportManifest`. */
  mediaManifestPath?: string
  errorCode?: string
  /** Incremental export: nothing changed since the last one; the existing document was kept. */
  unchanged?: boolean
}

export type ChatExportJobSnapshot = {
  jobId: string
  accountId: string
  /** chat (absent from an older Engine), moments or records (shared/dataset-export.ts). */
  kind?: 'chat' | 'moments' | 'records'
  state: ChatExportJobState
  format: string
  /** Selection verified by the data owner. Older owners leave it absent. */
  allMediaHtmlSelected?: boolean
  /** The folder this job created. */
  directory: string
  createdAtUnixMs: string
  updatedAtUnixMs: string
  finishedAtUnixMs?: string
  items: ChatExportJobItem[]
  errorCode?: string
}

export type ChatExportBridge = {
  /** null while the Engine has no v2 export engine. */
  capabilities(): Promise<ChatExportCapabilities | null>
  start(request: ChatExportJobRequest): Promise<{ jobId: string }>
  /** Running jobs and the latest finished ones of this account. */
  list(accountId: string): Promise<ChatExportJobSnapshot[]>
  /** Snapshots at most a few times a second; returns an unsubscribe. */
  watch(jobId: string, listener: (snapshot: ChatExportJobSnapshot) => void): () => void
  cancel(jobId: string): Promise<void>
  /** 朋友圈 and 其他资料 jobs; CHAT_EXPORT_UNSUPPORTED while the Engine lacks frames 135/136. */
}
