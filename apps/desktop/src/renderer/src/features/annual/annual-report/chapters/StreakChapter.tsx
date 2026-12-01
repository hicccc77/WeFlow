import { StatTile, StatTiles } from '../../../../components/charts/StatTile'
import { TimelineRibbon } from '../../../../components/charts/TimelineRibbon'
import type { TimelinePinInput, TimelineSpanInput } from '../../../../components/charts/timeline-layout'
import { Chapter, Figure, Missing } from '../../report-shell/Chapter'
import { LeadText } from '../../report-shell/LeadText'
import { dateLabel, dateSpanLabel, formatNumber, reportDayRange, shortDateLabel, withUnit } from '../../report-shell/report-format'
import { ReportPerson, WithPersonName } from '../../report-shell/ReportPerson'
import { accountStreakLead, busiestDayLead, streakLead } from '../annual-chapters'
import { annualChapterTitle, type AnnualChapterProps } from './chapter-props'

/** 连续与高峰: the longest daily run with one friend and my own run on a timeline of the period, plus the busiest day. */
export function StreakChapter({ accountId, report, index }: AnnualChapterProps) {
  const { streak, accountStreak, busiestDay } = report
  const top = busiestDay?.topFriend ?? null
  const range = reportDayRange(report, report.overview.firstMessageUnixMs, report.overview.lastMessageUnixMs)
  const timeline = (friendName: string) => {
    const spans: TimelineSpanInput[] = [
      ...(streak ? [{ start: streak.startDate, end: streak.endDate, label: `和 ${friendName} 连续 ${withUnit(streak.days, '天')}`, lane: 'primary' as const, accent: 'people' as const }] : []),
      ...(accountStreak ? [{ start: accountStreak.startDate, end: accountStreak.endDate, label: `每天都和好友聊过 ${withUnit(accountStreak.days, '天')}`, lane: 'secondary' as const, accent: 'time' as const }] : [])
    ]
    const pins: TimelinePinInput[] = busiestDay ? [{ date: busiestDay.date, label: `${shortDateLabel(busiestDay.date, report.year)} · ${withUnit(busiestDay.messages, '条')}`, accent: 'time' }] : []
    return range && (spans.length || pins.length)
      ? <TimelineRibbon title="连续与高峰" start={range.start} end={range.end} spans={spans} pins={pins} accent="time" />
      : null
  }
  return <Chapter id="streak" index={index} title={annualChapterTitle('streak')} accent="time" question="最长连续聊了多少天？"
    hint="连续：每天至少有一条消息，谁发的都算，至少 2 天才算。私聊最多的一天按当天全部私聊消息数算。"
    headline={streak && <>
      <Figure value={formatNumber(streak.days)} unit="天" label="和同一位好友连续聊天" />
      <ReportPerson accountId={accountId} username={streak.conversationId} reportedName={streak.displayName} />
    </>}
    lead={<>
      {streak
        ? <WithPersonName accountId={accountId} username={streak.conversationId} reportedName={streak.displayName}>{name => <LeadText text={streakLead(name, streak)} />}</WithPersonName>
        : <Missing>没有和同一位好友连续 2 天以上聊天的记录。</Missing>}
      {accountStreak && <LeadText text={accountStreakLead(accountStreak)} />}
      {busiestDay && (top
        ? <WithPersonName accountId={accountId} username={top.conversationId} reportedName={top.displayName}>{name => <LeadText text={busiestDayLead(busiestDay, name)} />}</WithPersonName>
        : <LeadText text={busiestDayLead(busiestDay, null)} />)}
    </>}>
    {streak
      ? <WithPersonName accountId={accountId} username={streak.conversationId} reportedName={streak.displayName}>{timeline}</WithPersonName>
      : timeline('')}
    {(streak || accountStreak || busiestDay) && <StatTiles label="连续与高峰">
      {streak && <StatTile label="和一位好友连续聊天" value={formatNumber(streak.days)} unit="天" accent="time" hint={dateSpanLabel(streak.startDate, streak.endDate)} />}
      {accountStreak && <StatTile label="每天都和好友聊过" value={formatNumber(accountStreak.days)} unit="天" accent="time" hint={dateSpanLabel(accountStreak.startDate, accountStreak.endDate)} />}
      {busiestDay && <StatTile label="私聊最多的一天" value={formatNumber(busiestDay.messages)} unit="条" accent="time" hint={dateLabel(busiestDay.date)} />}
    </StatTiles>}
  </Chapter>
}
