import { useMemo } from 'react'
import { Chapter } from '../../report-shell/Chapter'
import { LeadText } from '../../report-shell/LeadText'
import { SummaryIndex } from '../../report-shell/SummaryIndex'
import { dualClosingLead, dualClosingQuestion, dualSummaryLines } from '../dual-chapters'
import { dualChapterTitle, type DualChapterProps } from './chapter-props'

/** 尾声: one line from the data, then the whole report on one page as an index. */
export function DualClosingChapter({ accountId, report, index, name }: DualChapterProps) {
  const lines = useMemo(() => dualSummaryLines(report, name), [report, name])
  return <Chapter id="closing" index={index} title={dualChapterTitle('closing')} accent="quantity"
    question={dualClosingQuestion(report, name)} lead={<LeadText text={dualClosingLead(report, name)} />}>
    {lines.length > 0 && <SummaryIndex accountId={accountId} label="一页看完" lines={lines} />}
  </Chapter>
}
