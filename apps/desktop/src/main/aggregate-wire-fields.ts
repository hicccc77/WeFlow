import { AGGREGATE_CATEGORY_IDS, type AggregateCategoryId, type ReplyStats, type ReportFriend, type ReportHeatmap } from '../shared/aggregate-analysis.ts'
import { MAX_UTC_OFFSET_MINUTES, MIN_UTC_OFFSET_MINUTES } from './analysis-wire.ts'

// Field checks shared by the alpha-aggregate-v1, alpha-annual-v2 and
// alpha-dual-v1 report parsers. Every fault is ANALYSIS_REPORT_INVALID; unknown
// keys are ignored so additive Engine fields do not break older desktops.

// Keep one MiB for the Engine response envelope and future additive fields.
export const MAX_REPORT_BYTES = 15 * 1024 * 1024
export const MAX_ID_LENGTH = 256
export const MAX_DISPLAY_NAME = 1024
// Four-digit years bound the time axis; MAX_REPORT_BYTES is the effective cap.
export const MAX_MONTHS = 120_000
export const MAX_YEARS = 10_000
export const MAX_DAYS = 200_000
const DAY_MS = 86_400_000
const DATE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/u
const MONTH = /^(\d{4})-(0[1-9]|1[0-2])$/u
const YEAR = /^\d{4}$/u

export const invalid = (): never => { throw new Error('ANALYSIS_REPORT_INVALID') }
export const object = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : invalid()
export const count = (value: unknown): number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : invalid()
export const positive = (value: unknown): number => count(value) > 0 ? value as number : invalid()
export const boolean = (value: unknown): boolean => typeof value === 'boolean' ? value : invalid()
/** Absent and null both mean "no data", as in the v1 parser. */
export const nullable = <T>(value: unknown, parse: (value: unknown) => T): T | null => value === null || value === undefined ? null : parse(value)
export const nullableMs = (value: unknown): number | null => nullable(value, count)
export const text = (value: unknown, max: number): string => typeof value === 'string' && value.length <= max ? value : invalid()
/** Caps counted in code points (Rust `char`s), so CJK and emoji text gets the full allowance. */
export const codePoints = (value: unknown, max: number, min = 0): string => {
  if (typeof value !== 'string' || value.length > max * 2) return invalid()
  const length = [...value].length
  return length >= min && length <= max ? value : invalid()
}
export const id = (value: unknown): string => text(value, MAX_ID_LENGTH) || invalid()
export const list = (value: unknown, max: number, exact = false): unknown[] =>
  Array.isArray(value) && value.length <= max && (!exact || value.length === max) ? value : invalid()
export const ratio = (value: unknown): number => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1 ? value : invalid()
/** Reply gaps are 0 < gap ≤ 24 h (contract §4.1); averages may be fractional. */
export const replyMs = (value: unknown): number => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= DAY_MS ? value : invalid()
export const date = (value: unknown): string => typeof value === 'string' && DATE.test(value) ? value : invalid()
export const nullableDate = (value: unknown): string | null => nullable(value, date)
export const month = (value: unknown): string => typeof value === 'string' && MONTH.test(value) ? value : invalid()
export const directions = (item: Record<string, unknown>) => ({ sent: count(item.sent), received: count(item.received), unknown: count(item.unknown) })

export function utcOffset(value: unknown): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < MIN_UTC_OFFSET_MINUTES || value > MAX_UTC_OFFSET_MINUTES) invalid()
  return value as number
}

/** UTF-8 JSON object, at most MAX_REPORT_BYTES. */
export function decodeReport(json: Uint8Array): Record<string, unknown> {
  if (json.byteLength > MAX_REPORT_BYTES) invalid()
  let raw: unknown
  try { raw = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(json)) } catch { invalid() }
  return object(raw)
}

export function friend(item: Record<string, unknown>): ReportFriend {
  return { conversationId: id(item.conversation_id), displayName: text(item.display_name, MAX_DISPLAY_NAME) }
}

