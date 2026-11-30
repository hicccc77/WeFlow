import { Chapter } from '../../report-shell/Chapter'
import { boundedRangeLabel } from '../annual-chapters'
import { annualChapterTitle, type AnnualChapterProps } from './chapter-props'

export function CoverChapter({ report, index }: AnnualChapterProps) {
  const period = report.year !== null ? String(report.year) : report.allTime ? '历史以来' : boundedRangeLabel(report)
  return <Chapter id="cover" index={index} title={annualChapterTitle('cover')} question={period} />
}
