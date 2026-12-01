import type { SelectOption } from '../../components/ui/select/select-model.ts'
import type { AggregateRange } from '../analytics/aggregate-range.ts'
import { formatCompact } from './report-shell/report-format.ts'

/**
 * The period a 年度报告 or 双人报告 covers: one local calendar year or 全部时间,
 * like WeFlow's year cards ('all' first, then each year).
 */
export type ReportPeriod = number | 'all'

/** WeChat launched in 2011; neither the year chips nor the fallback list reach further back. */
export const FIRST_REPORT_YEAR = 2011

/**
 * The aggregate range: local Jan 1 to the next Jan 1, or no bounds for 全部时间.
 * `aggregateRequestWindow` sends a year at its 1 January offset with matching
 * bounds, so the owner reports it as that year (contract §7).
 */
export const periodRange = (period: ReportPeriod): AggregateRange => period === 'all' ? { preset: 'all' } : { year: period }

/** "2025 年" / "全部时间". */
export const periodLabel = (period: ReportPeriod) => period === 'all' ? '全部时间' : `${period} 年`

/** "生成 2025 年报告" / "生成全部时间报告" (WeFlow printed "年" twice). */
export const generateLabel = (period: ReportPeriod) => period === 'all' ? '生成全部时间报告' : `生成 ${period} 年报告`

/** Report titles: the export folio and the "正在生成 …" heading. */
export const annualTitle = (period: ReportPeriod) => period === 'all' ? '全部时间年度报告' : `${period} 年度报告`
export const dualTitle = (name: string, period: ReportPeriod) => `与${name}的${period === 'all' ? '全部时间' : `${period} 年`}双人报告`

/** The toolbar heading beside the year switcher, which names the period itself. */
export const annualHeading = (_period: ReportPeriod) => '年度报告'
export const dualHeading = (name: string) => `与${name}的双人报告`

/** Characters Windows and macOS refuse in a folder name, plus control characters. */
const UNSAFE_NAME = /[\\/:*?"<>|\u0000-\u001f\u007f]/g

/** A friend's name made safe for a folder name: no separators, no trailing dots, at most 40 characters. */
export function safeFolderPart(name: string): string {
  const cleaned = [...name.replace(UNSAFE_NAME, '_').replace(/\s+/g, ' ').trim()].slice(0, 40).join('').replace(/[. ]+$/, '')
  return cleaned || '好友'
}

/** Export folders: "2025年度报告", "全部时间年度报告", "与{名字}的2025双人报告". */
export const annualFolderName = (period: ReportPeriod) => period === 'all' ? '全部时间年度报告' : `${period}年度报告`
export const dualFolderName = (name: string, period: ReportPeriod) => `与${safeFolderPart(name)}的${period === 'all' ? '全部时间' : period}双人报告`

/**
 * Years that have at least one counted day, newest first (the daily list holds
 * non-zero days only). A day before 2011 is a malformed timestamp: it still
 * counts under 全部时间 but gets no chip (like 私聊分析's year choice), and
 * 1970 would need a negative bound east of UTC.
 */
export function yearsWithData(daily: readonly { date: string }[]): number[] {
  const years = new Set<number>()
  for (const day of daily) {
    const year = Number(day.date.slice(0, 4))
    if (Number.isInteger(year) && year >= FIRST_REPORT_YEAR) years.add(year)
  }
  return [...years].sort((a, b) => b - a)
}

/**
 * A count kept from before this year began cannot know this year's messages,
 * so the current year is offered too until 私聊分析 is counted again.
 */
export function withCurrentYear(years: readonly number[], countedAt: number | null, now = new Date()): number[] {
  const current = now.getFullYear()
  const stale = countedAt !== null && countedAt < new Date(current, 0, 1).getTime()
  return stale && current >= FIRST_REPORT_YEAR && !years.includes(current) ? [current, ...years] : [...years]
}

/** Every year from now back to 2011, for when the years with data cannot be read. */
export function fallbackYears(now = new Date()): number[] {
  const current = Math.max(FIRST_REPORT_YEAR, now.getFullYear())
  return Array.from({ length: current - FIRST_REPORT_YEAR + 1 }, (_, index) => current - index)
}

/** The chips: 全部时间 first, then each year newest first (WeFlow's order). */
export const periodChoices = (years: readonly number[]): ReportPeriod[] => ['all', ...years]

/**
 * The selection to show: the user's choice while it is still offered,
 * otherwise the newest year with data (WeFlow's default), else 全部时间.
 */
export function effectivePeriod(chosen: ReportPeriod | null, years: readonly number[]): ReportPeriod {
  if (chosen === 'all' || (chosen !== null && years.includes(chosen))) return chosen
  return years[0] ?? 'all'
}

/** Select value ↔ period, for the year switchers. */
export const periodValue = (period: ReportPeriod) => String(period)
export const parsePeriod = (value: string): ReportPeriod => value === 'all' ? 'all' : Number(value)

/** The year switcher keeps the shown period selectable even when the list does not name it. */
export function switcherChoices(years: readonly number[], current: ReportPeriod): ReportPeriod[] {
  const list = periodChoices(years)
  return list.includes(current) ? list : [...list, current].sort((a, b) => a === 'all' ? -1 : b === 'all' ? 1 : b - a)
}

/** Messages per year with data, and in all, from the all-time private count. */
export type YearCounts = { byYear: ReadonlyMap<number, number>; total: number | null }

/** Counts not known yet (still counting, or the years are a fallback list). */
export const NO_YEAR_COUNTS: YearCounts = { byYear: new Map(), total: null }

/**
 * Messages per year from the daily list (sent, received and unknown direction all count).
 * Like `yearsWithData`, a malformed day before 2011 gets no year but still counts in the total.
 */
export function messagesPerYear(daily: readonly { date: string; sent?: number; received?: number; unknown?: number }[]): YearCounts {
  const byYear = new Map<number, number>()
  let total = 0
  for (const day of daily) {
    const messages = (day.sent ?? 0) + (day.received ?? 0) + (day.unknown ?? 0)
    total += messages
    const year = Number(day.date.slice(0, 4))
    if (Number.isInteger(year) && year >= FIRST_REPORT_YEAR) byYear.set(year, (byYear.get(year) ?? 0) + messages)
  }
  return { byYear, total }
}

/** A period's message count when known. */
export const periodCount = (period: ReportPeriod, counts: YearCounts): number | undefined =>
  period === 'all' ? counts.total ?? undefined : counts.byYear.get(period)

/** The year switchers' options: 全部时间, a divider, then each year newest first, with their counts. */
export function periodSelectOptions(years: readonly number[], current: ReportPeriod, counts: YearCounts): SelectOption<string>[] {
  const choices = switcherChoices(years, current)
  return choices.map(period => {
    const count = periodCount(period, counts)
    return {
      value: periodValue(period),
      label: periodLabel(period),
      meta: count !== undefined ? `${formatCompact(count)} 条` : undefined,
      dividerAfter: period === 'all' && choices.length > 1
    }
  })
}
