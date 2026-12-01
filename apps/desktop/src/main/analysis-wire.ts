import type { WeFlowLiteAnnualMessageRef, WeFlowLiteAnnualReport } from '../shared/bridge.ts'

export const MIN_UTC_OFFSET_MINUTES = -720
export const MAX_UTC_OFFSET_MINUTES = 840
export const MIN_ANNUAL_YEAR = 1970
export const MAX_ANNUAL_YEAR = 2100

function accountScope(accountId: unknown): string {
  if (typeof accountId !== 'string' || !accountId.trim() || accountId.length > 256 || accountId.includes('\0')) throw new Error('ANALYSIS_REQUEST_INVALID')
  return accountId.trim()
}

/** Validated `WeFlowLiteAnalysisOptions.utcOffsetMinutes`; undefined keeps UTC. */
export function analysisUtcOffset(options: unknown): number | undefined {
  if (options === undefined || options === null) return undefined
  if (typeof options !== 'object' || Array.isArray(options)) throw new Error('ANALYSIS_OPTIONS_INVALID')
  const value = options as Record<string, unknown>
  if (Object.keys(value).some(key => key !== 'utcOffsetMinutes')) throw new Error('ANALYSIS_OPTIONS_INVALID')
  const offset = value.utcOffsetMinutes
  if (offset === undefined) return undefined
  if (typeof offset !== 'number' || !Number.isInteger(offset) || offset < MIN_UTC_OFFSET_MINUTES || offset > MAX_UTC_OFFSET_MINUTES) throw new Error('ANALYSIS_OPTIONS_INVALID')
  return offset
}

export function annualReportRequest(accountId: unknown, year: unknown, options: unknown) {
  if (typeof year !== 'number' || !Number.isInteger(year) || year < MIN_ANNUAL_YEAR || year > MAX_ANNUAL_YEAR) throw new Error('ANALYSIS_YEAR_INVALID')
  return { accountId: accountScope(accountId), year, utcOffsetMinutes: analysisUtcOffset(options) }
}

const object = (value: unknown): Record<string, unknown> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('ANALYSIS_REPORT_INVALID')
  return value as Record<string, unknown>
}
const count = (value: unknown): number => {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) throw new Error('ANALYSIS_REPORT_INVALID')
  return value
}
const text = (value: unknown, max = 1024): string => {
  if (typeof value !== 'string' || value.length > max) throw new Error('ANALYSIS_REPORT_INVALID')
  return value
}
const list = (value: unknown, max: number): unknown[] => {
  if (!Array.isArray(value) || value.length > max) throw new Error('ANALYSIS_REPORT_INVALID')
  return value
}
const counts = (value: unknown, length: number): number[] => {
  const items = list(value, length)
  if (items.length !== length) throw new Error('ANALYSIS_REPORT_INVALID')
  return items.map(count)
}
const DATE = /^\d{4}-\d{2}-\d{2}$/

function messageRef(value: unknown): WeFlowLiteAnnualMessageRef | undefined {
  if (value === null || value === undefined) return undefined
  const item = object(value)
  const at = item.sent_at_unix_ms
  if (typeof at !== 'number' || !Number.isSafeInteger(at)) throw new Error('ANALYSIS_REPORT_INVALID')
  return { sentAtUnixMs: String(at), conversationId: text(item.conversation_id), displayName: text(item.display_name) }
}

/** Engine AnnualReport JSON (snake_case) → bridge DTO; int64 times become decimal strings. */
export function annualReportFromWire(json: Uint8Array | undefined, expected: { year: number; utcOffsetMinutes?: number }): WeFlowLiteAnnualReport {
  if (!json || json.length === 0) throw new Error('ANALYSIS_RESPONSE_MISSING')
  let raw: unknown
  try { raw = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(json)) } catch { throw new Error('ANALYSIS_REPORT_INVALID') }
  const report = object(raw)
  if (report.year !== expected.year || report.utc_offset_minutes !== (expected.utcOffsetMinutes ?? 0)) throw new Error('ANALYSIS_REPORT_INVALID')
  if (typeof report.truncated !== 'boolean') throw new Error('ANALYSIS_REPORT_INVALID')
  const dailyCounts: Record<string, number> = {}
  const daily = object(report.daily_counts)
  const days = Object.keys(daily)
  if (days.length > 366) throw new Error('ANALYSIS_REPORT_INVALID')
  for (const day of days) {
    if (!DATE.test(day)) throw new Error('ANALYSIS_REPORT_INVALID')
    dailyCounts[day] = count(daily[day])
  }
  const media = object(report.media)
  const busiest = report.busiest_day === null || report.busiest_day === undefined ? undefined : object(report.busiest_day)
  if (busiest && (typeof busiest.date !== 'string' || !DATE.test(busiest.date))) throw new Error('ANALYSIS_REPORT_INVALID')
  const latestNight = messageRef(report.latest_night)
  const firstMessage = messageRef(report.first_message)
  return {
    year: expected.year,
    utcOffsetMinutes: expected.utcOffsetMinutes ?? 0,
    scannedMessages: count(report.scanned_messages),
    truncated: report.truncated,
    totalMessages: count(report.total_messages),
    sentMessages: count(report.sent_messages),
    receivedMessages: count(report.received_messages),
    activeDays: count(report.active_days),
    activeConversations: count(report.active_conversations),
    topConversations: list(report.top_conversations, 10).map(value => {
      const item = object(value)
      if (typeof item.kind !== 'number' || !Number.isInteger(item.kind)) throw new Error('ANALYSIS_REPORT_INVALID')
      return { conversationId: text(item.conversation_id), displayName: text(item.display_name), kind: item.kind,
        messages: count(item.messages), sent: count(item.sent), received: count(item.received) }
    }),
    weekdayHourCounts: (() => {
      const rows = list(report.weekday_hour_counts, 7)
      if (rows.length !== 7) throw new Error('ANALYSIS_REPORT_INVALID')
      return rows.map(row => counts(row, 24))
    })(),
    dailyCounts,
    monthlyCounts: counts(report.monthly_counts, 12),
    topTerms: list(report.top_terms, 100).map(value => {
      const item = object(value)
      return { term: text(item.term, 256), count: count(item.count) }
    }),
    media: { image: count(media.image), voice: count(media.voice), video: count(media.video), emoji: count(media.emoji), file: count(media.file), location: count(media.location) },
    ...(busiest ? { busiestDay: { date: busiest.date as string, messages: count(busiest.messages) } } : {}),
    ...(latestNight ? { latestNight } : {}),
    ...(firstMessage ? { firstMessage } : {})
  }
}
