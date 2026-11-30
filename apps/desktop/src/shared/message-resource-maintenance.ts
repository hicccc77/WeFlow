/** Maintenance of an existing edit journal; not another message edit kind. */
export type ResourceMaintenanceAction = 'inspect' | 'reconcile'
export type ResourceMaintenanceRequest = {
  accountId: string
  conversationId: string
  localId: number
  mutationLocator: string
  action: ResourceMaintenanceAction
  expectedJournalOperation: string
}
export type ResourceMaintenanceReceipt = {
  operationId: string
  permitId: string
  accountId: string
  conversationId: string
  localId: string
  action: ResourceMaintenanceAction
  journalOperation: string
  state: 'none' | 'pending' | 'completed'
  committed: boolean
  observedAtUnixMs: string
}
export type ResourceMaintenanceAttempt = {
  operationId: string
  accountId: string
  conversationId: string
  localId: string
  expectedJournalOperation: string
  startedAtUnixMs: string
}
export type ResourceMaintenancePending = {
  attempt: ResourceMaintenanceAttempt
  phase: 'pending' | 'unconfirmed' | 'reviewed' | 'confirmed'
}
const controls = /[\u0000-\u001f\u007f-\u009f]/u
const journal = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f]{64}$/u.test(value)
const identity = (value: unknown, max: number): value is string => typeof value === 'string'
  && Boolean(value.trim()) && new TextEncoder().encode(value).length <= max && !controls.test(value)

export function resourceMaintenanceRequest(value: unknown): ResourceMaintenanceRequest {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('MESSAGE_RESOURCE_REQUEST_INVALID')
  const request = value as Record<string, unknown>
  const keys = ['accountId', 'conversationId', 'localId', 'mutationLocator', 'action', 'expectedJournalOperation']
  if (Reflect.ownKeys(request).length !== keys.length || keys.some(key => !Object.hasOwn(request, key)
    || !Object.hasOwn(Object.getOwnPropertyDescriptor(request, key) ?? {}, 'value'))
    || !identity(request.accountId, 256) || request.accountId.trim() !== request.accountId
    || !identity(request.conversationId, 1024) || typeof request.localId !== 'number'
    || !Number.isSafeInteger(request.localId) || request.localId <= 0
    || typeof request.mutationLocator !== 'string' || !/^mut1_[0-9a-f]{64}$/u.test(request.mutationLocator)
    || (request.action === 'inspect' ? request.expectedJournalOperation !== ''
      : request.action !== 'reconcile' || !journal(request.expectedJournalOperation))) throw new Error('MESSAGE_RESOURCE_REQUEST_INVALID')
  return { accountId: request.accountId, conversationId: request.conversationId, localId: request.localId,
    mutationLocator: request.mutationLocator, action: request.action as ResourceMaintenanceAction, expectedJournalOperation: request.expectedJournalOperation as string }
}

export function assertResourceMaintenanceReceipt(value: unknown, request: ResourceMaintenanceRequest, operationId: string): asserts value is ResourceMaintenanceReceipt {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('MESSAGE_RESOURCE_RECEIPT_INVALID')
  const receipt = value as Record<string, unknown>
  if (!identity(operationId, 128) || operationId.trim() !== operationId || receipt.operationId !== operationId
    || !identity(receipt.permitId, 256) || receipt.permitId.trim() !== receipt.permitId
    || receipt.accountId !== request.accountId || receipt.conversationId !== request.conversationId
    || receipt.localId !== String(request.localId) || receipt.action !== request.action || typeof receipt.committed !== 'boolean'
    || typeof receipt.observedAtUnixMs !== 'string' || !/^[1-9][0-9]{0,18}$/u.test(receipt.observedAtUnixMs)
    || BigInt(receipt.observedAtUnixMs) > 9_223_372_036_854_775_807n
    || (request.action === 'inspect' ? receipt.committed
      || (receipt.state === 'none' ? receipt.journalOperation !== '' : receipt.state !== 'pending' || !journal(receipt.journalOperation))
      : receipt.state !== 'completed' || receipt.journalOperation !== request.expectedJournalOperation)) {
    throw new Error('MESSAGE_RESOURCE_RECEIPT_INVALID')
  }
}
