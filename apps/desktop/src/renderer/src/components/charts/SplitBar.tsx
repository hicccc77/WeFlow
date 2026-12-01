import { formatCount, type ChartAccent } from './chart-scale'
import { splitShareLabels, splitShares, splitSummary, type SplitSide } from './comparison-layout'
import './charts.css'
import './comparison-charts.css'

/**
 * One thin track split between two sides (我 vs 好友). The labels above carry each side's
 * share and count, so the reading never depends on colour, hover or the track itself.
 */
export function SplitBar({ title, first, second, accent }: { title: string; first: SplitSide; second: SplitSide; accent?: ChartAccent }) {
  // Whole percents size the track; the printed shares follow the report's percent rule.
  const shares = splitShares(first.value, second.value)
  const labels = splitShareLabels(first.value, second.value)
  const side = (item: SplitSide, share: string | undefined) => <>
    <span className="chart-split-name">{item.label}</span>
    {share !== undefined && <strong>{share}</strong>}
    {share !== undefined && <span className="chart-split-dot">·</span>}
    <span className="chart-split-value">{item.display ?? formatCount(item.value)}</span>
  </>
  return <figure className="chart chart-split" role="img" aria-label={splitSummary(title, first, second)} data-accent={accent}>
    <div className="chart-split-labels" aria-hidden="true">
      <span><span className="chart-swatch" data-series="first" />{side(first, labels?.first)}</span>
      <span>{side(second, labels?.second)}<span className="chart-swatch" data-series="second" /></span>
    </div>
    <div className="chart-split-track" data-empty={shares ? undefined : 'true'} aria-hidden="true">
      {shares && first.value > 0 && <span data-series="first" style={{ flexGrow: Math.max(shares.first, 0.5) }} />}
      {shares && second.value > 0 && <span data-series="second" style={{ flexGrow: Math.max(shares.second, 0.5) }} />}
    </div>
  </figure>
}
