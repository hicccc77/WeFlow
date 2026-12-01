import { MotionParagraph, Presence } from '../../../../components/ui/motion'
import { RefreshCw } from 'lucide-react'
import { WorkspaceWorkflowFeedback } from '../../../../components/workspace/WorkspaceWorkflowFeedback'
import { EmptyState } from '../../../../components/ui/empty-state'
import { CHAT_EXPORT_ATTEMPT_STATES, CHAT_EXPORT_ATTEMPT_REASONS } from '../../../../../../shared/chat-export-attempt'
import { searchResultTime } from '../../../../message-search'
import { attemptStateTone } from '../../export-center-model'
import { useChatExportAttempts } from '../../hooks/use-chat-export-attempts'
import { StatusChip } from '../../../../components/ui/status-chip'
import { requestExportTaskCenter } from '../../export-dialog-store'

/** Preparation records: failures before a run existed, with read-back and retry. */
export function ChatExportAttempts({ accountId, names, onRun }: { accountId: string; names: ReadonlyMap<string, string>; onRun: (runId: string) => void }) {
  const attempts = useChatExportAttempts(accountId)
  const { query, busy, unknownAttempt } = attempts
  return <section className="export-records" aria-label="准备记录">
    <div className="export-records-toolbar">
      <p className="export-hint">没有生成导出文件时查看这里：包含任务创建前的失败和中断。已关联任务只表示提交成功，导出结果请查看任务状态；重启会继续同一次待处理记录。</p>
      <button type="button" disabled={busy || query.isFetching || !accountId} onClick={() => void query.refetch()}><RefreshCw size={16} aria-hidden="true" />刷新准备记录</button>
    </div>
    <details className="export-manual"><summary>按计划编号筛选</summary>
      <div className="export-lookup">
        <label>计划编号（留空查全部）<input value={attempts.schedule} onChange={event => attempts.setSchedule(event.target.value)} disabled={busy || query.isFetching} /></label>
        <button type="button" disabled={busy || query.isFetching} onClick={attempts.applyFilter}>查询准备记录</button>
      </div>
    </details>
    {query.isFetching && <p className="export-hint" role="status">正在读取持久记录…</p>}
    {query.error && <WorkspaceWorkflowFeedback error={query.error.message} />}
    {query.isSuccess && query.data.records.length === 0 && <EmptyState title="暂无准备记录" description="本次查询没有准备记录；升级前的调度仍请查看定时导出任务。" />}
    {query.data?.truncated && <p className="export-hint">当前最多显示 100 项，可按计划 ID 缩小范围。</p>}
    <ul className="export-record-list">{query.data?.records.map(record => <li key={record.attemptId} className="export-record">
      <div className="export-row-head">
        <strong>{names.get(record.conversationId) ?? `会话 ${record.conversationId}`}</strong>
        <StatusChip tone={attemptStateTone(record.state)}>{CHAT_EXPORT_ATTEMPT_STATES[record.state]}</StatusChip>
      </div>
      <p className="export-meta">窗口截止 {searchResultTime(record.occurrenceUnixMs)} · 准备 {record.preparationCount} 次 · 更新 {searchResultTime(record.updatedAtUnixMs)}</p>
      {record.reasonCode && <p className="export-meta">{CHAT_EXPORT_ATTEMPT_REASONS[record.reasonCode]}。{record.state === 'failed' ? '请先恢复账号连接或排除存储故障，再重试本次执行。' : '需要重新启用或新建计划后才会安排新的执行。'}</p>}
      <details className="export-manual"><summary>查看记录编号</summary><p className="export-path">计划 <code>{record.scheduleId}</code> · 执行 <code>{record.attemptId}</code></p></details>
      <div className="export-actions">
        <button type="button" disabled={busy || query.isFetching} onClick={() => void attempts.operate(record, false)}>{unknownAttempt === record.attemptId ? '先核对重试结果' : '刷新这条记录'}</button>
        {record.state === 'failed' && <button type="button" disabled={busy || query.isFetching || Boolean(unknownAttempt)} onClick={() => void attempts.operate(record, true)}>重试本次执行</button>}
        {record.runId && (record.exportCenter
          ? <button type="button" onClick={requestExportTaskCenter}>在导出任务中查看</button>
          : <button type="button" disabled={busy} onClick={() => onRun(record.runId)}>查看关联任务</button>)}
      </div>
      <Presence>{unknownAttempt === record.attemptId && <MotionParagraph className="export-notice is-warning" role="status">上次重试没有收到确认。请先刷新这条记录，不要再次提交。</MotionParagraph>}</Presence>
    </li>)}</ul>
    {attempts.notice && <p className="export-hint" role="status">{attempts.notice}</p>}
  </section>
}
