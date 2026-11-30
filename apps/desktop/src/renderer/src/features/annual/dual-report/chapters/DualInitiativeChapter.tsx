import { SplitBar } from '../../../../components/charts/SplitBar'
import { Chapter, Figure, Missing } from '../../report-shell/Chapter'
import { LeadText } from '../../report-shell/LeadText'
import { formatPercent, withUnit } from '../../report-shell/report-format'
import { initiativeLead } from '../../annual-report/annual-chapters'
import { dualChapterTitle, type DualChapterProps } from './chapter-props'

/** 谁先开口: conversations you started against those TA started. */
export function DualInitiativeChapter({ report, index, name }: DualChapterProps) {
  const { startsMine, startsPeer, rateMine } = report.initiative
  return <Chapter id="initiative" index={index} title={dualChapterTitle('initiative')} accent="people" question="你们之间通常是谁先开口？"
    hint="隔了 1 小时以上的第一条消息，算作一段对话的开始；这条消息是谁发的，就算谁先开口。"
    headline={rateMine !== null ? <Figure value={formatPercent(rateMine)} label="的对话由你开启" /> : undefined}
    lead={rateMine !== null ? <LeadText text={initiativeLead(startsMine, startsPeer, rateMine, name)} /> : <Missing>没有足够的对话来判断谁先开口。</Missing>}>
    {rateMine !== null && <SplitBar title="谁先开口" first={{ label: '你先开口', value: startsMine, display: withUnit(startsMine, '次') }}
      second={{ label: `${name} 先开口`, value: startsPeer, display: withUnit(startsPeer, '次') }} />}
  </Chapter>
}
