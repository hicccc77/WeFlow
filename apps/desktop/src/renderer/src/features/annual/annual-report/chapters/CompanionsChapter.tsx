import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Chapter, Figure, Missing } from '../../report-shell/Chapter'
import { LeadText } from '../../report-shell/LeadText'
import { formatPercent, withUnit } from '../../report-shell/report-format'
import { ReportPerson, WithPersonName } from '../../report-shell/ReportPerson'
import { companionCells, companionChampion, companionLead, companionRuns, companionUnit, type CompanionCell } from '../annual-chapters'
import { annualChapterTitle, type AnnualChapterProps } from './chapter-props'

/** How many columns the grid lays out right now (it follows the page width), so a run line never crosses a row break. */
function useGridColumns(shown: boolean) {
  const list = useRef<HTMLOListElement>(null)
  const [columns, setColumns] = useState(0)
  useLayoutEffect(() => {
    const element = list.current
    if (!shown || !element) return
    const measure = () => setColumns(getComputedStyle(element).gridTemplateColumns.split(' ').filter(Boolean).length)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [shown])
  return [list, columns] as const
}

/** "3" + a small "月", "2023" + "年"; a cross-year "2024年3月" stays as it is. */
function PeriodLabel({ label }: { label: string }) {
  const match = /^(\d+)(月|年)$/.exec(label)
  return <span className="report-companion-period">{match ? <>{match[1]}<small>{match[2]}</small></> : label}</span>
}

/**
 * 每个月陪你最多的人: one cell per month (全部时间: per year) with the leader and their
 * share; a run of the same friend is joined by a line between their avatars.
 */
export function CompanionsChapter({ accountId, report, index }: AnnualChapterProps) {
  const cells = useMemo(() => companionCells(report), [report])
  const runs = useMemo(() => companionRuns(cells), [cells])
  const summary = useMemo(() => companionChampion(cells), [cells])
  const unit = companionUnit(report)
  const { champion } = summary
  const perYear = unit.count === '年'
  const [list, columns] = useGridColumns(cells.length > 0)
  return <Chapter id="companions" index={index} title={annualChapterTitle('companions')} accent="people"
    question={perYear ? '每一年陪你聊得最多的是谁？' : '每个月陪你聊得最多的是谁？'}
    hint={perYear
      ? '每一年里和你私聊消息最多的好友；占比是 TA 的消息数除以当年全部私聊消息数。'
      : '每个月里和你私聊消息最多的好友；占比是 TA 的消息数除以当月全部私聊消息数。'}
    headline={champion && (champion.wins >= 2 || summary.filled === 1
      ? <ReportPerson accountId={accountId} username={champion.conversationId} reportedName={champion.displayName} size="xl" detail={`${champion.wins} ${unit.count}排第一`} />
      : <Figure size="large" value={String(summary.distinct)} unit="位" label="不同的好友" />)}
    lead={champion
      ? <WithPersonName accountId={accountId} username={champion.conversationId} reportedName={champion.displayName}>{name => <LeadText text={companionLead(summary, name, unit)} />}</WithPersonName>
      : <Missing>这段时间没有私聊消息。</Missing>}>
    {cells.length > 0 && <ol ref={list} className="report-companions" data-per-year={perYear ? 'true' : undefined}>
      {cells.map((cell, cellIndex) => <CompanionItem key={cell.period} accountId={accountId} cell={cell} each={unit.each}
        continues={runs[cellIndex] && columns > 0 && cellIndex % columns !== 0} />)}
    </ol>}
  </Chapter>
}

function CompanionItem({ accountId, cell, each, continues }: { accountId: string; cell: CompanionCell; each: string; continues: boolean }) {
  return <li data-state={cell.state} data-continues={continues ? 'true' : undefined}>
    <PeriodLabel label={cell.label} />
    <span className="report-companion-rule" aria-hidden="true" />
    {cell.state === 'friend'
      ? <>
        <ReportPerson accountId={accountId} username={cell.conversationId} reportedName={cell.displayName} size="sm" />
        <small>{withUnit(cell.messages, '条')} · 占{each} {formatPercent(cell.share)}</small>
      </>
      : <small>{cell.state === 'future' ? '还没到' : '没有私聊'}</small>}
  </li>
}
