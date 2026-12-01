import { detailFailureCode } from '../../../detail-workflow'
import { aggregateErrorView, type AggregateErrorView } from '../../analytics/aggregate-run'
import { useAggregateAnalysis } from '../../analytics/hooks/use-aggregate-analysis'
import { useAnalyticsPreferences } from '../../analytics/hooks/use-analytics-preferences'
import { periodRange, type ReportPeriod } from '../report-period'

export type ReportPhase = 'upgrade' | 'preferences-error' | 'preparing' | 'loading' | 'running' | 'failed' | 'ready'

/**
 * One 年度报告 (scope 'annual', minus the 排除好友 list like 私聊分析) or one
 * friend's 双人报告 (scope 'dual'). The last one generated for the period is
 * shown again ('loading' while it is read back); otherwise it runs through the
 * stepwise aggregate as soon as it is shown. 重新生成 always counts afresh.
 */
export function useReportRun<S extends 'annual' | 'dual'>({ accountId, accountEpoch, scope, period, conversationId = '' }: {
  accountId: string
  accountEpoch: number
  scope: S
  period: ReportPeriod
  conversationId?: string
}) {
  const preferences = useAnalyticsPreferences({ accountId, accountEpoch })
  const usesExclusions = scope === 'annual'
  const preferencesFailed = usesExclusions && preferences.supported && preferences.query.isError
  const ready = !usesExclusions || !preferences.supported || preferences.query.isSuccess
  const analysis = useAggregateAnalysis({
    accountId, accountEpoch, scope, conversationId, range: periodRange(period),
    excludedIds: usesExclusions ? preferences.excludedIds : undefined, enabled: ready
  })
  const failure: AggregateErrorView | null = analysis.query.isError && !analysis.running && !analysis.loading
    ? aggregateErrorView(detailFailureCode(analysis.query.error, 'AGGREGATE_ANALYSIS_FAILED')) : null
  const phase: ReportPhase = !analysis.supported || failure?.kind === 'upgrade' ? 'upgrade'
    : preferencesFailed ? 'preferences-error'
    : analysis.running ? 'running'
    : analysis.loading ? 'loading'
    : failure ? 'failed'
    : analysis.report ? 'ready'
    : 'preparing'
  return {
    phase, failure,
    /** The period this run counts (the failure copy names 全部时间). */
    period,
    report: analysis.report,
    /** When the shown report was generated, possibly in an earlier session. */
    generatedAt: analysis.updatedAt,
    progress: analysis.progress,
    preferencesError: preferencesFailed ? preferences.query.error : null,
    cancel: analysis.cancel,
    rerun: analysis.rerun,
    retryPreferences: () => { void preferences.query.refetch() }
  }
}

export type ReportRun<S extends 'annual' | 'dual'> = ReturnType<typeof useReportRun<S>>
