/** Pure helpers for the comparison charts: two-sided splits, labelled bar lists and paired columns. */
import { formatCount, formatShare, maxCount } from './chart-scale.ts'

/** Whole-percent split of two counts that always sums to 100 (the track widths); null when both are 0. */
export function splitShares(first: number, second: number): { first: number; second: number } | null {
  if (!(first >= 0) || !(second >= 0) || first + second <= 0) return null
  const share = Math.round(first / (first + second) * 100)
  return { first: share, second: 100 - share }
}

/**
 * Each side's printed share, by the report's percent rule (formatShare): one decimal below 10%,
 * never "0%" beside a non-zero count nor "100%" beside one on the other side, so it matches
 * a headline that formats the same ratio. Null when both are 0.
 */
export function splitShareLabels(first: number, second: number): { first: string; second: string } | null {
  if (!(first >= 0) || !(second >= 0) || first + second <= 0) return null
  const total = first + second
  return { first: formatShare(first / total), second: formatShare(second / total) }
}

export type SplitSide = { label: string; value: number; display?: string }

export function splitSummary(title: string, first: SplitSide, second: SplitSide): string {
  const shares = splitShareLabels(first.value, second.value)
  if (!shares) return `${title}：暂无数据`
  const side = (item: SplitSide, share: string) => `${item.label} ${item.display ?? formatCount(item.value)}（${share}）`
  return `${title}：${side(first, shares.first)}，${side(second, shares.second)}`
}

export type BarRow = { label: string; value: number; display?: string }

/** Each row's width relative to the largest (0–100); a non-zero value stays visible. */
export function barWidths(rows: readonly BarRow[]): number[] {
  const max = maxCount(rows.map(row => row.value))
  return rows.map(row => max > 0 && row.value > 0 ? Math.max(1.5, Math.round(row.value / max * 1000) / 10) : 0)
}

export function barListSummary(title: string, rows: readonly BarRow[], unit: string): string {
  if (!rows.length) return `${title}：暂无数据`
  return `${title}：${rows.map(row => `${row.label} ${row.display ?? `${formatCount(row.value)} ${unit}`}`).join('，')}`
}

/** One period of SeriesColumns; `title` is the tooltip's title pill (defaults to `label`). */
export type SeriesColumn = { label: string; title?: string; first: number; second: number }

/** One category of PairedBars: the two series' counts (null when unknown). */
export type PairedRow = { label: string; first: number | null; second: number | null }

/** Column heights (0–100) on one shared scale for both series. */
export function seriesHeights(columns: readonly SeriesColumn[]): { first: number; second: number }[] {
  const max = maxCount(columns.flatMap(column => [column.first, column.second]))
  const height = (value: number) => max > 0 && value > 0 ? Math.max(1.5, value / max * 100) : 0
  return columns.map(column => ({ first: height(column.first), second: height(column.second) }))
}

export function seriesSummary(title: string, series: readonly [string, string], columns: readonly SeriesColumn[]): string {
  const totals = columns.reduce((sum, column) => [sum[0] + column.first, sum[1] + column.second], [0, 0])
  if (!columns.length || totals[0] + totals[1] === 0) return `${title}：暂无数据`
  const peak = columns.reduce((best, column) => column.first + column.second > best.first + best.second ? column : best)
  return `${title}：${series[0]}共 ${formatCount(totals[0])}，${series[1]}共 ${formatCount(totals[1])}；最多的是 ${peak.title ?? peak.label}，${formatCount(peak.first + peak.second)}`
}
