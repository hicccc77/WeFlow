import { FolderOpen, RefreshCw } from 'lucide-react'
import { WorkspaceWorkflowFeedback } from '../../../../components/workspace/WorkspaceWorkflowFeedback'
import { EmptyState } from '../../../../components/ui/empty-state'
import { CHAT_EXPORT_RUN_STATES } from '../../../../../../shared/chat-export-schedule'
import { searchResultTime } from '../../../../message-search'
import { runStateTone } from '../../export-center-model'
import type { ChatExportRuns } from '../../hooks/use-chat-export-runs'
import { StatusChip } from '../../../../components/ui/status-chip'

/** Runs created by scheduled exports, newest first, with read-back and reveal. */
export function ChatExportHistory({ runs, names }: { runs: ChatExportRuns; names: ReadonlyMap<string, string> }) {
  const { query } = runs
  return <section className="export-records" aria-label="定时导出任务">
    <div className="export-records-toolbar">
      <p className="export-hint">显示当前账号已创建的定时导出任务，按创建时间从新到旧。计划删除后仍保留历史；任务创建前的失败请查看准备记录。</p>
      <button type="button" disabled={query.isFetching} onClick={() => void query.refetch()}><RefreshCw size={16} aria-hidden="true" />刷新当前结果</button>
    </div>
    <details className="export-manual"><summary>按计划或任务编号查找</summary>
      <div className="export-lookup">
        <label>计划编号（留空查全部）<input value={runs.schedule} onChange={event => runs.setSchedule(event.target.value)} disabled={query.isFetching} /></label>
        <button type="button" disabled={query.isFetching} onClick={runs.listSchedule}>查询执行历史</button>
        <label>任务编号 <input value={runs.run} onChange={event => runs.setRun(event.target.value)} disabled={query.isFetching} /></label>
        <button type="button" disabled={query.isFetching || !runs.run.trim()} onClick={() => runs.getRun(runs.run.trim())}>查询此任务</button>
      </div>
    </details>
    {query.isFetching && <p className="export-hint" role="status">正在读取真实任务记录…</p>}
    {query.error && <WorkspaceWorkflowFeedback error={query.error.message} />}
    {query.isSuccess && query.data.records.length === 0 && <EmptyState title="暂无定时导出任务" description="本次查询没有已创建的定时导出任务；这不证明计划从未被调度。手动导出的结果请在保存位置查看。" />}
    {query.data?.truncated && <p className="export-hint">结果可能超过 100 项；可缩小到指定计划，或使用运行 ID 精确读回。</p>}
    <ul className="export-record-list">{query.data?.records.map(record => <li key={record.runId} className="export-record">
      <div className="export-row-head">
        <strong>{names.get(record.conversationId) ?? `会话 ${record.conversationId}`}</strong>
        <StatusChip tone={runStateTone(record.state)}>{CHAT_EXPORT_RUN_STATES[record.state]}</StatusChip>
      </div>
      <p className="export-meta">创建 {searchResultTime(record.createdAtUnixMs)} · 更新 {searchResultTime(record.updatedAtUnixMs)} · 结束 {record.finishedAtUnixMs === undefined ? '尚未记录' : searchResultTime(record.finishedAtUnixMs)}</p>
      <p className="export-meta">已登记产物：{record.artifactCount} 个。数量包含任务已发布的产物，不代表当前文件仍在磁盘。</p>
      <details className="export-manual"><summary>查看计划与任务编号</summary><p className="export-path">计划：<code>{record.scheduleId}</code> · 任务：<code>{record.runId}</code></p></details>
      <div className="export-actions">
        <button type="button" disabled={query.isFetching} onClick={() => runs.getRun(record.runId)}>查看此任务最新状态</button>
        <button type="button" disabled={runs.revealing || record.artifactCount === 0} onClick={() => void runs.reveal(record.runId)}><FolderOpen size={16} aria-hidden="true" />{runs.revealing ? '请求定位中…' : '打开所在目录'}</button>
      </div>
    </li>)}</ul>
    {runs.revealNotice && <p className="export-hint" role="status">{runs.revealNotice}</p>}
  </section>
}
