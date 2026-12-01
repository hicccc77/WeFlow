import type {
  AggregateAnalysisScope as WireScope,
  AggregateAnalysisState as WireState,
  StartAggregateAnalysisRequest,
  StartAggregateAnalysisResponse,
  WatchAggregateAnalysisResponse
} from '@weflow-lite/protocol/alpha/engine/v1/engine'
import {
  MAX_ANALYTICS_EXCLUDED_CONVERSATIONS,
  MAX_ANALYTICS_CONVERSATIONS,
  type AggregateScope,
  type WeFlowLiteAggregateReport,
  type WeFlowLiteAggregateSnapshot,
  type WeFlowLiteAggregateStarted,
  type WeFlowLiteAggregateState
} from '../shared/aggregate-analysis.ts'
import { MAX_UTC_OFFSET_MINUTES, MIN_UTC_OFFSET_MINUTES } from './analysis-wire.ts'
import { AGGREGATE_READ_FAILURE_LABELS, type AggregateReadFailure } from '../shared/aggregate-read-failures.ts'
import { ANNUAL_ALGORITHM_VERSION, annualReportFromWire } from './aggregate-annual-wire.ts'
import { DUAL_ALGORITHM_VERSION, dualReportFromWire } from './aggregate-dual-wire.ts'
import { FOOTPRINT_ALGORITHM_VERSION, footprintReportFromWire } from './aggregate-footprint-wire.ts'
import { MENTION_ALGORITHM_VERSION, mentionReportFromWire } from './aggregate-mentions-wire.ts'
import {
  MAX_DAYS, MAX_DISPLAY_NAME, MAX_ID_LENGTH, MAX_MONTHS, boolean, categories, count, date, decodeReport, directions, invalid, list, month,
  nullable, nullableDate, nullableMs, object, text, utcOffset, weekdayHourCounts
} from './aggregate-wire-fields.ts'

// Engine enum numbers (engine.proto); literals keep this module free of runtime
// generated-code imports, like persona-profile-wire.
const WIRE_SCOPES: Record<AggregateScope, WireScope> = { private: 1 as WireScope, group: 2 as WireScope, annual: 3 as WireScope, dual: 4 as WireScope, mentions: 5 as WireScope, footprint: 6 as WireScope }
const WIRE_STATES: Record<number, WeFlowLiteAggregateState> = { 1: 'running', 2: 'completed', 3: 'failed', 4: 'canceled' }
const ALGORITHM_VERSION = 'alpha-aggregate-v1'
const REQUEST_KEYS = new Set(['scope', 'conversationId', 'excludedConversationIds', 'fromUnixMs', 'toUnixMs', 'utcOffsetMinutes'])
const CONTROL = /[\x00-\x1f\x7f]/u
const OPAQUE_ID = /^[A-Za-z0-9._-]{1,256}$/u
const ERROR_CODE = /^[A-Z][A-Z0-9_]{0,127}$/u

function accountScope(accountId: unknown): string {
  if (typeof accountId !== 'string' || !accountId.trim() || accountId.length > MAX_ID_LENGTH || CONTROL.test(accountId)) throw new Error('ANALYSIS_REQUEST_INVALID')
  return accountId.trim()
}

/**
 * Trimmed, de-duplicated conversation ids (first occurrence wins). Used for the
 * Start request and the stored preference; `code` names the caller's failure.
 */
export function excludedConversationIds(value: unknown, code = 'ANALYSIS_OPTIONS_INVALID'): string[] {
  if (value === undefined) return []
  if (!Array.isArray(value) || value.length > MAX_ANALYTICS_EXCLUDED_CONVERSATIONS) throw new Error(code)
  const ids = new Set<string>()
  for (const item of value) {
    if (typeof item !== 'string') throw new Error(code)
    const id = item.trim()
    if (!id || id.length > MAX_ID_LENGTH || CONTROL.test(id)) throw new Error(code)
    ids.add(id)
  }
  return [...ids]
}

const unixMs = (value: unknown): number | undefined => {
  if (value === undefined) return undefined
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) throw new Error('ANALYSIS_OPTIONS_INVALID')
  return value
}

