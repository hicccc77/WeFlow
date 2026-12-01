import { ErrorLogExport } from '../../../components/ErrorLogExport'
import type { ReactNode } from 'react'
import type { AggregateProgress } from '../../analytics/aggregate-run'
import type { ReportRun } from '../hooks/use-report-run'

import { EmptyState } from '../../../components/ui/empty-state'
import { detailFailureCode } from '../../../detail-workflow'
import { AggregateProgressCard } from '../../analytics/components/aggregate/AggregateProgressCard'

import { reportFailureMessage } from './run-copy'

/** Shown wherever a report cannot run because the installed component is too old. */
export function ReportUpgradeState() {
  return <EmptyState title="需要更新组件"
   description="当前组件版本不支持年度报告和双人报告，请更新组件后再生成。" />
}

/**
 * Everything but the finished report: preparing, progress with 取消 under "正在生成 …",
 * a canceled run (neutral) or a failed one with 重试 (none over the capacity limit,
 * which fails the same way again), and the component upgrade notice. A finished earlier
 * result stays below a cancel or failure notice.
 */
export function ReportRunStatus({ run, title, progressCopy }: {
  run: ReportRun<'annual' | 'dual'>
  /** The report being generated, e.g. "2025 年度报告". */
 title: string
  progressCopy?(progress: AggregateProgress | undefined): string
}) {
  const { phase, failure, report } = run
  if (phase === 'upgrade') return <ReportUpgradeState />
  if (phase === 'preferences-error') return <div className="analytics-error" role="alert">
    <p>读取排除名单失败，暂时无法生成年度报告。</p>
    <details><summary>查看问题代码</summary><code>{detailFailureCode(run.preferencesError, 'ANALYTICS_PREFERENCES_READ_FAILED')}</code></details>
    <button type="button" className="analytics-button" onClick={run.retryPreferences}>重试</button>
   <ErrorLogExport /></div>
  if (phase === 'preparing') return <EmptyState title="正在准备统计" description="读取完成后开始统计。" />
  if (phase === 'running') return <ReportProgress title={`正在生成${/^\d/.test(title) ? ' ' : ''}${title}`}>
    <AggregateProgressCard progress={run.progress} onCancel={run.cancel} copy={progressCopy?.(run.progress)} />
  </ReportProgress>
  if (phase !== 'failed' || !failure) return null
  if (failure.kind === 'canceled') return <div className="analytics-notice" data-tone="info" role="note">
    <p>已取消本次统计。{report ? '下面仍是上一次的结果。' : ''}</p>
    <button type="button" className="analytics-button" onClick={run.rerun}>重新生成</button>
  </div>
  return <div className={failure.kind === 'busy' ? 'analytics-notice' : 'analytics-error'} role="alert">
    <p>{reportFailureMessage(failure, run.period)}{report ? '下面仍是上一次的结果。' : ''}</p>
    <details><summary>查看问题代码</summary><code>{failure.code}</code></details>
    {failure.kind !== 'limit' && <button type="button" className="analytics-button" onClick={run.rerun}>重试</button>}
   <ErrorLogExport /></div>
}

/** The centred progress block of a report or the friend list, optionally under a heading. */
export function ReportProgress({ title, children }: { title?: string; children: ReactNode }) {
  return <div className="report-progress">
    {title && <h2 className="report-progress-title">{title}</h2>}
    {children}
  </div>
}
