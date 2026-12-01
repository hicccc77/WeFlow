import type {
  AggregateScope, WeFlowLiteAggregateReport, WeFlowLiteAggregateRequest, WeFlowLiteAggregateSnapshot, WeFlowLiteAggregateStarted, WeFlowLiteAnnualReportV2, WeFlowLiteDualReport, WeFlowLiteFootprintReport, WeFlowLiteMentionReport,
  WeFlowLiteSavedAggregate
} from '../../../../shared/aggregate-analysis.ts'
import { detailFailureCode } from '../../detail-workflow.ts'

export type AggregateApi = {
  start(accountId: string, request: WeFlowLiteAggregateRequest): Promise<WeFlowLiteAggregateStarted>
  watch(analysisId: string): Promise<WeFlowLiteAggregateSnapshot>
  cancel(analysisId: string): Promise<boolean>
  /** The kept result of the last completed run of exactly this request; absent on an older shell. */
  saved?(accountId: string, request: WeFlowLiteAggregateRequest): Promise<WeFlowLiteSavedAggregate | null>
}

/** What a completed run of each scope carries: 年度报告, 双人报告 and 我的足迹 have their own results. */
export type AggregateResult<S extends AggregateScope> = S extends 'annual' ? WeFlowLiteAnnualReportV2 : S extends 'dual' ? WeFlowLiteDualReport
  : S extends 'mentions' ? WeFlowLiteMentionReport : S extends 'footprint' ? WeFlowLiteFootprintReport : WeFlowLiteAggregateReport

/** A result and when the run that produced it finished (an earlier session's, when it was kept). */
export type AggregateEntry<S extends AggregateScope> = { result: AggregateResult<S>; analyzedAt: number }

/** The result a completed snapshot carries for its scope; a missing one is a malformed report. */
export function completedResult<S extends AggregateScope>(scope: S, snapshot: Pick<WeFlowLiteAggregateSnapshot, 'report' | 'annualReport' | 'dualReport' | 'mentionReport' | 'footprintReport'>): AggregateResult<S> {
  const result = scope === 'annual' ? snapshot.annualReport : scope === 'dual' ? snapshot.dualReport : scope === 'mentions' ? snapshot.mentionReport
    : scope === 'footprint' ? snapshot.footprintReport : snapshot.report
  if (!result) throw new Error('AGGREGATE_REPORT_INVALID')
  return result as AggregateResult<S>
}

/**
 * The kept result of the last completed run of exactly this request, so
 * reopening a page shows it instead of counting again. Null when there is
 * none, or when it cannot be read: the caller then counts afresh.
 */
export async function savedAggregate<S extends AggregateScope>(api: AggregateApi, accountId: string, request: WeFlowLiteAggregateRequest & { scope: S }): Promise<AggregateEntry<S> | null> {
  const saved = await api.saved?.(accountId, request).catch(() => null)
  if (!saved || !Number.isFinite(saved.analyzedAtUnixMs)) return null
  try {
    return { result: completedResult(request.scope, saved), analyzedAt: saved.analyzedAtUnixMs }
  } catch {
    return null
  }
}

/** `total` is null until Engine has listed the conversations. */
export type AggregateProgress = { done: number; total: number | null; failed: number }

export const AGGREGATE_CANCELED = 'AGGREGATE_ANALYSIS_CANCELED'
/** Engine already runs its maximum number of aggregates; a slot frees once one finishes. */
export const AGGREGATE_LIMIT = 'AGGREGATE_ANALYSIS_LIMIT'
/**
 * The input is over the owner's capacity (too many conversations or buckets,
 * or a report too large). Engine marks it not retryable: the same request fails
 * the same way, so it offers no 重试.
 */
export const AGGREGATE_REPORT_LIMIT = 'AGGREGATE_REPORT_LIMIT'
/** The request waited too long in the main-process queue and never reached Engine. */
const QUEUE_TIMEOUT = 'ENGINE_REQUEST_QUEUE_TIMEOUT'
/** Pauses between Start attempts while Engine is at its limit, about 17 s in all. */
export const START_RETRY_DELAYS_MS: readonly number[] = [500, 1000, 1000, 2000, 2000, 3000, 3000, 5000]

