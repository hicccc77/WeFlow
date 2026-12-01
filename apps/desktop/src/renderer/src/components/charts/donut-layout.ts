import { formatCount } from './chart-scale.ts'

/** One donut slice; `tone` picks a categorical token (1–8) or the neutral 其他 tone. */
export type DonutSlice = { label: string; value: number; tone?: number | 'other' }
export type DonutSegment = DonutSlice & { share: number; dash: number; offset: number; tone: number | 'other' }

/** Number of categorical colour tokens (--chart-1 … --chart-8). */
export const CHART_TONES = 8

/** Share of a total as a percentage with one decimal; 0 when there is no total. */
export function sharePercent(part: number, total: number): number {
  return total > 0 && part > 0 ? Math.round(part / total * 1000) / 10 : 0
}

/**
 * Stroke-dash segments for a ring of the given circumference, starting at 12
 * o'clock and running clockwise. Each slice is shortened by `gap` so adjacent
 * slices are separated by the card surface; a lone slice closes the ring.
 * Non-positive values are dropped, never drawn as zero-width slivers.
 */
export function donutSegments(slices: readonly DonutSlice[], circumference: number, gap = 2): DonutSegment[] {
  const visible = slices.filter(slice => Number.isFinite(slice.value) && slice.value > 0)
  const total = visible.reduce((sum, slice) => sum + slice.value, 0)
  if (!(total > 0) || !(circumference > 0)) return []
  const spacing = visible.length > 1 ? gap : 0
  let start = 0
  return visible.map((slice, index) => {
    const length = slice.value / total * circumference
    const segment = {
      ...slice,
      tone: slice.tone ?? (index % CHART_TONES) + 1,
      share: sharePercent(slice.value, total),
      dash: Math.max(0.5, length - spacing),
      offset: -start
    }
    start += length
    return segment
  })
}

/** One-sentence accessible name: the total and the largest slices. */
export function donutSummary(title: string, slices: readonly DonutSlice[], unit = '条'): string {
  const visible = slices.filter(slice => Number.isFinite(slice.value) && slice.value > 0)
  const total = visible.reduce((sum, slice) => sum + slice.value, 0)
  if (!total) return `${title}：暂无数据`
  const parts = [...visible].sort((a, b) => b.value - a.value).slice(0, 3)
    .map(slice => `${slice.label} ${sharePercent(slice.value, total)}%`)
  return `${title}：共 ${formatCount(total)} ${unit}，${parts.join('、')}`
}
