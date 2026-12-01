import { CHAT_EXPORT_FORMATS } from './chat-export-formats.ts'
import {
  CHAT_EXPORT_CONFLICT_POLICIES, CHAT_EXPORT_MEDIA_KINDS, CHAT_EXPORT_MESSAGE_TYPES, CHAT_EXPORT_NAME_PREFERENCES, CHAT_EXPORT_OUTPUT_LAYOUTS,
  CHAT_EXPORT_XLSX_COLUMNS, type ChatExportConflictPolicy, type ChatExportMediaKind, type ChatExportMessageType,
  type ChatExportNamePreference, type ChatExportOutputLayout, type ChatExportXlsxColumn
} from './chat-export-v2.ts'
export const CHAT_EXPORT_RUN_STATES = {
  queued: '排队中', leasing: '领取中', starting: '准备中', running: '执行中', waiting_tool: '等待工具',
  waiting_approval: '等待批准', waiting_input: '等待输入', checkpointing: '保存进度', retry_wait: '等待重试',
  cancel_requested: '已请求取消', canceled: '已取消', completed: '已完成', completed_with_errors: '完成但有错误', failed: '失败'
} as const
export type ChatExportRunRecord = {
  accountId: string; scheduleId: string; runId: string; conversationId: string; state: keyof typeof CHAT_EXPORT_RUN_STATES
  createdAtUnixMs: string; updatedAtUnixMs: string; finishedAtUnixMs?: string; artifactCount: number
}

/** lookback: the plan's recent window (0 = all history); since-last-success: from the end of the last successful run. */
export const CHAT_SCHEDULE_RANGE_MODES = ['lookback', 'since-last-success'] as const
export type ChatScheduleRangeMode = typeof CHAT_SCHEDULE_RANGE_MODES[number]
/** The export-center options an occurrence starts its job with. */
export type ChatExportScheduleOptions = {
  outputDirectory: string; outputLayout: ChatExportOutputLayout; conflictPolicy: ChatExportConflictPolicy | ''
  displayNamePreference: ChatExportNamePreference; xlsxColumns: ChatExportXlsxColumn[]; avatars: boolean
  /** [] exports every category. */
  messageTypes: ChatExportMessageType[]; mediaKinds: ChatExportMediaKind[]; voiceTranscripts: boolean; rangeMode: ChatScheduleRangeMode
}
export type ChatExportSchedulePlan = {
  accountId: string; scheduleId: string; conversationId: string; formats: string[]; includeMedia: boolean
  intervalSeconds: number; lookbackSeconds: number; nextRunUnixMs: string; enabled: boolean
  createdAtUnixMs: string; updatedAtUnixMs: string
  /** Every conversation, the first repeating `conversationId`; a classic plan has one. */
  conversationIds: string[]
  /** null: the classic snapshot into WeFlow-Lite's task folder. */
  options: ChatExportScheduleOptions | null
  /** Stop once this time has passed / after this many successful runs (0 = never). */
  stopAtUnixMs: string | null; maxRuns: number
  /** Read-only run history kept by the scheduler. */
  successCount: number; lastSuccessUnixMs: string | null
}
export const CHAT_SCHEDULE_MAX_CONVERSATIONS = 500
export const CHAT_SCHEDULE_MAX_RUNS = 100000
export type ChatScheduleList = { accountId: string; includeDisabled: boolean; limit: number }
export type ChatScheduleId = { accountId: string; scheduleId: string }
export type ChatScheduleCas = ChatScheduleId & { expectedUpdatedAtUnixMs: string }
export type ChatScheduleSave = { plan: ChatExportSchedulePlan; mode: 'create' | 'replace'; expectedUpdatedAtUnixMs: string }
export type ChatScheduleListResult = { plans: ChatExportSchedulePlan[]; truncated: boolean }
export type ChatScheduleRunResult = { plan: ChatExportSchedulePlan; outcome: 'requested' | 'already_pending' | 'already_due' | 'disabled' }
export type ChatScheduleDeleteResult = ChatScheduleId & { deleted: true }

const INVALID = 'CHAT_EXPORT_SCHEDULE_INVALID'
export const CHAT_SCHEDULE_PLAN_KEYS = ['accountId', 'scheduleId', 'conversationId', 'formats', 'includeMedia', 'intervalSeconds', 'lookbackSeconds', 'nextRunUnixMs', 'enabled', 'createdAtUnixMs', 'updatedAtUnixMs',
  'conversationIds', 'options', 'stopAtUnixMs', 'maxRuns', 'successCount', 'lastSuccessUnixMs'] as const
