export type PendingResourceDiscoveryItem = Readonly<{
  conversationId: string
  localId: string
  journalOperation: string
  createdAtUnixMs: string
}>
export type PendingResourceDiscovery = Readonly<{
  accountId: string
  items: readonly PendingResourceDiscoveryItem[]
  complete: boolean
  inspectedSources: number
  observedAtUnixMs: string
}>

const controls = /[\u0000-\u001f\u007f-\u009f]/u
const identity = (value: unknown, max: number): value is string => typeof value === 'string'
  && Boolean(value.trim()) && !controls.test(value) && new TextEncoder().encode(value).length <= max
const positiveInt64 = (value: unknown): value is string => typeof value === 'string'
  && /^[1-9][0-9]{0,18}$/u.test(value) && BigInt(value) <= 9_223_372_036_854_775_807n

export function pendingResourceDiscoveryRequest(accountId: unknown, limit: unknown = 100): { accountId: string; limit: number } {
  if (!identity(accountId, 256) || accountId.trim() !== accountId || typeof limit !== 'number'
    || !Number.isInteger(limit) || limit < 1 || limit > 100) throw new Error('MESSAGE_RESOURCE_DISCOVERY_REQUEST_INVALID')
  return { accountId, limit }
}

function record(value: unknown, keys: readonly string[]): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || Reflect.ownKeys(value).length !== keys.length || keys.some(key =>
      !Object.hasOwn(Object.getOwnPropertyDescriptor(value, key) ?? {}, 'value'))) {
    throw new Error('MESSAGE_RESOURCE_DISCOVERY_RESULT_INVALID')
  }
  return value as Record<string, unknown>
}

/** Metadata only. The caller's account and requested bound are part of the observation. */
export function checkedPendingResourceDiscovery(input: unknown, accountId: string, limit = 100): PendingResourceDiscovery {
  pendingResourceDiscoveryRequest(accountId, limit)
  const value = record(input, ['accountId', 'items', 'complete', 'inspectedSources', 'observedAtUnixMs'])
  if (value.accountId !== accountId || !Array.isArray(value.items) || value.items.length > limit
    || typeof value.complete !== 'boolean' || typeof value.inspectedSources !== 'number'
    || !Number.isInteger(value.inspectedSources) || value.inspectedSources < 0 || value.inspectedSources > 256
    || value.items.length > 0 && value.inspectedSources === 0
    || !value.complete && value.items.length !== limit
    || !positiveInt64(value.observedAtUnixMs)) throw new Error('MESSAGE_RESOURCE_DISCOVERY_RESULT_INVALID')
  const items = value.items.map(item => {
    const row = record(item, ['conversationId', 'localId', 'journalOperation', 'createdAtUnixMs'])
    if (!identity(row.conversationId, 1024) || !positiveInt64(row.localId)
      || typeof row.journalOperation !== 'string' || !/^[0-9a-f]{64}$/u.test(row.journalOperation)
      || !positiveInt64(row.createdAtUnixMs)) throw new Error('MESSAGE_RESOURCE_DISCOVERY_RESULT_INVALID')
    return Object.freeze({ conversationId: row.conversationId, localId: row.localId,
      journalOperation: row.journalOperation, createdAtUnixMs: row.createdAtUnixMs })
  })
  return Object.freeze({ accountId, items: Object.freeze(items), complete: value.complete,
    inspectedSources: value.inspectedSources, observedAtUnixMs: value.observedAtUnixMs })
}
