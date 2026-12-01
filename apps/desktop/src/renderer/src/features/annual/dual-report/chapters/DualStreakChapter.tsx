import { StatTile, StatTiles } from '../../../../components/charts/StatTile'
import { TimelineRibbon } from '../../../../components/charts/TimelineRibbon'
import { Chapter, Figure, Missing } from '../../report-shell/Chapter'
import { LeadText } from '../../report-shell/LeadText'
import { dateLabel, dateSpanLabel, formatNumber, reportDayRange, shortDateLabel, withUnit } from '../../report-shell/report-format'
import { busiestDayLead, streakLead } from '../dual-chapters'
import { dualChapterTitle, type DualChapterProps } from './chapter-props'

/** 连续与高峰: the longest run of days you both talked on and the busiest day, on a timeline of the period. */
export function DualStreakChapter({ report, index }: DualChapterProps) {
  const { streak, busiestDay } = report
  const range = reportDayRange(report, report.totals.firstMessageUnixMs, report.totals.lastMessageUnixMs)
  const spans = streak ? [{ start: streak.startDate, end: streak.endDate, label: `连续 ${withUnit(streak.days, '天')}`, accent: 'quantity' as const }] : []
  const pins = busiestDay ? [{ date: busiestDay.date, label: `${shortDateLabel(busiestDay.date, report.year)} · ${withUnit(busiestDay.messages, '条')}` }] : []
  return <Chapter id="streak" index={index} title={dualChapterTitle('streak')} accent="time" question="你们最长连续聊了几天？"
    hint="每天至少有一条消息才算连续，谁发的都算，至少 2 天才算。"
    headline={streak ? <Figure value={formatNumber(streak.days)} unit="天" label="连续聊天" /> : undefined}
    lead={<>
      {streak ? <LeadText text={streakLead(streak)} /> : <Missing>你们没有连续 2 天以上都聊天的记录。</Missing>}
      {busiestDay && <LeadText text={busiestDayLead(busiestDay)} />}
    </>}>
    {range && (spans.length > 0 || pins.length > 0) && <TimelineRibbon title="连续与高峰" start={range.start} end={range.end} spans={spans} pins={pins} accent="time" />}
    <StatTiles label="连续与高峰">
      {streak && <StatTile label="最长连续聊天" value={formatNumber(streak.days)} unit="天" accent="time" hint={dateSpanLabel(streak.startDate, streak.endDate)} />}
      {busiestDay && <StatTile label="聊得最多的一天" value={formatNumber(busiestDay.messages)} unit="条" accent="time" hint={dateLabel(busiestDay.date)} />}
      <StatTile label="活跃天数" value={formatNumber(report.totals.activeDays)} unit="天" accent="time" />
    </StatTiles>
  </Chapter>
}
