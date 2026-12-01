import { LoaderCircle, X } from 'lucide-react'
import { progressCopy, progressPercent, type AggregateProgress } from '../../aggregate-run'

/**
 * Determinate progress over conversations with 取消; indeterminate until
 * Engine has listed them. `copy` replaces the per-conversation line (双人报告
 * counts a single chat).
 */
export function AggregateProgressCard({ progress, onCancel, copy: customCopy }: { progress: AggregateProgress | undefined; onCancel(): void; copy?: string }) {
  const percent = progressPercent(progress)
  const copy = customCopy ?? progressCopy(progress)
  return <div className="aggregate-progress" role="status" aria-live="polite">
    <div className="aggregate-progress-row">
      <LoaderCircle className="spin" size={14} aria-hidden="true" />
      <span>{copy}</span>
      {progress && progress.failed > 0 && <small>{progress.failed.toLocaleString('zh-CN')} 个会话读取失败</small>}
      <button type="button" className="analytics-button is-quiet" onClick={onCancel}><X size={14} aria-hidden="true" />取消</button>
    </div>
    <div className="aggregate-progress-track" role="progressbar" aria-label="统计进度" aria-valuemin={0}
      aria-valuemax={progress?.total ?? undefined} aria-valuenow={percent === null ? undefined : progress?.done} aria-valuetext={copy}
      data-indeterminate={percent === null ? 'true' : undefined}>
      <span style={{ width: percent === null ? undefined : `${percent}%` }} />
    </div>
  </div>
}
