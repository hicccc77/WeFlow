import type { ListChatExportSchedulesRequest, GetChatExportScheduleRequest, DeleteChatExportScheduleRequest, SaveChatExportScheduleRequest } from '../../../../generated/ts/alpha/engine/v1/engine'
import { CHAT_SCHEDULE_PLAN_KEYS, chatScheduleObject, chatScheduleUuid, chatScheduleTimestamp, chatScheduleNumber, chatScheduleBoolean, validateChatExportSchedulePlan,
  type ChatExportSchedulePlan, type ChatScheduleListResult, type ChatScheduleRunResult, type ChatScheduleDeleteResult } from '../shared/chat-export-schedule.ts'

const INVALID = 'CHAT_EXPORT_SCHEDULE_INVALID'
const RESPONSE = 'CHAT_EXPORT_SCHEDULE_RESPONSE_INVALID'
export function parseChatScheduleList(raw: unknown): ListChatExportSchedulesRequest {
  const value = chatScheduleObject(raw, ['accountId', 'includeDisabled', 'limit'])
  return { accountId: chatScheduleUuid(value.accountId), includeDisabled: chatScheduleBoolean(value.includeDisabled), limit: chatScheduleNumber(value.limit, 1, 100) }
}
export function parseChatScheduleId(raw: unknown): GetChatExportScheduleRequest {
  const value = chatScheduleObject(raw, ['accountId', 'scheduleId'])
  return { accountId: chatScheduleUuid(value.accountId), scheduleId: chatScheduleUuid(value.scheduleId) }
}
export function parseChatScheduleCas(raw: unknown): DeleteChatExportScheduleRequest {
  const value = chatScheduleObject(raw, ['accountId', 'scheduleId', 'expectedUpdatedAtUnixMs'])
  return { accountId: chatScheduleUuid(value.accountId), scheduleId: chatScheduleUuid(value.scheduleId), expectedUpdatedAtUnixMs: BigInt(chatScheduleTimestamp(value.expectedUpdatedAtUnixMs, true)) }
}
export function parseChatScheduleSave(raw: unknown): SaveChatExportScheduleRequest {
  const value = chatScheduleObject(raw, ['plan', 'mode', 'expectedUpdatedAtUnixMs'])
  if (value.mode !== 'create' && value.mode !== 'replace') throw new Error(INVALID)
  const expected = chatScheduleTimestamp(value.expectedUpdatedAtUnixMs, value.mode === 'replace')
  if (value.mode === 'create' && expected !== '0') throw new Error(INVALID)
  const plan = validateChatExportSchedulePlan(value.plan)
  // Run history is the scheduler's: never sent.
  const { options, stopAtUnixMs, successCount: _count, lastSuccessUnixMs: _last, ...rest } = plan
  return { mode: value.mode === 'create' ? 1 : 2, expectedUpdatedAtUnixMs: BigInt(expected), plan: {
    ...rest, intervalSeconds: BigInt(plan.intervalSeconds), lookbackSeconds: BigInt(plan.lookbackSeconds), nextRunUnixMs: BigInt(plan.nextRunUnixMs), createdAtUnixMs: BigInt(plan.createdAtUnixMs), updatedAtUnixMs: BigInt(plan.updatedAtUnixMs),
    successCount: 0, lastSuccessUnixMs: undefined,
    ...(options ? { options: { ...options } } : {}),
    ...(stopAtUnixMs === null ? {} : { stopAtUnixMs: BigInt(stopAtUnixMs) })
  } }
}

const OPTIONAL_TIME_KEYS = ['stopAtUnixMs', 'lastSuccessUnixMs'] as const
function optionalWireTime(value: unknown): string | null {
  if (value === undefined || value === null) return null
  if (typeof value !== 'bigint' || value < 0n || value > 9223372036854775807n) throw new Error(RESPONSE)
  return value.toString()
}
export function mapChatSchedulePlan(raw: unknown, accountId: string, scheduleId?: string): ChatExportSchedulePlan {
  try {
    chatScheduleUuid(accountId); if (scheduleId !== undefined) chatScheduleUuid(scheduleId)
    const value = chatScheduleObject(raw, CHAT_SCHEDULE_PLAN_KEYS)
    if (value.accountId !== accountId || (scheduleId !== undefined && value.scheduleId !== scheduleId)) throw new Error(RESPONSE)
    for (const name of ['intervalSeconds', 'lookbackSeconds', 'nextRunUnixMs', 'createdAtUnixMs', 'updatedAtUnixMs']) if (typeof value[name] !== 'bigint' || (value[name] as bigint) < 0n || (value[name] as bigint) > 9223372036854775807n) throw new Error(RESPONSE)
    const times = Object.fromEntries(OPTIONAL_TIME_KEYS.map(name => [name, optionalWireTime(value[name])]))
    // An Engine from before the list sends none: the plan's one conversation.
    const conversationIds = Array.isArray(value.conversationIds) && value.conversationIds.length ? value.conversationIds : [value.conversationId]
    return validateChatExportSchedulePlan({ ...value, ...times, conversationIds, options: value.options ?? null, intervalSeconds: Number(value.intervalSeconds), lookbackSeconds: Number(value.lookbackSeconds), nextRunUnixMs: String(value.nextRunUnixMs), createdAtUnixMs: String(value.createdAtUnixMs), updatedAtUnixMs: String(value.updatedAtUnixMs) })
  } catch { throw new Error(RESPONSE) }
}
export function mapChatScheduleList(raw: unknown, request: ListChatExportSchedulesRequest): ChatScheduleListResult {
  try {
    parseChatScheduleList(request)
    const value = chatScheduleObject(raw, ['plans', 'truncated'])
    if (!Array.isArray(value.plans) || value.plans.length > request.limit || typeof value.truncated !== 'boolean') throw new Error(RESPONSE)
    const seen = new Set<string>()
    const plans = value.plans.map((rawPlan) => {
      const plan = mapChatSchedulePlan(rawPlan, request.accountId)
      if (seen.has(plan.scheduleId) || (!request.includeDisabled && !plan.enabled)) throw new Error(RESPONSE)
      seen.add(plan.scheduleId); return plan
    })
    return { plans, truncated: value.truncated }
  } catch { throw new Error(RESPONSE) }
}
export function mapChatScheduleRun(raw: unknown, request: DeleteChatExportScheduleRequest): ChatScheduleRunResult {
  try {
    const value = chatScheduleObject(raw, ['plan', 'outcome'])
    if (!['requested', 'already_pending', 'already_due', 'disabled'].includes(value.outcome as string)) throw new Error(RESPONSE)
    return { plan: mapChatSchedulePlan(value.plan, request.accountId, request.scheduleId), outcome: value.outcome as ChatScheduleRunResult['outcome'] }
  } catch { throw new Error(RESPONSE) }
}
export function mapChatScheduleDelete(raw: unknown, request: DeleteChatExportScheduleRequest): ChatScheduleDeleteResult {
  try {
    chatScheduleUuid(request.accountId); chatScheduleUuid(request.scheduleId)
    const value = chatScheduleObject(raw, ['accountId', 'scheduleId', 'deleted'])
    if (value.accountId !== request.accountId || value.scheduleId !== request.scheduleId || value.deleted !== true) throw new Error(RESPONSE)
    return { accountId: request.accountId, scheduleId: request.scheduleId, deleted: true }
  } catch { throw new Error(RESPONSE) }
}
