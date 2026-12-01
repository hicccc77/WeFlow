import type { ReactNode } from 'react'
import type { ChartAccent } from './chart-scale'
import '../ui/ui.css'
import './charts.css'

/**
 * One figure of a stat strip: an accent tick, the label, the number with its unit set small
 * beside it, and an optional sub-line (a date span, a share).
 */
export function StatTile({ label, value, unit, hint, accent = 'quantity' }: {
  label: string
  value: ReactNode
  unit?: string
  hint?: ReactNode
  accent?: ChartAccent
}) {
  return <div className="chart-stat-tile" data-accent={accent}>
    <span className="ui-tick" data-accent={accent} aria-hidden="true" />
    <span className="chart-stat-label">{label}</span>
    <span className="chart-stat-value"><strong>{value}</strong>{unit && <span className="chart-stat-unit">{unit}</span>}</span>
    {hint && <small>{hint}</small>}
  </div>
}

/** A strip of StatTiles between two hairlines; wraps into rows on narrow widths. */
export function StatTiles({ label, children }: { label: string; children: ReactNode }) {
  return <div className="chart-stat-tiles" role="group" aria-label={label}>{children}</div>
}