/** Renderer `WeFlowLiteAggregateRequest` → Engine Start request; anything off-contract is ANALYSIS_OPTIONS_INVALID. */
export function aggregateStartRequest(accountId: unknown, request: unknown): StartAggregateAnalysisRequest {
  const account = accountScope(accountId)
  if (!request || typeof request !== 'object' || Array.isArray(request)) throw new Error('ANALYSIS_OPTIONS_INVALID')
  const value = request as Record<string, unknown>
  if (Object.keys(value).some(key => !REQUEST_KEYS.has(key))) throw new Error('ANALYSIS_OPTIONS_INVALID')
  if (typeof value.scope !== 'string' || !Object.hasOwn(WIRE_SCOPES, value.scope)) throw new Error('ANALYSIS_OPTIONS_INVALID')
  const scope = value.scope as AggregateScope
  const excluded = excludedConversationIds(value.excludedConversationIds)
  let conversationId = ''
  // Group and dual name one conversation and take no exclusions; private,
  // annual and footprint cover every eligible private chat minus the user's
  // exclusions (footprint also every group); mentions covers every group and takes neither.
  if (scope === 'mentions' && excluded.length) throw new Error('ANALYSIS_OPTIONS_INVALID')
  if (scope === 'group' || scope === 'dual') {
    if (typeof value.conversationId !== 'string') throw new Error('ANALYSIS_OPTIONS_INVALID')
    conversationId = value.conversationId.trim()
    if (!conversationId || conversationId.length > MAX_ID_LENGTH || CONTROL.test(conversationId) || excluded.length) throw new Error('ANALYSIS_OPTIONS_INVALID')
  } else if (value.conversationId !== undefined) throw new Error('ANALYSIS_OPTIONS_INVALID')
  const from = unixMs(value.fromUnixMs)
  const to = unixMs(value.toUnixMs)
  if (from !== undefined && to !== undefined && from >= to) throw new Error('ANALYSIS_OPTIONS_INVALID')
  const offset = value.utcOffsetMinutes
  if (offset !== undefined && (typeof offset !== 'number' || !Number.isInteger(offset)
    || offset < MIN_UTC_OFFSET_MINUTES || offset > MAX_UTC_OFFSET_MINUTES)) throw new Error('ANALYSIS_OPTIONS_INVALID')
  return {
    accountId: account,
    scope: WIRE_SCOPES[scope],
    conversationId,
    excludedConversationIds: excluded,
    ...(from !== undefined ? { fromUnixMs: BigInt(from) } : {}),
    ...(to !== undefined ? { toUnixMs: BigInt(to) } : {}),
    ...(offset !== undefined ? { utcOffsetMinutes: offset as number } : {})
  }
}

/**
 * One aggregate question, account apart: the normalized Start request with its
 * exclusions sorted and the offset Engine assumes when none is sent. Saved
 * reports are filed under it.
 */
export function aggregateRequestKey(accountId: unknown, request: unknown): { accountId: string; key: string } {
  const wire = aggregateStartRequest(accountId, request)
  const key = JSON.stringify([wire.scope, wire.conversationId, [...wire.excludedConversationIds].sort(),
    wire.fromUnixMs?.toString() ?? null, wire.toUnixMs?.toString() ?? null, wire.utcOffsetMinutes ?? 0])
  return { accountId: wire.accountId, key }
}

/** Engine-issued analysis handle, as passed back by the renderer. */
export function aggregateAnalysisId(value: unknown): string {
  if (typeof value !== 'string' || !OPAQUE_ID.test(value)) throw new Error('ANALYSIS_REQUEST_INVALID')
  return value
}

const safeCount = (value: unknown, code: string): number => {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) throw new Error(code)
  return value
}

export function aggregateStartedFromWire(response: StartAggregateAnalysisResponse | undefined): WeFlowLiteAggregateStarted {
  if (!response) throw new Error('ANALYSIS_RESPONSE_MISSING')
  const expires = response.expiresAtUnixMs
  if (!OPAQUE_ID.test(response.analysisId) || typeof expires !== 'bigint' || expires <= 0n || expires > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new Error('ANALYSIS_RESPONSE_INVALID')
  }
  return {
    analysisId: response.analysisId,
    conversationsTotal: safeCount(response.conversationsTotal, 'ANALYSIS_RESPONSE_INVALID'),
    expiresAtUnixMs: Number(expires)
  }
}

