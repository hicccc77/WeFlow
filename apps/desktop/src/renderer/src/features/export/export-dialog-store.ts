import { useSyncExternalStore } from 'react'
import type { ExportConversationKind } from './export-center-model.ts'

export type ExportDialogConversation = { id: string; name: string; kind: ExportConversationKind; avatarUri?: string }

/** One opening of the export dialog (导出此会话, a row's 导出, 批量导出), bound to its account. */
export type ExportDialogRequest = { nonce: number; accountId: string; conversations: readonly ExportDialogConversation[] }

let current: ExportDialogRequest | null = null
let nonce = 0
const listeners = new Set<() => void>()
const publish = (next: ExportDialogRequest | null) => { current = next; for (const listener of listeners) listener() }

/** Opens the dialog over any page; a later opening replaces an earlier one. */
export function openExportDialog(request: { accountId: string; conversations: readonly ExportDialogConversation[] }): void {
  const seen = new Set<string>()
  const conversations = request.conversations.filter(item => item.id && !seen.has(item.id) && Boolean(seen.add(item.id)))
  if (!request.accountId || !conversations.length) return
  publish({ nonce: ++nonce, accountId: request.accountId, conversations })
}

/** Closes the given opening only, so a stale close never hides a newer one. */
export function closeExportDialog(requestNonce: number): void {
  if (current?.nonce === requestNonce) publish(null)
}

/** 在导出中心查看: the export center opens its task list once it shows, even on its first mount. */
let taskCenterRequested = false

export function requestExportTaskCenter(): void {
  taskCenterRequested = true
  for (const listener of listeners) listener()
}

export function consumeExportTaskCenterRequest(): void {
  if (!taskCenterRequested) return
  taskCenterRequested = false
  for (const listener of listeners) listener()
}

const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } }
const snapshot = () => current
const taskCenterSnapshot = () => taskCenterRequested

export function useExportDialogRequest(): ExportDialogRequest | null {
  return useSyncExternalStore(subscribe, snapshot, snapshot)
}

export function useExportTaskCenterRequest(): boolean {
  return useSyncExternalStore(subscribe, taskCenterSnapshot, taskCenterSnapshot)
}
