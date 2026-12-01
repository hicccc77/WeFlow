import { useCallback, useMemo } from 'react'
import { ChartTooltip } from '../ui/tooltip/ChartTooltip'
import { heatLevel, maxCount, WEEKDAY_LABELS, weekdayHourSummary, type ChartAccent } from './chart-scale'
import { peakIndex } from './chart-hover'
import { heatCellTooltip } from './chart-tooltips'
import { useChartHover } from './use-chart-hover'
import '../ui/ui.css'
import './charts.css'

const HOUR_TICKS = [0, 3, 6, 9, 12, 15, 18, 21]
const GRID = { rows: 7, columns: 24, order: 'row-major' } as const

/** The printed hour tick closest to an hour (ticks every 3 hours, the last at 21). */
const nearestTick = (hour: number) => Math.min(21, Math.round(hour / 3) * 3)

/**
 * 7 × 24 activity grid, Monday on the first row. ←/→ step an hour and ↑/↓ a weekday; the
 * active cell's weekday label and nearest hour tick are emphasised like a crosshair.
 */
export function WeekdayHourHeatmap({ title, counts, accent }: { title: string; counts: readonly (readonly number[])[]; accent?: ChartAccent }) {
  const max = maxCount(counts.flat())
  const flat = useMemo(() => counts.flat(), [counts])
  const total = useMemo(() => flat.reduce((sum, count) => sum + (count > 0 ? count : 0), 0), [flat])
  const initialIndex = useMemo(() => peakIndex(flat), [flat])
  const content = useCallback((index: number) => {
    const day = Math.floor(index / 24), hour = index % 24
    const count = counts[day]?.[hour]
    return typeof count === 'number' ? heatCellTooltip(day, hour, count, total) : null
  }, [counts, total])
  const hover = useChartHover({ count: counts.length * 24, label: title, grid: GRID, initialIndex, content })
  const activeDay = hover.active !== null ? Math.floor(hover.active / 24) : null
  const activeTick = hover.active !== null ? nearestTick(hover.active % 24) : null
  return <figure className="chart chart-weekday-hour" data-accent={accent}>
    <div className="chart-surface" {...hover.surfaceProps}>
      <div className="chart-weekday-hour-grid" role="img" aria-label={weekdayHourSummary(title, counts)}>
        <span aria-hidden="true" />
        {Array.from({ length: 24 }, (_, hour) => <span key={`h${hour}`} className="chart-tick" aria-hidden="true"
          data-active={hour === activeTick ? 'true' : undefined}>{HOUR_TICKS.includes(hour) ? hour : ''}</span>)}
        {counts.map((row, day) => [
          <span key={`d${day}`} className="chart-tick chart-weekday-label" aria-hidden="true"
            data-active={day === activeDay ? 'true' : undefined}>{WEEKDAY_LABELS[day]}</span>,
          ...row.map((count, hour) => <span key={`${day}-${hour}`} className="chart-heat-cell" data-level={heatLevel(count, max)}
            {...hover.markProps(day * 24 + hour)} />)
        ])}
      </div>
    </div>
    <span className="ui-visually-hidden" aria-live="polite">{hover.liveText}</span>
    <HeatLegend />
    <ChartTooltip anchor={hover.anchor} visible={hover.visible} accent={accent} content={hover.content} />
  </figure>
}

/** 少 → 多 legend for the sequential scale. */
export function HeatLegend() {
  return <figcaption className="chart-legend" aria-hidden="true">
    <span>少</span>{[0, 1, 2, 3, 4].map(level => <span key={level} className="chart-heat-cell" data-level={level} />)}<span>多</span>
  </figcaption>
}
