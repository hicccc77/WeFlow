import { useState } from 'react'
import { Tabs } from '../../../../components/ui/tabs'
import { useChatExportRuns } from '../../hooks/use-chat-export-runs'
import { ChatExportHistory } from './ChatExportHistory'
import { ChatExportAttempts } from './ChatExportAttempts'

type RecordView = 'runs' | 'attempts'
const VIEWS = [
  { id: 'runs', label: '定时导出任务' },
  { id: 'attempts', label: '准备记录' }
] as const

export function ExportRecordsTab({ accountId, names }: { accountId: string; names: ReadonlyMap<string, string> }) {
  const [view, setView] = useState<RecordView>('runs')
  const runs = useChatExportRuns(accountId)
  return <div className="export-tab-body">
    <Tabs<RecordView> items={VIEWS} value={view} onChange={setView} label="导出记录类型" idPrefix="export-records" className="export-subtabs" />
    <div role="tabpanel" id={`export-records-panel-${view}`} aria-labelledby={`export-records-tab-${view}`}>
      {view === 'runs' && <ChatExportHistory runs={runs} names={names} />}
      {view === 'attempts' && <ChatExportAttempts accountId={accountId} names={names} onRun={runId => { runs.getRun(runId); setView('runs') }} />}
    </div>
  </div>
}
