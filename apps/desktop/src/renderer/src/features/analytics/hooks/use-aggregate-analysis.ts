import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { useQuery, useQueryClient, type QueryClient, type QueryKey } from '@tanstack/react-query'
import type { AggregateScope, WeFlowLiteAggregateReport, WeFlowLiteAggregateRequest } from '../../../../../shared/aggregate-analysis'
import { aggregateRequestWindow, aggregateYearOptions, isAllTime, reportYear, sameRange, type AggregateRange } from '../aggregate-range'
import { exclusionsKey } from '../aggregate-exclusions'
import { AGGREGATE_CANCELED, createProgressStore, runAggregateAnalysis, savedAggregate, type AggregateEntry } from '../aggregate-run'

/** Progress of running analyses, keyed by the serialized query key. */
const progressStore = createProgressStore()
/** Keys whose next fetch counts afresh (重新分析, 重试) instead of showing the kept result. */
const freshRuns = new Set<string>()
/**
 * One controller (with its query key) per running key. The run is deliberately not tied to React
 * Query's own signal: that one aborts as soon as the panel unmounts, and a
 * tab switch or a visit to another page should not throw away minutes of
 * counting. 取消 aborts it explicitly.
 */
const runs = new Map<string, { controller: AbortController; queryKey: QueryKey }>()

const KEY = 'aggregate-analysis'
/** 群聊分析 and 双人报告 count one conversation; the other scopes span every eligible private chat. */
const targetsOne = (scope: AggregateScope) => scope === 'group' || scope === 'dual'
/** 私聊分析, 年度报告 and 我的足迹 leave out the user's 排除好友 list. */
const usesExclusions = (scope: AggregateScope) => scope === 'private' || scope === 'annual' || scope === 'footprint'
/** 年度报告 and 双人报告 are one-off results: another year's report never stands in for them. */
const isReportScope = (scope: AggregateScope) => scope === 'annual' || scope === 'dual'
/** Same account session, scope and target: an earlier range's report may stay visible, dimmed. */
const sameTarget = (a: QueryKey, b: QueryKey) => a[0] === b[0] && a[1] === b[1] && a[2] === b[2] && a[3] === b[3] && a[4] === b[4]

/**
 * Before a run starts, stop the ones nobody returns to, so they do not hold
 * Engine's few aggregate slots: every run of another account session and,
 * for a group, 年度报告 or 双人报告, the earlier one of the same kind the user
 * left. 私聊分析 keeps counting across tab and page switches. A stopped run is
 * reverted, not failed, so returning to it starts afresh.
 */
function supersedeRuns(client: QueryClient, queryKey: QueryKey, runKey: string) {
  for (const [key, run] of runs) {
    if (key === runKey) continue
    const otherSession = run.queryKey[1] !== queryKey[1] || run.queryKey[2] !== queryKey[2]
    const leftSameKind = queryKey[3] !== 'private' && run.queryKey[3] === queryKey[3]
    if (!otherSession && !leftSameKind) continue
    void client.cancelQueries({ queryKey: run.queryKey, exact: true })
    run.controller.abort()
  }
}

/**
 * One count-only aggregate (私聊分析, one group, 年度报告 or one friend's
 * 双人报告) for the chosen range. When its key is first shown it reads back the
 * last completed result of the same question, kept by Main across restarts,
 * and counts only when there is none; 重新分析 always counts afresh. Results
 * also stay cached in memory (reports for the whole app session).
 */
