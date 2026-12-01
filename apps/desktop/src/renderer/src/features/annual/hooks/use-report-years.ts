import { useMemo } from 'react'
import { detailFailureCode } from '../../../detail-workflow'
import { AGGREGATE_CANCELED } from '../../analytics/aggregate-run'
import { useAggregateAnalysis } from '../../analytics/hooks/use-aggregate-analysis'
import { useAnalyticsPreferences } from '../../analytics/hooks/use-analytics-preferences'
import { fallbackYears, messagesPerYear, NO_YEAR_COUNTS, withCurrentYear, yearsWithData, type YearCounts } from '../report-period'

export type ReportYears = {
  /** Newest first. */
  years: number[]
  /**
   * 'loading' while the all-time count runs; 'fallback' lists every year since
   * 2011 when it cannot; 'canceled' when the user stopped that count (in the
   * friend picker or 私聊分析, which share it): nothing failed, and no year is
   * offered that may have no data.
   */
  status: 'loading' | 'ready' | 'fallback' | 'canceled'
  /** Messages per listed year and in all; unknown (empty) for the fallback list or a canceled count. */
  counts: YearCounts
  retry(): void
}

const ALL_TIME = { preset: 'all' } as const

/**
 * Years that have private messages, from the all-time 私聊分析 count. It uses
 * the same query key as 私聊分析 全部时间 (same exclusions), so whichever page
 * counts first, the other reuses the result.
 */
export function useReportYears({ accountId, accountEpoch }: { accountId: string; accountEpoch: number }): ReportYears {
  const preferences = useAnalyticsPreferences({ accountId, accountEpoch })
  const ready = !preferences.supported || preferences.query.isSuccess
  const analysis = useAggregateAnalysis({ accountId, accountEpoch, scope: 'private', range: ALL_TIME, excludedIds: preferences.excludedIds, enabled: ready })
  const report = analysis.report
  const countedAt = analysis.updatedAt
  const years = useMemo(() => report ? withCurrentYear(yearsWithData(report.daily), countedAt) : null, [report, countedAt])
  const counts = useMemo(() => report ? messagesPerYear(report.daily) : NO_YEAR_COUNTS, [report])
  const settledError = analysis.query.isError && !analysis.running && !analysis.loading
  const canceled = settledError && detailFailureCode(analysis.query.error, '') === AGGREGATE_CANCELED
  const failed = !analysis.supported || (preferences.supported && preferences.query.isError) || (settledError && !canceled)
  const retry = () => {
    if (preferences.supported && preferences.query.isError) void preferences.query.refetch()
    else analysis.rerun()
  }
  const found = foundYears()
  return { ...found, counts: found.status === 'ready' || found.status === 'loading' ? counts : NO_YEAR_COUNTS }

  function foundYears(): Omit<ReportYears, 'counts'> {
    if (years && !analysis.running) return { years, status: 'ready', retry }
    if (failed) return { years: fallbackYears(), status: 'fallback', retry }
    if (canceled) return { years: [], status: 'canceled', retry }
    return { years: years ?? [], status: 'loading', retry }
  }
}
