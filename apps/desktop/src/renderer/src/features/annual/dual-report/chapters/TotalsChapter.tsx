import { useMemo } from 'react'
import { SeriesColumns } from '../../../../components/charts/SeriesColumns'
import { StatTile, StatTiles } from '../../../../components/charts/StatTile'
import { Chapter, Figure } from '../../report-shell/Chapter'
import { LeadText } from '../../report-shell/LeadText'
import { formatNumber } from '../../report-shell/report-format'
import { VersusLedger } from '../../report-shell/VersusLedger'
import { hasWords, monthlySeries, totalsLead, versusRows } from '../dual-chapters'
import { dualChapterTitle, type DualChapterProps } from './chapter-props'

/** How 字数 counts; shown only beside a 字数 row. */
const WORDS_HINT = '字数：中文、日文、韩文每个字算 1 个，英文和数字每个连续的词算 1 个；只统计文字消息（含引用回复里的文字）。'

/** 聊天数据: 你 vs TA measure by measure, the active days and night messages, then month by month. */
export function TotalsChapter({ report, index, name }: DualChapterProps) {
  const rows = useMemo(() => versusRows(report), [report])
  const months = useMemo(() => monthlySeries(report), [report])
  return <Chapter id="totals" index={index} title={dualChapterTitle('totals')} accent="quantity" question="你们一共聊了多少？"
    hint={hasWords(report) ? WORDS_HINT : undefined}
    headline={<Figure value={formatNumber(report.totals.messages)} unit="条" label="消息" />}
    lead={<LeadText text={totalsLead(report, name)} />}>
    <VersusLedger title="聊天数据" peerName={name} rows={rows} />
    <StatTiles label="活跃天数与深夜消息">
      <StatTile label="活跃天数" value={formatNumber(report.totals.activeDays)} unit="天" accent="time" />
      <StatTile label="深夜消息" value={formatNumber(report.totals.nightMessages)} unit="条" accent="time" />
    </StatTiles>
    {months.length > 0 && <div className="report-monthly">
      <h3>每月：你 vs {name}</h3>
      <SeriesColumns title="每月消息" series={['你发', 'TA 发']} columns={months} labelEvery={Math.max(1, Math.ceil(months.length / 12))} />
    </div>}
  </Chapter>
}
