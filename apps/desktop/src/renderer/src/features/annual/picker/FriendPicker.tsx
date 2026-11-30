import { ErrorLogExport } from '../../../components/ErrorLogExport'
import { type ReportPeriod, type YearCounts } from '../report-period'
import { useMemo, useState } from 'react'
import { ArrowLeft, Search } from 'lucide-react'
import { useWorkspace } from '../../../app/workspace-context'
import { formatCount } from '../../../components/charts/chart-scale'
import { EmptyState } from '../../../components/ui/empty-state'
import { Select } from '../../../components/ui/select/Select'
import { detailFailureCode } from '../../../detail-workflow'
import { aggregateErrorView } from '../../analytics/aggregate-run'
import { AggregateProgressCard } from '../../analytics/components/aggregate/AggregateProgressCard'
import { friendSearchHint } from '../../analytics/friend-search'
import { useAggregateAnalysis } from '../../analytics/hooks/use-aggregate-analysis'
import { useAnalyticsPreferences } from '../../analytics/hooks/use-analytics-preferences'
import { useFriendSearch } from '../../analytics/hooks/use-friend-search'
import { parsePeriod, periodLabel, periodRange, periodSelectOptions, periodValue } from '../report-period'
import { ReportProgress, ReportUpgradeState } from '../report-shell/ReportRunStatus'
import { AnnualSettings } from '../home/AnnualSettings'
import { pickerFailureMessage } from '../report-shell/run-copy'
import { filterPickerRows, pickerRows } from './friend-picker'
import { FriendRankList } from './FriendRankList'
import '../report-shell/report-shell.css'

/**
 * 双人报告 friend picker (WeFlow's DualReportPage): the whole private ranking
 * of the chosen period from 私聊分析's count (same cache), searchable by name,
 * wxid or 微信号; the year can change here too. A row opens that friend's report.
 */
export function FriendPicker({ accountId, accountEpoch, period, years, counts, onPeriodChange, onBack, onPick }: {
  accountId: string
  accountEpoch: number
  period: ReportPeriod
  years: readonly number[]
  counts: YearCounts
  onPeriodChange(period: ReportPeriod): void
  onBack(): void
  onPick(conversationId: string, name: string): void
}) {
  const { remoteConversations } = useWorkspace()
  const [search, setSearch] = useState('')
  const friendSearch = useFriendSearch({ accountId, accountEpoch, search })
  const preferences = useAnalyticsPreferences({ accountId, accountEpoch })
  const ready = !preferences.supported || preferences.query.isSuccess
  const analysis = useAggregateAnalysis({ accountId, accountEpoch, scope: 'private', range: periodRange(period), excludedIds: preferences.excludedIds, enabled: ready })
  const loaded = useMemo(() => new Map(remoteConversations.filter(item => item.accountId === accountId).map(item => [item.id, item])), [accountId, remoteConversations])
  const rows = useMemo(() => analysis.report && !analysis.stale ? pickerRows(analysis.report.topConversations, loaded) : [], [analysis.report, analysis.stale, loaded])
  const visible = useMemo(() => filterPickerRows(rows, friendSearch.needle, friendSearch.matches), [rows, friendSearch.needle, friendSearch.matches])
  const options = useMemo(() => periodSelectOptions(years, period, counts), [years, period, counts])
  const searchHint = friendSearchHint(friendSearch.status)
  const failure = analysis.query.isError && !analysis.running && !analysis.loading ? aggregateErrorView(detailFailureCode(analysis.query.error, 'AGGREGATE_ANALYSIS_FAILED')) : null
  const listing = analysis.supported && failure === null && !(preferences.supported && preferences.query.isError) && !analysis.running && Boolean(analysis.report) && rows.length > 0
  const searching = friendSearch.needle.trim().length > 0
  const body = !analysis.supported || failure?.kind === 'upgrade' ? <ReportUpgradeState />
    : preferences.supported && preferences.query.isError ? <div className="analytics-error" role="alert">
      <p>读取排除名单失败，暂时无法列出好友。</p>
      <button type="button" className="analytics-button" onClick={() => { void preferences.query.refetch() }}>重试</button>
     <ErrorLogExport /></div>
    : analysis.running ? <ReportProgress><AggregateProgressCard progress={analysis.progress} onCancel={analysis.cancel} /></ReportProgress>
    : failure ? <div className={failure.kind === 'canceled' || failure.kind === 'busy' ? 'analytics-notice' : 'analytics-error'} data-tone={failure.kind === 'canceled' ? 'info' : undefined} role="alert">
      <p>{pickerFailureMessage(failure, period)}</p>
      {failure.kind !== 'canceled' && <details><summary>查看问题代码</summary><code>{failure.code}</code></details>}
      {failure.kind !== 'limit' && <button type="button" className="analytics-button" onClick={analysis.rerun}>重试</button>}
     {failure.kind!=='canceled'&&<ErrorLogExport error={failure.code}/>}</div>
    : !analysis.report ? <p className="analytics-hint" role="status">正在准备好友排行…</p>
    : !rows.length ? <EmptyState title={`${periodLabel(period)}没有私聊记录`} description="换个年份试试。" />
    : <FriendRankList accountId={accountId} accountEpoch={accountEpoch} rows={visible} directory={friendSearch.matches} periodLabel={periodLabel(period)}
      scope={JSON.stringify([periodValue(period), friendSearch.needle])} emptyLabel={friendSearch.status === 'searching' ? null : '没有匹配的好友。'} onPick={onPick} />
  return <div className="annual-picker">
    <div className="report-toolbar">
      <button type="button" className="analytics-button report-back" onClick={onBack}>
        <ArrowLeft size={14} aria-hidden="true" /><span className="report-back-label">返回</span>
      </button>
      <span className="report-toolbar-divider" aria-hidden="true" />
      <div className="report-toolbar-heading">
        <h1 className="report-toolbar-title">选择好友</h1>
        <span className="report-toolbar-dot" aria-hidden="true">·</span>
        <Select variant="quiet" size="lg" label="切换年份" value={periodValue(period)} options={options}
          onChange={value => onPeriodChange(parsePeriod(value))} />
      </div>
      <div className="report-toolbar-actions"><AnnualSettings /></div>
    </div>
    <div className="annual-picker-body">
      <div className="annual-picker-search">
        <label className="analytics-search">
          <Search size={16} aria-hidden="true" />
          <input type="search" aria-label="搜索好友" placeholder="搜索好友（名称或微信号）" value={search} onChange={event => setSearch(event.target.value)} />
        </label>
        {listing && <span className="annual-picker-total" role="status">{searching ? `找到 ${formatCount(visible.length)} 位` : `共 ${formatCount(rows.length)} 位`}</span>}
      </div>
      {listing && searchHint && <p className={friendSearch.status === 'truncated' ? 'analytics-notice annual-picker-hint' : 'analytics-hint annual-picker-hint'} role="status">{searchHint}</p>}
      {body}
    </div>
  </div>
}
