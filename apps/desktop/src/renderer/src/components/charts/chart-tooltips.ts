/** Pure content builders for chart tooltips and the donut's centre readout. */
import { describeTooltipContent, type TooltipContent } from '../ui/tooltip/tooltip-content.ts'
import { formatCount, hourRangeLabel, WEEKDAY_LABELS, type BarDatum } from './chart-scale.ts'
import type { PairedRow, SeriesColumn } from './comparison-layout.ts'
import { sharePercent, type DonutSegment } from './donut-layout.ts'

const amount = (value: number | null | undefined, unit: string) => {
  const text = formatCount(value)
  return unit && typeof value === 'number' && Number.isFinite(value) ? `${text} ${unit}` : text
}

/** Title = the bar's pill (or its label); rows = its own breakdown, or one 消息 row. */
export function barTooltip(datum: BarDatum, unit: string, valueLabel?: string): TooltipContent {
  return {
    title: datum.title ?? datum.label,
    rows: datum.detail ?? [{ label: valueLabel ?? '消息', value: amount(datum.value, unit), swatch: 'ink' }]
  }
}

/** “2025年3月2日 周日” for an ISO calendar date; anything else is shown as is. */
export function calendarDateLabel(date: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date)
  if (!match) return date
  const [year, month, day] = match.slice(1).map(Number)
  const weekday = (new Date(Date.UTC(year, month - 1, day)).getUTCDay() + 6) % 7
  return `${year}年${month}月${day}日 ${WEEKDAY_LABELS[weekday]}`
}

/** One calendar day: its count, 没有消息 for an analysed empty day, or why it was not analysed. */
export function calendarTooltip(date: string, count: number, outside?: 'range' | 'future'): TooltipContent {
  const title = calendarDateLabel(date)
  if (count > 0) return { title, rows: [{ label: '消息', value: amount(count, '条'), swatch: 'ink' }] }
  if (outside === 'future') return { title, text: '还没到这一天' }
  return { title, text: outside === 'range' ? '不在所选时间内' : '没有消息' }
}

/** One weekday × hour cell: its count and its share of the whole grid. */
export function heatCellTooltip(weekday: number, hour: number, count: number, total: number): TooltipContent {
  return {
    title: `${WEEKDAY_LABELS[weekday] ?? ''} ${hourRangeLabel(hour)}`.trim(),
    rows: [
      { label: '消息', value: amount(count, '条'), swatch: 'ink' },
      { label: '占全部', value: `${sharePercent(count, total)}%` }
    ]
  }
}

export function seriesTooltip(column: SeriesColumn, series: readonly [string, string], unit: string): TooltipContent {
  return {
    title: column.title ?? column.label,
    rows: [
      { label: series[0], value: amount(column.first, unit), swatch: 'first' },
      { label: series[1], value: amount(column.second, unit), swatch: 'second' },
      { label: '合计', value: amount(column.first + column.second, unit) }
    ]
  }
}

/** Both series of one category, then the first series' share when both counts are known. */
export function pairedTooltip(row: PairedRow, series: readonly [string, string]): TooltipContent {
  const rows = [
    { label: series[0], value: formatCount(row.first), swatch: 'first' as const },
    { label: series[1], value: formatCount(row.second), swatch: 'second' as const }
  ]
  const known = typeof row.first === 'number' && typeof row.second === 'number' && row.first + row.second > 0
  return { title: row.label, rows: known ? [...rows, { label: `${series[0]}占`, value: `${sharePercent(row.first!, row.first! + row.second!)}%` }] : rows }
}

export function wordTooltip(term: string, count: number, rank: number): TooltipContent {
  return { title: `第 ${rank} 名`, rows: [{ label: `「${term}」`, value: amount(count, '次') }] }
}

/** What the donut centre shows while a slice is active; the unit is already in the chart's centre label. */
export function donutReadout(segment: DonutSegment, unit: string): { value: string; label: string; text: string } {
  return {
    value: formatCount(segment.value),
    label: `${segment.label} · ${segment.share}%`,
    text: `${segment.label}：${amount(segment.value, unit)}，占 ${segment.share}%`
  }
}

/** One sentence for the live region: “周三 21:00–22:00：消息 312 条，占全部 1.2%”. */
export function tooltipText(content: TooltipContent): string {
  return describeTooltipContent(content)
}