/** Settles like `promise`, but rejects as canceled as soon as `signal` aborts; a late result is ignored. */
function untilAborted<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(new Error(AGGREGATE_CANCELED))
    if (signal.aborted) onAbort()
    else signal.addEventListener('abort', onAbort, { once: true })
    void promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort))
  })
}

/** Waits `ms`, or rejects as canceled as soon as `signal` aborts. */
function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { signal.removeEventListener('abort', onAbort); resolve() }, ms)
    const onAbort = () => { clearTimeout(timer); reject(new Error(AGGREGATE_CANCELED)) }
    if (signal.aborted) onAbort()
    else signal.addEventListener('abort', onAbort, { once: true })
  })
}

/** Start, retried with backoff while Engine is at its aggregate limit; any other failure rejects at once. */
async function startWhenFree(api: AggregateApi, accountId: string, request: WeFlowLiteAggregateRequest, signal: AbortSignal, delays: readonly number[]): Promise<WeFlowLiteAggregateStarted> {
  for (let attempt = 0; ; attempt++) {
    if (signal.aborted) throw new Error(AGGREGATE_CANCELED)
    try {
      return await api.start(accountId, request)
    } catch (error) {
      if (attempt >= delays.length || detailFailureCode(error, '') !== AGGREGATE_LIMIT) throw error
    }
    await pause(delays[attempt], signal)
  }
}

/**
 * Drives one stepwise aggregate: start, then watch until a terminal state.
 * Each watch advances one bounded batch inside Engine, so the loop needs no
 * delay. Aborting asks Engine to cancel (best effort) and rejects with
 * AGGREGATE_ANALYSIS_CANCELED at once, without waiting for a watch in flight;
 * a failed run rejects with Engine's code.
 */
export async function runAggregateAnalysis<S extends AggregateScope>(api: AggregateApi, accountId: string, request: WeFlowLiteAggregateRequest & { scope: S }, options: {
  signal: AbortSignal
  onProgress?(progress: AggregateProgress): void
  startRetryDelaysMs?: readonly number[]
}): Promise<AggregateResult<S>> {
  const { signal, onProgress } = options
  if (signal.aborted) throw new Error(AGGREGATE_CANCELED)
  onProgress?.({ done: 0, total: null, failed: 0 })
  const started = await startWhenFree(api, accountId, request, signal, options.startRetryDelaysMs ?? START_RETRY_DELAYS_MS)
  const cancel = () => { void api.cancel(started.analysisId).catch(() => undefined) }
  if (signal.aborted) { cancel(); throw new Error(AGGREGATE_CANCELED) }
  signal.addEventListener('abort', cancel, { once: true })
  try {
    onProgress?.({ done: 0, total: started.conversationsTotal, failed: 0 })
    let lastDone = 0
    let lastFailed = 0
    let idlePolls = 0
    for (let requeued = false; ;) {
      let snapshot: WeFlowLiteAggregateSnapshot
      try {
        snapshot = await untilAborted(api.watch(started.analysisId), signal)
      } catch (error) {
        // A queue timeout means the frame was never sent, so asking once more
        // is safe. Other failures leave the Engine run alive on purpose: 重试
        // rejoins it through Start and keeps what was already counted.
        if (requeued || detailFailureCode(error, '') !== QUEUE_TIMEOUT) throw error
        requeued = true
        continue
      }
      requeued = false
      if (signal.aborted) throw new Error(AGGREGATE_CANCELED)
      onProgress?.({ done: snapshot.conversationsDone, total: snapshot.conversationsTotal, failed: snapshot.conversationsFailed })
      if (snapshot.state === 'completed') return completedResult(request.scope, snapshot)
      if (snapshot.state === 'failed') throw new Error(snapshot.errorCode || 'AGGREGATE_ANALYSIS_FAILED')
      if (snapshot.state === 'canceled') throw new Error(AGGREGATE_CANCELED)
      if (snapshot.conversationsDone === lastDone && snapshot.conversationsFailed === lastFailed) {
        idlePolls++
        await pause(Math.min(800, 100 + idlePolls * 100), signal)
      } else {
        lastDone = snapshot.conversationsDone
        lastFailed = snapshot.conversationsFailed
        idlePolls = 0
      }
    }
  } finally {
    signal.removeEventListener('abort', cancel)
  }
}

