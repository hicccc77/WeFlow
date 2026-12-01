import { Chapter, Figure } from '../../report-shell/Chapter'
import { LeadText } from '../../report-shell/LeadText'
import { weekdayHourLabel } from '../../report-shell/report-format'
import { RhythmHeatmap } from '../../report-shell/RhythmHeatmap'
import { peakLead } from '../../annual-report/annual-chapters'
import { nightLead } from '../dual-chapters'
import { dualChapterTitle, type DualChapterProps } from './chapter-props'

/** 作息: when the two of you talk, with the busiest slot and the late-night count. */
export function DualRhythmChapter({ report, index }: DualChapterProps) {
  const { peak } = report.heatmap
  return <Chapter id="rhythm" index={index} title={dualChapterTitle('rhythm')} accent="time" question="你们通常在什么时候聊天？"
    hint="按消息时间所在的星期和小时累计，你发的和 TA 发的都算；深夜指 00:00–05:59。"
    headline={peak ? <Figure size="large" value={weekdayHourLabel(peak.weekday, peak.hour)} label="最常聊天的时段" /> : undefined}
    lead={<><LeadText text={peakLead(peak, '你们')} /><LeadText text={nightLead(report.totals.nightMessages)} /></>}>
    <RhythmHeatmap title="一周时段热力图" counts={report.heatmap.weekdayHourCounts} />
  </Chapter>
}
