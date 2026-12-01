import { useWorkspace } from '../../../../app/workspace-context'
import { Chapter, Figure } from '../../report-shell/Chapter'
import { LeadText } from '../../report-shell/LeadText'
import { formatNumber } from '../../report-shell/report-format'
import { ReportPerson } from '../../report-shell/ReportPerson'
import { coverLead, coverQuestion } from '../dual-chapters'
import type { DualChapterProps } from './chapter-props'

/** Cover: 我 & the friend, the period and the total. */
export function CoverChapter({ accountId, report, index, name }: DualChapterProps) {
  const { selfUsername, activeAccount } = useWorkspace()
  return <Chapter id="cover" index={index} title="双人报告" accent="quantity"
    question={coverQuestion(report, name)}
    hint="只统计你和 TA 的私聊，你发的和 TA 发的都算；系统提示不算在内。"
    headline={<>
      <div className="report-cover-pair">
        <ReportPerson accountId={accountId} username={selfUsername || undefined} reportedName={activeAccount.name || '我'} size="xl" detail="我" />
        <span className="report-cover-amp" aria-hidden="true">&amp;</span>
        <ReportPerson accountId={accountId} username={report.conversationId} reportedName={name} size="xl" detail="好友" />
      </div>
      <Figure value={formatNumber(report.totals.messages)} unit="条" label="私聊消息" />
    </>}
    lead={<LeadText text={coverLead(report, name)} />} />
}
