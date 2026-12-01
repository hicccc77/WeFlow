import { isAbsolute } from 'node:path'
import type {
  ChatExportJobSnapshot as WireJobSnapshot, GetChatExportCapabilitiesResponse, GetChatExportStatsRequest,
  GetChatExportStatsResponse, StartChatExportRequest
} from '@weflow-lite/protocol/alpha/engine/v1/engine'
import { CHAT_EXPORT_FORMATS } from '../shared/chat-export-formats.ts'
import {
  CHAT_EXPORT_CONFLICT_POLICIES, CHAT_EXPORT_MEDIA_KINDS, CHAT_EXPORT_MESSAGE_TYPES, CHAT_EXPORT_NAME_PREFERENCES, CHAT_EXPORT_OPTIONS,
  CHAT_EXPORT_OUTPUT_LAYOUTS, CHAT_EXPORT_STATS_BATCH_LIMIT, CHAT_EXPORT_XLSX_COLUMNS,
  type ChatExportCapabilities, type ChatExportJobItem, type ChatExportJobSnapshot, type ChatExportMediaKind,
  type ChatExportMediaKindProgress, type ChatExportMessageType, type ChatExportStats, type ChatExportStatsResult, type ChatExportXlsxColumn
} from '../shared/chat-export-v2.ts'
import { validateExportRange, type ChatExportRange } from '../shared/export-range.ts'

function exportJobKind(value: string): 'chat' | 'moments' | 'records' {
  return value === 'moments' || value === 'records' ? value : 'chat'
}

/** Counting a batch runs on the data owner's cached shard readers. */
export const CHAT_EXPORT_STATS_TIMEOUT_MS = 60_000

const MAX_ACCOUNT_ID = 256
const MAX_CONVERSATION_ID = 1024

function accountIdOf(value: unknown): string {
  if (typeof value !== 'string' || !value.trim() || value.length > MAX_ACCOUNT_ID || value.includes('\0')) throw new Error('CHAT_EXPORT_REQUEST_INVALID')
  return value.trim()
}

/** 1..=100 unique conversation ids in the caller's order; never trimmed or rewritten. */
export function chatExportConversationIds(value: unknown, limit: number): string[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > limit) throw new Error('CHAT_EXPORT_REQUEST_INVALID')
  const seen = new Set<string>()
  for (const id of value) {
    if (typeof id !== 'string' || !id || id.length > MAX_CONVERSATION_ID || id.includes('\0') || seen.has(id)) throw new Error('CHAT_EXPORT_REQUEST_INVALID')
    seen.add(id)
  }
  return value as string[]
}

export function chatExportStatsRequest(accountId: unknown, conversationIds: unknown, options: unknown): GetChatExportStatsRequest {
  if (options !== undefined && (options === null || typeof options !== 'object' || Array.isArray(options))) throw new Error('CHAT_EXPORT_REQUEST_INVALID')
  const refresh = (options as { refresh?: unknown } | undefined)?.refresh
  if (refresh !== undefined && typeof refresh !== 'boolean') throw new Error('CHAT_EXPORT_REQUEST_INVALID')
  return {
    accountId: accountIdOf(accountId),
    conversationIds: chatExportConversationIds(conversationIds, CHAT_EXPORT_STATS_BATCH_LIMIT),
    refresh: refresh === true
  }
}

const MESSAGE_TYPES = new Set<string>(CHAT_EXPORT_MESSAGE_TYPES)
const MAX_SAFE = BigInt(Number.MAX_SAFE_INTEGER)

function safeCount(value: bigint): number {
  if (value < 0n || value > MAX_SAFE) throw new Error('CHAT_EXPORT_RESPONSE_INVALID')
  return Number(value)
}

/** Only requested ids, each once; category counts are known ids that sum to the total. */
export function chatExportStatsFromWire(response: GetChatExportStatsResponse | undefined, request: GetChatExportStatsRequest): ChatExportStatsResult {
  if (!response) throw new Error('CHAT_EXPORT_RESPONSE_INVALID')
  const requested = new Set(request.conversationIds)
  const answered = new Set<string>()
  const answer = (id: string) => {
    if (!requested.has(id) || answered.has(id)) throw new Error('CHAT_EXPORT_RESPONSE_INVALID')
    answered.add(id)
  }
  const items = response.items.map((item): ChatExportStats => {
    answer(item.conversationId)
    const total = safeCount(item.total)
    const counts: Partial<Record<ChatExportMessageType, number>> = {}
    let sum = 0
    for (const entry of item.counts) {
      if (!MESSAGE_TYPES.has(entry.category) || Object.hasOwn(counts, entry.category)) throw new Error('CHAT_EXPORT_RESPONSE_INVALID')
      const count = safeCount(entry.count)
      counts[entry.category as ChatExportMessageType] = count
      sum += count
    }
    const first = item.firstMessageUnixMs, last = item.lastMessageUnixMs
    if (sum !== total || first < 0n || last < first || (first === 0n) !== (last === 0n)) throw new Error('CHAT_EXPORT_RESPONSE_INVALID')
    return { conversationId: item.conversationId, total, counts, firstMessageUnixMs: first.toString(), lastMessageUnixMs: last.toString() }
  })
  for (const id of response.failedConversationIds) answer(id)
  // Every requested id is answered exactly once, as an item or a failure.
  if (answered.size !== requested.size) throw new Error('CHAT_EXPORT_RESPONSE_INVALID')
  return { items, failed: [...response.failedConversationIds] }
}

