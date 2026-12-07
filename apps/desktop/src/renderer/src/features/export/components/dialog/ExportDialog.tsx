import { ErrorLogExport } from '../../../../components/ErrorLogExport'
import { useEffect, useMemo, useState } from 'react'
import { Download, ListChecks, RotateCcw } from 'lucide-react'
import { useNavigation } from '../../../../app/use-navigation'
import { useWorkspace } from '../../../../app/workspace-context'
import { PortalWindow } from '../../../../components/window/PortalWindow'
import { ImageKeyDialog } from '../../../settings/components/ImageKeyDialog'
import { scopeTypeCounts } from '../../export-center-model'
import { requestExportTaskCenter, type ExportDialogRequest } from '../../export-dialog-store'
import { exportTaskBlocking, exportTasksBlocked, useExportTask, useExportTasks } from '../../export-tasks'
import { useChatExportCapabilityState } from '../../hooks/use-chat-export-capabilities'
import { useExportDraft } from '../../hooks/use-export-draft'
import { useExportStats } from '../../hooks/use-export-stats'
import { ExportTaskCard } from '../tasks/ExportTaskCard'
import { ExportContentField } from './ExportContentField'
import { ExportFormatField } from './ExportFormatField'
import { ExportMoreOptions } from './ExportMoreOptions'
import { ExportOutputField } from './ExportOutputField'
import { ExportRangeField } from './ExportRangeField'
import { ExportScopePanel } from './ExportScopePanel'

/**
 * The single-page export dialog in a window of its own: scope on the left;
 * format, time, content and location on the right; a summary by 开始导出. Starting
 * hands the export to the task center and shows its progress here; closing never stops it.
 */
export function ExportDialog({ request, onClose }: { request: ExportDialogRequest; onClose(): void }) {
  const { accountEpoch } = useWorkspace()
  const [openedEpoch] = useState(accountEpoch)
  const { navigate } = useNavigation()
  const capabilityState = useChatExportCapabilityState()
  const { capabilities } = capabilityState
  const draft = useExportDraft({ accountId: request.accountId, scope: request.conversations, accountScope: `${request.accountId}:${openedEpoch}`, capabilities,
    capabilitiesReady: !capabilityState.loading && !capabilityState.failed })
  const [imageKeyMissing, setImageKeyMissing] = useState(false)
  const [imageKeyRaise, setImageKeyRaise] = useState(0)
  useEffect(() => {
    let active = true
    void window.weflowLite.media?.getImageStatus(request.accountId, false).then(
      status => { if (active) setImageKeyMissing(!status.enabled) },
      () => undefined
    )
    return () => { active = false }
  }, [request.accountId, imageKeyRaise])
  const task = useExportTask(draft.taskId)
  const blocked = exportTasksBlocked(useExportTasks(request.accountId))
  const scopeIds = useMemo(() => draft.scope.map(item => item.id), [draft.scope])
  const stats = useExportStats(request.accountId, scopeIds, scopeIds, openedEpoch)
  const counted = stats.supported ? stats.stats : null
  const typeCounts = counted && scopeIds.every(id => counted.has(id)) ? scopeTypeCounts(scopeIds.map(id => counted.get(id))) : null
  // Choices belong to the account connection they were made in.
  useEffect(() => { if (accountEpoch !== openedEpoch) onClose() }, [accountEpoch, openedEpoch, onClose])
  // Removing or clearing a finished task in the task list returns the dialog cleanly to setup.
  useEffect(() => { if (draft.taskId && !task) draft.resetTask() }, [draft.taskId, task, draft.resetTask])
  const openCenter = (conversationIds: readonly string[]) => {
    onClose()
    if (!conversationIds.length) requestExportTaskCenter()
    navigate('export', conversationIds.length ? { exportRequest: { accountId: request.accountId, conversationIds: [...conversationIds] } } : {})
  }
  const subtitle = draft.scope.length === 1 ? `「${draft.scope[0].name}」的聊天记录` : `已选 ${draft.scope.length} 个会话`
  const canRetryInPlace = Boolean(task && task.state === 'done' && !exportTaskBlocking(task))
  return <PortalWindow title={task ? '导出已开始' : '导出聊天记录'} size={{ width: 1040, height: 780 }} className="export-dialog" onClose={onClose}>
    <header className="export-dialog-header">
      <p>{task ? '关闭窗口不会停止导出；进度也可在导出中心的导出任务里查看。' : subtitle}</p>
    </header>
    {task ? <>
      <div className="export-dialog-progress is-progress"><ExportTaskCard task={task} queueBlocked={blocked} /></div>
      <footer className="export-dialog-footer">
        <span className="export-dialog-spacer" />
        {canRetryInPlace && <button type="button" onClick={draft.resetTask}><RotateCcw size={15} aria-hidden="true" />再次导出</button>}
        <button type="button" onClick={() => openCenter([])}><ListChecks size={16} aria-hidden="true" />在导出中心查看</button>
        <button type="button" className="export-primary" autoFocus onClick={onClose}>完成</button>
      </footer>
    </> : <form className="export-dialog-form" aria-label="导出设置" noValidate onSubmit={event => { event.preventDefault(); draft.start(counted, Boolean(task)) }}>
      <div className="export-dialog-body">
        <ExportScopePanel accountId={request.accountId} draft={draft} stats={counted} onPickMore={() => openCenter(scopeIds)} />
        <div className="export-dialog-options">
          <ExportFormatField draft={draft} />
          <ExportRangeField draft={draft} />
          <ExportContentField draft={draft} capabilities={capabilities} typeCounts={typeCounts}
            imageKeyMissing={imageKeyMissing} onConfigureImageKey={() => setImageKeyRaise(value => value + 1)} />
          <ExportOutputField draft={draft} />
          <ExportMoreOptions draft={draft} />
        </div>
      </div>
      <footer className="export-dialog-footer">
        <div className="export-dialog-summary">
          <p>{draft.scope.length} 个会话 · {draft.formatInfo.name} · {draft.rangeLabel} · {draft.contentLabel}</p>
          {capabilityState.loading ? <p role="status">正在加载导出选项…</p>
            : capabilityState.failed ? <p className="is-error" role="alert">导出选项读取失败。<button type="button" onClick={capabilityState.retry}>重试</button> <ErrorLogExport /></p>
            : draft.error ? <p className="is-error" role="alert">{draft.error} <ErrorLogExport /></p>
            : blocked && !capabilities ? <p className="is-warning" role="status">有导出结果待核对，新导出会排队，核对后开始。</p>
            : !draft.directory ? <p>请先选择保存位置。</p> : null}
          {draft.batchCount > 1 && <p>将分为 {draft.batchCount} 批依次导出，保留全部导出选项。{draft.options.outputLayout === 'fixed' ? '保存到所选固定目录。' : '每批使用独立的导出文件夹。'}</p>}
        </div>
        <button type="button" onClick={onClose}>取消</button>
        <button type="submit" className="export-primary" onClick={event => { event.preventDefault(); draft.start(counted, Boolean(task)) }} disabled={!draft.ready}><Download size={16} aria-hidden="true" />开始导出</button>
      </footer>
    </form>}
    {imageKeyRaise > 0 && <ImageKeyDialog accountId={request.accountId} raise={imageKeyRaise}
      onStateChange={state => { if (state.status) setImageKeyMissing(!state.status.enabled) }}
      onClose={() => setImageKeyRaise(0)} />}
  </PortalWindow>
}
