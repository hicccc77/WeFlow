/** Pure scale and summary helpers shared by the SVG/CSS chart primitives. */
import type { TooltipRow } from '../ui/tooltip/tooltip-content.ts'

/** Which ink a chart wears: counts (primary), time (indigo) or people (amber). */
export type ChartAccent = 'quantity' | 'time' | 'people'

/** Number of non-empty colour steps in the single-hue sequential scale. */
export const HEAT_LEVELS = 4

export const WEEKDAY_LABELS = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'] as const

/** A finite, non-negative count; anything else is treated as missing. */
export function countValue(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null
}

/**
 * Maps a count onto 0..HEAT_LEVELS: 0 only for no activity, otherwise at least
 * 1 so a single message is still visible. The square root keeps a few very
 * busy cells from washing out everything else.
 */
export function heatLevel(value: number | null | undefined, max: number): number {
  if (!value || value <= 0 || !(max > 0)) return 0
  const ratio = Math.sqrt(Math.min(value, max) / max)
  return Math.min(HEAT_LEVELS, Math.max(1, Math.ceil(ratio * HEAT_LEVELS)))
}

export function maxCount(values: readonly (number | null | undefined)[]): number {
  let max = 0
  for (const value of values) if (typeof value === 'number' && value > max) max = value
  return max
}

export function formatCount(value: number | null | undefined): string {
  return typeof value === 'number' && Number.isFinite(value) ? value.toLocaleString('zh-CN') : '未知'
}

/**
 * A 0..1 ratio as a whole percent ("23%"), or one decimal below 10% ("4.5%").
 * A part never rounds to the whole ("99%") nor to nothing: a non-zero share
 * below what one decimal shows is "<0.1%", never "0%" beside a non-zero count.
 */
export function formatShare(ratio: number): string {
  if (!Number.isFinite(ratio) || ratio <= 0) return '0%'
  const percent = ratio * 100
  if (percent >= 99.5 && ratio < 1) return '99%'
  if (percent < 0.05) return '<0.1%'
  return percent < 10 ? `${Math.round(percent * 10) / 10}%` : `${Math.round(percent)}%`
}

/** Rough width in px of an axis label at --text-tick (11 px): CJK about 1 em, digits and Latin about 0.6 em. */
export function tickLabelWidth(label: string): number {
  let width = 0
  for (const char of label) width += (char.codePointAt(0) ?? 0) >= 0x2e80 ? 11 : 6.5
  return width
}

/**
 * How many slots apart axis labels go: the smallest multiple of `labelEvery` that keeps the
 * widest label `gap` px clear of the next one when each slot is `slot` px wide.
 */
export function tickStep(labels: readonly string[], slot: number, labelEvery = 1, gap = 8): number {
  const every = Math.max(1, Math.floor(labelEvery))
  if (!(slot > 0) || !labels.length) return every
  const widest = labels.reduce((max, label) => Math.max(max, tickLabelWidth(label)), 0)
  return every * Math.max(1, Math.ceil((widest + gap) / (slot * every)))
}

export const hourLabel = (hour: number) => `${String(hour).padStart(2, '0')}:00`
export const hourRangeLabel = (hour: number) => `${hourLabel(hour)}–${hourLabel((hour + 1) % 24)}`

/**
 * One bar. `title` is the tooltip's title pill (defaults to `label`); `detail` replaces the
 * default single 消息 row with the bar's own breakdown.
 */
export type BarDatum = { label: string; value: number | null; title?: string; detail?: readonly TooltipRow[] }

/** One-sentence summary for a bar chart's accessible name. */
export function barChartSummary(title: string, bars: readonly BarDatum[]): string {
  const known = bars.filter(bar => bar.value !== null)
  if (!known.length) return `${title}：暂无数据`
  const total = known.reduce((sum, bar) => sum + (bar.value ?? 0), 0)
  if (total === 0) return `${title}：全部为 0`
  const peak = known.reduce((best, bar) => (bar.value ?? 0) > (best.value ?? 0) ? bar : best)
  return `${title}：共 ${formatCount(total)}，最高为 ${peak.label} ${formatCount(peak.value)}`
}

/** Validates a 7 × 24 weekday × hour matrix (Monday first); null when malformed. */
export function weekdayHourMatrix(value: unknown): number[][] | null {
  if (!Array.isArray(value) || value.length !== 7) return null
  const rows: number[][] = []
  for (const row of value) {
    if (!Array.isArray(row) || row.length !== 24) return null
    const counts = row.map(countValue)
    if (counts.some(count => count === null)) return null
    rows.push(counts as number[])
  }
  return rows
}

export function weekdayHourSummary(title: string, matrix: readonly (readonly number[])[]): string {
  let best = { day: 0, hour: 0, count: 0 }
  let total = 0
  matrix.forEach((row, day) => row.forEach((count, hour) => {
    total += count
    if (count > best.count) best = { day, hour, count }
  }))
  if (total === 0) return `${title}：暂无活跃记录`
  return `${title}：共 ${formatCount(total)} 条，最活跃在${WEEKDAY_LABELS[best.day]} ${hourRangeLabel(best.hour)}，${formatCount(best.count)} 条`
}
