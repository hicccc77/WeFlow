/** Pure path and summary helpers for the Sparkline. */
import { formatCount } from './chart-scale.ts'

/** One point of a sparkline; `title` names it in the summary (“2025年3月”), else `label`. */
export type SparkPoint = { label: string; value: number | null; title?: string }

/** Keeps the 1.5 px stroke inside the box at the peak and the floor. */
const INSET = 1.5
const round = (value: number) => Math.round(value * 100) / 100
const valid = (value: number | null | undefined) => typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0

/**
 * A line through the values spread evenly across `width`, scaled so the largest value
 * touches the top, and the same line closed down to the floor as the area under it. A
 * single value is drawn as a level line across the whole width; no values, no paths.
 */
export function sparklinePaths(values: readonly (number | null | undefined)[], width: number, height: number): { line: string; area: string } {
  if (!values.length || !(width > 0) || !(height > 0)) return { line: '', area: '' }
  const counts = values.map(valid)
  const max = Math.max(...counts)
  const inset = Math.min(INSET, height / 2)
  const y = (value: number) => round(max > 0 ? height - inset - value / max * (height - inset * 2) : height - inset)
  const points = counts.length === 1
    ? [[0, y(counts[0])], [width, y(counts[0])]]
    : counts.map((value, index) => [round(index / (counts.length - 1) * width), y(value)])
  const line = points.map(([x, top], index) => `${index ? 'L' : 'M'}${x} ${top}`).join(' ')
  const first = points[0][0], last = points[points.length - 1][0]
  return { line, area: `${line} L${last} ${height} L${first} ${height} Z` }
}

/** “每月消息：最多在 2025年3月，1,203 条”. */
export function sparklineSummary(title: string, points: readonly SparkPoint[], unit = '条'): string {
  let peak: SparkPoint | null = null
  for (const point of points) if (valid(point.value) > (peak ? valid(peak.value) : 0)) peak = point
  if (!peak) return `${title}：暂无数据`
  return `${title}：最多在 ${peak.title ?? peak.label}，${formatCount(peak.value)} ${unit}`
}
