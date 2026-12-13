import { useEffect, useMemo, useState } from 'react'
import { CalendarClock, History, ListChecks, MessagesSquare } from 'lucide-react'
import { useWorkspace } from '../../../app/workspace-context'
import { useNavigation } from '../../../app/use-navigation'
import { Masthead } from '../../../components/ui/masthead'
import { Tabs } from '../../../components/ui/tabs'
import { ConnectAccountButton } from '../../../components/workspace/ConnectAccountButton'
import { EmptyState } from '../../../components/ui/empty-state'
import { resolveExportRequest } from '../export-center-model'
import { conversationDisplayName, useReportNamePreference } from '../../annual/annual-preferences'
import { consumeExportTaskCenterRequest, useExportTaskCenterRequest } from '../export-dialog-store'
import { useExportTasks } from '../export-tasks'
import { SessionExportTab, type ExportPreselection } from './sessions/SessionExportTab'
import { startConversationListActivation } from '../hooks/conversation-presentation'
import { ExportActiveBanner } from './tasks/ExportActiveBanner'
import { ExportTaskDrawer } from './tasks/ExportTaskDrawer'
import { ExportRecordsTab } from './records/ExportRecordsTab'
import { ChatExportSchedules } from './ChatExportSchedules'

type ExportTab = 'sessions' | 'records' | 'schedules'
const TABS = [
  { id: 'sessions', label: '会话导出', icon: <MessagesSquare size={16} aria-hidden="true" /> },
  { id: 'records', label: '导出记录', icon: <History size={16} aria-hidden="true" /> },
  { id: 'schedules', label: '定时导出', icon: <CalendarClock size={16} aria-hidden="true" /> }
] as const

/**
 * One account's export center: WeFlow's conversation table with the export task list
 * beside it, plus records and schedules. The table stays mounted (hidden) across tab
 * changes; tasks live outside the page, so leaving it never stops one.
 */
export function ExportCenter() {
  const { activeAccountId, hasRemoteAccount, remoteConversations, conversationPresentationPage } = useWorkspace()
  const { page, exportRequest, consumeExportRequest, exportConversationActivation, setExportConversationActivation } = useNavigation()
  const [tab, setTab] = useState<ExportTab>('sessions')
  const [preselection, setPreselection] = useState<ExportPreselection | null>(null)
  const [tasksOpen, setTasksOpen] = useState(false)
  const taskCenterRequested = useExportTaskCenterRequest()
  const presentationTicket = conversationPresentationPage?.presentationTicket
  useEffect(() => {
    if (exportConversationActivation && exportConversationActivation.ticket !== presentationTicket) {
      setExportConversationActivation(undefined)
    }
  }, [exportConversationActivation, presentationTicket, setExportConversationActivation])
  useEffect(() => {
    const resolution = resolveExportRequest(exportRequest, activeAccountId, hasRemoteAccount)
    if (resolution.kind === 'wait') return
    if (resolution.kind === 'apply') {
      setPreselection({ nonce: resolution.nonce, ids: resolution.ids })
      setTab('sessions')
    }
    consumeExportRequest(resolution.nonce)
  }, [exportRequest, activeAccountId, hasRemoteAccount, consumeExportRequest])
  useEffect(() => {
    if (!taskCenterRequested) return
    setTasksOpen(true)
    consumeExportTaskCenterRequest()
  }, [taskCenterRequested])
  const accountId = hasRemoteAccount ? activeAccountId : ''
  const activeTasks = useExportTasks(accountId).filter(task => task.state !== 'done')
  const running = activeTasks.length
  const namePreference = useReportNamePreference()
  const conversations = useMemo(() => remoteConversations
    .filter(item => item.accountId === accountId)
    .map(item => ({ id: item.id, name: conversationDisplayName(namePreference, item) })), [accountId, namePreference, remoteConversations])
  const names = useMemo(() => new Map(conversations.map(item => [item.id, item.name])), [conversations])
  const chooseTab = (next: ExportTab) => {
    if (next === tab) return
    setExportConversationActivation(next === 'sessions' ? startConversationListActivation(
      presentationTicket, window.weflowLite.system.beginConversationPresentation) : undefined)
    setTab(next)
  }
  const panel = (id: ExportTab) => ({ role: 'tabpanel', id: `export-panel-${id}`, 'aria-labelledby': `export-tab-${id}`, className: 'export-tab-panel' }) as const
  return <>
    <Masthead title="导出中心"
      nav={<Tabs<ExportTab> items={TABS} variant="underline" value={tab} onChange={chooseTab} label="导出中心分页" idPrefix="export" />}
     actions={<>
        <button type="button" className="export-task-trigger" disabled={!accountId} aria-expanded={tasksOpen} aria-controls="export-task-drawer" onClick={() => setTasksOpen(open => !open)}>
          <ListChecks size={16} aria-hidden="true" />导出任务{running > 0 && <span className="export-task-badge" aria-label={`${running} 个进行中`}>{running}</span>}
        </button>
      </>} />
    {!accountId ? <EmptyState title="请先连接账号" action={<ConnectAccountButton />} description="连接微信账号并加载会话后，即可在这里导出聊天记录、查看记录与设置定时导出。" />
      : <>
        {!tasksOpen && running > 0 && <ExportActiveBanner tasks={activeTasks} onOpenDrawer={() => setTasksOpen(true)} />}
        <div className="export-center-body">
          <div className="export-center-main">
            <div {...panel('sessions')} hidden={tab !== 'sessions'}><SessionExportTab accountId={accountId} preselection={preselection}
              presentationVisible={page === 'export' && tab === 'sessions'} activation={exportConversationActivation} /></div>
            {tab === 'records' && <div {...panel('records')}><ExportRecordsTab accountId={accountId} names={names} /></div>}
            {tab === 'schedules' && <div {...panel('schedules')}><ChatExportSchedules accountId={accountId} conversations={conversations} /></div>}
          </div>
          <ExportTaskDrawer accountId={accountId} open={tasksOpen} onClose={() => setTasksOpen(false)} />
        </div>
      </>}
  </>
}