export function useAggregateAnalysis<S extends AggregateScope>({ accountId, accountEpoch, scope, conversationId = '', range, excludedIds = [], enabled }: {
  accountId: string
  accountEpoch: number
  scope: S
  conversationId?: string
  range: AggregateRange
  excludedIds?: readonly string[]
  enabled: boolean
}) {
  const client = useQueryClient()
  const api = window.weflowLite.analysis?.aggregate
  const supported = typeof api?.start === 'function' && typeof api.watch === 'function' && typeof api.cancel === 'function'
  // A year sends its 1 January offset with matching bounds, so the owner sees exactly that year.
  const { utcOffsetMinutes, fromUnixMs, toUnixMs } = aggregateRequestWindow(range)
  const target = targetsOne(scope) ? conversationId : ''
  const exclusions = usesExclusions(scope) ? excludedIds : []
  const exclusionPart = usesExclusions(scope) ? exclusionsKey(exclusions) : ''
  const oneOff = isReportScope(scope)
  const queryKey = useMemo(() => [KEY, accountId, accountEpoch, scope, target, fromUnixMs ?? null, toUnixMs ?? null, utcOffsetMinutes, exclusionPart] as const,
    [accountId, accountEpoch, scope, target, fromUnixMs, toUnixMs, utcOffsetMinutes, exclusionPart])
  const runKey = JSON.stringify(queryKey)
  const query = useQuery<AggregateEntry<S>>({
    queryKey,
    queryFn: async () => {
      const bridge = window.weflowLite.analysis?.aggregate
      if (!bridge) throw new Error('AGGREGATE_ANALYSIS_UNSUPPORTED')
      // 我的足迹's @我 spans every group and takes neither a target nor exclusions (Main rejects both).
      const request = (targetsOne(scope)
        ? { scope, conversationId: target, fromUnixMs, toUnixMs, utcOffsetMinutes }
        : usesExclusions(scope) ? { scope, excludedConversationIds: [...exclusions], fromUnixMs, toUnixMs, utcOffsetMinutes }
        : { scope, fromUnixMs, toUnixMs, utcOffsetMinutes }) as WeFlowLiteAggregateRequest & { scope: S }
      const fresh = freshRuns.delete(runKey)
      runs.get(runKey)?.controller.abort()
      const controller = new AbortController()
      runs.set(runKey, { controller, queryKey })
      try {
        // Reopening shows the last completed result as it was; only 重新分析 counts again.
        const saved = fresh ? null : await savedAggregate(bridge, accountId, request)
        if (controller.signal.aborted) throw new Error(AGGREGATE_CANCELED)
        if (saved) return saved
        supersedeRuns(client, queryKey, runKey)
        const result = await runAggregateAnalysis(bridge, accountId, request, { signal: controller.signal, onProgress: progress => progressStore.set(runKey, progress) })
        return { result, analyzedAt: Date.now() }
      } finally {
        // A superseded run can settle after a newer run took its key; only the owner clears it.
        if (runs.get(runKey)?.controller === controller) {
          runs.delete(runKey)
          progressStore.delete(runKey)
        }
      }
    },
    enabled: enabled && supported && Boolean(accountId) && (!targetsOne(scope) || Boolean(target)),
    placeholderData: (previous, previousQuery) => !oneOff && previousQuery && sameTarget(previousQuery.queryKey, queryKey) ? previous : undefined,
    retry: false,
    // A failed or canceled run waits for 重新分析 instead of restarting on every remount.
    retryOnMount: false,
    staleTime: Infinity,
    gcTime: oneOff ? Infinity : 60 * 60_000,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false
  })
  // A newer range or exclusion set for the same target supersedes a run still
  // counting. It did not fail: revert it to its state before the run, so
  // returning to that range starts afresh instead of showing 已取消.
  const previousRun = useRef({ runKey, queryKey })
  useEffect(() => {
    const previous = previousRun.current
    previousRun.current = { runKey, queryKey }
    const controller = previous.runKey !== runKey ? runs.get(previous.runKey)?.controller : undefined
    if (!controller) return
    void client.cancelQueries({ queryKey: previous.queryKey, exact: true })
    controller.abort()
  }, [client, runKey, queryKey])
  const progress = useSyncExternalStore(useCallback(listener => progressStore.subscribe(runKey, listener), [runKey]), () => progressStore.get(runKey))
  const fetching = query.fetchStatus === 'fetching'
  // Progress exists from a count's first step to its end; before that the kept result is being read.
  const running = fetching && progress !== undefined
  // The range of the last report that settled. A placeholder is that report, so its
  // labels keep naming it until the newly chosen range has its own result.
  const [settledRange, setSettledRange] = useState(range)
  if (query.data !== undefined && !query.isPlaceholderData && !sameRange(settledRange, range)) setSettledRange(range)
  // Year choices reach back to the first message of the latest all-time report for this target.
  const earliestYear = useMemo(() => {
    if (oneOff || scope === 'mentions' || scope === 'footprint') return null
    if (isAllTime(range) && query.data && !query.isPlaceholderData) {
      const shown = query.data.result as WeFlowLiteAggregateReport
      return reportYear(shown.firstMessageUnixMs, shown.utcOffsetMinutes)
    }
    const latest = client.getQueryCache().findAll({ queryKey: [KEY, accountId, accountEpoch, scope, target] })
      .filter(entry => entry.queryKey[5] === null && entry.queryKey[6] === null && entry.state.data)
      .sort((a, b) => b.state.dataUpdatedAt - a.state.dataUpdatedAt)[0]
    const cached = (latest?.state.data as AggregateEntry<'private' | 'group'> | undefined)?.result
    return cached ? reportYear(cached.firstMessageUnixMs, cached.utcOffsetMinutes) : null
  }, [client, oneOff, accountId, accountEpoch, scope, target, range, query.data, query.isPlaceholderData])
  return {
    supported, query, running,
    /** The kept result of an earlier run is being read; nothing is counted. */
    loading: fetching && !running,
    progress,
    report: query.data?.result ?? null,
    /** The shown report belongs to an earlier range and is being replaced. */
    stale: query.isPlaceholderData,
    /** The range the shown report covers: the earlier one while it stands in, dimmed. */
    shownRange: query.isPlaceholderData ? settledRange : range,
    /** When the shown report's run finished, possibly in an earlier session. */
    updatedAt: query.isPlaceholderData ? null : query.data?.analyzedAt ?? null,
    yearOptions: aggregateYearOptions(earliestYear),
    rerun: () => {
      if (!supported || fetching) return
      freshRuns.add(runKey)
      void query.refetch()
    },
    cancel: () => { runs.get(runKey)?.controller.abort() }
  }
}
