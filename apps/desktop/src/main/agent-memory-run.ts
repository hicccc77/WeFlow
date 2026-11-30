import { randomUUID } from 'node:crypto'
import type { PersonaGatewayConnection } from './persona-gateway.ts'

/**
 * The memory layer's model turn, run through the Gateway as a `memory-extract` contract:
 * one turn, no tools, a closed JSON output, and no chat memory read or written. Main no longer
 * calls a model provider directly for memory upkeep.
 */
export const MEMORY_EXTRACT_SCHEMA_ID = 'alpha.memory-extract.output.v1'
const PROFILE_ID = 'alpha.agent.default'
const TERMINAL = new Set(['completed', 'completed_with_errors', 'failed', 'canceled'])
const MAX_RESPONSE_BYTES = 256 * 1024
const REQUEST_TIMEOUT_MS = 15_000

export const MEMORY_EXTRACT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['changes'],
  properties: {
    changes: {
      type: 'array',
      maxItems: 8,
      items: {
        type: 'object',
        additionalProperties: false,
        // Strict structured output requires every declared property. Unused
        // action fields are null; the memory parser still accepts old replies.
        required: ['action', 'id', 'title', 'detail', 'kind'],
        properties: {
          action: { type: 'string', enum: ['add', 'edit', 'remove'] },
          id: { type: ['string', 'null'], maxLength: 128 },
          title: { type: ['string', 'null'], maxLength: 64 },
          detail: { type: ['string', 'null'], maxLength: 400 },
          kind: { type: ['string', 'null'], enum: ['preference', 'communication', 'goal', 'project', 'identity', 'other', null] },
        },
      },
    },
  },
}

export class AgentMemoryRunError extends Error {
  readonly code: string
  constructor(code: string) {
    super(code)
    this.name = 'AgentMemoryRunError'
    this.code = code
  }
}

interface Dependencies {
  fetch(input: string, init: RequestInit): Promise<Response>
  randomId(): string
  now(): number
  sleep(ms: number): Promise<void>
  timeoutMs: number
  pollMs: number
}

interface ReplyResponse { status: number; value: unknown }

/** Runs memory upkeep as a Gateway run. The caller's settings revision is checked before anything is sent. */
export class AgentMemoryRunner {
  private readonly gateway: { getOrStart(): Promise<PersonaGatewayConnection> }
  private readonly assertRevision: (revision: string) => Promise<void>
  private readonly deps: Dependencies

  constructor(
    gateway: { getOrStart(): Promise<PersonaGatewayConnection> },
    assertRevision: (revision: string) => Promise<void>,
    dependencies: Partial<Dependencies> = {},
  ) {
    this.gateway = gateway
    this.assertRevision = assertRevision
    this.deps = {
      fetch: (url, init) => fetch(url, init),
      randomId: randomUUID,
      now: Date.now,
      sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
      timeoutMs: 90_000,
      pollMs: 1_000,
      ...dependencies,
    }
  }

  /** One structured turn. Returns the model's raw text, which the caller parses under its own rules. */
  async complete(revision: string, system: string, prompt: string): Promise<string> {
    await this.assertRevision(revision)
    const connection = await this.connect()
    const submitted = await this.call(connection, '/api/v1/agent/runs', {
      method: 'POST',
      key: this.deps.randomId(),
      body: {
        conversation_id: `memory-extract:${this.deps.randomId()}`,
        agent_profile_id: PROFILE_ID,
        enabled_tools: [],
        messages: [message('system', system), message('user', prompt)],
        structured_output: { schema_id: MEMORY_EXTRACT_SCHEMA_ID, json_schema: MEMORY_EXTRACT_SCHEMA },
      },
    })
    if (submitted.status !== 202) throw new AgentMemoryRunError('AGENT_MEMORY_RUN_REJECTED')
    const runId = requireRunId(submitted.value)
    const deadline = this.deps.now() + this.deps.timeoutMs
    for (;;) {
      const response = await this.call(connection, `/api/v1/runs/${runId}/result`, { method: 'GET' })
      if (response.status === 200) return finalText(response.value)
      if (response.status !== 202) throw new AgentMemoryRunError('AGENT_MEMORY_RUN_FAILED')
      if (this.deps.now() >= deadline) {
        await this.call(connection, `/api/v1/runs/${runId}:cancel`, {
          method: 'POST',
          key: this.deps.randomId(),
          body: { reason_code: 'memory_timeout' },
        }).catch(() => undefined)
        throw new AgentMemoryRunError('AGENT_MEMORY_TIMEOUT')
      }
      await this.deps.sleep(this.deps.pollMs)
    }
  }

