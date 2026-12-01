export type MessageRecallAction = 'status' | 'install' | 'uninstall' | 'clear'
export type MessageRecallScope = { accountId: string; conversationId: string }
export type MessageRecallManage = MessageRecallScope & { action: MessageRecallAction; confirmClear?: boolean }
export type MessageRecallList = MessageRecallScope & { cursor?: string; limit?: number }
export type MessageAntiRecallStatus = {
  detected: boolean; usable: boolean; enabled: boolean; verified: boolean
  knownTables: number; protectedTables: number; retainedRows: string; confirmedRows: string; droppedRows: string
  partial: boolean; errorCode: string
  /** Another tool's anti-recall triggers on this conversation's tables, read by name only. Absent means none. */
  externalProtection?: MessageRecallExternalProtection
  /** How many of knownTables carry them. */
  externalTables?: number
  /** While the local write gate is closed, the retention writer's own load or policy code
   *  (e.g. WCDB_WRITER_ABI_INVALID), for technical details only. Absent or '' otherwise. */
  writerErrorCode?: string
}
/** WeFlow's anti_revoke_* triggers, or the WeFlow-style wf_recall_* set. */
export type MessageRecallExternalProtection = '' | 'weflow' | 'wf-recall'
export type MessageRecallRecord = {
  recordId: string; conversationId: string; originalLocalId: string; originalServerId: string
  originalSentAtUnixMs: string; originalSourceType: string; originalSender: string; originalText: string
  capturedAtUnixMs: string; confirmedAtUnixMs: string
  confirmation: 'delete_observed' | 'replacement_observed' | 'revoke_confirmed'
  provenance: 'alpha-native-trigger'; compressedContentRetained: boolean; packedInfoRetained: boolean; decodeErrorCode: string
}
export type MessageRecallPage = { records: MessageRecallRecord[]; nextCursor: string }
export type MessageRecallBridge = {
  manage(request: MessageRecallManage): Promise<MessageAntiRecallStatus>
  list(request: MessageRecallList): Promise<MessageRecallPage>
}
/** Status of many conversations read in one native pass. */
export const MESSAGE_RECALL_STATUS_BATCH_LIMIT = 500
export type MessageRecallStatusesRequest = { accountId: string; conversationIds: string[] }
/** A conflict that fails the single status call is this entry's `status.errorCode`. */
export type MessageRecallConversationStatus = { conversationId: string; status: MessageAntiRecallStatus }
/** One entry per requested conversation, in request order. */
export type MessageRecallStatuses = { statuses: MessageRecallConversationStatus[] }
export type MessageRecallStatusesBridge = {
  statuses(request: MessageRecallStatusesRequest): Promise<MessageRecallStatuses>
}
/** What the preload exposes as `window.weflowLite.messageRecall`. */
export type MessageRecallApi = MessageRecallBridge & MessageRecallStatusesBridge

function object(value: unknown, keys: string[]): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some((key) => !keys.includes(key))) throw new Error('MESSAGE_RECALL_REQUEST_INVALID')
  return value as Record<string, unknown>
}
function scope(value: Record<string, unknown>): MessageRecallScope {
  if (typeof value.accountId !== 'string' || !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(value.accountId)
    || value.accountId === '00000000-0000-0000-0000-000000000000' || typeof value.conversationId !== 'string'
    || !value.conversationId || value.conversationId.trim() !== value.conversationId || value.conversationId.includes('\0')
    || new TextEncoder().encode(value.conversationId).length > 1024) throw new Error('MESSAGE_RECALL_REQUEST_INVALID')
  return { accountId: value.accountId, conversationId: value.conversationId }
}
export function messageRecallManageRequest(raw: unknown): MessageRecallManage {
  const value = object(raw, ['accountId', 'conversationId', 'action', 'confirmClear'])
  if (typeof value.action !== 'string' || !['status', 'install', 'uninstall', 'clear'].includes(value.action)
    || (value.action === 'clear' ? value.confirmClear !== true : value.confirmClear !== undefined)) throw new Error('MESSAGE_RECALL_REQUEST_INVALID')
  return { ...scope(value), action: value.action as MessageRecallAction, ...(value.action === 'clear' ? { confirmClear: true } : {}) }
}
/** 1-500 ids, each valid as a single scope; a repeated id keeps its first place. */
export function messageRecallStatusesRequest(raw: unknown): MessageRecallStatusesRequest {
  const value = object(raw, ['accountId', 'conversationIds'])
  if (!Array.isArray(value.conversationIds) || !value.conversationIds.length
    || value.conversationIds.length > MESSAGE_RECALL_STATUS_BATCH_LIMIT) throw new Error('MESSAGE_RECALL_REQUEST_INVALID')
  const ids = value.conversationIds.map((conversationId: unknown) => scope({ accountId: value.accountId, conversationId }).conversationId)
  return { accountId: value.accountId as string, conversationIds: [...new Set(ids)] }
}
export function messageRecallListRequest(raw: unknown): Required<MessageRecallList> {
  const value = object(raw, ['accountId', 'conversationId', 'cursor', 'limit'])
  const cursor = value.cursor ?? ''
  const limit = value.limit ?? 20
  if (typeof cursor !== 'string' || (cursor !== '' && (!/^(?:0|[1-9][0-9]{0,6})$/.test(cursor) || Number(cursor) > 2570000))
    || typeof limit !== 'number' || !Number.isSafeInteger(limit) || limit < 1 || limit > 100) throw new Error('MESSAGE_RECALL_REQUEST_INVALID')
  return { ...scope(value), cursor, limit }
}
