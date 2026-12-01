import { Moon } from 'lucide-react'
import { Chapter, Figure, Missing } from '../../report-shell/Chapter'
import { LeadText } from '../../report-shell/LeadText'
import { weekdayHourLabel } from '../../report-shell/report-format'
import { ReportPerson, WithPersonName } from '../../report-shell/ReportPerson'
import { RhythmHeatmap } from '../../report-shell/RhythmHeatmap'
import { nightCompanionLead, nightShareLine, peakLead } from '../annual-chapters'
import { annualChapterTitle, type AnnualChapterProps } from './chapter-props'

/** 什么时候最常聊天: the weekday × hour heatmap, its busiest slot, and who keeps you company at night. */
export function RhythmChapter({ accountId, report, index }: AnnualChapterProps) {
  const { peak } = report.heatmap
  const night = report.nightCompanion
  const share = nightShareLine(report)
  return <Chapter id="rhythm" index={index} title={annualChapterTitle('rhythm')} accent="time" question="你通常在什么时候聊天？"
    hint="按消息时间所在的星期和小时累计，你发的和收到的都算；深夜指 00:00–05:59。"
    headline={<Figure size="large" value="00:00–06:00" label={peak ? `一周最活跃时段 · ${weekdayHourLabel(peak.weekday, peak.hour)}` : undefined} />}
    lead={<LeadText text={peakLead(peak, '你')} />}>
    <RhythmHeatmap title="一周时段热力图" counts={report.heatmap.weekdayHourCounts} />
    {night
      ? <div className="ui-side-note report-night" data-accent="time">
        <Moon size={16} aria-hidden="true" />
        <ReportPerson accountId={accountId} username={night.conversationId} reportedName={night.displayName} size="sm" />
        <WithPersonName accountId={accountId} username={night.conversationId} reportedName={night.displayName}>
          {name => <LeadText text={`${nightCompanionLead(name, night)}${share ?? ''}`} />}
        </WithPersonName>
      </div>
      : <Missing>这段时间没有深夜（00:00–05:59）的私聊消息。</Missing>}
  </Chapter>
}
