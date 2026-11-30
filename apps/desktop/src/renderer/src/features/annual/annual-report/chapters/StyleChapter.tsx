import { Chapter } from '../../report-shell/Chapter'
import { InitiativeChapter } from './InitiativeChapter'
import { ResponseChapter } from './ResponseChapter'
import { annualChapterTitle, type AnnualChapterProps } from './chapter-props'

export function StyleChapter({ accountId, report, index }: AnnualChapterProps) {
  return <Chapter id="style" index={index} title={annualChapterTitle('style')} question="你怎样开启和回应对话？">
    <div className="report-style-columns">
      <InitiativeChapter accountId={accountId} report={report} />
      <ResponseChapter accountId={accountId} report={report} />
    </div>
  </Chapter>
}
