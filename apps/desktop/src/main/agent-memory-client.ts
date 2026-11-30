import { randomUUID } from 'node:crypto'

import type {
  AgentMemoryMutationResult,
  AgentMemoryScope,
  AgentMemoryScopeList,
  AgentMemoryScopeSummary,
} from '../shared/bridge.ts'
import type { PersonaGatewayConnection } from './persona-gateway.ts'

const DEFAULT_REQUEST_TIMEOUT_MS = 15_000
const MAX_RESPONSE_BYTES = 64 * 1024
const MAX_PROFILE_ID_BYTES = 128
const MAX_SCOPE_VALUE_BYTES = 256
const MAX_SCOPE_ID_BYTES = 256
const MAX_LIST_LIMIT = 1_000

const SCOPE_KINDS = new Set([
  'global',
  'account',
  'conversation',
  'official_account',
  'persona',
  'bot',
])

export type AgentMemoryClientErrorCode =
  | 'agent_memory.request_invalid'
  | 'agent_memory.response_invalid'
  | 'agent_memory.request_failed'
  | 'agent_memory.request_timeout'
  | 'agent_memory.request_canceled'
  | 'persona_gateway.connection_invalid'
  | string

export class AgentMemoryClientError extends Error {
  readonly code: AgentMemoryClientErrorCode
  readonly retryable: boolean
  readonly status?: number

  constructor(code: AgentMemoryClientErrorCode, retryable = false, status?: number) {
    super(code)
    this.name = 'AgentMemoryClientError'
    this.code = code
    this.retryable = retryable
    this.status = status
  }
}

export interface AgentMemoryGatewayProvider {
  getOrStart(): Promise<PersonaGatewayConnection>
}

interface AgentMemoryClientDependencies {
  fetch(input: string, init: RequestInit): Promise<Response>
  randomId(): string
}

export interface AgentMemoryClientOptions {
  requestTimeoutMs?: number
}

/** Typed local HTTP client for Engine-owned encrypted Agent-memory maintenance. */
export class AgentMemoryClient {
  private readonly gateway: AgentMemoryGatewayProvider
  private readonly requestTimeoutMs: number
  private readonly dependencies: AgentMemoryClientDependencies

  constructor(
    gateway: AgentMemoryGatewayProvider,
    options: AgentMemoryClientOptions = {},
    dependencies: Partial<AgentMemoryClientDependencies> = {},
  ) {
    this.gateway = gateway
    this.requestTimeoutMs = boundedInteger(
      options.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS,
      250,
      60_000,
    )
    this.dependencies = {
      fetch: (input, init) => fetch(input, init),
      randomId: randomUUID,
      ...dependencies,
    }
  }

  async listScopes(
    profileId: string,
    limit = 100,
    signal?: AbortSignal,
  ): Promise<AgentMemoryScopeList> {
    const profile = requireProfileId(profileId)
    const boundedLimit = boundedInteger(limit, 1, MAX_LIST_LIMIT)
    const query = new URLSearchParams({ profile_id: profile, limit: String(boundedLimit) })
    const response = await this.request(
      `/api/v1/agent-memory/scopes?${query.toString()}`,
      { method: 'GET', headers: { accept: 'application/json' } },
      signal,
    )
    if (response.status !== 200) await throwResponseError(response)
    return parseScopeList(await readBoundedJson(response), response.status)
  }

  async clearScope(
    profileId: string,
    scope: AgentMemoryScope,
    signal?: AbortSignal,
  ): Promise<AgentMemoryMutationResult> {
    const body = {
      profile_id: requireProfileId(profileId),
      scope: serializeScope(scope),
    }
    const response = await this.request(
      '/api/v1/agent-memory/scopes:clear',
      {
        method: 'POST',
        headers: mutationHeaders(this.newIdempotencyKey('clear')),
        body: JSON.stringify(body),
      },
      signal,
    )
    if (response.status !== 200) await throwResponseError(response)
    const result = parseMutation(await readBoundedJson(response), response.status)
    if (result.conversationDeleted) throw responseInvalid(response.status)
    return result
  }

  async deleteScope(
    scopeId: string,
    profileId: string,
    signal?: AbortSignal,
  ): Promise<AgentMemoryMutationResult> {
    const normalizedScopeId = requireOpaqueId(scopeId, 'request')
    const body = { profile_id: requireProfileId(profileId) }
    const response = await this.request(
      `/api/v1/agent-memory/scopes/${encodeURIComponent(normalizedScopeId)}`,
      {
        method: 'DELETE',
        headers: mutationHeaders(this.newIdempotencyKey('delete')),
        body: JSON.stringify(body),
      },
      signal,
    )
    if (response.status !== 200) await throwResponseError(response)
    const result = parseMutation(await readBoundedJson(response), response.status)
    if (!result.conversationDeleted || result.scopeId !== normalizedScopeId) {
      throw responseInvalid(response.status)
    }
    return result
  }

