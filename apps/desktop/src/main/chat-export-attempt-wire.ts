import { CHAT_EXPORT_ATTEMPT_STATES, CHAT_EXPORT_ATTEMPT_REASONS, type ChatExportAttemptRecord } from '../shared/chat-export-attempt.ts'
import { chatScheduleObject, chatScheduleUuid, chatScheduleNumber, chatScheduleTimestamp } from '../shared/chat-export-schedule.ts'
import { chatExportHistoryList } from './chat-export-history-wire.ts'

export function chatExportAttemptId(raw: unknown) {
  const value = chatScheduleObject(raw, ['accountId', 'attemptId'])
  return { accountId: chatScheduleUuid(value.accountId), attemptId: chatScheduleUuid(value.attemptId) }
}
export function chatExportAttemptRetry(raw: unknown) {
  const value = chatScheduleObject(raw, ['accountId', 'attemptId', 'expectedRevision'])
  return { accountId: chatScheduleUuid(value.accountId), attemptId: chatScheduleUuid(value.attemptId), expectedRevision: BigInt(chatScheduleTimestamp(value.expectedRevision, true)) }
}
export function chatExportAttemptRecord(raw: unknown, account: string, attempt?: string): ChatExportAttemptRecord {
  try {
    const value = chatScheduleObject(raw, ['accountId', 'scheduleId', 'attemptId', 'conversationId', 'occurrenceUnixMs', 'state', 'reasonCode', 'runId', 'preparationCount', 'revision', 'createdAtUnixMs', 'updatedAtUnixMs', 'exportCenter'])
    if (value.exportCenter !== undefined && typeof value.exportCenter !== 'boolean') throw new Error()
    if (value.accountId !== account || (attempt !== undefined && value.attemptId !== attempt)) throw new Error()
    if (typeof value.conversationId !== 'string' || !value.conversationId || value.conversationId.trim() !== value.conversationId || new TextEncoder().encode(value.conversationId).length > 1024 || /[\x00-\x1f\x7f-\x9f]/.test(value.conversationId)) throw new Error()
    if (typeof value.state !== 'string' || !Object.hasOwn(CHAT_EXPORT_ATTEMPT_STATES, value.state)) throw new Error()
    if (typeof value.reasonCode !== 'string' || (value.reasonCode !== '' && !Object.hasOwn(CHAT_EXPORT_ATTEMPT_REASONS, value.reasonCode))) throw new Error()
    if ((value.state === 'failed' || value.state === 'skipped') !== (value.reasonCode !== '')) throw new Error()
    if (typeof value.runId !== 'string' || (value.state === 'submitted') !== (value.runId !== '')) throw new Error()
    const integer = (v: unknown, positive = false) => { if (typeof v !== 'bigint') throw new Error(); return chatScheduleTimestamp(String(v), positive) }
    const createdAtUnixMs = integer(value.createdAtUnixMs), updatedAtUnixMs = integer(value.updatedAtUnixMs)
    if (BigInt(updatedAtUnixMs) < BigInt(createdAtUnixMs)) throw new Error()
    return {
      accountId: chatScheduleUuid(value.accountId), scheduleId: chatScheduleUuid(value.scheduleId), attemptId: chatScheduleUuid(value.attemptId), conversationId: value.conversationId,
      occurrenceUnixMs: integer(value.occurrenceUnixMs), state: value.state as ChatExportAttemptRecord['state'], reasonCode: value.reasonCode as ChatExportAttemptRecord['reasonCode'],
      runId: value.runId === '' ? '' : chatScheduleUuid(value.runId), preparationCount: chatScheduleNumber(value.preparationCount, 0, 4294967295), revision: integer(value.revision, true),
      createdAtUnixMs, updatedAtUnixMs, exportCenter: value.exportCenter === true
    }
  } catch { throw new Error('CHAT_EXPORT_ATTEMPT_RESPONSE_INVALID') }
}
export function chatExportAttemptRecords(raw: unknown, request: ReturnType<typeof chatExportHistoryList>) {
  try {
    const value = chatScheduleObject(raw, ['records', 'truncated'])
    if (!Array.isArray(value.records) || value.records.length > request.limit || typeof value.truncated !== 'boolean') throw new Error()
    const records = value.records.map(row => chatExportAttemptRecord(row, request.accountId))
    if (new Set(records.map(row => row.attemptId)).size !== records.length || records.some(row => request.scheduleId && row.scheduleId !== request.scheduleId)) throw new Error()
    return { records, truncated: value.truncated }
  } catch { throw new Error('CHAT_EXPORT_ATTEMPT_RESPONSE_INVALID') }
}