  private async connect(): Promise<PersonaGatewayConnection> {
    const connection = await this.gateway.getOrStart()
    const base = new URL(connection.baseUrl)
    if (base.protocol !== 'http:' || base.hostname !== '127.0.0.1' || !base.port || base.username || base.password
      || base.pathname !== '/' || base.search || base.hash || !/^[\x21-\x7e]{32,256}$/u.test(connection.bearerToken)) {
      throw new AgentMemoryRunError('AGENT_MEMORY_GATEWAY_INVALID')
    }
    return connection
  }

  private async call(
    connection: PersonaGatewayConnection,
    path: string,
    options: { method: 'GET' | 'POST'; key?: string; body?: unknown },
  ): Promise<ReplyResponse> {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)
    try {
      const response = await this.deps.fetch(`${new URL(connection.baseUrl).origin}${path}`, {
        method: options.method,
        redirect: 'error',
        credentials: 'omit',
        cache: 'no-store',
        referrerPolicy: 'no-referrer',
        signal: controller.signal,
        headers: {
          authorization: `Bearer ${connection.bearerToken}`,
          accept: 'application/json',
          ...(options.body !== undefined ? { 'content-type': 'application/json' } : {}),
          ...(options.key ? { 'idempotency-key': options.key } : {}),
        },
        ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
      })
      const declared = Number(response.headers.get('content-length') ?? '0')
      const text = await response.text()
      if (declared > MAX_RESPONSE_BYTES || Buffer.byteLength(text) > MAX_RESPONSE_BYTES) throw new AgentMemoryRunError('AGENT_MEMORY_RESPONSE_INVALID')
      if (!response.headers.get('content-type')?.includes('json')) {
        if (response.status === 202 || response.status === 200) throw new AgentMemoryRunError('AGENT_MEMORY_RESPONSE_INVALID')
        return { status: response.status, value: null }
      }
      return { status: response.status, value: text ? JSON.parse(text) : null }
    } catch (error) {
      if (error instanceof AgentMemoryRunError) throw error
      throw new AgentMemoryRunError(controller.signal.aborted ? 'AGENT_MEMORY_TIMEOUT' : 'AGENT_MEMORY_REQUEST_FAILED')
    } finally {
      clearTimeout(timer)
    }
  }
}

function message(role: 'system' | 'user', text: string): { role: string; parts: Array<{ type: 'text'; text: string }> } {
  return { role, parts: [{ type: 'text', text }] }
}

function requireRunId(value: unknown): string {
  const id = value && typeof value === 'object' ? (value as Record<string, unknown>).run_id : undefined
  if (typeof id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u.test(id)) {
    throw new AgentMemoryRunError('AGENT_MEMORY_RESPONSE_INVALID')
  }
  return id
}

/** A completed run's `{ run, final_message }`: the text of its assistant message. */
function finalText(value: unknown): string {
  const body = value && typeof value === 'object' ? value as Record<string, unknown> : {}
  const run = body.run && typeof body.run === 'object' ? body.run as Record<string, unknown> : {}
  if (typeof run.state !== 'string' || !TERMINAL.has(run.state)) throw new AgentMemoryRunError('AGENT_MEMORY_RESPONSE_INVALID')
  if (run.state !== 'completed') throw new AgentMemoryRunError('AGENT_MEMORY_RUN_FAILED')
  const parts = body.final_message && typeof body.final_message === 'object'
    ? (body.final_message as Record<string, unknown>).parts
    : undefined
  if (!Array.isArray(parts)) throw new AgentMemoryRunError('AGENT_MEMORY_MODEL_OUTPUT_INVALID')
  const text = parts
    .map((part) => (part && typeof part === 'object' && (part as Record<string, unknown>).type === 'text' ? (part as Record<string, unknown>).text : ''))
    .filter((part): part is string => typeof part === 'string')
    .join('')
  if (!text.trim()) throw new AgentMemoryRunError('AGENT_MEMORY_MODEL_OUTPUT_INVALID')
  return text
}
