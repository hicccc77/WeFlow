import { WeekdayHourHeatmap } from '../../../components/charts/WeekdayHourHeatmap'
import { weekdayHourMatrix } from '../../../components/charts/chart-scale'
import { Missing } from './Chapter'

/** The 7 × 24 heatmap in the time ink with its 少 → 多 legend; a malformed matrix shows a short note instead. */
export function RhythmHeatmap({ title, counts }: { title: string; counts: readonly (readonly number[])[] }) {
  const matrix = weekdayHourMatrix(counts)
  if (!matrix) return <Missing>没有可以显示的时段数据。</Missing>
  return <div className="report-heatmap"><WeekdayHourHeatmap title={title} counts={matrix} accent="time" /></div>
}
