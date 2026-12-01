import { Chapter, Figure, Missing } from '../../report-shell/Chapter'
import { LeadText } from '../../report-shell/LeadText'
import { formatNumber } from '../../report-shell/report-format'
import { PHRASE_TABS, phraseCount, phraseList, phrasesLead } from '../dual-chapters'
import { dualChapterTitle, type DualChapterProps } from './chapter-props'

/** Rows each column lists. */
const PHRASE_ROWS = 20

/**
 * 常用语: 共同 / 我的专属 / TA的专属 as three ruled columns, ranked with visible counts.
 * Every list is always on the page, so reading and exported images show the same.
 */
export function DualPhrasesChapter({ report, index, name }: DualChapterProps) {
  const top = report.phrases.shared[0]
  return <Chapter id="phrases" index={index} title={dualChapterTitle('phrases')} accent="quantity" question="你们最常说的话是什么？"
    hint="整条文字消息完全相同才算同一句（2–20 个字）。专属：同一句话至少说过 2 次，并且四分之三以上是这一方说的。"
    headline={top && <Figure size="large" value={`「${top.text}」`} unit={`${formatNumber(top.mine + top.peer)} 次`} />}
    lead={<LeadText text={phrasesLead(report.phrases, name)} />}>
    <div className="report-phrase-columns">
      {PHRASE_TABS.map(column => {
        const list = phraseList(report.phrases, column.id).slice(0, PHRASE_ROWS)
        return <section key={column.id} className="report-phrase-column" aria-label={column.label}>
          <h3>{column.label}</h3>
          {list.length
            ? <ol className="report-leader-list report-phrase-list">
              {list.map((phrase, rank) => <li key={phrase.text} className="ui-leaders">
                <span className="report-leader-key">
                  <span className="report-leader-index" aria-hidden="true">{rank + 1}</span>
                  <span className="report-phrase-text">{phrase.text}</span>
                </span>
                <span className="ui-leader" aria-hidden="true" />
                <strong className="report-leader-count">{phraseCount(phrase, column.id)}</strong>
              </li>)}
            </ol>
            : <Missing>{column.empty}</Missing>}
        </section>
      })}
    </div>
  </Chapter>
}
