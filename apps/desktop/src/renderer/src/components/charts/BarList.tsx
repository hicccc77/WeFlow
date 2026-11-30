import { formatCount, type ChartAccent } from './chart-scale'
import { barListSummary, barWidths, type BarRow } from './comparison-layout'
import './charts.css'
import './comparison-charts.css'

/**
 * Horizontal bars in the chart's ink with the label on the left and the exact value printed
 * at the end of each bar, so the numbers survive an image export.
 */
export function BarList({ title, rows, unit = '条', accent }: { title: string; rows: readonly BarRow[]; unit?: string; accent?: ChartAccent }) {
  const widths = barWidths(rows)
  if (!rows.length) return <p className="chart-empty">暂无数据</p>
  return <figure className="chart chart-bar-list" role="img" aria-label={barListSummary(title, rows, unit)} data-accent={accent}>
    {rows.map((row, index) => <div key={`${row.label}-${index}`} className="chart-bar-list-row" aria-hidden="true">
      <span className="chart-bar-list-label">{row.label}</span>
      <span className="chart-bar-list-track"><span className="chart-bar-list-fill" style={{ width: `${widths[index]}%` }} /></span>
      <span className="chart-bar-list-value">{row.display ?? `${formatCount(row.value)} ${unit}`}</span>
    </div>)}
  </figure>
}
