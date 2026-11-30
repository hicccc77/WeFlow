import { useMemo } from 'react'
import { BarList } from '../../../../components/charts/BarList'
import { StatTile, StatTiles } from '../../../../components/charts/StatTile'
import { dateLabel, formatNumber } from '../../report-shell/report-format'
import { Chapter, Figure } from '../../report-shell/Chapter'
import { LeadText } from '../../report-shell/LeadText'
import { categoryRows, overviewDirectionLine, overviewLead, overviewSpan, overviewTiles } from '../annual-chapters'
import { annualChapterTitle, type AnnualChapterProps } from './chapter-props'

/** 概览: the whole period on one page — the total, the strip, the first and last message, the message types. */
export function OverviewChapter({ report, index }: AnnualChapterProps) {
  const tiles = useMemo(() => overviewTiles(report), [report])
  const categories = useMemo(() => categoryRows(report.overview.categories), [report.overview.categories])
  const span = overviewSpan(report)
  const empty = report.overview.totalMessages === 0
  return <Chapter id="overview" index={index} title={annualChapterTitle('overview')} accent="quantity"
    question={report.year !== null ? `${report.year} 年，你的私聊都发生了什么？` : '这些年，你的私聊都发生了什么？'}
    hint="只算你和好友一对一的私聊，你发的和收到的都算；群聊、公众号、服务号、文件传输助手、微信团队和系统提示都不算在内。"
    headline={<Figure value={formatNumber(report.overview.totalMessages)} unit="条" label="私聊消息" />}
    lead={<><LeadText text={overviewLead(report)} />{!empty && <LeadText text={overviewDirectionLine(report)} />}</>}>
    {!empty && <>
      <StatTiles label="概览">
        {tiles.map(tile => <StatTile key={tile.label} label={tile.label} value={tile.value} unit={tile.unit} hint={tile.hint} accent={tile.accent} />)}
      </StatTiles>
      <div className="report-columns">
        {span && <div>
          <h3>第一条与最后一条</h3>
          <p className="report-span" role="img" aria-label={span.first === span.last ? `第一条和最后一条消息都在${dateLabel(span.first)}` : `第一条消息在${dateLabel(span.first)}，最后一条在${dateLabel(span.last)}`}>
            <span className="report-span-track" aria-hidden="true">
              <i className="report-span-dot" />{span.first !== span.last && <><span className="report-span-line" /><i className="report-span-dot" /></>}
            </span>
            <span className="report-span-dates" aria-hidden="true">
              <span>{dateLabel(span.first)}</span>{span.first !== span.last && <span>{dateLabel(span.last)}</span>}
            </span>
          </p>
        </div>}
        {categories.length > 0 && <div>
          <h3>消息类型</h3>
          <BarList title="消息类型" rows={categories} />
        </div>}
      </div>
    </>}
  </Chapter>
}
