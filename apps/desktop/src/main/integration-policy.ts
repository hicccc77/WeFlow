import { INTEGRATION_CATALOG, INTEGRATION_OPERATIONS, type IntegrationApplicationDraft, type IntegrationGrant, type IntegrationOperation } from '../shared/integration.ts'

export class IntegrationError extends Error {
  readonly status: number
  constructor(code: string, status = 400) { super(code); this.status = status }
}
export function fail(code: string, status = 400): never { throw new IntegrationError(code, status) }
export function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail('INVALID_ARGUMENTS')
  return value as Record<string, unknown>
}
export function closed(value: unknown, keys: string[]): Record<string, unknown> {
  const input = record(value)
  if (Object.keys(input).some(key => !keys.includes(key))) fail('UNKNOWN_FIELD')
  return input
}
export function text(value: unknown, max = 1024): string {
  if (typeof value !== 'string' || !value.trim() || value !== value.trim() || value.length > max || /[\x00-\x1f\x7f]/u.test(value)) fail('INVALID_ARGUMENTS')
  return value
}
export function integer(value: unknown, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min || value > max) fail('INVALID_ARGUMENTS')
  return value
}
export function operation(value: unknown): IntegrationOperation {
  if (!INTEGRATION_OPERATIONS.includes(value as IntegrationOperation)) fail('CAPABILITY_UNAVAILABLE', 404)
  return value as IntegrationOperation
}
function ids(value: unknown, max: number): string[] {
  if (!Array.isArray(value) || !value.length || value.length > max) fail('INVALID_ARGUMENTS')
  const values = value.map(item => text(item))
  if (new Set(values).size !== values.length) fail('INVALID_ARGUMENTS')
  return values
}
function bounds(input: Record<string, unknown>) {
  const startTimeUnixMs = input.startTimeUnixMs === undefined ? undefined : integer(input.startTimeUnixMs, 1, 8_640_000_000_000_000)
  const endTimeUnixMs = input.endTimeUnixMs === undefined ? undefined : integer(input.endTimeUnixMs, 1, 8_640_000_000_000_000)
  if (startTimeUnixMs !== undefined && endTimeUnixMs !== undefined && startTimeUnixMs > endTimeUnixMs) fail('INVALID_TIME_RANGE')
  return { startTimeUnixMs, endTimeUnixMs }
}
export function applicationDraft(value: unknown, now: number): IntegrationApplicationDraft {
  const input = closed(value, ['name', 'accountId', 'conversationIds', 'operations', 'startTimeUnixMs', 'endTimeUnixMs', 'expiresAt'])
  const operations = ids(input.operations, INTEGRATION_OPERATIONS.length).map(operation)
  return { name: text(input.name, 80), accountId: text(input.accountId, 256),
    conversationIds: input.conversationIds === null ? null : ids(input.conversationIds, 1000), operations,
    ...bounds(input), expiresAt: integer(input.expiresAt, now + 60_000, now + 366 * 86_400_000) }
}
export type IntegrationInput = {
  conversationId?: string; conversationIds?: string[]; query?: string; cursor?: string; limit?: number
  startTimeUnixMs?: number; endTimeUnixMs?: number; format?: string; media?: string[]; voiceTranscripts?: boolean
}
export function queryInput(op: IntegrationOperation, value: unknown, grant: IntegrationGrant): IntegrationInput {
  if (!grant.operations.includes(op)) fail('SCOPE_DENIED', 403)
  const schema = INTEGRATION_CATALOG.find(item => item.operation === op)!.inputSchema
  const input = closed(value, Object.keys(schema.properties as Record<string, unknown>))
  for (const key of schema.required as string[]) if (input[key] === undefined) fail('INVALID_ARGUMENTS')
  const out: IntegrationInput = {}
  if (op !== 'accounts.list' && op !== 'exports.start') {
    out.limit = input.limit === undefined ? 50 : integer(input.limit, 1, 200)
    if (input.cursor !== undefined && input.cursor !== '') out.cursor = text(input.cursor, 16384)
  }
  if (input.query !== undefined && !(op === 'contacts.list' && input.query === '')) out.query = text(input.query, 256)
  if (input.conversationId !== undefined) out.conversationId = text(input.conversationId)
  if (input.conversationIds !== undefined) out.conversationIds = ids(input.conversationIds, 100)
  const selected = out.conversationIds ?? (out.conversationId ? [out.conversationId] : [])
  if (grant.conversationIds && selected.some(id => !grant.conversationIds!.includes(id))) fail('CONVERSATION_DENIED', 403)
  if (op.startsWith('messages.') || op === 'exports.start') {
    const requested = bounds(input)
    out.startTimeUnixMs = requested.startTimeUnixMs ?? grant.startTimeUnixMs
    out.endTimeUnixMs = requested.endTimeUnixMs ?? grant.endTimeUnixMs
    if (grant.startTimeUnixMs !== undefined && (out.startTimeUnixMs ?? -1) < grant.startTimeUnixMs
      || grant.endTimeUnixMs !== undefined && (out.endTimeUnixMs ?? Infinity) > grant.endTimeUnixMs) fail('TIME_RANGE_DENIED', 403)
    bounds(out as Record<string, unknown>)
  }
  if (op === 'exports.start') {
    if (!['json', 'chatlab-json', 'chatlab-jsonl', 'html', 'markdown', 'txt', 'xlsx', 'sql', 'weclone'].includes(input.format as string)) fail('INVALID_FORMAT')
    if (!Array.isArray(input.media) || input.media.length > 5 || input.media.some(item => !['image', 'video', 'voice', 'emoji', 'file'].includes(item)) || new Set(input.media).size !== input.media.length) fail('INVALID_MEDIA')
    if (input.voiceTranscripts !== undefined && typeof input.voiceTranscripts !== 'boolean') fail('INVALID_ARGUMENTS')
    out.format = input.format as string; out.media = input.media as string[]; out.voiceTranscripts = input.voiceTranscripts === true
  }
  return out
}
