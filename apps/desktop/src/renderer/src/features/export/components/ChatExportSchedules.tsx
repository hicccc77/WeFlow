import { Plus, RefreshCw } from 'lucide-react'
import { WorkspaceWorkflowFeedback } from '../../../components/workspace/WorkspaceWorkflowFeedback'
import { EmptyState } from '../../../components/ui/empty-state'
import { CHAT_EXPORT_FORMATS } from '../../../../../shared/chat-export-formats'
import { scheduleStatus } from '../export-center-model'
import { useChatExportSchedules } from '../hooks/use-chat-export-schedules'
import { SettingsDisclosure } from '../../settings/ui/SettingsDisclosure'
import { ScheduleEditor } from './schedules/ScheduleEditor'
import { scheduleFinished, schedulePlanSummary } from './schedules/schedule-plan-model'
import { StatusChip } from '../../../components/ui/status-chip'

const formatName = (id: string) => CHAT_EXPORT_FORMATS.find(format => format.id === id)?.name ?? id

/** 定时导出: plans of the current account (conversations, period, range, folder, stop), run now and delete. */
export function ChatExportSchedules({ accountId, conversations }: {
  accountId: string; conversations: { id: string; name: string }[]
}) {
  const schedules = useChatExportSchedules({ accountId, conversations })
  const { query, draft, busy, uncertain } = schedules
  const names = new Map(conversations.map(item => [item.id, item.name]))
  const title = (ids: readonly string[]) => {
    const first = names.get(ids[0]) ?? ids[0]
    return ids.length > 1 ? `${first} 等 ${ids.length} 个会话` : first
  }
  const now = Date.now()
  return <div className="export-schedules">
    <section className="export-records" aria-label="定时导出计划">
      <div className="export-records-toolbar">
        <p className="export-hint">计划只在 WeFlow-Lite 运行、账号已连接且未锁定时执行；关闭期间错过的时间点会在下次打开后补做一次。</p>
        <div className="export-actions">
          <button type="button" className="export-primary" disabled={busy || uncertain || !accountId} onClick={schedules.newPlan}><Plus size={16} aria-hidden="true" />新建计划</button>
          <button type="button" disabled={busy || query.isFetching} onClick={() => void query.refetch()}><RefreshCw size={16} aria-hidden="true" />刷新</button>
        </div>
      </div>
      {query.isFetching && <p className="export-hint" role="status">正在读取计划…</p>}
      {query.error && <WorkspaceWorkflowFeedback error={query.error.message} />}
      {query.data && !query.data.plans.length && !draft && <EmptyState title="当前账号暂无计划" description="新建计划后，WeFlow-Lite 会按时把所选会话导出到你的文件夹。" />}
      {query.data?.truncated && <p className="export-hint">计划较多，列表可能没有全部显示；可按计划编号查询。</p>}
      <ul className="export-record-list">{query.data?.plans.map(plan => {
        const finished = !plan.enabled && scheduleFinished(plan, now)
        const status = finished ? { label: '已结束', tone: 'neutral' as const } : scheduleStatus(plan)
        return <li key={plan.scheduleId} className={`export-record ${draft?.scheduleId === plan.scheduleId ? 'is-selected' : ''}`}>
          <div className="export-row-head"><strong>{title(plan.conversationIds)}</strong><StatusChip tone={status.tone}>{status.label}</StatusChip></div>
          <p className="export-meta">{schedulePlanSummary(plan)} · {plan.formats.map(formatName).join('、')}{plan.includeMedia ? ' · 含附件' : ''}{plan.options ? '' : ' · 旧版计划'}</p>
          {plan.enabled && <p className="export-meta">下次执行 {new Date(Number(plan.nextRunUnixMs)).toLocaleString('zh-CN')}{plan.successCount ? ` · 已成功 ${plan.successCount} 次` : ''}</p>}
          <div className="export-actions">
            <button type="button" disabled={busy || uncertain} onClick={() => void schedules.load(plan.scheduleId)}>编辑</button>
          </div>
        </li>
      })}</ul>
    </section>
    <ScheduleEditor schedules={schedules} />
    {busy && <p className="export-hint" role="status">请求处理中，请勿重复提交。</p>}
    {schedules.error && <WorkspaceWorkflowFeedback error={schedules.error} action="plan" />}
    {schedules.notice && <p className="export-hint" role="status">{schedules.notice}</p>}
    {/* Recovery tools stay below the editor: a plan read back by id, or a write whose result is unknown. */}
    <div className="export-schedule-recovery">
      <SettingsDisclosure label={uncertain ? '核对未确认的操作' : '按计划编号查询'}>{() => <div className="export-lookup">
        <label>计划编号 <input value={schedules.lookup} onChange={event => schedules.setLookup(event.target.value)} disabled={busy || uncertain} /></label>
        <button type="button" disabled={busy || !(uncertain ? draft?.scheduleId : schedules.lookup)} onClick={() => void schedules.load(uncertain ? draft!.scheduleId : schedules.lookup)}>查询最新状态</button>
      </div>}</SettingsDisclosure>
      {uncertain && <button type="button" disabled={busy || !draft} onClick={() => draft && void schedules.load(draft.scheduleId)}>按原编号读回</button>}
      {uncertain && schedules.readBackAbsent && <button type="button" disabled={busy} onClick={schedules.resolveAbsent}>{schedules.existing ? '确认当前不存在，结束待确认状态' : '保留原编号，返回编辑'}</button>}
    </div>
  </div>
}
