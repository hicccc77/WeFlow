import { ErrorLogExport } from '../../../../components/ErrorLogExport'
import { MotionParagraph, Presence, MotionBlock, MotionArticle } from '../../../../components/ui/motion'
import { useEffect, useState, type ReactNode } from 'react'
import { Clock, FileBox, FolderOpen, Image, Mic, Smile, Video } from 'lucide-react'
import { chatExportError } from '../../../../chat-export'
import { exportOutcomeUnknown } from '../../../../workspace-export-ux'
import { StatusChip } from '../../../../components/ui/status-chip'
import { TruncatedText } from '../../../../components/ui/tooltip/TruncatedText'
import { confirmAction } from '../../../../components/ui/confirm/confirm-store'
import { batchProgress, batchRevealTarget, batchRowStatus, exportRowFraction, exportJobError, exportRowActivity, exportTaskOverview, exportTaskPercent, exportTaskStatus, exportTaskWorkSummary, formatExportDuration } from '../../export-center-model'
import { updateExportEta } from '../../export-eta'
import { acknowledgeExportTask, exportTaskBlocking, exportTaskRunning, removeExportTask, stopExportTask, type ExportTask, type ExportTaskRow } from '../../export-tasks'
import { WorkspaceWorkflowFeedback } from '../../../../components/workspace/WorkspaceWorkflowFeedback'
import { AttachmentResults } from './AttachmentResults'
import { CHAT_EXPORT_FORMATS } from '../../../../../../shared/chat-export-formats'
import type { ChatExportMediaKind } from '../../../../../../shared/chat-export-v2'
const time = (value: number) => new Date(value).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })
const KIND_ICONS: Record<ChatExportMediaKind, ReactNode> = {
  image: <Image size={14} aria-hidden="true" />,
  voice: <Mic size={14} aria-hidden="true" />,
  video: <Video size={14} aria-hidden="true" />,
  emoji: <Smile size={14} aria-hidden="true" />,
  file: <FileBox size={14} aria-hidden="true" />
}
const fmt = (value: number) => value.toLocaleString('zh-CN')

