/**
 * Plain-Chinese formatting shared by 年度报告 and 双人报告: every number
 * carries its unit (条, 天, 分钟, 秒) and every date its year.
 */
import { formatShare } from '../../../components/charts/chart-scale.ts'

/** Which ink a figure ticks with: counts, time, or people. */
export type ReportAccent = 'quantity' | 'time' | 'people'

/** One figure of a stat strip: the label, the value with its unit, an optional sub-line. */
export type ReportTile = { label: string; value: string; unit?: string; hint?: string; accent?: ReportAccent }

/** A friend a report names (the name may be empty and is resolved from contacts). */
export type ReportFriendRef = { conversationId: string; displayName: string }

/** One line of a closing summary: label · leader · value, optionally after the person it is about. */
export type SummaryLine = { label: string; value: string; person?: ReportFriendRef }

const WEEKDAYS = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'] as const
const pad2 = (n: number) => String(n).padStart(2, '0')

export const formatNumber = (value: number) => Math.round(value).toLocaleString('zh-CN')

/**
 * A count short enough for a chip or a menu: "8,213" below 10,000, "3.8万" below 1亿
 * (no ".0"), else "1.2亿".
 */
export function formatCompact(value: number): string {
  const count = Number.isFinite(value) ? Math.max(0, Math.round(value)) : 0
  if (count < 10_000) return formatNumber(count)
  const wan = Math.round(count / 1_000) / 10
  if (wan < 10_000) return `${wan}万`
  return `${Math.round(count / 10_000_000) / 10}亿`
}

/** "1,234 条", "12 天". */
export const withUnit = (value: number, unit: string) => `${formatNumber(value)} ${unit}`

/**
 * A 0..1 ratio as a percent: the charts' share rule, so a chapter's headline and its
 * SplitBar print the same "4.5%", "<0.1%" or "99%" (never "0%" beside a non-zero count).
 */
export const formatPercent = formatShare

/** a ÷ b as a ratio; 0 when b is 0. */
export const ratio = (a: number, b: number) => b > 0 ? a / b : 0

/** "45 秒", "3 分 20 秒", "12 分钟", "2 小时 5 分". */
export function formatDuration(ms: number): string {
  const seconds = Math.max(0, Math.round(ms / 1000))
  if (seconds < 60) return `${seconds} 秒`
  if (seconds < 3600) {
    const minutes = Math.floor(seconds / 60), rest = seconds % 60
    return rest ? `${minutes} 分 ${rest} 秒` : `${minutes} 分钟`
  }
  const hours = Math.floor(seconds / 3600), minutes = Math.round((seconds % 3600) / 60)
  if (minutes === 60) return `${hours + 1} 小时`
  return minutes ? `${hours} 小时 ${minutes} 分` : `${hours} 小时`
}

/** 'YYYY-MM-DD' → 'YYYY年M月D日'; anything else verbatim. */
export function dateLabel(date: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date)
  return match ? `${Number(match[1])}年${Number(match[2])}月${Number(match[3])}日` : date
}

/** 'YYYY-MM-DD' → 'M月D日' inside `year`, else the full date. */
export function shortDateLabel(date: string, year: number | null): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date)
  if (!match || Number(match[1]) !== year) return dateLabel(date)
  return `${Number(match[2])}月${Number(match[3])}日`
}

/** "2025年5月1日 至 6月10日": like dateRangeLabel, but the end drops a year it shares with the start. */
export function dateSpanLabel(start: string, end: string): string {
  if (start === end) return dateLabel(start)
  return `${dateLabel(start)} 至 ${shortDateLabel(end, Number(start.slice(0, 4)))}`
}

/** 365 or 366. */
export const daysInYear = (year: number) => (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0 ? 366 : 365

/** "2025年3月2日 至 2025年3月20日"; one date when both are the same day. */
export const dateRangeLabel = (start: string, end: string) => start === end ? dateLabel(start) : `${dateLabel(start)} 至 ${dateLabel(end)}`

/** Local wall clock of a timestamp in the offset the report was computed in. */
function shifted(unixMs: number, utcOffsetMinutes: number): Date {
  return new Date(unixMs + utcOffsetMinutes * 60_000)
}

/** 'YYYY-MM-DD' of a timestamp in the report's offset; null for a missing time. */
export function unixDate(unixMs: number | null, utcOffsetMinutes: number): string | null {
  if (unixMs === null || !Number.isFinite(unixMs) || unixMs <= 0) return null
  const at = shifted(unixMs, utcOffsetMinutes)
  return `${at.getUTCFullYear()}-${pad2(at.getUTCMonth() + 1)}-${pad2(at.getUTCDate())}`
}

/**
 * The days a report's timeline spans: the whole calendar year in year mode, otherwise the
 * first to the last message (in the report's offset). Null when there is no message.
 */
export function reportDayRange(report: { year: number | null; utcOffsetMinutes: number }, firstUnixMs: number | null, lastUnixMs: number | null): { start: string; end: string } | null {
  if (report.year !== null) return { start: `${report.year}-01-01`, end: `${report.year}-12-31` }
  const start = unixDate(firstUnixMs, report.utcOffsetMinutes), end = unixDate(lastUnixMs, report.utcOffsetMinutes)
  return start && end && start <= end ? { start, end } : null
}

/** "2025年3月2日 21:07" in the report's offset. */
export function unixDateTimeLabel(unixMs: number, utcOffsetMinutes: number): string {
  const at = shifted(unixMs, utcOffsetMinutes)
  return `${at.getUTCFullYear()}年${at.getUTCMonth() + 1}月${at.getUTCDate()}日 ${pad2(at.getUTCHours())}:${pad2(at.getUTCMinutes())}`
}

const dayNumber = (date: string) => {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date)
  return match ? Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])) / 86_400_000 : null
}

/** Whole local days from `date` to today; null for a malformed date. */
export function daysSince(date: string, now = new Date()): number | null {
  const start = dayNumber(date)
  if (start === null) return null
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / 86_400_000
  return Math.max(0, Math.round(today - start))
}

/** "周三 22:00–23:00" for a heatmap cell (weekday 0 = Monday). */
export function weekdayHourLabel(weekday: number, hour: number): string {
  return `${WEEKDAYS[weekday] ?? '某天'} ${pad2(hour)}:00–${pad2((hour + 1) % 24)}:00`
}