export function aggregateSnapshotFromWire(response: WatchAggregateAnalysisResponse | undefined, expectedAnalysisId: string): WeFlowLiteAggregateSnapshot {
  if (!response) throw new Error('ANALYSIS_RESPONSE_MISSING')
  const state = WIRE_STATES[response.state as WireState]
  if (response.analysisId !== expectedAnalysisId || !state) throw new Error('ANALYSIS_RESPONSE_INVALID')
  const total = safeCount(response.conversationsTotal, 'ANALYSIS_RESPONSE_INVALID')
  const done = safeCount(response.conversationsDone, 'ANALYSIS_RESPONSE_INVALID')
  const failed = safeCount(response.conversationsFailed, 'ANALYSIS_RESPONSE_INVALID')
  if (done > total || failed > total) throw new Error('ANALYSIS_RESPONSE_INVALID')
  const json = response.reportJson
  const hasReport = json instanceof Uint8Array && json.byteLength > 0
  // The report travels on COMPLETED only (engine.proto); anything else is a wire fault.
  if ((state === 'completed') !== hasReport) throw new Error('ANALYSIS_RESPONSE_INVALID')
  const errorCode = state === 'failed' ? (ERROR_CODE.test(response.errorCode) ? response.errorCode : 'AGGREGATE_ANALYSIS_FAILED') : undefined
  return {
    analysisId: response.analysisId,
    state,
    conversationsDone: done,
    conversationsTotal: total,
    conversationsFailed: failed,
    ...(hasReport ? aggregateResultFromWire(json) : {}),
    ...(errorCode ? { errorCode } : {})
  }
}

// Private scope ranks every chat with messages, bounded by the 1000000-conversation
// report limit (contract message-aggregate-v1 §2.3); a full 全部时间 report is
// ~6.2 MiB, inside MAX_REPORT_BYTES. Group scope keeps its 200 top senders.
export const MAX_RANKED_CONVERSATIONS = MAX_ANALYTICS_CONVERSATIONS
export const MAX_RANKED_SENDERS = 200

function reportScope(value: unknown): AggregateScope {
  if (value === 'private_chats') return 'private'
  if (value === 'group_chat') return 'group'
  return invalid()
}

type AggregateResult = Pick<WeFlowLiteAggregateSnapshot, 'report' | 'annualReport' | 'dualReport' | 'mentionReport' | 'footprintReport'>

/**
 * Completed report JSON → the snapshot field its algorithm_version names:
 * alpha-aggregate-v1 → report, alpha-annual-v2 → annualReport, alpha-dual-v1 →
 * dualReport, alpha-mentions-v1 → mentionReport, alpha-footprint-v1 →
 * footprintReport. Any other version is
 * ANALYSIS_REPORT_INVALID.
 */
export function aggregateResultFromWire(json: Uint8Array): AggregateResult {
  return aggregateResultFromReport(decodeReport(json))
}

/** The same for a report object already decoded (a saved report), with the same checks. */
export function aggregateResultFromReport(report: Record<string, unknown>): AggregateResult {
  const failureFields = readFailureFields(report)
  switch (report.algorithm_version) {
    case ALGORITHM_VERSION: return { report: { ...aggregateV1Report(report), ...failureFields } }
    case ANNUAL_ALGORITHM_VERSION: return { annualReport: { ...annualReportFromWire(report), ...failureFields } }
    case DUAL_ALGORITHM_VERSION: return { dualReport: { ...dualReportFromWire(report), ...failureFields } }
    case MENTION_ALGORITHM_VERSION: return { mentionReport: { ...mentionReportFromWire(report), ...failureFields } }
    case FOOTPRINT_ALGORITHM_VERSION: return { footprintReport: { ...footprintReportFromWire(report), ...failureFields } }
    default: return invalid()
  }
}

