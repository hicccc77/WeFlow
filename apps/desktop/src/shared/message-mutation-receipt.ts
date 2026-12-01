import type { WeFlowLiteMessageMutationOperation, WeFlowLiteMessageMutationReceipt } from './bridge'

export type ExpectedMessageMutation = {
  accountId: string
  conversationId: string
  localId: number
  operation: WeFlowLiteMessageMutationOperation
  operationId?: string
}

/** A receipt is proof only for the exact submitted operation and message. */
export function assertMessageMutationReceipt(value: unknown, expected: ExpectedMessageMutation): asserts value is WeFlowLiteMessageMutationReceipt {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('MESSAGE_MUTATION_RECEIPT_INVALID')
  const receipt = value as Record<string, unknown>
  const token = (candidate: unknown) => typeof candidate === 'string' && candidate.length > 0 && candidate.length <= 128 && !/[\x00-\x20\x7f]/.test(candidate)
  const digest = (candidate: unknown) => typeof candidate === 'string' && /^[0-9a-f]{64}$/.test(candidate)
  const inserted = receipt.insertedLocalId
  const validInserted = expected.operation === 'insert_text' || expected.operation === 'persist_delivered_media'
    ? typeof inserted === 'string' && /^[1-9][0-9]{0,18}$/.test(inserted) && BigInt(inserted) <= 9_223_372_036_854_775_807n && inserted !== receipt.localId
    : inserted === undefined || inserted === '0'
  if (receipt.accountId !== expected.accountId || receipt.conversationId !== expected.conversationId
    || receipt.localId !== String(expected.localId) || receipt.operation !== expected.operation
    || !token(receipt.operationId) || !token(receipt.permitId)
    || (expected.operationId !== undefined && receipt.operationId !== expected.operationId)
    || !digest(receipt.beforeSha256) || !digest(receipt.afterSha256)
    || !validInserted || receipt.affectedRows !== 1 || typeof receipt.committedAtUnixMs !== 'string'
    || !/^[1-9][0-9]{0,18}$/.test(receipt.committedAtUnixMs)
    || BigInt(receipt.committedAtUnixMs) > 9_223_372_036_854_775_807n) {
    throw new Error('MESSAGE_MUTATION_RECEIPT_INVALID')
  }
}