/** Every category in AGGREGATE_CATEGORY_IDS order, zeros included (contract §2.3). */
export function categories<T>(value: unknown, fields: (item: Record<string, unknown>) => T): Array<{ category: AggregateCategoryId } & T> {
  return list(value, AGGREGATE_CATEGORY_IDS.length, true).map((raw, index) => {
    const item = object(raw)
    const category = AGGREGATE_CATEGORY_IDS[index]
    if (item.category !== category) invalid()
    return { category, ...fields(item) }
  })
}

export const weekdayHourCounts = (value: unknown): number[][] => list(value, 7, true).map(row => list(row, 24, true).map(count))

/** 7 × 24 grid plus its busiest cell; the peak is null exactly when every cell is zero. */
export function heatmap(value: unknown): ReportHeatmap {
  const item = object(value)
  const grid = weekdayHourCounts(item.weekday_hour_counts)
  const peak = nullable(item.peak, raw => {
    const cell = object(raw)
    const weekday = count(cell.weekday), hour = count(cell.hour)
    if (weekday > 6 || hour > 23 || cell.messages !== grid[weekday][hour]) invalid()
    return { weekday, hour, messages: positive(cell.messages) }
  })
  if ((peak === null) !== grid.every(row => row.every(cell => cell === 0))) invalid()
  return { weekdayHourCounts: grid, peak }
}

export function replyStats(value: unknown): ReplyStats {
  const item = object(value)
  return { count: positive(item.count), averageMs: replyMs(item.average_ms), fastestMs: replyMs(item.fastest_ms) }
}

/** `{days, start_date, end_date}` with start ≤ end. */
export function dateRun(item: Record<string, unknown>): { days: number; startDate: string; endDate: string } {
  const startDate = date(item.start_date), endDate = date(item.end_date)
  if (startDate > endDate) invalid()
  return { days: positive(item.days), startDate, endDate }
}

export type ReportPeriod = { utcOffsetMinutes: number; fromUnixMs: number | null; toUnixMs: number | null; year: number | null; allTime: boolean }

/**
 * Period fields (contract §7 期间判定): 全部时间 exactly when both bounds are
 * absent; a year is reported only for its exact local Jan 1 – Jan 1 range.
 */
export function reportPeriod(report: Record<string, unknown>): ReportPeriod {
  const utcOffsetMinutes = utcOffset(report.utc_offset_minutes)
  const fromUnixMs = nullableMs(report.from_unix_ms)
  const toUnixMs = nullableMs(report.to_unix_ms)
  const allTime = boolean(report.all_time)
  if (allTime !== (fromUnixMs === null && toUnixMs === null)) invalid()
  if (fromUnixMs !== null && toUnixMs !== null && fromUnixMs >= toUnixMs) invalid()
  const year = nullable(report.year, value => Number.isInteger(value) && (value as number) >= 1970 && (value as number) <= 9999 ? value as number : invalid())
  if (year !== null) {
    const shift = utcOffsetMinutes * 60_000
    if (fromUnixMs !== Date.UTC(year, 0, 1) - shift || toUnixMs !== Date.UTC(year + 1, 0, 1) - shift) invalid()
  }
  return { utcOffsetMinutes, fromUnixMs, toUnixMs, year, allTime }
}

const monthIndex = (value: string): number => {
  const [, y, m] = MONTH.exec(value)!
  return Number(y) * 12 + Number(m) - 1
}

/** Year mode: the year's 12 months in order; otherwise consecutive months, ascending (zeros filled). */
export function monthSeries(periods: readonly string[], year: number | null): void {
  if (year !== null) {
    if (periods.length !== 12 || periods.some((value, index) => value !== `${year}-${String(index + 1).padStart(2, '0')}`)) invalid()
    return
  }
  periods.forEach((value, index) => { if (index && monthIndex(value) !== monthIndex(periods[index - 1]) + 1) invalid() })
}

/** 全部时间 companions: one 'YYYY' per year between the first and last, ascending. */
export function yearSeries(periods: readonly string[]): void {
  periods.forEach((value, index) => {
    if (!YEAR.test(value) || (index && Number(value) !== Number(periods[index - 1]) + 1)) invalid()
  })
}