/** One export task: overall progress, each conversation's outcome and where its files are. */
export function ExportTaskCard({ task, queueBlocked = false }: { task: ExportTask; queueBlocked?: boolean }) {
  const [error, setError] = useState('')
  const [now, setNow] = useState(() => Date.now())
  const running = exportTaskRunning(task)
  useEffect(() => {
    if (!running && task.state !== 'queued') return
    setNow(Date.now())
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [running, task.state])
  const progress = batchProgress(task.rows)
  const work = exportTaskWorkSummary(task.rows)
  const settledAll = progress.total > 0 && progress.settled === progress.total
  const percent = task.state === 'done' && settledAll
    ? 100
    : work.known
      ? Math.min(Math.round(work.fraction * 100), task.state === 'done' ? 100 : 99)
      : exportTaskPercent(task.rows)
  const overview = exportTaskOverview(task.rows)
  const elapsedLabel = formatExportDuration((task.finishedAt ?? now) - task.createdAt)
  const eta = updateExportEta(task.id, task.state, work.fraction, work.known, task.createdAt, now)
  const etaSuffix = running
    ? (eta.kind === 'remaining' ? (eta.label === '即将完成' ? ' · 即将完成' : ` · 预计剩余 ${eta.label}`) : eta.kind === 'finishing' ? ' · 即将完成' : ' · 正在估算剩余时间')
    : ''
  // A running item without a known total (朋友圈, or before counting) still shows it is moving.
  const busy = running && !work.known && task.rows.some(row => row.state === 'running' && exportRowFraction(row) === undefined)
  const status = exportTaskStatus(task, queueBlocked)
  const blocking = exportTaskBlocking(task)
  const unknownPath = task.rows.find(row => row.state === 'failed' && exportOutcomeUnknown(row.error))?.destinationPath ?? ''
  // Main records a v2 job's folder for this window and opens it; the current engine records each
  // written file, which opens selected in its folder.
  const revealTarget = task.engine === 'v2' && task.folder ? task.folder : batchRevealTarget(task.rows) || unknownPath
  const reveal = (path: string) => { setError(''); void window.weflowLite.conversations.revealExport(path).catch(reason => setError(exportJobError( reason instanceof Error ? reason.message : String(reason)))) }
  const acknowledge = async () => {
    if (await confirmAction({ title: '确认已核对结果', confirmLabel: '已核对',
      message: '确认已检查结果待核对的文件和后台状态？这不会重试原任务，只允许排队的导出继续开始。' })) acknowledgeExportTask(task.id)
  }
  const meta = [CHAT_EXPORT_FORMATS.find(format => format.id === task.format)?.name ?? task.format, task.rangeLabel, task.content].filter(Boolean).join(' · ')
  const singleRunningActivity = task.rows.length === 1 && task.rows[0].state === 'running' ? exportRowActivity(task.rows[0]) : ''
  const heroLabel = singleRunningActivity || (task.state === 'done'
    ? (task.rows.length === 1 && task.rows[0].unchanged ? '无新增消息，已保留现有导出结果' : '导出已完成')
    : task.state === 'queued' ? '正在准备导出任务…' : status.label)
  const finished = task.state === 'done'
  return <MotionArticle className={finished ? 'export-task is-done' : running ? 'export-task is-running' : 'export-task'} aria-label={`导出任务：${task.title}`}>
    <header className="export-task-head">
      <div className="export-task-titleblock">
        <TruncatedText as="strong" text={task.title} />
        <small>{time(task.createdAt)}{meta ? ` · ${meta}` : ''}</small>
      </div>
      <div className="export-task-badges">
        <span className="export-task-timing" title="耗时与预计剩余时间"><Clock size={12} aria-hidden="true" />已用 {elapsedLabel}{etaSuffix}</span>
        <StatusChip tone={status.tone}>{status.label}</StatusChip>
      </div>
    </header>
    {task.rows.length > 0 && <div className="export-task-progress">
      <div className="export-task-progress-head">
        <span className="export-task-progress-label">{heroLabel}</span>
        <strong className="export-task-percent">{percent}%</strong>
      </div>
      <div className={busy && percent === 0 ? 'export-progress-bar is-busy' : 'export-progress-bar'} role="progressbar" aria-label="导出进度" aria-valuemin={0} aria-valuemax={100}
        aria-valuenow={percent} aria-valuetext={`${percent}%`}>
        <span style={{ width: `${percent}%` }} />
      </div>
    </div>}
    {task.rows.length > 0 && (overview.messagesTotal !== undefined || overview.messagesDone > 0 || overview.mediaTotal !== undefined || overview.mediaSettled > 0) && <div className="export-overview-strip">
      <div className="export-overview-col">
        <span className="export-overview-label">消息总进度</span>
        <strong className="export-overview-value">
          {overview.messagesTotal !== undefined ? `${fmt(overview.messagesDone)} / ${fmt(overview.messagesTotal)}` : fmt(overview.messagesDone)}
          <small> 条</small>
        </strong>
        <span className="export-overview-sub">
          {overview.messagesTotal !== undefined && overview.messagesTotal > overview.messagesDone
            ? `剩余 ${fmt(overview.messagesTotal - overview.messagesDone)} 条`
            : task.state === 'done' ? '全部消息已写入' : overview.messagesTotal === undefined ? '正在统计范围…' : '正在流式写入'}
        </span>
      </div>
      <div className="export-overview-col">
        <span className="export-overview-label">附件总进度</span>
        <strong className="export-overview-value">
          {overview.mediaTotal !== undefined ? `${fmt(overview.mediaSettled)} / ${fmt(overview.mediaTotal)}` : fmt(overview.mediaSettled)}
          <small> 个</small>
        </strong>
        <span className="export-overview-sub">
          已保存 {fmt(overview.mediaSaved)} 个
          {overview.mediaFailed > 0 ? <em className="is-warn"> · 失败 {fmt(overview.mediaFailed)}</em> : ''}
        </span>
      </div>
    </div>}
    {(overview.hasKindBreakdown || task.engine === 'v2') && <div className="export-kind-list" aria-label="各类型资源进度">
      {overview.kinds.map(item => {
        const pct = item.total && item.total > 0 ? Math.min(Math.round(item.fraction * 100), 100) : (task.state === 'done' && item.selected ? 100 : 0)
        return <div key={item.kind} className={item.selected ? 'export-kind-row' : 'export-kind-row is-muted'}>
          <span className="export-kind-label">
            <span className="export-kind-icon">{KIND_ICONS[item.kind]}</span>
            <span className="export-kind-name">{item.label}</span>
          </span>
          <div className="export-kind-bar"><span style={{ width: `${item.selected ? pct : 0}%` }} /></div>
          <span className="export-kind-count">
            {item.selected
              ? (item.total !== undefined ? `${fmt(item.done)} / ${fmt(item.total)}` : fmt(item.done))
              : '未勾选'}
          </span>
          {item.failed > 0 && <span className="export-kind-fail">失败 {fmt(item.failed)}</span>}
        </div>
      })}
    </div>}
    {task.rows.length > 1 && <p className="export-task-summary">完成 {progress.completed} / {progress.total}{progress.failed ? ` · 失败 ${progress.failed}` : ''}{progress.stopped ? ` · 未执行 ${progress.stopped}` : ''}{progress.unknown ? ` · 待核对 ${progress.unknown}` : ''}</p>}
    {task.folder && <div className="export-task-folder-row">
      <FolderOpen size={14} aria-hidden="true" />
      <TruncatedText className="export-task-folder" text={task.folder} />
    </div>}
    {task.batch && <p className="export-task-summary">第 {task.batch.index} / {task.batch.total} 批 · 文件可在下方逐项查看。</p>}
    <Presence>{task.error && <MotionParagraph className="export-task-error" role="alert">{task.error} <ErrorLogExport /></MotionParagraph>}</Presence>
    {task.errorCode && <JobError code={task.errorCode} />}
    <Presence>{blocking && <MotionBlock className="export-notice is-warning" role="status">
      <strong>导出结果待核对</strong>
      <p>请求超时，后台可能仍在写入。请先检查目标文件，确认后排队的导出才会开始；不要重复导出同一会话。</p>
      <button type="button" onClick={() => void acknowledge()}>已核对</button>
    </MotionBlock>}</Presence>
    {task.rows.length === 1 ? <TaskRowDetail row={task.rows[0]} engine={task.engine} onReveal={reveal} single /> : <ol className="export-task-rows">
      {task.rows.map(row => <li key={row.id}><TaskRowDetail row={row} engine={task.engine} onReveal={reveal} /></li>)}
    </ol>}
    <Presence>{error && <MotionParagraph className="export-task-error" role="alert">{error} <ErrorLogExport /></MotionParagraph>}</Presence>
    <div className="export-task-actions">
      {revealTarget && <button type="button" onClick={() => reveal(revealTarget)}><FolderOpen size={16} aria-hidden="true" />{revealTarget === task.folder ? '打开导出文件夹' : '打开所在位置'}</button>}
      {(task.state === 'queued' || running) && <button type="button" disabled={task.state === 'stopping'} onClick={() => stopExportTask(task.id)}>
        {task.state === 'queued' ? '取消排队' : task.engine === 'v2' ? '取消导出' : task.rows.length > 1 ? '停止后续会话' : '停止'}
      </button>}
      {task.state === 'done' && !blocking && <button type="button" onClick={() => removeExportTask(task.id)}>移除</button>}
    </div>
    {task.state === 'running' && task.engine === 'current' && <p className="export-task-note">正在导出的会话会写完；停止只跳过还没开始的会话。切换账号、锁定应用也会停止后续会话。</p>}
  </MotionArticle>
}

/** A v2 engine code in words, the code itself behind 详情 for support. */
function JobError({ code }: { code: string }) {
  return <div className="export-task-error" role="alert">
    <p>{exportJobError(code)}</p>
    <details><summary>查看问题代码</summary><code>{code}</code></details>
   <ErrorLogExport /></div>
}

function TaskRowDetail({ row, engine, onReveal, single = false }: { row: ExportTaskRow; engine: ExportTask['engine']; onReveal(path: string): void; single?: boolean }) {
  const status = batchRowStatus(row)
  const activity = !single && row.state === 'running' ? exportRowActivity(row) : ''
  const receipt = row.receipt
  return <div className={single ? 'export-task-row is-single' : 'export-task-row'}>
    {!single && <div className="export-task-row-head"><TruncatedText as="strong" text={row.name} /><StatusChip tone={status.tone}>{status.label}</StatusChip></div>}
    {activity && <p className="export-task-activity">{activity}</p>}
    {receipt && (row.unchanged ? <p className="export-task-receipt">没有新消息，保留上次导出的文件</p> : <p className="export-task-receipt">
      已保存 {receipt.itemCount.toLocaleString('zh-CN')} 条消息{receipt.mediaManifestPath ? ` · 附件 ${receipt.mediaIncluded ?? 0} 个成功${receipt.mediaFailed ? `、${receipt.mediaFailed} 个未保存` : ''}` : ''}
    </p>)}
    {(receipt || exportOutcomeUnknown(row.error)) && row.destinationPath && <div className="export-task-row-actions">
      {!single && <button type="button" onClick={() => onReveal(row.destinationPath)}>查看文件</button>}
      {receipt?.mediaManifestPath && <AttachmentResults path={receipt.mediaManifestPath} />}
    </div>}
    {row.error && (engine === 'v2' ? <JobError code={row.error} /> : <WorkspaceWorkflowFeedback error={chatExportError(row.error)} action="export" />)}
  </div>
}