/**
 * Tiny external store for run progress, keyed by the serialized query key, so
 * a remounted panel picks up a run that kept going while it was hidden.
 * Snapshots are replaced, never mutated, as useSyncExternalStore requires.
 */
export function createProgressStore() {
  const values = new Map<string, AggregateProgress>()
  const listeners = new Map<string, Set<() => void>>()
  const notify = (key: string) => { for (const listener of [...listeners.get(key) ?? []]) listener() }
  return {
    get: (key: string): AggregateProgress | undefined => values.get(key),
    set(key: string, progress: AggregateProgress) { values.set(key, { ...progress }); notify(key) },
    delete(key: string) { if (values.delete(key)) notify(key) },
    subscribe(key: string, listener: () => void) {
      const set = listeners.get(key) ?? new Set()
      set.add(listener)
      listeners.set(key, set)
      return () => {
        set.delete(listener)
        if (!set.size) listeners.delete(key)
      }
    }
  }
}

export type ProgressStore = ReturnType<typeof createProgressStore>

export type AggregateErrorView = { kind: 'upgrade' | 'canceled' | 'timeout' | 'busy' | 'limit' | 'error'; code: string }

/** Which explanation a failed or canceled run shows. */
export function aggregateErrorView(code: string): AggregateErrorView {
  if (code === 'AGGREGATE_COMPONENT_UPGRADE_REQUIRED' || code === 'AGGREGATE_ANALYSIS_UNSUPPORTED') return { kind: 'upgrade', code }
  if (code === AGGREGATE_CANCELED) return { kind: 'canceled', code }
  if (code === 'ENGINE_REQUEST_TIMEOUT' || code === 'AGGREGATE_READ_BUDGET_EXCEEDED' || code === 'NATIVE_READ_CHANNEL_TIMEOUT') return { kind: 'timeout', code }
  // Nothing is wrong with the account: other work holds Engine for now.
  if (code === AGGREGATE_LIMIT || code === QUEUE_TIMEOUT) return { kind: 'busy', code }
  if (code === AGGREGATE_REPORT_LIMIT) return { kind: 'limit', code }
  return { kind: 'error', code }
}

/** The sentence above 重试 when a run failed. */
export function aggregateFailureMessage(view: AggregateErrorView): string {
  if (view.kind === 'timeout') return '读取超时，请稍后点“重新分析”重试。'
  // The account reads fine and retrying cannot help, so neither is suggested.
  if (view.kind === 'limit') return '聊天记录数据量超过单次统计的处理上限，无法完成这次统计。'
  if (view.code === AGGREGATE_LIMIT) return '其他统计仍在进行，请稍后点“重试”。'
  if (view.kind === 'busy') return '后台正忙，请稍后点“重试”继续统计。'
  return '统计未完成。请确认当前账号可以正常读取聊天记录，然后重新分析。'
}

/** "正在统计第 X / N 个会话…" while batches run; preparation and report building get their own copy. */
export function progressCopy(progress: AggregateProgress | undefined): string {
  if (!progress || progress.total === null) return '正在准备会话列表…'
  if (progress.total === 0) return '正在生成报告…'
  if (progress.done >= progress.total) return '会话已全部统计，正在生成报告…'
  return `正在统计第 ${Math.min(progress.done + 1, progress.total).toLocaleString('zh-CN')} / ${progress.total.toLocaleString('zh-CN')} 个会话…`
}

export function progressPercent(progress: AggregateProgress | undefined): number | null {
  if (!progress || !progress.total) return null
  return Math.min(100, Math.round(progress.done / progress.total * 100))
}
