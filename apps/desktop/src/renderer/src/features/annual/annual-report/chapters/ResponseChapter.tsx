import { BarList } from '../../../../components/charts/BarList'
import { Chapter, Figure } from '../../report-shell/Chapter'
import { LeadText } from '../../report-shell/LeadText'
import { formatDuration, withUnit } from '../../report-shell/report-format'
import { ReportPerson, WithPersonName } from '../../report-shell/ReportPerson'
import { fastestFriendLead, responseLead } from '../annual-chapters'
import type { AnnualChapterProps } from './chapter-props'

/** 回得多快: my average reply time against friends', and the friend I answer fastest. */
export function ResponseChapter({ accountId, report }: Omit<AnnualChapterProps, 'index'>) {
  const { mine, peer, fastestFriend } = report.response
  const rows = [
    ...(mine ? [{ label: '你回好友', value: mine.averageMs, display: formatDuration(mine.averageMs) }] : []),
    ...(peer ? [{ label: '好友回你', value: peer.averageMs, display: formatDuration(peer.averageMs) }] : [])
  ]
  return <Chapter id="response" title="回得多快" accent="time" question="你回消息有多快？"
    hint="对方发来消息后，你紧接着发的下一条算一次回复，间隔不超过 24 小时；好友回你按同样的方法算。最快的好友只看你回复过至少 10 次的人。"
    headline={mine ? <Figure size="large" value={formatDuration(mine.averageMs)} label="你的平均回复用时" /> : undefined}
    lead={<>
      <LeadText text={responseLead(report.response, '好友')} />
      {fastestFriend && <WithPersonName accountId={accountId} username={fastestFriend.conversationId} reportedName={fastestFriend.displayName}>
        {name => <LeadText text={fastestFriendLead(name, fastestFriend)} />}
      </WithPersonName>}
    </>}>
    {rows.length > 0 && <BarList title="平均回复用时" rows={rows} accent="time" />}
    {fastestFriend && <p className="ui-leaders report-leader-row">
      <span className="report-leader-key">
        <span className="report-leader-label">你回得最快</span>
        <ReportPerson accountId={accountId} username={fastestFriend.conversationId} reportedName={fastestFriend.displayName} size="xs" />
      </span>
      <span className="ui-leader" aria-hidden="true" />
      <span className="report-leader-value">平均 {formatDuration(fastestFriend.averageMs)} · 共 {withUnit(fastestFriend.replies, '次')}</span>
    </p>}
  </Chapter>
}