export const CHAT_EXPORT_READ_TIMEOUT_MS = 30_000
/** Watchers get at most four snapshots a second. */
export const CHAT_EXPORT_WATCH_INTERVAL_MS = 250
/** The Engine's bound on one job (its capabilities report the same). */
export const CHAT_EXPORT_MAX_JOB_CONVERSATIONS = 500
const MAX_DIRECTORY = 4096
const MEDIA_KINDS = new Set<string>(CHAT_EXPORT_MEDIA_KINDS)
const FORMATS = new Set<string>(CHAT_EXPORT_FORMATS.map(format => format.id))

function invalid(): never { throw new Error('CHAT_EXPORT_REQUEST_INVALID') }

/** Known ids only, once each; ids a newer Engine adds are not offered by this desktop. */
export function chatExportCapabilitiesFromWire(response: GetChatExportCapabilitiesResponse | undefined): ChatExportCapabilities {
  if (!response || !Number.isSafeInteger(response.maxConversations) || response.maxConversations < 1) throw new Error('CHAT_EXPORT_RESPONSE_INVALID')
  return {
    messageTypes: CHAT_EXPORT_MESSAGE_TYPES.filter(id => response.messageTypes.includes(id)),
    mediaKinds: CHAT_EXPORT_MEDIA_KINDS.filter(id => response.mediaKinds.includes(id)),
    voiceTranscripts: response.voiceTranscripts,
    maxConversations: Math.min(response.maxConversations, CHAT_EXPORT_MAX_JOB_CONVERSATIONS),
    // An Engine from before the options lists none; unknown ids are not offered.
    options: CHAT_EXPORT_OPTIONS.filter(id => (response.options ?? []).includes(id)),
    xlsxColumns: CHAT_EXPORT_XLSX_COLUMNS.filter(id => (response.xlsxColumns ?? []).includes(id))
  }
}

const XLSX_COLUMNS = new Set<string>(CHAT_EXPORT_XLSX_COLUMNS)

/** The optional export fields, each validated; omitted ones travel as the Engine's defaults. */
function chatExportOptionFields(input: Record<string, unknown>) {
  const layout = input.outputLayout ?? 'job-folder'
  if (typeof layout !== 'string' || !(CHAT_EXPORT_OUTPUT_LAYOUTS as readonly string[]).includes(layout)) invalid()
  const conflict = input.conflictPolicy
  if (conflict !== undefined && (typeof conflict !== 'string' || !(CHAT_EXPORT_CONFLICT_POLICIES as readonly string[]).includes(conflict) || layout !== 'fixed')) invalid()
  const names = input.displayNamePreference ?? ''
  if (typeof names !== 'string' || !(CHAT_EXPORT_NAME_PREFERENCES as readonly string[]).includes(names)) invalid()
  const columns = input.xlsxColumns === undefined ? [] : uniqueKnown<ChatExportXlsxColumn>(input.xlsxColumns, XLSX_COLUMNS)
  if (input.avatars !== undefined && typeof input.avatars !== 'boolean') invalid()
  if (input.cdnFillMissing !== undefined && input.cdnFillMissing !== false) invalid()
  return {
    outputLayout: layout === 'fixed' ? 'fixed' : '',
    conflictPolicy: layout === 'fixed' ? (conflict as string | undefined) ?? 'keep-copies' : '',
    displayNamePreference: names,
    xlsxColumns: columns,
    avatars: input.avatars === true,
    cdnFillMissing: false
  }
}

function uniqueKnown<T extends string>(value: unknown, known: Set<string>): T[] {
  if (!Array.isArray(value) || value.some(item => typeof item !== 'string' || !known.has(item)) || new Set(value).size !== value.length) invalid()
  return value as T[]
}

/**
 * One job request as the Engine takes it. Omitted `messageTypes` exports every
 * category and travels as an empty list; an empty list from the page is rejected.
 * The directory must be absolute; the Engine checks it exists and creates the job folder in it.
 */
