import { SplitBar } from '../../../../components/charts/SplitBar'
import { Chapter, Missing } from '../../report-shell/Chapter'
import { LeadText } from '../../report-shell/LeadText'
import { withUnit } from '../../report-shell/report-format'
import { ReportPerson, WithPersonName } from '../../report-shell/ReportPerson'
import { balanceLead } from '../annual-chapters'
import { annualChapterTitle, type AnnualChapterProps } from './chapter-props'

/** 最有来有往的人: among friends with more than 50 messages each way, the closest sent/received split. */
export function BalanceChapter({ accountId, report, index }: AnnualChapterProps) {
  const friend = report.balancedFriend
  return <Chapter id="balance" index={index} title={annualChapterTitle('balance')} accent="people" question="和谁聊得最有来有往？"
    hint="只看双方都发过 50 条以上的好友，取收发最接近的一位：较少一方 ÷ 较多一方，越接近 100% 越平衡。"
    headline={friend && <ReportPerson accountId={accountId} username={friend.conversationId} reportedName={friend.displayName} size="xl" />}
    lead={friend
      ? <WithPersonName accountId={accountId} username={friend.conversationId} reportedName={friend.displayName}>{name => <LeadText text={balanceLead(name, friend)} />}</WithPersonName>
      : <Missing>还没有双方都发过 50 条以上消息的好友。</Missing>}>
    {friend && <SplitBar title="收发对比" first={{ label: '你发', value: friend.sent, display: withUnit(friend.sent, '条') }}
      second={{ label: 'TA 发', value: friend.received, display: withUnit(friend.received, '条') }} />}
  </Chapter>
}
