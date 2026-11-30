import { useMemo } from 'react'
import { BarList } from '../../../../components/charts/BarList'
import { Chapter, Figure, Missing } from '../../report-shell/Chapter'
import { LeadText } from '../../report-shell/LeadText'
import { formatNumber, withUnit } from '../../report-shell/report-format'
import { ReportPerson } from '../../report-shell/ReportPerson'
import { momentsLead, postTypeRows } from '../annual-chapters'
import type { AnnualChapterProps } from './chapter-props'

/** 朋友圈: posts and their kinds, then who liked you most and whom you liked most, in three ruled columns. */
export function MomentsChapter({ accountId, report }: Omit<AnnualChapterProps, 'index'>) {
  const moments = report.moments?.status === 'ok' ? report.moments : null
  const types = useMemo(() => moments ? postTypeRows(moments.postTypes) : [], [moments])
  return <Chapter id="moments" title="朋友圈" accent="people"
    question={report.year !== null ? '这一年你在朋友圈留下了什么？' : '你在朋友圈留下了什么？'}
    hint="按发布时间统计；收到的赞只算你自己的朋友圈，点出的赞只算别人的朋友圈；排行不含你自己。"
    headline={moments && <Figure value={formatNumber(moments.posts)} unit="条" label="你发的朋友圈" />}
    lead={moments ? <LeadText text={momentsLead(moments)} /> : <Missing>没有读取到朋友圈数据。</Missing>}>
    {moments && <div className="report-columns report-moments">
      <div>
        <h3>发了什么</h3>
        {types.length ? <BarList title="朋友圈类型" rows={types} /> : <Missing>这段时间没有发朋友圈。</Missing>}
      </div>
      <LikeRanking accountId={accountId} title="给你点赞最多" items={moments.topLikers} empty="还没有人给你的朋友圈点赞。" />
      <LikeRanking accountId={accountId} title="你点赞最多" items={moments.topLikedAuthors} empty="你还没有给别人的朋友圈点过赞。" />
    </div>}
  </Chapter>
}

function LikeRanking({ accountId, title, items, empty }: { accountId: string; title: string; items: readonly { username: string; count: number }[]; empty: string }) {
  return <div>
    <h3>{title}</h3>
    {items.length
      ? <ol className="report-leader-list" aria-label={title}>
        {items.slice(0, 10).map(item => <li key={item.username} className="ui-leaders">
          <span className="report-leader-key"><ReportPerson accountId={accountId} username={item.username} size="xs" /></span>
          <span className="ui-leader" aria-hidden="true" />
          <strong className="report-leader-count">{withUnit(item.count, '个赞')}</strong>
        </li>)}
      </ol>
      : <Missing>{empty}</Missing>}
  </div>
}
