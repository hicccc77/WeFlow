import { CHAT_EXPORT_RUN_STATES, chatScheduleObject, chatScheduleUuid, chatScheduleNumber, chatScheduleTimestamp, type ChatExportRunRecord } from '../shared/chat-export-schedule.ts'

export function chatExportHistoryList(raw: unknown) {
  const input = chatScheduleObject(raw, ['accountId', 'scheduleId', 'limit'])
  return { accountId: chatScheduleUuid(input.accountId), scheduleId: input.scheduleId === '' ? '' : chatScheduleUuid(input.scheduleId), limit: chatScheduleNumber(input.limit, 1, 100) }
}
export function chatExportHistoryId(raw: unknown) {
  const input = chatScheduleObject(raw, ['accountId', 'runId'])
  return { accountId: chatScheduleUuid(input.accountId), runId: chatScheduleUuid(input.runId) }
}
export function chatExportHistoryRecord(raw: unknown, accountId: string, runId?: string): ChatExportRunRecord {
  try {
    const value = chatScheduleObject(raw, ['accountId', 'scheduleId', 'runId', 'conversationId', 'state', 'createdAtUnixMs', 'updatedAtUnixMs', 'finishedAtUnixMs', 'artifactCount'])
    if (value.accountId !== accountId || (runId !== undefined && value.runId !== runId)) throw new Error()
    if (typeof value.conversationId !== 'string' || !value.conversationId || value.conversationId.trim() !== value.conversationId || new TextEncoder().encode(value.conversationId).length > 1024 || /[\x00-\x1f\x7f-\x9f]/.test(value.conversationId)) throw new Error()
    if (typeof value.state !== 'string' || !Object.hasOwn(CHAT_EXPORT_RUN_STATES, value.state)) throw new Error()
    const timestamp = (input: unknown) => { if (typeof input !== 'bigint') throw new Error(); return chatScheduleTimestamp(String(input)) }
    return { accountId: chatScheduleUuid(value.accountId), scheduleId: chatScheduleUuid(value.scheduleId), runId: chatScheduleUuid(value.runId), conversationId: value.conversationId,
      state: value.state as ChatExportRunRecord['state'], createdAtUnixMs: timestamp(value.createdAtUnixMs), updatedAtUnixMs: timestamp(value.updatedAtUnixMs),
      ...(value.finishedAtUnixMs === undefined ? {} : { finishedAtUnixMs: timestamp(value.finishedAtUnixMs) }), artifactCount: chatScheduleNumber(value.artifactCount, 0, 4294967295) }
  } catch { throw new Error('CHAT_EXPORT_HISTORY_RESPONSE_INVALID') }
}
export function chatExportHistoryRecords(raw: unknown, request: ReturnType<typeof chatExportHistoryList>) {
  try {
    const value = chatScheduleObject(raw, ['records', 'truncated'])
    if (!Array.isArray(value.records) || value.records.length > request.limit || typeof value.truncated !== 'boolean') throw new Error()
    const records = value.records.map(row => chatExportHistoryRecord(row, request.accountId))
    if (new Set(records.map(row => row.runId)).size !== records.length || records.some(row => request.scheduleId && row.scheduleId !== request.scheduleId)) throw new Error()
    return { records, truncated: value.truncated }
  } catch { throw new Error('CHAT_EXPORT_HISTORY_RESPONSE_INVALID') }
}