export const CHAT_SCHEDULE_OPTION_KEYS = ['outputDirectory', 'outputLayout', 'conflictPolicy', 'displayNamePreference', 'xlsxColumns', 'avatars', 'messageTypes', 'mediaKinds', 'voiceTranscripts', 'rangeMode'] as const
export function chatScheduleObject(value: unknown, keys: readonly string[]): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some((key) => !keys.includes(key))) throw new Error(INVALID)
  return value as Record<string, unknown>
}
export function chatScheduleUuid(value: unknown): string {
  if (typeof value !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value) || value === '00000000-0000-0000-0000-000000000000') throw new Error(INVALID)
  return value
}
export function chatScheduleTimestamp(value: unknown, positive = false): string {
  if (typeof value !== 'string' || !/^(?:0|[1-9][0-9]{0,18})$/.test(value) || BigInt(value) > 9223372036854775807n || (positive && value === '0')) throw new Error(INVALID)
  return value
}
export function chatScheduleNumber(value: unknown, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min || value > max) throw new Error(INVALID)
  return value
}
export function chatScheduleBoolean(value: unknown): boolean {
  if (typeof value !== 'boolean') throw new Error(INVALID)
  return value
}
function chatScheduleConversation(value: unknown): string {
  if (typeof value !== 'string' || !value.trim() || value.trim() !== value || new TextEncoder().encode(value).length > 1024 || /[\u0000-\u001f\u007f-\u009f]/.test(value)) throw new Error(INVALID)
  return value
}
function chatScheduleList<T extends string>(value: unknown, known: readonly string[], max: number): T[] {
  if (!Array.isArray(value) || value.length > max || new Set(value).size !== value.length || value.some(item => typeof item !== 'string' || !known.includes(item))) throw new Error(INVALID)
  return [...value] as T[]
}
function chatScheduleOneOf<T extends string>(value: unknown, known: readonly string[]): T {
  if (typeof value !== 'string' || !known.includes(value)) throw new Error(INVALID)
  return value as T
}
export function validateChatExportScheduleOptions(raw: unknown): ChatExportScheduleOptions {
  const value = chatScheduleObject(raw, CHAT_SCHEDULE_OPTION_KEYS)
  if (typeof value.outputDirectory !== 'string' || !value.outputDirectory.trim() || value.outputDirectory.length > 4096 || value.outputDirectory.includes('\0')) throw new Error(INVALID)
  const outputLayout = chatScheduleOneOf<ChatExportOutputLayout>(value.outputLayout || 'job-folder', CHAT_EXPORT_OUTPUT_LAYOUTS)
  const conflictPolicy = value.conflictPolicy === '' ? '' : chatScheduleOneOf<ChatExportConflictPolicy>(value.conflictPolicy, CHAT_EXPORT_CONFLICT_POLICIES)
  const rangeMode = chatScheduleOneOf<ChatScheduleRangeMode>(value.rangeMode, CHAT_SCHEDULE_RANGE_MODES)
  // A fixed folder takes a conflict policy; each since-last-success run writes its own folder.
  if ((outputLayout !== 'fixed' && conflictPolicy !== '') || (outputLayout === 'fixed' && rangeMode === 'since-last-success')) throw new Error(INVALID)
  return {
    outputDirectory: value.outputDirectory, outputLayout, conflictPolicy,
    displayNamePreference: chatScheduleOneOf<ChatExportNamePreference>(value.displayNamePreference, CHAT_EXPORT_NAME_PREFERENCES),
    xlsxColumns: chatScheduleList<ChatExportXlsxColumn>(value.xlsxColumns, CHAT_EXPORT_XLSX_COLUMNS, CHAT_EXPORT_XLSX_COLUMNS.length),
    avatars: chatScheduleBoolean(value.avatars),
    messageTypes: chatScheduleList<ChatExportMessageType>(value.messageTypes, CHAT_EXPORT_MESSAGE_TYPES, CHAT_EXPORT_MESSAGE_TYPES.length),
    mediaKinds: chatScheduleList<ChatExportMediaKind>(value.mediaKinds, CHAT_EXPORT_MEDIA_KINDS, CHAT_EXPORT_MEDIA_KINDS.length),
    voiceTranscripts: chatScheduleBoolean(value.voiceTranscripts), rangeMode
  }
}
export function validateChatExportSchedulePlan(raw: unknown): ChatExportSchedulePlan {
  const value = chatScheduleObject(raw, CHAT_SCHEDULE_PLAN_KEYS)
  const conversationId = chatScheduleConversation(value.conversationId)
  if (!Array.isArray(value.formats) || value.formats.length < 1 || value.formats.length > 10 || new Set(value.formats).size !== value.formats.length || value.formats.some((format) => typeof format !== 'string' || !CHAT_EXPORT_FORMATS.some((known) => known.id === format))) throw new Error(INVALID)
  // A plan from before the list reads as its one conversation.
  const ids = value.conversationIds === undefined ? [conversationId] : value.conversationIds
  if (!Array.isArray(ids) || ids.length < 1 || ids.length > CHAT_SCHEDULE_MAX_CONVERSATIONS || new Set(ids).size !== ids.length || ids[0] !== conversationId) throw new Error(INVALID)
  const conversationIds = ids.map(chatScheduleConversation)
  const options = value.options === undefined || value.options === null ? null : validateChatExportScheduleOptions(value.options)
  if ((options && value.formats.length !== 1) || (!options && conversationIds.length > 1)) throw new Error(INVALID)
  const optionalTime = (time: unknown, positive: boolean) => time === undefined || time === null ? null : chatScheduleTimestamp(time, positive)
  return {
    accountId: chatScheduleUuid(value.accountId), scheduleId: chatScheduleUuid(value.scheduleId), conversationId,
    formats: [...value.formats] as string[], includeMedia: chatScheduleBoolean(value.includeMedia),
    intervalSeconds: chatScheduleNumber(value.intervalSeconds, 60, 2678400), lookbackSeconds: chatScheduleNumber(value.lookbackSeconds, 0, 31622400),
    nextRunUnixMs: chatScheduleTimestamp(value.nextRunUnixMs), enabled: chatScheduleBoolean(value.enabled),
    createdAtUnixMs: chatScheduleTimestamp(value.createdAtUnixMs), updatedAtUnixMs: chatScheduleTimestamp(value.updatedAtUnixMs),
    conversationIds, options, stopAtUnixMs: optionalTime(value.stopAtUnixMs, true),
    maxRuns: value.maxRuns === undefined ? 0 : chatScheduleNumber(value.maxRuns, 0, CHAT_SCHEDULE_MAX_RUNS),
    successCount: value.successCount === undefined ? 0 : chatScheduleNumber(value.successCount, 0, 4294967295),
    lastSuccessUnixMs: optionalTime(value.lastSuccessUnixMs, false)
  }
}