  private newIdempotencyKey(operation: 'clear' | 'delete'): string {
    const id = this.dependencies.randomId()
    if (!isVisibleAscii(id, 128)) throw requestInvalid()
    return `agent-memory-${operation}-${id}`
  }

  private async request(
    path: string,
    init: RequestInit,
    externalSignal?: AbortSignal,
  ): Promise<Response> {
    const connection = validateConnection(await this.gateway.getOrStart())
    const request = timedSignal(externalSignal, this.requestTimeoutMs)
    try {
      return await this.dependencies.fetch(`${connection.baseUrl}${path}`, {
        ...init,
        redirect: 'error',
        cache: 'no-store',
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        signal: request.signal,
        headers: {
          ...recordHeaders(init.headers),
          authorization: `Bearer ${connection.bearerToken}`,
        },
      })
    } catch {
      if (externalSignal?.aborted) throw new AgentMemoryClientError('agent_memory.request_canceled')
      if (request.timedOut()) throw new AgentMemoryClientError('agent_memory.request_timeout', true)
      throw new AgentMemoryClientError('agent_memory.request_failed', true)
    } finally {
      request.dispose()
    }
  }
}

function serializeScope(scope: AgentMemoryScope): Record<string, string> {
  if (!isRecord(scope) || !SCOPE_KINDS.has(String(scope.kind))) throw requestInvalid()
  if (scope.kind === 'global') {
    if (Object.keys(scope).length !== 1 || 'value' in scope) throw requestInvalid()
    return { kind: 'global' }
  }
  if (Object.keys(scope).sort().join(',') !== 'kind,value') throw requestInvalid()
  const value = requireScopeValue(scope.value)
  return { kind: scope.kind, value }
}

function parseScopeList(value: unknown, status?: number): AgentMemoryScopeList {
  if (
    !isRecord(value)
    || !hasExactKeys(value, ['count', 'scopes'])
    || !isBoundedInteger(value.count, 0, MAX_LIST_LIMIT)
    || !Array.isArray(value.scopes)
    || value.scopes.length !== value.count
  ) throw responseInvalid(status)
  return {
    count: value.count,
    scopes: value.scopes.map((scope) => parseScopeSummary(scope, status)),
  }
}

function parseScopeSummary(value: unknown, status?: number): AgentMemoryScopeSummary {
  if (
    !isRecord(value)
    || !hasExactKeys(value, [
      'created_at',
      'message_count',
      'profile_id',
      'scope_id',
      'scope_kind',
      'updated_at',
    ])
    || !SCOPE_KINDS.has(String(value.scope_kind))
    || !isProfileId(value.profile_id)
    || !isBoundedInteger(value.message_count, 0, Number.MAX_SAFE_INTEGER)
    || !isTimestamp(value.created_at)
    || !isTimestamp(value.updated_at)
  ) throw responseInvalid(status)
  return {
    scopeId: requireOpaqueId(value.scope_id, 'response', status),
    scopeKind: value.scope_kind as AgentMemoryScope['kind'],
    profileId: value.profile_id,
    messageCount: value.message_count,
    createdAt: value.created_at,
    updatedAt: value.updated_at,
  }
}

function parseMutation(value: unknown, status?: number): AgentMemoryMutationResult {
  if (
    !isRecord(value)
    || !hasExactKeys(value, [
      'conversation_deleted',
      'messages_deleted',
      'operation_id',
      'replayed',
      'scope_id',
    ])
    || !isBoundedInteger(value.messages_deleted, 0, Number.MAX_SAFE_INTEGER)
    || typeof value.conversation_deleted !== 'boolean'
    || typeof value.replayed !== 'boolean'
  ) throw responseInvalid(status)
  return {
    operationId: requireOpaqueId(value.operation_id, 'response', status),
    scopeId: requireOpaqueId(value.scope_id, 'response', status),
    messagesDeleted: value.messages_deleted,
    conversationDeleted: value.conversation_deleted,
    replayed: value.replayed,
  }
}

async function throwResponseError(response: Response): Promise<never> {
  let value: unknown
  try {
    value = await readBoundedJson(response)
  } catch {
    throw responseInvalid(response.status)
  }
  if (
    isRecord(value)
    && typeof value.code === 'string'
    && /^[a-zA-Z0-9._-]{1,128}$/u.test(value.code)
  ) {
    throw new AgentMemoryClientError(value.code, value.retryable === true, response.status)
  }
  throw responseInvalid(response.status)
}

