import type { GetChatExportStatsRequest, GetChatExportStatsResponse } from '@weflow-lite/protocol/alpha/engine/v1/engine'
import type { ChatExportStatsResult } from '../shared/chat-export-v2'
import { chatExportStatsFromWire, CHAT_EXPORT_STATS_TIMEOUT_MS } from './chat-export-v2-wire.ts'

/** The dedicated Engine scan lane accepts one complete bounded UI batch. */
export async function readBatchedChatExportStats(request: GetChatExportStatsRequest, deps: {
  read(request: GetChatExportStatsRequest, timeoutMs: number): Promise<GetChatExportStatsResponse | undefined>
  scope(): Promise<string>
  now?(): number
}): Promise<ChatExportStatsResult> {
  const now = deps.now ?? (() => performance.now())
  const deadline = now() + CHAT_EXPORT_STATS_TIMEOUT_MS
  const remaining = () => { const value = deadline - now(); if (value <= 0) throw Error('CHAT_EXPORT_STATS_TIMEOUT'); return Math.ceil(value) }
  // Freeze caller-owned ids before the first asynchronous operation.
  const batch = { ...request, conversationIds: [...request.conversationIds] }
  const scope = await deps.scope()
  const response = await deps.read(batch, remaining())
  const result = chatExportStatsFromWire(response, batch)
  remaining()
  if (await deps.scope() !== scope) throw Error('CHAT_EXPORT_STATS_SCOPE_CHANGED')
  remaining()
  return result
}
