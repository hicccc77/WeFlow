import { isAbsolute } from 'node:path'
import type { StartMomentExportRequest, StartRecordExportRequest } from '@weflow-lite/protocol/alpha/engine/v1/engine'
import {
  MOMENT_EXPORT_FORMATS, MOMENT_EXPORT_MAX_AUTHORS, MOMENT_EXPORT_MEDIA_KINDS, RECORD_EXPORT_FORMATS, RECORD_EXPORT_MAX_SELECTED
} from '../shared/dataset-export.ts'
import { isGeneralRecordCategory } from '../shared/general-records.ts'
import { validateExportRange, type ChatExportRange } from '../shared/export-range.ts'

/** Engine frames of the 朋友圈 and 其他资料 jobs; both must be in the Hello. */
export const DATASET_EXPORT_METHOD_IDS = [135, 136] as const
const MAX_DIRECTORY = 4096
const MAX_ACCOUNT_ID = 256

function invalid(): never { throw new Error('CHAT_EXPORT_REQUEST_INVALID') }

function object(raw: unknown): Record<string, unknown> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) invalid()
  return raw as Record<string, unknown>
}

function accountId(value: unknown): string {
  if (typeof value !== 'string' || !value.trim() || value.length > MAX_ACCOUNT_ID || value.includes('\0')) invalid()
  return value.trim()
}

function directory(value: unknown): string {
  if (typeof value !== 'string' || !value.trim() || value.length > MAX_DIRECTORY || value.includes('\0') || !isAbsolute(value)) invalid()
  return value
}

function offset(utcOffsetMinutes: number): number {
  if (!Number.isSafeInteger(utcOffsetMinutes) || utcOffsetMinutes < -720 || utcOffsetMinutes > 840) invalid()
  return utcOffsetMinutes
}

/** Unique strings of at most `bytes` UTF-8 bytes, none empty or with NUL. */
function uniqueStrings(value: unknown, limit: number, bytes: number): string[] {
  if (!Array.isArray(value) || value.length > limit) invalid()
  const seen = new Set<string>()
  for (const item of value) {
    if (typeof item !== 'string' || !item || item.includes('\0') || Buffer.byteLength(item) > bytes || seen.has(item)) invalid()
    seen.add(item)
  }
  return value as string[]
}

const MOMENT_FORMATS = new Set<string>(MOMENT_EXPORT_FORMATS.map(format => format.id))
const MOMENT_MEDIA = new Set<string>(MOMENT_EXPORT_MEDIA_KINDS)

/** One 朋友圈 job as the Engine takes it; the directory must be absolute and the Engine checks it exists. */
export function momentExportRequest(raw: unknown, utcOffsetMinutes: number): StartMomentExportRequest {
  const input = object(raw)
  if (typeof input.format !== 'string' || !MOMENT_FORMATS.has(input.format)) invalid()
  const keyword = input.keyword === undefined ? '' : input.keyword
  if (typeof keyword !== 'string' || keyword.includes('\0') || Buffer.byteLength(keyword.trim()) > 512) invalid()
  let range: ChatExportRange
  try { range = validateExportRange(input.range ?? {}) } catch { invalid() }
  const media = uniqueStrings(input.media, MOMENT_EXPORT_MEDIA_KINDS.length, 16)
  if (media.some(kind => !MOMENT_MEDIA.has(kind))) invalid()
  return {
    accountId: accountId(input.accountId),
    format: input.format,
    outputDirectory: directory(input.outputDirectory),
    usernames: uniqueStrings(input.usernames, MOMENT_EXPORT_MAX_AUTHORS, 256),
    keyword: keyword.trim(),
    startTimeUnixMs: range.startTimeUnixMs === undefined ? undefined : BigInt(range.startTimeUnixMs),
    endTimeUnixMs: range.endTimeUnixMs === undefined ? undefined : BigInt(range.endTimeUnixMs),
    mediaKinds: media,
    utcOffsetMinutes: offset(utcOffsetMinutes)
  }
}

const RECORD_FORMATS = new Set<string>(RECORD_EXPORT_FORMATS.map(format => format.id))

/** One 其他资料 job: known unique categories, each everything or the page's 1..=20000 filtered ids. */
export function recordExportRequest(raw: unknown, utcOffsetMinutes: number): StartRecordExportRequest {
  const input = object(raw)
  if (typeof input.format !== 'string' || !RECORD_FORMATS.has(input.format)) invalid()
  if (!Array.isArray(input.categories) || input.categories.length === 0 || input.categories.length > 6) invalid()
  const seen = new Set<string>()
  const categories = input.categories.map(raw => {
    const selection = object(raw)
    if (!isGeneralRecordCategory(selection.category) || seen.has(selection.category)) invalid()
    seen.add(selection.category)
    if (selection.recordIds === undefined) return { category: selection.category, selected: false, recordIds: [] }
    const recordIds = uniqueStrings(selection.recordIds, RECORD_EXPORT_MAX_SELECTED, 2048)
    if (!recordIds.length) invalid()
    return { category: selection.category, selected: true, recordIds }
  })
  return {
    accountId: accountId(input.accountId),
    format: input.format,
    outputDirectory: directory(input.outputDirectory),
    categories,
    utcOffsetMinutes: offset(utcOffsetMinutes)
  }
}

/** The Engine's kind of a job; an older Engine reports none for its chat jobs. */
export function exportJobKind(value: string): 'chat' | 'moments' | 'records' {
  if (value === 'moments' || value === 'records') return value
  if (value === '' || value === 'chat') return 'chat'
  throw new Error('CHAT_EXPORT_RESPONSE_INVALID')
}