async function readBoundedJson(response: Response): Promise<unknown> {
  const contentType = response.headers.get('content-type') ?? ''
  if (!/^application\/(?:problem\+)?json(?:\s*;|$)/iu.test(contentType)) {
    throw responseInvalid(response.status)
  }
  const declared = Number(response.headers.get('content-length') ?? '0')
  if (Number.isFinite(declared) && declared > MAX_RESPONSE_BYTES) throw responseInvalid(response.status)
  if (!response.body) throw responseInvalid(response.status)
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    for (;;) {
      const chunk = await reader.read()
      if (chunk.done) break
      total += chunk.value.byteLength
      if (total > MAX_RESPONSE_BYTES) throw responseInvalid(response.status)
      chunks.push(chunk.value)
    }
  } finally {
    reader.releaseLock()
  }
  try {
    return JSON.parse(Buffer.concat(chunks.map((chunk) => Buffer.from(chunk))).toString('utf8'))
  } catch {
    throw responseInvalid(response.status)
  }
}

function validateConnection(connection: PersonaGatewayConnection): PersonaGatewayConnection {
  if (!isRecord(connection) || !isVisibleAscii(connection.bearerToken, 256) || connection.bearerToken.length < 32) {
    throw new AgentMemoryClientError('persona_gateway.connection_invalid')
  }
  let url: URL
  try {
    url = new URL(connection.baseUrl)
  } catch {
    throw new AgentMemoryClientError('persona_gateway.connection_invalid')
  }
  if (
    url.protocol !== 'http:'
    || url.hostname !== '127.0.0.1'
    || !url.port
    || url.pathname !== '/'
    || url.search
    || url.hash
    || url.username
    || url.password
  ) throw new AgentMemoryClientError('persona_gateway.connection_invalid')
  return { baseUrl: url.origin, bearerToken: connection.bearerToken }
}

function mutationHeaders(idempotencyKey: string): Record<string, string> {
  if (!isVisibleAscii(idempotencyKey, 128) || idempotencyKey.length < 16) throw requestInvalid()
  return {
    accept: 'application/json',
    'content-type': 'application/json',
    'idempotency-key': idempotencyKey,
  }
}

function timedSignal(external: AbortSignal | undefined, timeoutMs: number): {
  signal: AbortSignal
  timedOut(): boolean
  dispose(): void
} {
  const controller = new AbortController()
  let timeout = false
  const onAbort = (): void => controller.abort()
  external?.addEventListener('abort', onAbort, { once: true })
  if (external?.aborted) controller.abort()
  const timer = setTimeout(() => {
    timeout = true
    controller.abort()
  }, timeoutMs)
  return {
    signal: controller.signal,
    timedOut: () => timeout,
    dispose: () => {
      clearTimeout(timer)
      external?.removeEventListener('abort', onAbort)
    },
  }
}

function requireProfileId(value: unknown): string {
  if (!isProfileId(value)) throw requestInvalid()
  return value
}

function isProfileId(value: unknown): value is string {
  return typeof value === 'string'
    && value.trim().length > 0
    && Buffer.byteLength(value, 'utf8') <= MAX_PROFILE_ID_BYTES
    && !/[\u0000-\u001f\u007f]/u.test(value)
}

function requireScopeValue(value: unknown): string {
  if (
    typeof value !== 'string'
    || value.trim().length === 0
    || Buffer.byteLength(value, 'utf8') > MAX_SCOPE_VALUE_BYTES
    || /[\u0000-\u001f\u007f]/u.test(value)
  ) throw requestInvalid()
  return value
}

function requireOpaqueId(
  value: unknown,
  source: 'request' | 'response',
  status?: number,
): string {
  if (
    typeof value !== 'string'
    || value.length === 0
    || Buffer.byteLength(value, 'utf8') > MAX_SCOPE_ID_BYTES
    || !isVisibleAscii(value, MAX_SCOPE_ID_BYTES)
  ) {
    if (source === 'response') throw responseInvalid(status)
    throw requestInvalid()
  }
  return value
}

function boundedInteger(value: unknown, minimum: number, maximum: number): number {
  if (!isBoundedInteger(value, minimum, maximum)) throw requestInvalid()
  return value
}

function isBoundedInteger(value: unknown, minimum: number, maximum: number): value is number {
  return typeof value === 'number'
    && Number.isSafeInteger(value)
    && value >= minimum
    && value <= maximum
}

function isTimestamp(value: unknown): value is string {
  return typeof value === 'string'
    && value.length >= 20
    && value.length <= 64
    && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/u.test(value)
    && Number.isFinite(Date.parse(value))
}

function isVisibleAscii(value: unknown, maximum: number): value is string {
  return typeof value === 'string'
    && value.length > 0
    && value.length <= maximum
    && /^[\x21-\x7e]+$/u.test(value)
}

function recordHeaders(value: HeadersInit | undefined): Record<string, string> {
  if (!value) return {}
  return Object.fromEntries(new Headers(value).entries())
}

function hasExactKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  return Object.keys(value).sort().join('\0') === [...keys].sort().join('\0')
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function requestInvalid(): AgentMemoryClientError {
  return new AgentMemoryClientError('agent_memory.request_invalid')
}

function responseInvalid(status?: number): AgentMemoryClientError {
  return new AgentMemoryClientError('agent_memory.response_invalid', false, status)
}
