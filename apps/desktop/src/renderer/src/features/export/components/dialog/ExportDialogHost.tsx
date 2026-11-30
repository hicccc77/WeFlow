import { useEffect } from 'react'
import { useWorkspace } from '../../../../app/workspace-context'
import { closeExportDialog, useExportDialogRequest } from '../../export-dialog-store'
import { restoreEngineTasks, stopExportTasksOutside } from '../../export-tasks'
import { useChatExportCapabilityState } from '../../hooks/use-chat-export-capabilities'
import { ExportDialog } from './ExportDialog'
import '../../export.css'

/**
 * Mounted once in the workspace shell: shows the export dialog over any page and keeps
 * the task center on the active account. Another account or epoch closes the dialog
 * and stops the rest of other tasks; leaving the workspace (lock, setup) stops them all.
 */
export function ExportDialogHost() {
  useChatExportCapabilityState()
  const request = useExportDialogRequest()
  const { activeAccountId, accountEpoch, hasRemoteAccount } = useWorkspace()
  const accountId = hasRemoteAccount ? activeAccountId : ''
  useEffect(() => {
    stopExportTasksOutside(accountId ? `${accountId}:${accountEpoch}` : null)
    if (accountId) void restoreEngineTasks(accountId, `${accountId}:${accountEpoch}`)
  }, [accountId, accountEpoch])
  useEffect(() => () => stopExportTasksOutside(null), [])
  useEffect(() => { if (request && request.accountId !== accountId) closeExportDialog(request.nonce) }, [request, accountId])
  if (!request || request.accountId !== accountId) return null
  return <ExportDialog key={request.nonce} request={request} onClose={() => closeExportDialog(request.nonce)} />
}
