import { useMemo, type CSSProperties } from 'react'
import type { ChartAccent } from './chart-scale'
import { TIMELINE_MIN_WIDTH_PX, timelineLayout, timelineSummary, type TimelineDate, type TimelineLane, type TimelinePinInput, type TimelineSpanInput } from './timeline-layout'
import { useElementWidth } from './use-element-width'
import './charts.css'
import './comparison-charts.css'

const LANES: readonly TimelineLane[] = ['primary', 'secondary']
const NO_PINS: readonly TimelinePinInput[] = []

/**
 * A date axis with runs of days (streaks) as labelled segments and single days as pins.
 * The primary lane is 10 px, the secondary 6 px; every label is printed, so there is no hover.
 */
export function TimelineRibbon({ title, start, end, spans, pins = NO_PINS, accent, className }: {
  title: string
  /** The axis range, inclusive: 'YYYY-MM-DD' or Unix milliseconds (read as the local day). */
  start: TimelineDate
  end: TimelineDate
  spans: readonly TimelineSpanInput[]
  pins?: readonly TimelinePinInput[]
  accent?: ChartAccent
  className?: string
}) {
  // Axis labels are fitted to the measured ribbon, so none hangs past its end.
  const [measure, width] = useElementWidth(TIMELINE_MIN_WIDTH_PX)
  const layout = useMemo(() => timelineLayout({ start, end, spans, pins, width }), [start, end, spans, pins, width])
  if (!layout.days) return <p className="chart-empty">暂无数据</p>
  const lanes = LANES.map(lane => ({ lane, spans: layout.spans.filter(span => span.lane === lane) })).filter(lane => lane.spans.length > 0)
  return <figure ref={measure} className={`chart chart-timeline ${className ?? ''}`} data-accent={accent}>
    <div className="chart-timeline-plot" role="img" aria-label={timelineSummary(title, layout)}>
      <div className="chart-timeline-ticks">
        {layout.ticks.map(tick => <span key={`${tick.label}-${tick.left}`} className="chart-timeline-tick" data-align={tick.align}
          style={{ left: `${tick.left}%` }}>{tick.label}</span>)}
      </div>
      {lanes.map(({ lane, spans: items }) => <div key={lane} className="chart-timeline-lane" data-lane={lane}>
        {items.map((span, index) => <div key={`${span.label}-${index}`} className="chart-timeline-item" data-align={span.align}
          style={{ '--timeline-left': `${span.left}%`, '--timeline-width': `${span.width}%` } as CSSProperties}>
          <span className="chart-timeline-label">{span.label}</span>
          <span className="chart-timeline-span" data-accent={span.accent} />
        </div>)}
      </div>)}
      {layout.pins.length > 0 && <div className="chart-timeline-pins">
        {layout.pins.map((pin, index) => <span key={`${pin.label}-${index}`} className="chart-timeline-pin" data-align={pin.align} data-accent={pin.accent}
          style={{ left: `${pin.left}%` }}>
          <i className="chart-timeline-dot" />
          <span>{pin.label}</span>
        </span>)}
      </div>}
    </div>
  </figure>
}
