import { useEffect } from 'react'

import { useWorkspace } from '../../../../app/workspace-context'
import { Drawer } from '../../../../components/ui/drawer'
import { Presence } from '../../../../components/ui/motion'
import { EmptyState } from '../../../../components/ui/empty-state'
import { clearFinishedExportTasks, exportTasksBlocked, restoreEngineTasks, useExportTasks } from '../../export-tasks'
import { ExportTaskCard } from './ExportTaskCard'

/** WeFlow's 任务中心: this account's exports, newest first, while the app stays open. */
export function ExportTaskDrawer({ accountId, open, onClose }: { accountId: string; open: boolean; onClose(): void }) {
  const tasks = useExportTasks(accountId)
  const { accountEpoch } = useWorkspace()
  // Scheduled exports start Engine jobs on their own: opening the list picks them up.
  useEffect(() => { if (open && accountId) void restoreEngineTasks(accountId, `${accountId}:${accountEpoch}`) }, [open, accountId, accountEpoch])
  const blocked = exportTasksBlocked(tasks)
  const finished = tasks.some(task => task.state === 'done')
  return <Drawer id="export-task-drawer" className="export-task-drawer" title="导出任务" open={open} onClose={onClose}
   description={tasks.length ? `${tasks.filter(task => task.state !== 'done').length} 个进行中 · 共 ${tasks.length} 个` : undefined}
   actions={finished ? <button type="button" className="export-task-clear export-ghost-btn" onClick={() => clearFinishedExportTasks(accountId)}>清除已结束</button> : undefined}>
    <div className="export-task-list"><Presence>{tasks.map(task => <ExportTaskCard key={task.id} task={task} queueBlocked={blocked} />)}</Presence></div>
    {!tasks.length && <EmptyState title="还没有导出任务" description="在会话列表点「导出」或勾选后「批量导出」，开始后的进度会显示在这里。" />}
  </Drawer>
}
