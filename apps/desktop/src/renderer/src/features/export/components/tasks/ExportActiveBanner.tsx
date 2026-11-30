import { useEffect, useState } from 'react'
import { ArrowRight } from 'lucide-react'
import { batchProgress, exportRowActivity, exportTaskPercent, exportTaskWorkSummary } from '../../export-center-model'
import { updateExportEta } from '../../export-eta'
import type { ExportTask } from '../../export-tasks'

/**
 * Slim inline progress strip at the top of the Export Center whenever at least one
 * background export is active and the drawer is closed, so progress stays visible.
 */
export function ExportActiveBanner({ tasks, onOpenDrawer }: { tasks: readonly ExportTask[]; onOpenDrawer(): void }) {
  const [now, setNow] = useState(() => Date.now())
  const primary = tasks[0]
  useEffect(() => {
    if (!primary) return
    setNow(Date.now())
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [primary?.id])
  if (!primary) return null
  const work = exportTaskWorkSummary(primary.rows)
  const progress = batchProgress(primary.rows)
  const settledAll = progress.total > 0 && progress.settled === progress.total
  const percent = settledAll ? 100 : work.known ? Math.min(Math.round(work.fraction * 100), 99) : exportTaskPercent(primary.rows)
  const eta = updateExportEta(primary.id, primary.state, work.fraction, work.known, primary.createdAt, now)
  const activity = primary.rows.length === 1 && primary.rows[0].state === 'running' ? exportRowActivity(primary.rows[0]) : ''
  const etaText = eta.kind === 'remaining'
    ? (eta.label === '即将完成' ? '即将完成' : `预计剩余 ${eta.label}`)
    : eta.kind === 'finishing' ? '即将完成' : '正在估算剩余时间'
  return <div className="export-active-banner" role="region" aria-label="进行中的导出">
    <span className="export-active-dot" aria-hidden="true" />
    <strong className="export-active-title">{primary.title}</strong>
    <span className="export-active-detail">{activity || primary.rangeLabel || '正在导出'}</span>
    {tasks.length > 1 && <span className="export-active-more">等 {tasks.length} 个任务</span>}
    <span className="export-active-eta">{etaText}</span>
    <span className="export-active-track" aria-hidden="true"><span style={{ width: `${percent}%` }} /></span>
    <strong className="export-active-pct">{percent}%</strong>
    <button type="button" className="export-active-open" onClick={onOpenDrawer}>
      查看进度<ArrowRight size={14} aria-hidden="true" />
    </button>
  </div>
}