export function chatExportJobRequest(raw: unknown, utcOffsetMinutes: number): StartChatExportRequest {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) invalid()
  const input = raw as Record<string, unknown>
  const directory = input.outputDirectory
  if (typeof directory !== 'string' || !directory.trim() || directory.length > MAX_DIRECTORY || directory.includes('\0') || !isAbsolute(directory)) invalid()
  if (typeof input.format !== 'string' || !FORMATS.has(input.format) || typeof input.voiceTranscripts !== 'boolean') invalid()
  let range: ChatExportRange
  try { range = validateExportRange(input.range ?? {}) } catch { invalid() }
  const messageTypes = input.messageTypes === undefined ? [] : uniqueKnown<ChatExportMessageType>(input.messageTypes, MESSAGE_TYPES)
  if (input.messageTypes !== undefined && messageTypes.length === 0) invalid()
  if (!Number.isSafeInteger(utcOffsetMinutes) || utcOffsetMinutes < -720 || utcOffsetMinutes > 840) invalid()
  return {
    accountId: accountIdOf(input.accountId),
    conversationIds: chatExportConversationIds(input.conversationIds, CHAT_EXPORT_MAX_JOB_CONVERSATIONS),
    format: input.format,
    outputDirectory: directory,
    startTimeUnixMs: range.startTimeUnixMs === undefined ? undefined : BigInt(range.startTimeUnixMs),
    endTimeUnixMs: range.endTimeUnixMs === undefined ? undefined : BigInt(range.endTimeUnixMs),
    messageTypes,
    mediaKinds: uniqueKnown<ChatExportMediaKind>(input.media, MEDIA_KINDS),
    voiceTranscripts: input.voiceTranscripts,
    utcOffsetMinutes,
    ...chatExportOptionFields(input)
  }
}

export function chatExportAccountId(value: unknown): string { return accountIdOf(value) }

/** Engine-issued UUIDs. */
export function chatExportJobId(value: unknown): string {
  if (typeof value !== 'string' || !/^[0-9a-f-]{1,64}$/.test(value)) invalid()
  return value
}

const JOB_STATES = new Set(['queued', 'running', 'canceling', 'canceled', 'completed', 'completed_with_errors', 'failed'])
const ITEM_STATES = new Set(['pending', 'running', 'completed', 'failed', 'canceled'])
const PHASES = new Set(['reading', 'media', 'writing'])

function timeOf(value: bigint): string {
  if (value < 0n) throw new Error('CHAT_EXPORT_RESPONSE_INVALID')
  return value.toString()
}

/** States the page knows, plain numbers and output paths; empty strings become absent fields. */
export function chatExportSnapshotFromWire(snapshot: WireJobSnapshot | undefined): ChatExportJobSnapshot {
  if (!snapshot || !JOB_STATES.has(snapshot.state) || !snapshot.jobId) throw new Error('CHAT_EXPORT_RESPONSE_INVALID')
  const items = snapshot.items.map((item): ChatExportJobItem => {
    if (!ITEM_STATES.has(item.state) || (item.phase && !PHASES.has(item.phase))) throw new Error('CHAT_EXPORT_RESPONSE_INVALID')
    return {
      conversationId: item.conversationId,
      name: item.name,
      state: item.state as ChatExportJobItem['state'],
      ...(item.phase ? { phase: item.phase as NonNullable<ChatExportJobItem['phase']> } : {}),
      messagesDone: safeCount(item.messagesDone),
      ...(item.messagesTotal === undefined ? {} : { messagesTotal: safeCount(item.messagesTotal) }),
      mediaSaved: safeCount(item.mediaSaved),
      mediaFailed: safeCount(item.mediaFailed),
      ...(item.mediaFound === undefined ? {} : { mediaFound: safeCount(item.mediaFound) }),
      ...(item.mediaSettled === undefined ? {} : { mediaSettled: safeCount(item.mediaSettled) }),
      ...(item.mediaIndexing ? { mediaIndexing: true } : {}),
      ...((item.mediaKinds?.length ?? 0) > 0 ? {
        mediaKinds: item.mediaKinds
          .filter(entry => MEDIA_KINDS.has(entry.kind))
          .map((entry): ChatExportMediaKindProgress => ({
            kind: entry.kind as ChatExportMediaKind,
            ...(entry.expected === undefined ? {} : { expected: safeCount(entry.expected) }),
            found: safeCount(entry.found),
            saved: safeCount(entry.saved),
            failed: safeCount(entry.failed)
          }))
      } : {}),
      ...(item.path ? { path: item.path } : {}),
      ...(item.mediaManifestPath ? { mediaManifestPath: item.mediaManifestPath } : {}),
      ...(item.errorCode ? { errorCode: item.errorCode } : {}),
      ...(item.unchanged ? { unchanged: true } : {})
    }
  })
  return {
    jobId: snapshot.jobId,
    accountId: snapshot.accountId,
    kind: exportJobKind(snapshot.kind),
    state: snapshot.state as ChatExportJobSnapshot['state'],
    format: snapshot.format,
    ...(snapshot.allMediaHtmlSelected === undefined ? {} : { allMediaHtmlSelected: snapshot.allMediaHtmlSelected }),
    directory: snapshot.directory,
    createdAtUnixMs: timeOf(snapshot.createdAtUnixMs),
    updatedAtUnixMs: timeOf(snapshot.updatedAtUnixMs),
    ...(snapshot.finishedAtUnixMs === undefined ? {} : { finishedAtUnixMs: timeOf(snapshot.finishedAtUnixMs) }),
    items,
    ...(snapshot.errorCode ? { errorCode: snapshot.errorCode } : {})
  }
}

export function chatExportJobFinished(snapshot: Pick<ChatExportJobSnapshot, 'state'>): boolean {
  return snapshot.state === 'canceled' || snapshot.state === 'completed' || snapshot.state === 'completed_with_errors' || snapshot.state === 'failed'
}