function readFailureFields(report: Record<string, unknown>): { readFailureReasons?: AggregateReadFailure[] } {
  if (report.read_failure_reasons === undefined) return {}
  const seen = new Set<string>()
  const reasons = list(report.read_failure_reasons, 16).map(value => {
    const reason = object(value), code = text(reason.code, 128), amount = count(reason.count)
    if (!Object.hasOwn(AGGREGATE_READ_FAILURE_LABELS, code) || seen.has(code) || amount === 0) return invalid()
    seen.add(code)
    return { code, count: amount }
  })
  const failed = report.algorithm_version === FOOTPRINT_ALGORITHM_VERSION
    ? count(object(report.private).conversations_failed) + count(object(report.mentions).conversations_failed)
    : count(report.conversations_failed)
  if (reasons.reduce((sum, row) => sum + row.count, 0) !== failed) return invalid()
  return reasons.length ? { readFailureReasons: reasons } : {}
}

/** Engine alpha-aggregate-v1 report JSON (snake_case) → renderer DTO. */
export function aggregateReportFromWire(json: Uint8Array): WeFlowLiteAggregateReport {
  return aggregateV1Report(decodeReport(json))
}

function aggregateV1Report(report: Record<string, unknown>): WeFlowLiteAggregateReport {
  if (report.algorithm_version !== ALGORITHM_VERSION) invalid()
  const busiest = nullable(report.busiest_day, object)
  return {
    algorithmVersion: ALGORITHM_VERSION,
    scope: reportScope(report.scope),
    utcOffsetMinutes: utcOffset(report.utc_offset_minutes),
    fromUnixMs: nullableMs(report.from_unix_ms),
    toUnixMs: nullableMs(report.to_unix_ms),
    conversationsAnalyzed: count(report.conversations_analyzed),
    conversationsWithMessages: count(report.conversations_with_messages),
    conversationsFailed: count(report.conversations_failed),
    ...readFailureFields(report),
    conversationsExcluded: count(report.conversations_excluded),
    truncated: boolean(report.truncated),
    totalMessages: count(report.total_messages),
    sentMessages: count(report.sent_messages),
    receivedMessages: count(report.received_messages),
    unknownDirectionMessages: count(report.unknown_direction_messages),
    systemMessages: count(report.system_messages),
    firstMessageUnixMs: nullableMs(report.first_message_unix_ms),
    lastMessageUnixMs: nullableMs(report.last_message_unix_ms),
    activeDays: count(report.active_days),
    longestStreakDays: count(report.longest_streak_days),
    longestStreakStart: nullableDate(report.longest_streak_start),
    longestStreakEnd: nullableDate(report.longest_streak_end),
    busiestDay: busiest ? { date: date(busiest.date), messages: count(busiest.messages) } : null,
    categories: categories(report.categories, item => ({ messages: count(item.messages), sent: count(item.sent), received: count(item.received) })),
    hourly: list(report.hourly, 24, true).map((value, hour) => {
      const item = object(value)
      if (item.hour !== hour) invalid()
      return { hour, ...directions(item) }
    }),
    weekdayHourCounts: weekdayHourCounts(report.weekday_hour_counts),
    monthly: list(report.monthly, MAX_MONTHS).map(value => {
      const item = object(value)
      return { month: month(item.month), ...directions(item) }
    }),
    daily: list(report.daily, MAX_DAYS).map(value => {
      const item = object(value)
      return { date: date(item.date), ...directions(item) }
    }),
    topConversations: list(report.top_conversations, MAX_RANKED_CONVERSATIONS).map(value => {
      const item = object(value)
      return {
        conversationId: text(item.conversation_id, MAX_ID_LENGTH),
        displayName: text(item.display_name, MAX_DISPLAY_NAME),
        messages: count(item.messages),
        sent: count(item.sent),
        received: count(item.received),
        activeDays: count(item.active_days),
        firstMessageUnixMs: nullableMs(item.first_message_unix_ms),
        lastMessageUnixMs: nullableMs(item.last_message_unix_ms)
      }
    }),
    topSenders: list(report.top_senders, MAX_RANKED_SENDERS).map(value => {
      const item = object(value)
      if (typeof item.is_self !== 'boolean') invalid()
      return { senderId: text(item.sender_id, MAX_ID_LENGTH), messages: count(item.messages), isSelf: item.is_self as boolean }
    }),
    distinctSenders: count(report.distinct_senders)
  }
}
