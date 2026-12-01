import { SplitBar } from '../../../../components/charts/SplitBar'
import { Chapter, Figure, Missing } from '../../report-shell/Chapter'
import { LeadText } from '../../report-shell/LeadText'
import { formatPercent, withUnit } from '../../report-shell/report-format'
import { ReportPerson, WithPersonName } from '../../report-shell/ReportPerson'
import { initiativeLead, topInitiatedLead } from '../annual-chapters'
import type { AnnualChapterProps } from './chapter-props'

/** 谁先开口: who starts conversations, me vs friends, and whom I reach out to most. */
export function InitiativeChapter({ accountId, report }: Omit<AnnualChapterProps, 'index'>) {
  const { startsMine, startsPeer, rateMine, topInitiated } = report.initiative
  return <Chapter id="initiative" title="谁先开口" accent="people" question="聊天通常是谁先开口？"
    hint="隔了 1 小时以上的第一条消息，算作一段对话的开始；这条消息是谁发的，就算谁先开口。"
    headline={rateMine !== null ? <Figure value={formatPercent(rateMine)} label="的对话由你开启" /> : undefined}
    lead={<>
      {rateMine !== null ? <LeadText text={initiativeLead(startsMine, startsPeer, rateMine, '好友')} /> : <Missing>没有足够的对话来判断谁先开口。</Missing>}
      {topInitiated && <WithPersonName accountId={accountId} username={topInitiated.conversationId} reportedName={topInitiated.displayName}>
        {name => <LeadText text={topInitiatedLead(name, topInitiated)} />}
      </WithPersonName>}
    </>}>
    {rateMine !== null && <SplitBar title="谁先开口" first={{ label: '你先开口', value: startsMine, display: withUnit(startsMine, '次') }}
      second={{ label: '好友先开口', value: startsPeer, display: withUnit(startsPeer, '次') }} />}
    {topInitiated && <p className="ui-leaders report-leader-row">
      <span className="report-leader-key">
        <span className="report-leader-label">你最常主动找</span>
        <ReportPerson accountId={accountId} username={topInitiated.conversationId} reportedName={topInitiated.displayName} size="xs" />
      </span>
      <span className="ui-leader" aria-hidden="true" />
      <span className="report-leader-value">你先开口 {withUnit(topInitiated.startsMine, '次')} · TA 先开口 {withUnit(topInitiated.startsPeer, '次')}</span>
    </p>}
  </Chapter>
}
