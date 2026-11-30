import { Chapter, Figure, Missing } from '../../report-shell/Chapter'
import { LeadText } from '../../report-shell/LeadText'
import { formatDuration } from '../../report-shell/report-format'
import { responseVerdict } from '../../annual-report/annual-chapters'
import { replyFacts, type ReplySide } from '../dual-chapters'
import { dualChapterTitle, type DualChapterProps } from './chapter-props'

/** 回复速度: 你回 TA and TA 回你 side by side, each with its average, fastest, slowest and count. */
export function DualResponseChapter({ report, index, name }: DualChapterProps) {
  const { mine, peer } = report.response
  const verdict = responseVerdict(mine?.averageMs ?? null, peer?.averageMs ?? null, name)
  return <Chapter id="response" index={index} title={dualChapterTitle('response')} accent="time" question="你们回对方有多快？"
    hint="一方发来消息后，另一方紧接着发的下一条算一次回复，间隔不超过 24 小时。"
    headline={mine ? <Figure size="large" value={formatDuration(mine.averageMs)} label={`你回 ${name} 的平均用时`} /> : undefined}
    lead={mine || peer
      ? <LeadText text={verdict ?? (mine ? `还没有 ${name} 回复你的记录。` : `还没有你回复 ${name} 的记录。`)} />
      : <Missing>没有足够的回复记录。</Missing>}>
    {(mine || peer) && <div className="report-columns report-reply-sides">
      <ReplySideColumn title={`你回 ${name}`} side={mine} />
      <ReplySideColumn title={`${name} 回你`} side={peer} />
    </div>}
  </Chapter>
}

function ReplySideColumn({ title, side }: { title: string; side: ReplySide | null }) {
  const facts = replyFacts(side)?.filter(fact => fact.label !== '平均')
  return <section className="report-reply-side" aria-label={title}>
    <h3>{title}</h3>
    {side && facts
      ? <>
        <Figure size="figure" value={formatDuration(side.averageMs)} label="平均用时" />
        <ul className="report-leader-list">
          {facts.map(fact => <li key={fact.label} className="ui-leaders">
            <span className="report-leader-label">{fact.label}</span>
            <span className="ui-leader" aria-hidden="true" />
            <strong className="report-leader-count">{fact.value}</strong>
          </li>)}
        </ul>
      </>
      : <Missing>没有回复记录。</Missing>}
  </section>
}
