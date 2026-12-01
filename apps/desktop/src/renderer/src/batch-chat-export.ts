import { exportOutcomeUnknown } from './workspace-export-ux.ts'

export type BatchChatItem = { id: string; name: string; destinationPath: string }
export type BatchChatReceipt = { destinationPath: string; format: string; itemCount: number; mediaManifestPath?: string; mediaIncluded?: number; mediaFailed?: number }
export type BatchChatResult = BatchChatItem & { state: 'pending' | 'running' | 'completed' | 'failed' | 'stopped'; receipt?: BatchChatReceipt; error?: string }
export type BatchChatControl = { stop: boolean }

/** Serial queue: a stop never claims to cancel the currently awaited export. */
export async function runBatchChatExport(
  items: readonly BatchChatItem[], control: BatchChatControl,
  execute: (item: BatchChatItem) => Promise<BatchChatReceipt>,
  onChange: (rows: BatchChatResult[]) => void
): Promise<BatchChatResult[]> {
  const rows: BatchChatResult[] = items.map((item) => ({ ...item, state: 'pending' }))
  const publish = () => onChange(rows.map((row) => ({ ...row })))
  publish()
  for (let index = 0; index < rows.length; index++) {
    if (control.stop) {
      for (let remaining = index; remaining < rows.length; remaining++) rows[remaining].state = 'stopped'
      publish(); break
    }
    rows[index].state = 'running'; publish()
    try {
      const receipt = await execute({ id: rows[index].id, name: rows[index].name, destinationPath: rows[index].destinationPath })
      rows[index] = { ...rows[index], state: 'completed', receipt }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      rows[index] = { ...rows[index], state: 'failed', error: message }
      // A timed-out IPC can leave Engine work running: do not dispatch another item.
      if (exportOutcomeUnknown(message)) control.stop = true
    }
    publish()
  }
  return rows
}
