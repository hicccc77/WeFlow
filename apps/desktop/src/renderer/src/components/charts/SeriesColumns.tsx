import { useCallback, useMemo, type CSSProperties } from 'react'
import { ChartTooltip } from '../ui/tooltip/ChartTooltip'
import { tickStep, type ChartAccent } from './chart-scale'
import { peakIndex } from './chart-hover'
import { seriesTooltip } from './chart-tooltips'
import { seriesHeights, seriesSummary, type SeriesColumn } from './comparison-layout'
import { useChartHover } from './use-chart-hover'
import { useElementWidth } from './use-element-width'
import '../ui/ui.css'
import './charts.css'
import './comparison-charts.css'

/** Width used until the first measurement. */
const FALLBACK_WIDTH = 600

/** Space between periods: 4 px, tightening as periods narrow so long ranges never overflow. */
const columnGap = (slot: number) => slot >= 24 ? 4 : slot >= 12 ? 2 : slot >= 5 ? 1 : 0

/**
 * Paired columns per period (我 vs TA) on one scale, with a legend; hovering, clicking or
 * arrowing through a period shows both counts and their total. `labelEvery` thins the axis
 * labels; narrow plots thin them further so they never collide, and a label may run wider
 * than its own column.
 */
export function SeriesColumns({ title, series, columns, unit = '条', labelEvery = 1, accent }: {
  title: string
  series: readonly [string, string]
  columns: readonly SeriesColumn[]
  unit?: string
  labelEvery?: number
  accent?: ChartAccent
}) {
  const heights = seriesHeights(columns)
  const initialIndex = useMemo(() => peakIndex(columns.map(column => column.first + column.second)), [columns])
  const [first, second] = series
  const content = useCallback((index: number) => columns[index] ? seriesTooltip(columns[index], [first, second], unit) : null, [columns, first, second, unit])
  const hover = useChartHover({ count: columns.length, label: title, initialIndex, content })
  const [measure, width] = useElementWidth(FALLBACK_WIDTH)
  const slot = width / Math.max(1, columns.length)
  const every = tickStep(columns.map(column => column.label), slot, labelEvery)
  if (!columns.length) return <p className="chart-empty">暂无数据</p>
  return <figure ref={measure} className="chart chart-series" data-accent={accent}>
    <figcaption className="chart-legend chart-series-legend" aria-hidden="true">
      <span className="chart-swatch" data-series="first" />{series[0]}<span className="chart-swatch" data-series="second" />{series[1]}
    </figcaption>
    <div className="chart-surface" {...hover.surfaceProps}>
      <div className="chart-series-plot" role="img" aria-label={seriesSummary(title, series, columns)}
        style={{ '--series-gap': `${columnGap(slot)}px` } as CSSProperties}>
        {columns.map((column, index) => <div key={`${column.label}-${index}`} className="chart-series-group" {...hover.markProps(index)}>
          <div className="chart-series-bars" data-anchor={index}>
            <span data-series="first" style={{ height: `${heights[index].first}%` }} />
            <span data-series="second" style={{ height: `${heights[index].second}%` }} />
          </div>
          <span className="chart-tick" data-edge={index === 0 ? 'start' : index === columns.length - 1 ? 'end' : undefined}>
            {index % every === 0 ? column.label : ''}
          </span>
        </div>)}
      </div>
    </div>
    <span className="ui-visually-hidden" aria-live="polite">{hover.liveText}</span>
    <ChartTooltip anchor={hover.anchor} visible={hover.visible} accent={accent} content={hover.content} />
  </figure>
}
