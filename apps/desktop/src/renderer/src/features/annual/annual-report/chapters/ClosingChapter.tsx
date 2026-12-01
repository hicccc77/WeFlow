import { useMemo } from 'react'
import { Chapter, Figure } from '../../report-shell/Chapter'
import { LeadText } from '../../report-shell/LeadText'
import { formatNumber } from '../../report-shell/report-format'
import { SummaryIndex } from '../../report-shell/SummaryIndex'
import { annualSummaryLines, boundedRangeLabel, closingLead, closingQuestion } from '../annual-chapters'
import { annualChapterTitle, type AnnualChapterProps } from './chapter-props'
import { MomentsChapter } from './MomentsChapter'

/** 尾声: one line from the data, then the whole report on one page as an index. */
export function ClosingChapter({ accountId, report, index }: AnnualChapterProps) {
  const lines = useMemo(() => annualSummaryLines(report), [report])
  const period = report.year !== null ? String(report.year) : report.allTime ? '历史以来' : boundedRangeLabel(report)
  const phrase = report.phrases[0]
  return <Chapter id="closing" index={index} title={annualChapterTitle('closing')} accent="quantity"
    question={closingQuestion(report)} headline={<Figure value={period} />} lead={<LeadText text={closingLead(report)} />}>
    <dl className="report-receipt">
      <div><dt>朋友圈发帖</dt><dd>{report.moments?.status === 'ok' ? formatNumber(report.moments.posts) : '未读取'}</dd></div>
      <div><dt>好友先开口</dt><dd>{formatNumber(report.initiative.startsPeer)}</dd></div>
      <div><dt>你最常说</dt><dd>{phrase ? `「${phrase.text}」` : '无重复短句'}</dd></div>
    </dl>
    {lines.length > 0 && <SummaryIndex accountId={accountId} label="一页看完" lines={lines} />}
    <MomentsChapter accountId={accountId} report={report} />
  </Chapter>
}
