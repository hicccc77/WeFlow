import { useMemo } from 'react'
import { WordCloud } from '../../../../components/charts/WordCloud'
import { Chapter, Figure, Missing } from '../../report-shell/Chapter'
import { LeadText } from '../../report-shell/LeadText'
import { formatNumber, withUnit } from '../../report-shell/report-format'
import { phraseLead } from '../annual-chapters'
import { annualChapterTitle, type AnnualChapterProps } from './chapter-props'

/** 你的口头禅: the top ten with visible counts (they appear in exports), beside the cloud of every phrase. */
export function PhrasesChapter({ report, index }: AnnualChapterProps) {
  const phrases = report.phrases
  const terms = useMemo(() => phrases.map(item => ({ term: item.text, count: item.count })), [phrases])
  const top = phrases[0]
  return <Chapter id="phrases" index={index} title={annualChapterTitle('phrases')} accent="quantity"
    question={report.year !== null ? '这一年你最常说的话是什么？' : '你最常说的话是什么？'}
    hint="只看你发出的文字消息（含引用回复里的文字），整条消息完全相同才算同一句；2–20 个字，至少出现 2 次。每位好友只取最常见的 100 句再合计，次数是近似值。"
    headline={top && <Figure size="large" value={`「${top.text}」`} unit={`${formatNumber(top.count)} 次`} />}
    lead={top ? <LeadText text={phraseLead(phrases)} /> : <Missing>没有重复出现 2 次以上的短句。</Missing>}>
    {top && <div className="report-columns report-phrases">
      <ol className="report-leader-list report-phrase-list" aria-label="最常说的短句">
        {phrases.slice(0, 10).map((item, rank) => <li key={item.text} className="ui-leaders">
          <span className="report-leader-key">
            <span className="report-leader-index" aria-hidden="true">{rank + 1}</span>
            <span className="report-phrase-text">{item.text}</span>
          </span>
          <span className="ui-leader" aria-hidden="true" />
          <strong className="report-leader-count">{withUnit(item.count, '次')}</strong>
        </li>)}
      </ol>
      <WordCloud title="口头禅词云" terms={terms} emptyText="没有重复的短句。" />
    </div>}
  </Chapter>
}
