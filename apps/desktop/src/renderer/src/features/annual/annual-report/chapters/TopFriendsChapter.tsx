import { useMemo } from 'react'
import { Chapter, Figure, Missing } from '../../report-shell/Chapter'
import { LeadText } from '../../report-shell/LeadText'
import { formatNumber, withUnit } from '../../report-shell/report-format'
import { ReportPerson, WithPersonName } from '../../report-shell/ReportPerson'
import { rankListLabel, spanWord, topFriendLead, topFriendRows } from '../annual-chapters'
import { annualChapterTitle, type AnnualChapterProps } from './chapter-props'

type Row = ReturnType<typeof topFriendRows>[number]

/** 聊得最多的人: the top three in ruled columns, then 4–10 as leader lines with 我发 / TA发. */
export function TopFriendsChapter({ accountId, report, index }: AnnualChapterProps) {
  const rows = useMemo(() => topFriendRows(report), [report])
  const top = rows[0]
  return <Chapter id="top-friends" index={index} title={annualChapterTitle('top-friends')} accent="people" question={`${spanWord(report)}你和谁聊得最多？`}
    hint="按你和每位好友的私聊消息总数排序，你发的和 TA 发的都算。"
    headline={top && <ReportPerson accountId={accountId} username={top.conversationId} reportedName={top.displayName} size="xl" detail={withUnit(top.messages, '条消息')} />}
    lead={top
      ? <WithPersonName accountId={accountId} username={top.conversationId} reportedName={top.displayName}>{name => <LeadText text={topFriendLead(name, top, report.overview.totalMessages)} />}</WithPersonName>
      : <Missing>这段时间没有和好友的私聊消息。</Missing>}>
    {top && <>
      <ol className="report-podium" aria-label="前三名">
        {rows.slice(0, 3).map(row => <li key={row.conversationId} data-rank={row.rank}>
          <span className="report-podium-rank" aria-hidden="true">{row.rank}</span>
          <ReportPerson accountId={accountId} username={row.conversationId} reportedName={row.displayName} />
          <Figure size="figure" value={formatNumber(row.messages)} unit="条" />
          <SentReceived row={row} />
        </li>)}
      </ol>
      {rows.length > 3 && <ol className="report-leader-list report-rank-list" start={4} aria-label={rankListLabel(rows)}>
        {rows.slice(3).map(row => <li key={row.conversationId} className="ui-leaders">
          <span className="report-leader-key">
            <span className="report-leader-index" aria-hidden="true">{String(row.rank).padStart(2, '0')}</span>
            <ReportPerson accountId={accountId} username={row.conversationId} reportedName={row.displayName} size="xs" />
          </span>
          <span className="ui-leader" aria-hidden="true" />
          <span className="report-leader-value">
            <small className="report-rank-split">我发 {formatNumber(row.sent)} · TA发 {formatNumber(row.received)}</small>
            <strong>{withUnit(row.messages, '条')}</strong>
          </span>
        </li>)}
      </ol>}
    </>}
  </Chapter>
}

/** A thin bar as long as the row's share of the leader, split into 我发 and TA发, with both counts printed. */
function SentReceived({ row }: { row: Row }) {
  return <span className="report-sent-received">
    <span className="report-split" aria-hidden="true">
      <span style={{ width: `${row.barPercent}%` }}><span style={{ width: `${row.sentPercent}%` }} /></span>
    </span>
    <small>我发 {formatNumber(row.sent)} · TA发 {formatNumber(row.received)}</small>
  </span>
}
