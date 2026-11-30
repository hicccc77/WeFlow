import { isAgentHistoryRead } from './agent-history-routes.ts'
import { randomUUID } from 'node:crypto'

import {
  AGENT_ANALYSIS_STRATEGIES,
  AGENT_ARTIFACT_KINDS,
  AGENT_ASSOCIATION_KINDS,
  AGENT_ASSOCIATION_STATUSES,
  AGENT_TASK_KINDS,
  AGENT_TASK_STATES,
  type AgentAnalysisCoverage,
  type AgentAnalysisResult,
  type AgentAnalysisStart,
  type AgentAnalysisStrategy,
  type AgentArtifact,
  type AgentArtifactDetail,
  type AgentArtifactKind,
  type AgentArtifactRevision,
  type AgentAssociation,
  type AgentAssociationChange,
  type AgentAssociationKind,
  type AgentAssociationStatus,
  type AgentDelegation,
  type AgentDelegationMerge,
  type AgentDelegationResult,
  type AgentDelegationState,
  type AgentEditedBy,
  type AgentTaskBudget,
  type AgentTaskDelegationCreated,
  type AgentTaskDelegations,
  type CreateAgentTaskDelegationInput,
  type AgentTask,
  type AgentTaskDetail,
  type AgentTaskGuidance,
  type AgentTaskKind,
  type AgentTaskRunLink,
  type AgentTaskRunRole,
  type AgentTaskState,
  type ChangeAgentAssociationInput,
  type CreateAgentArtifactInput,
  type CreateAgentAssociationInput,
  type CreateAgentTaskInput,
  type ReviseAgentArtifactInput,
} from '../shared/agent-task.ts'
import type { PersonaGatewayConnection } from './persona-gateway.ts'

const DEFAULT_REQUEST_TIMEOUT_MS = 15_000
const MAX_JSON_BYTES = 2 * 1024 * 1024
const MAX_GUIDANCE_BYTES = 16_384
const MAX_TITLE_BYTES = 512
const MAX_ORIGIN_BYTES = 64
const MAX_ACCOUNT_BYTES = 256
const MAX_ARTIFACT_BYTES = 1_048_576
const MAX_PROVENANCE_BYTES = 65_536
const MAX_ASSOCIATION_LABEL_BYTES = 256
const MAX_ASSOCIATION_REASON_BYTES = 1_024
const MAX_ASSOCIATION_MEMBERS = 64
const MAX_ASSOCIATION_MEMBER_BYTES = 256
// The store's bounds for delegated children; the Gateway enforces them again.
const MAX_DELEGATION_QUESTION_BYTES = 2_000
const MAX_DELEGATION_LABEL_BYTES = 480
const MAX_DELEGATION_CONVERSATIONS = 5
const MAX_DELEGATION_INPUTS = 32
const MAX_DELEGATION_REF_BYTES = 128
const MAX_DELEGATION_CLAIMS = 64
const MAX_DELEGATION_KEY_BYTES = 64
const MAX_DELEGATION_VALUE_BYTES = 256
const MAX_DELEGATION_EVIDENCE = 128
const MAX_DELEGATION_OPEN_ITEMS = 32
const MAX_DELEGATION_OPEN_ITEM_BYTES = 256
const MAX_LIST = 200
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const SHA256 = /^[0-9a-f]{64}$/

export type AgentTaskClientErrorCode =
  | 'agent_task.request_invalid'
  | 'agent_task.response_invalid'
  | 'agent_task.request_failed'
  | 'agent_task.request_timeout'
  | 'agent_task.request_canceled'
  | 'agent_task.not_found'
  | 'agent_task.revision_conflict'
  | 'agent_task.transition_invalid'
  | 'agent_task.finished'
  | 'agent_task.idempotency_conflict'
  | 'agent_task.analysis_not_started'
  | 'agent_task.analysis_unavailable'
  | 'agent_task.conflict'
  | 'agent_task.budget_exhausted'
  | 'agent_task.gateway_error'

/** Gateway problem codes that Main translates into stable client codes. */
const GATEWAY_CODES: Record<string, AgentTaskClientErrorCode> = {
  'agent.task_not_found': 'agent_task.not_found',
  'agent.task_run_not_found': 'agent_task.not_found',
  'agent.task_revision_conflict': 'agent_task.revision_conflict',
  'agent.task_transition_invalid': 'agent_task.transition_invalid',
  'agent.task_finished': 'agent_task.finished',
  'agent.task_idempotency_conflict': 'agent_task.idempotency_conflict',
  'agent.task_request_invalid': 'agent_task.request_invalid',
  'agent.task_id_invalid': 'agent_task.request_invalid',
  'agent.artifact_id_invalid': 'agent_task.request_invalid',
  'analysis.scope_invalid': 'agent_task.request_invalid',
  'analysis.provider_profile_invalid': 'agent_task.request_invalid',
  'analysis.not_started': 'agent_task.analysis_not_started',
  'analysis.unavailable': 'agent_task.analysis_unavailable',
  'analysis.association_invalid': 'agent_task.request_invalid',
  'analysis.member_unknown': 'agent_task.request_invalid',
  'analysis.association_not_found': 'agent_task.not_found',
  'analysis.association_version_conflict': 'agent_task.revision_conflict',
  'analysis.association_retired': 'agent_task.conflict',
  'agent.delegation_parent_finished': 'agent_task.finished',
  'agent.delegation_budget_exhausted': 'agent_task.budget_exhausted',
  'agent.delegation_budget_committed': 'agent_task.conflict',
  'agent.delegation_not_reserved': 'agent_task.conflict',
  'agent.delegation_over_share': 'agent_task.request_invalid',
  'agent.delegation_invalid': 'agent_task.request_invalid',
  'agent.delegation_concurrent': 'agent_task.conflict',
  'agent.delegation_idempotency_conflict': 'agent_task.idempotency_conflict',
  'delegation.scope_invalid': 'agent_task.request_invalid',
  'request.idempotency_key_required': 'agent_task.request_invalid',
  'request.json_invalid': 'agent_task.request_invalid',
}

export class AgentTaskClientError extends Error {
  readonly code: AgentTaskClientErrorCode
  readonly retryable: boolean
  readonly status?: number
  /** The Gateway problem code, when the Gateway answered with one. */
  readonly gatewayCode?: string

  constructor(
    code: AgentTaskClientErrorCode,
    options: { retryable?: boolean; status?: number; gatewayCode?: string } = {},
  ) {
    super(code)
    this.name = 'AgentTaskClientError'
    this.code = code
    this.retryable = options.retryable ?? false
    this.status = options.status
    this.gatewayCode = options.gatewayCode
  }
}

export interface AgentTaskGatewayProvider {
  getOrStart(): Promise<PersonaGatewayConnection>
}

interface AgentTaskClientDependencies {
  fetch(input: string, init: RequestInit): Promise<Response>
  randomId(): string
}

export interface AgentTaskClientOptions {
  historyGateway?: AgentTaskGatewayProvider
  requestTimeoutMs?: number
}

/** Typed Main-side client for the Gateway's caller-scoped agent task routes. */
export class AgentTaskClient {
  private readonly historyGateway?: AgentTaskGatewayProvider
  private readonly gateway: AgentTaskGatewayProvider
  private readonly requestTimeoutMs: number
  private readonly dependencies: AgentTaskClientDependencies

  constructor(
    gateway: AgentTaskGatewayProvider,
    options: AgentTaskClientOptions = {},
    dependencies: Partial<AgentTaskClientDependencies> = {},
  ) {
    this.gateway = gateway
    this.historyGateway = options.historyGateway
    this.requestTimeoutMs = boundedInteger(options.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS, 250, 60_000)
    this.dependencies = {
      fetch: (input, init) => fetch(input, init),
      randomId: randomUUID,
      ...dependencies,
    }
  }

  async createTask(
    input: CreateAgentTaskInput,
    idempotencyKey: string,
    signal?: AbortSignal,
  ): Promise<{ task: AgentTask; created: boolean }> {
    if (!AGENT_TASK_KINDS.includes(input.kind) || !isNonBlankText(input.origin, MAX_ORIGIN_BYTES) || !isRecord(input.scope)) {
      throw requestInvalid()
    }
    // The Gateway accepts 16-128 visible ASCII bytes; refuse anything else before sending.
    if (idempotencyKey.length < 16 || !isVisibleAscii(idempotencyKey, 128)) throw requestInvalid()
    const body = {
      kind: input.kind,
      origin: input.origin,
      ...(input.accountId ? { account_id: input.accountId } : {}),
      scope: input.scope,
    }
    const response = await this.request(
      '/api/v1/agent/tasks',
      { method: 'POST', headers: jsonHeaders({ 'idempotency-key': idempotencyKey }), body: JSON.stringify(body) },
      signal,
    )
    if (response.status !== 200 && response.status !== 201) await throwResponseError(response)
    const value = await readBoundedJson(response)
    if (!isRecord(value) || typeof value.created !== 'boolean') throw responseInvalid(response.status)
    return { task: parseTask(value.task, response.status), created: value.created }
  }

  async listTasks(options: { state?: AgentTaskState; kind?: AgentTaskKind; limit?: number } = {}, signal?: AbortSignal): Promise<AgentTask[]> {
    const query = new URLSearchParams({ limit: String(boundedInteger(options.limit ?? 50, 1, MAX_LIST)) })
    if (options.state !== undefined) {
      if (!AGENT_TASK_STATES.includes(options.state)) throw requestInvalid()
      query.set('state', options.state)
    }
    if (options.kind !== undefined) {
      if (!AGENT_TASK_KINDS.includes(options.kind)) throw requestInvalid()
      query.set('kind', options.kind)
    }
    const response = await this.request(`/api/v1/agent/tasks?${query.toString()}`, { method: 'GET', headers: jsonHeaders() }, signal)
    if (response.status !== 200) await throwResponseError(response)
    const value = await readBoundedJson(response)
    if (!isRecord(value) || !Array.isArray(value.tasks) || value.tasks.length > MAX_LIST) throw responseInvalid(response.status)
    return value.tasks.map((task) => parseTask(task, response.status))
  }

  async getTask(taskId: string, signal?: AbortSignal): Promise<AgentTaskDetail> {
    const id = requireUuid(taskId)
    const response = await this.request(`/api/v1/agent/tasks/${id}`, { method: 'GET', headers: jsonHeaders() }, signal)
    if (response.status !== 200) await throwResponseError(response)
    const value = await readBoundedJson(response)
    if (!isRecord(value) || !Array.isArray(value.guidance) || !Array.isArray(value.runs)) throw responseInvalid(response.status)
    return {
      task: parseTask(value.task, response.status),
      guidance: value.guidance.map((item) => parseGuidance(item, response.status)),
      runs: value.runs.map((item) => parseRunLink(item, response.status)),
    }
  }

  async addGuidance(taskId: string, expectedRevision: number, body: string, signal?: AbortSignal): Promise<AgentTask> {
    const id = requireUuid(taskId)
    requireRevision(expectedRevision)
    if (!isNonBlankText(body, MAX_GUIDANCE_BYTES)) throw requestInvalid()
    const response = await this.request(
      `/api/v1/agent/tasks/${id}/guidance`,
      { method: 'POST', headers: jsonHeaders(), body: JSON.stringify({ expected_revision: expectedRevision, body }) },
      signal,
    )
    if (response.status !== 200) await throwResponseError(response)
    return parseTaskEnvelope(await readBoundedJson(response), response.status)
  }

  async transitionTask(taskId: string, expectedRevision: number, to: AgentTaskState, signal?: AbortSignal): Promise<AgentTask> {
    const id = requireUuid(taskId)
    requireRevision(expectedRevision)
    if (!AGENT_TASK_STATES.includes(to)) throw requestInvalid()
    const response = await this.request(
      `/api/v1/agent/tasks/${id}/state`,
      { method: 'POST', headers: jsonHeaders(), body: JSON.stringify({ expected_revision: expectedRevision, to }) },
      signal,
    )
    if (response.status !== 200) await throwResponseError(response)
    return parseTaskEnvelope(await readBoundedJson(response), response.status)
  }

  async listArtifacts(taskId: string, signal?: AbortSignal): Promise<AgentArtifact[]> {
    const id = requireUuid(taskId)
    const response = await this.request(`/api/v1/agent/tasks/${id}/artifacts`, { method: 'GET', headers: jsonHeaders() }, signal)
    if (response.status !== 200) await throwResponseError(response)
    const value = await readBoundedJson(response)
    if (!isRecord(value) || !Array.isArray(value.artifacts)) throw responseInvalid(response.status)
    return value.artifacts.map((item) => parseArtifact(item, response.status))
  }

  async createArtifact(taskId: string, input: CreateAgentArtifactInput, signal?: AbortSignal): Promise<AgentArtifact> {
    const id = requireUuid(taskId)
    if (!AGENT_ARTIFACT_KINDS.includes(input.kind)) throw requestInvalid()
    const body = {
      kind: input.kind,
      title: requireTitle(input.title),
      body: requireArtifactBody(input.body),
      edited_by: requireEditedBy(input.editedBy),
      provenance: requireProvenance(input.provenance),
    }
    const response = await this.request(
      `/api/v1/agent/tasks/${id}/artifacts`,
      { method: 'POST', headers: jsonHeaders(), body: JSON.stringify(body) },
      signal,
    )
    if (response.status !== 201) await throwResponseError(response)
    const value = await readBoundedJson(response)
    if (!isRecord(value)) throw responseInvalid(response.status)
    return parseArtifact(value.artifact, response.status)
  }

  async getArtifact(artifactId: string, signal?: AbortSignal): Promise<AgentArtifactDetail> {
    const id = requireUuid(artifactId)
    const response = await this.request(`/api/v1/agent/artifacts/${id}`, { method: 'GET', headers: jsonHeaders() }, signal)
    if (response.status !== 200) await throwResponseError(response)
    const value = await readBoundedJson(response)
    if (!isRecord(value) || !Array.isArray(value.revisions)) throw responseInvalid(response.status)
    return {
      artifact: parseArtifact(value.artifact, response.status),
      revisions: value.revisions.map((item) => parseRevision(item, response.status)),
    }
  }

  async reviseArtifact(
    artifactId: string,
    expectedRevision: number,
    input: ReviseAgentArtifactInput,
    signal?: AbortSignal,
  ): Promise<AgentArtifact> {
    const id = requireUuid(artifactId)
    requireRevision(expectedRevision)
    const body = {
      expected_revision: expectedRevision,
      ...(input.title !== undefined ? { title: requireTitle(input.title) } : {}),
      body: requireArtifactBody(input.body),
      edited_by: requireEditedBy(input.editedBy),
      provenance: requireProvenance(input.provenance),
    }
    const response = await this.request(
      `/api/v1/agent/artifacts/${id}/revisions`,
      { method: 'POST', headers: jsonHeaders(), body: JSON.stringify(body) },
      signal,
    )
    if (response.status !== 200) await throwResponseError(response)
    const value = await readBoundedJson(response)
    if (!isRecord(value)) throw responseInvalid(response.status)
    return parseArtifact(value.artifact, response.status)
  }

  // Deep analysis -------------------------------------------------------------

  /** Starts an analysis Run for a deep-analysis task. The Gateway checks the revision and the scope before reading. */
  async startAnalysis(
    taskId: string,
    expectedRevision: number,
    idempotencyKey: string,
    strategy: AgentAnalysisStrategy = 'default',
    signal?: AbortSignal,
  ): Promise<AgentAnalysisStart> {
    const id = requireUuid(taskId)
    requireRevision(expectedRevision)
    if (idempotencyKey.length < 16 || !isVisibleAscii(idempotencyKey, 128)) throw requestInvalid()
    if (!AGENT_ANALYSIS_STRATEGIES.includes(strategy)) throw requestInvalid()
    const response = await this.request(
      `/api/v1/agent/tasks/${id}/analysis`,
      { method: 'POST', headers: jsonHeaders({ 'idempotency-key': idempotencyKey }), body: JSON.stringify({ expected_revision: expectedRevision, strategy }) },
      signal,
    )
    if (response.status !== 202) await throwResponseError(response)
    const value = await readBoundedJson(response)
    if (!isRecord(value) || !isUuidValue(value.run_id) || typeof value.run_state !== 'string' || typeof value.created !== 'boolean'
      || !isNonNegativeInteger(value.evidence_count) || !Array.isArray(value.coverage)) {
      throw responseInvalid(response.status)
    }
    return {
      task: parseTask(value.task, response.status),
      runId: value.run_id,
      runState: value.run_state,
      created: value.created,
      evidenceCount: value.evidence_count,
      coverage: value.coverage.map(item => parseCoverage(item, response.status)),
    }
  }

  /** The task's latest analysis. `null` when no analysis Run has been started for the task yet. */
  async readAnalysis(taskId: string, signal?: AbortSignal): Promise<AgentAnalysisResult | null> {
    const id = requireUuid(taskId)
    try {
      const response = await this.request(`/api/v1/agent/tasks/${id}/analysis`, { method: 'GET', headers: jsonHeaders() }, signal)
      if (response.status !== 200) await throwResponseError(response)
      const value = await readBoundedJson(response)
      if (!isRecord(value) || typeof value.run_state !== 'string') throw responseInvalid(response.status)
      return {
        task: parseTask(value.task, response.status),
        runState: value.run_state,
        analysis: value.analysis === null ? null : parseAnalysisResult(value.analysis, response.status),
      }
    } catch (error) {
      if (error instanceof AgentTaskClientError && error.code === 'agent_task.analysis_not_started') return null
      throw error
    }
  }

  // Associations --------------------------------------------------------------

  async listAssociations(taskId: string, signal?: AbortSignal): Promise<AgentAssociation[]> {
    const id = requireUuid(taskId)
    const response = await this.request(`/api/v1/agent/tasks/${id}/associations`, { method: 'GET', headers: jsonHeaders() }, signal)
    if (response.status !== 200) await throwResponseError(response)
    const value = await readBoundedJson(response)
    if (!isRecord(value) || !Array.isArray(value.associations) || value.associations.length > MAX_LIST) throw responseInvalid(response.status)
    return value.associations.map(item => parseAssociation(item, response.status))
  }

  async createAssociation(taskId: string, input: CreateAgentAssociationInput, signal?: AbortSignal): Promise<AgentAssociation> {
    const id = requireUuid(taskId)
    if (!AGENT_ASSOCIATION_KINDS.includes(input.kind) || !isNonBlankText(input.label, MAX_ASSOCIATION_LABEL_BYTES)
      || !isMemberList(input.members) || !isNonBlankText(input.reason, MAX_ASSOCIATION_REASON_BYTES)) {
      throw requestInvalid()
    }
    const response = await this.request(
      `/api/v1/agent/tasks/${id}/associations`,
      {
        method: 'POST',
        headers: jsonHeaders(),
        body: JSON.stringify({ kind: input.kind, label: input.label, members: input.members, reason: input.reason }),
      },
      signal,
    )
    if (response.status !== 201) await throwResponseError(response)
    const value = await readBoundedJson(response)
    if (!isRecord(value)) throw responseInvalid(response.status)
    return parseAssociation(value.association, response.status)
  }

  /** Applies one correction against the version the user saw. Returns the associations the change touched. */
  async changeAssociation(
    taskId: string,
    associationId: string,
    input: ChangeAgentAssociationInput,
    signal?: AbortSignal,
  ): Promise<AgentAssociation[]> {
    const task = requireUuid(taskId)
    const id = requireUuid(associationId)
    requireRevision(input.expectedVersion)
    if (!isNonBlankText(input.reason, MAX_ASSOCIATION_REASON_BYTES)) throw requestInvalid()
    const body = { expected_version: input.expectedVersion, reason: input.reason, change: associationChangeBody(input.change) }
    const response = await this.request(
      `/api/v1/agent/tasks/${task}/associations/${id}/changes`,
      { method: 'POST', headers: jsonHeaders(), body: JSON.stringify(body) },
      signal,
    )
    if (response.status !== 200) await throwResponseError(response)
    const value = await readBoundedJson(response)
    if (!isRecord(value) || !Array.isArray(value.associations) || value.associations.length > MAX_LIST) throw responseInvalid(response.status)
    return value.associations.map(item => parseAssociation(item, response.status))
  }

  // Delegation ---------------------------------------------------------------

  /** Sets how many runs the task may delegate. The Gateway refuses a limit below what is reserved or spent. */
  async setTaskBudget(taskId: string, budgetLimit: number, signal?: AbortSignal): Promise<AgentTaskBudget> {
    const id = requireUuid(taskId)
    if (!isNonNegativeInteger(budgetLimit)) throw requestInvalid()
    const response = await this.request(
      `/api/v1/agent/tasks/${id}/budget`,
      { method: 'PUT', headers: jsonHeaders(), body: JSON.stringify({ budget_limit: budgetLimit }) },
      signal,
    )
    if (response.status !== 200) await throwResponseError(response)
    const value = await readBoundedJson(response)
    if (!isRecord(value)) throw responseInvalid(response.status)
    return parseBudget(value.budget, response.status)
  }

  /** The budget, every child with its state and result, and the parent's merged view of them. */
  async listDelegations(taskId: string, signal?: AbortSignal): Promise<AgentTaskDelegations> {
    const id = requireUuid(taskId)
    const response = await this.request(`/api/v1/agent/tasks/${id}/delegations`, { method: 'GET', headers: jsonHeaders() }, signal)
    if (response.status !== 200) await throwResponseError(response)
    const value = await readBoundedJson(response)
    if (!isRecord(value) || !Array.isArray(value.delegations) || value.delegations.length > MAX_LIST) {
      throw responseInvalid(response.status)
    }
    return {
      budget: parseBudget(value.budget, response.status),
      delegations: value.delegations.map(item => parseDelegation(item, response.status)),
      merge: parseMerge(value.merge, response.status),
    }
  }

  /** Delegates one narrow question. The idempotency key makes a retry return the same child. */
  async createDelegation(
    taskId: string,
    input: CreateAgentTaskDelegationInput,
    idempotencyKey: string,
    signal?: AbortSignal,
  ): Promise<AgentTaskDelegationCreated> {
    const id = requireUuid(taskId)
    if (!isNonBlankText(input.question, MAX_DELEGATION_QUESTION_BYTES) || !isConversationList(input.conversations)
      || !isPositiveInteger(input.budgetShare)) {
      throw requestInvalid()
    }
    if (idempotencyKey.length < 16 || !isVisibleAscii(idempotencyKey, 128)) throw requestInvalid()
    const response = await this.request(
      `/api/v1/agent/tasks/${id}/delegations`,
      {
        method: 'POST',
        headers: jsonHeaders({ 'idempotency-key': idempotencyKey }),
        body: JSON.stringify({ question: input.question, conversations: input.conversations, budget_share: input.budgetShare }),
      },
      signal,
    )
    if (response.status !== 200 && response.status !== 201) await throwResponseError(response)
    const value = await readBoundedJson(response)
    if (!isRecord(value) || typeof value.created !== 'boolean') throw responseInvalid(response.status)
    return { delegation: parseDelegation(value.delegation, response.status), created: value.created }
  }

  private async request(path: string, init: RequestInit, externalSignal?: AbortSignal): Promise<Response> {
    const connection = validateConnection(await ((init.method ?? 'GET') === 'GET' && isAgentHistoryRead(path) ? this.historyGateway ?? this.gateway : this.gateway).getOrStart())
    const request = timedSignal(externalSignal, this.requestTimeoutMs)
    try {
      return await this.dependencies.fetch(`${connection.baseUrl}${path}`, {
        ...init,
        redirect: 'error',
        cache: 'no-store',
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        signal: request.signal,
        headers: { ...recordHeaders(init.headers), authorization: `Bearer ${connection.bearerToken}` },
      })
    } catch {
      if (externalSignal?.aborted) throw new AgentTaskClientError('agent_task.request_canceled')
      if (request.timedOut()) throw new AgentTaskClientError('agent_task.request_timeout', { retryable: true })
      throw new AgentTaskClientError('agent_task.request_failed', { retryable: true })
    } finally {
      request.dispose()
    }
  }
}

function parseTaskEnvelope(value: unknown, status: number): AgentTask {
  if (!isRecord(value)) throw responseInvalid(status)
  return parseTask(value.task, status)
}

function parseTask(value: unknown, status?: number): AgentTask {
  if (
    !isRecord(value)
    || !isUuidValue(value.task_id)
    || !AGENT_TASK_KINDS.includes(value.kind as AgentTaskKind)
    || !isNonBlankText(value.origin, MAX_ORIGIN_BYTES)
    || !(value.account_id === null || isNonBlankText(value.account_id, MAX_ACCOUNT_BYTES))
    || !isRecord(value.scope)
    || !AGENT_TASK_STATES.includes(value.state as AgentTaskState)
    || !isNonNegativeInteger(value.guidance_revision)
    || !isPositiveInteger(value.revision)
    || !(value.legacy_kind === null || typeof value.legacy_kind === 'string')
    || !(value.legacy_id === null || typeof value.legacy_id === 'string')
    || !isNonNegativeInteger(value.created_at_unix_ms)
    || !isNonNegativeInteger(value.updated_at_unix_ms)
  ) throw responseInvalid(status)
  return {
    taskId: value.task_id,
    kind: value.kind as AgentTaskKind,
    origin: value.origin,
    accountId: value.account_id,
    scope: value.scope,
    state: value.state as AgentTaskState,
    guidanceRevision: value.guidance_revision,
    revision: value.revision,
    legacyKind: value.legacy_kind,
    legacyId: value.legacy_id,
    createdAtUnixMs: value.created_at_unix_ms,
    updatedAtUnixMs: value.updated_at_unix_ms,
  }
}

function parseGuidance(value: unknown, status?: number): AgentTaskGuidance {
  if (
    !isRecord(value)
    || !isPositiveInteger(value.guidance_revision)
    || !isNonBlankText(value.body, MAX_GUIDANCE_BYTES)
    || (value.author !== 'user' && value.author !== 'system')
    || !isNonNegativeInteger(value.created_at_unix_ms)
  ) throw responseInvalid(status)
  return {
    guidanceRevision: value.guidance_revision,
    body: value.body,
    author: value.author,
    createdAtUnixMs: value.created_at_unix_ms,
  }
}

function parseRunLink(value: unknown, status?: number): AgentTaskRunLink {
  if (
    !isRecord(value)
    || !isUuidValue(value.run_id)
    || !['primary', 'child', 'review'].includes(String(value.role))
    || !isNonNegativeInteger(value.guidance_revision)
    || !isNonNegativeInteger(value.created_at_unix_ms)
  ) throw responseInvalid(status)
  return {
    runId: value.run_id,
    role: value.role as AgentTaskRunRole,
    guidanceRevision: value.guidance_revision,
    createdAtUnixMs: value.created_at_unix_ms,
  }
}

function parseArtifact(value: unknown, status?: number): AgentArtifact {
  if (
    !isRecord(value)
    || !isUuidValue(value.artifact_id)
    || !isUuidValue(value.task_id)
    || !AGENT_ARTIFACT_KINDS.includes(value.kind as AgentArtifactKind)
    || !isNonBlankText(value.title, MAX_TITLE_BYTES)
    || !isPositiveInteger(value.revision)
    || typeof value.body !== 'string'
    || typeof value.body_sha256 !== 'string' || !SHA256.test(value.body_sha256)
    || !isEditedBy(value.edited_by)
    || !isRecord(value.provenance)
    || !isNonNegativeInteger(value.created_at_unix_ms)
    || !isNonNegativeInteger(value.updated_at_unix_ms)
  ) throw responseInvalid(status)
  return {
    artifactId: value.artifact_id,
    taskId: value.task_id,
    kind: value.kind as AgentArtifactKind,
    title: value.title,
    revision: value.revision,
    body: value.body,
    bodySha256: value.body_sha256,
    editedBy: value.edited_by,
    provenance: value.provenance,
    createdAtUnixMs: value.created_at_unix_ms,
    updatedAtUnixMs: value.updated_at_unix_ms,
  }
}

function parseRevision(value: unknown, status?: number): AgentArtifactRevision {
  if (
    !isRecord(value)
    || !isPositiveInteger(value.revision)
    || typeof value.body !== 'string'
    || typeof value.body_sha256 !== 'string' || !SHA256.test(value.body_sha256)
    || !isEditedBy(value.edited_by)
    || !isRecord(value.provenance)
    || !isNonNegativeInteger(value.created_at_unix_ms)
  ) throw responseInvalid(status)
  return {
    revision: value.revision,
    body: value.body,
    bodySha256: value.body_sha256,
    editedBy: value.edited_by,
    provenance: value.provenance,
    createdAtUnixMs: value.created_at_unix_ms,
  }
}

async function throwResponseError(response: Response): Promise<never> {
  let value: unknown
  try {
    value = await readBoundedJson(response)
  } catch {
    throw new AgentTaskClientError('agent_task.gateway_error', { status: response.status })
  }
  const gatewayCode = isRecord(value) && typeof value.code === 'string' ? value.code : undefined
  const mapped = gatewayCode ? GATEWAY_CODES[gatewayCode] : undefined
  const code = mapped ?? (response.status === 404 ? 'agent_task.not_found' : 'agent_task.gateway_error')
  const retryable = isRecord(value) && value.retryable === true
  throw new AgentTaskClientError(code, { status: response.status, retryable, gatewayCode })
}

async function readBoundedJson(response: Response): Promise<unknown> {
  const text = await response.text()
  if (Buffer.byteLength(text, 'utf8') > MAX_JSON_BYTES) throw responseInvalid(response.status)
  try {
    return JSON.parse(text) as unknown
  } catch {
    throw responseInvalid(response.status)
  }
}

function parseCoverage(value: unknown, status: number): AgentAnalysisCoverage {
  if (!isRecord(value) || typeof value.conversation_id !== 'string' || !isNonNegativeInteger(value.pages)
    || !isNonNegativeInteger(value.messages_read) || !isNullableInteger(value.oldest_unix_ms) || !isNullableInteger(value.newest_unix_ms)
    || typeof value.budget_reached !== 'boolean' || typeof value.exhausted !== 'boolean') {
    throw responseInvalid(status)
  }
  return {
    conversationId: value.conversation_id,
    pages: value.pages,
    messagesRead: value.messages_read,
    oldestUnixMs: value.oldest_unix_ms,
    newestUnixMs: value.newest_unix_ms,
    budgetReached: value.budget_reached,
    exhausted: value.exhausted,
  }
}

function parseAnalysisResult(value: unknown, status: number): NonNullable<AgentAnalysisResult['analysis']> {
  if (!isRecord(value) || !isRecord(value.validation)) throw responseInvalid(status)
  const validation = value.validation
  if (!isNonNegativeInteger(validation.accepted) || !Array.isArray(validation.rejected) || validation.rejected.length > MAX_LIST) {
    throw responseInvalid(status)
  }
  return {
    artifact: parseArtifact(value.artifact, status),
    accepted: validation.accepted,
    rejected: validation.rejected.map(item => {
      if (!isRecord(item) || !isNonNegativeInteger(item.index) || typeof item.reason !== 'string') throw responseInvalid(status)
      return { index: item.index, reason: item.reason }
    }),
  }
}

function parseAssociation(value: unknown, status: number): AgentAssociation {
  if (!isRecord(value) || !isUuidValue(value.association_id) || !isUuidValue(value.task_id)
    || !(AGENT_ASSOCIATION_KINDS as readonly unknown[]).includes(value.kind) || typeof value.label !== 'string'
    || !isMemberList(value.members, 0) || !(AGENT_ASSOCIATION_STATUSES as readonly unknown[]).includes(value.status)
    || !isPositiveInteger(value.version) || !isNonNegativeInteger(value.created_at_unix_ms) || !isNonNegativeInteger(value.updated_at_unix_ms)) {
    throw responseInvalid(status)
  }
  return {
    associationId: value.association_id,
    taskId: value.task_id,
    kind: value.kind as AgentAssociationKind,
    label: value.label,
    members: value.members,
    status: value.status as AgentAssociationStatus,
    version: value.version,
    createdAtUnixMs: value.created_at_unix_ms,
    updatedAtUnixMs: value.updated_at_unix_ms,
  }
}

/** Member references are evidence identifiers; a correction names them, the Gateway checks them against the analysis. */
function isMemberList(value: unknown, minimum = 1): value is string[] {
  return Array.isArray(value) && value.length >= minimum && value.length <= MAX_ASSOCIATION_MEMBERS
    && value.every(member => isNonBlankText(member, MAX_ASSOCIATION_MEMBER_BYTES))
}

function isNullableInteger(value: unknown): value is number | null {
  return value === null || (typeof value === 'number' && Number.isSafeInteger(value))
}

function associationChangeBody(change: AgentAssociationChange): Record<string, unknown> {
  switch (change.type) {
    case 'merge':
      requireRevision(change.otherExpectedVersion)
      return { type: 'merge', other: requireUuid(change.other), other_expected_version: change.otherExpectedVersion }
    case 'split':
      if (!isNonBlankText(change.label, MAX_ASSOCIATION_LABEL_BYTES) || !isMemberList(change.members)) throw requestInvalid()
      return { type: 'split', members: change.members, label: change.label }
    case 'unlink':
      if (!isNonBlankText(change.member, MAX_ASSOCIATION_MEMBER_BYTES)) throw requestInvalid()
      return { type: 'unlink', member: change.member }
    case 'reject':
    case 'confirm':
      return { type: change.type }
    case 'revise': {
      const labelOk = change.label === undefined || isNonBlankText(change.label, MAX_ASSOCIATION_LABEL_BYTES)
      const membersOk = change.members === undefined || isMemberList(change.members)
      if ((change.label === undefined && change.members === undefined) || !labelOk || !membersOk) throw requestInvalid()
      return {
        type: 'revise',
        ...(change.label !== undefined ? { label: change.label } : {}),
        ...(change.members !== undefined ? { members: change.members } : {}),
      }
    }
    default:
      throw requestInvalid()
  }
}

const DELEGATION_STATES: readonly AgentDelegationState[] = ['reserved', 'settled', 'released']

function parseBudget(value: unknown, status: number): AgentTaskBudget {
  if (!isRecord(value) || !isUuidValue(value.task_id)
    || !(value.budget_limit === null || isNonNegativeInteger(value.budget_limit))
    || !isNonNegativeInteger(value.reserved) || !isNonNegativeInteger(value.spent) || !isNonNegativeInteger(value.available)) {
    throw responseInvalid(status)
  }
  return {
    taskId: value.task_id,
    budgetLimit: value.budget_limit,
    reserved: value.reserved,
    spent: value.spent,
    available: value.available,
  }
}

function parseDelegation(value: unknown, status: number): AgentDelegation {
  if (!isRecord(value) || !isUuidValue(value.child_task_id) || !isUuidValue(value.parent_task_id)
    || !isNonBlankText(value.question_label, MAX_DELEGATION_LABEL_BYTES) || !isStringList(value.input_refs, MAX_DELEGATION_INPUTS, MAX_DELEGATION_REF_BYTES)
    || !isPositiveInteger(value.budget_share) || !isNonNegativeInteger(value.budget_spent)
    || !(DELEGATION_STATES as readonly unknown[]).includes(value.state)
    || !(value.result === null || isRecord(value.result))
    || !isNonNegativeInteger(value.created_at_unix_ms)
    || !(value.settled_at_unix_ms === null || isNonNegativeInteger(value.settled_at_unix_ms))) {
    throw responseInvalid(status)
  }
  return {
    childTaskId: value.child_task_id,
    parentTaskId: value.parent_task_id,
    questionLabel: value.question_label,
    inputRefs: value.input_refs,
    budgetShare: value.budget_share,
    budgetSpent: value.budget_spent,
    state: value.state as AgentDelegationState,
    result: value.result === null ? null : parseDelegationResult(value.result, status),
    createdAtUnixMs: value.created_at_unix_ms,
    settledAtUnixMs: value.settled_at_unix_ms,
  }
}

function parseDelegationResult(value: unknown, status: number): AgentDelegationResult {
  if (!isRecord(value) || !Array.isArray(value.claims) || value.claims.length > MAX_DELEGATION_CLAIMS
    || !isStringList(value.evidence_refs, MAX_DELEGATION_EVIDENCE, MAX_DELEGATION_REF_BYTES)
    || !isStringList(value.open_items, MAX_DELEGATION_OPEN_ITEMS, MAX_DELEGATION_OPEN_ITEM_BYTES)) {
    throw responseInvalid(status)
  }
  const claims = value.claims.map(item => {
    if (!isRecord(item) || !isNonBlankText(item.key, MAX_DELEGATION_KEY_BYTES) || !isNonBlankText(item.value, MAX_DELEGATION_VALUE_BYTES)) {
      throw responseInvalid(status)
    }
    return { key: item.key, value: item.value }
  })
  return { claims, evidenceRefs: value.evidence_refs, openItems: value.open_items }
}

function parseMerge(value: unknown, status: number): AgentDelegationMerge {
  if (!isRecord(value) || !isNonNegativeInteger(value.settled_children) || !isNonNegativeInteger(value.pending_children)
    || !Array.isArray(value.agreed) || !Array.isArray(value.conflicts) || !Array.isArray(value.open_items)
    || !isStringList(value.evidence_refs, MAX_DELEGATION_EVIDENCE, MAX_DELEGATION_REF_BYTES)) {
    throw responseInvalid(status)
  }
  const agreed = value.agreed.map(item => {
    if (!isRecord(item) || typeof item.key !== 'string' || typeof item.value !== 'string' || !isUuidList(item.children)) {
      throw responseInvalid(status)
    }
    return { key: item.key, value: item.value, children: item.children }
  })
  const conflicts = value.conflicts.map(item => {
    if (!isRecord(item) || typeof item.key !== 'string' || !Array.isArray(item.values)) throw responseInvalid(status)
    const values = item.values.map(entry => {
      if (!isRecord(entry) || typeof entry.value !== 'string' || !isUuidList(entry.children)) throw responseInvalid(status)
      return { value: entry.value, children: entry.children }
    })
    return { key: item.key, values }
  })
  const openItems = value.open_items.map(item => {
    if (!isRecord(item) || !isUuidValue(item.child_task_id) || typeof item.text !== 'string') throw responseInvalid(status)
    return { childTaskId: item.child_task_id, text: item.text }
  })
  return {
    settledChildren: value.settled_children,
    pendingChildren: value.pending_children,
    agreed,
    conflicts,
    openItems,
    evidenceRefs: value.evidence_refs,
  }
}

/** Conversations a delegation may read: one to five distinct identifiers the parent is authorised to analyse. */
function isConversationList(value: unknown): value is string[] {
  return isStringList(value, MAX_DELEGATION_CONVERSATIONS, MAX_ASSOCIATION_MEMBER_BYTES, 1)
    && new Set(value).size === value.length
}

function isStringList(value: unknown, maxItems: number, maxBytes: number, minItems = 0): value is string[] {
  return Array.isArray(value) && value.length >= minItems && value.length <= maxItems
    && value.every(item => isNonBlankText(item, maxBytes))
}

function isUuidList(value: unknown): value is string[] {
  return Array.isArray(value) && value.length <= MAX_LIST && value.every(item => isUuidValue(item))
}

function validateConnection(connection: PersonaGatewayConnection): PersonaGatewayConnection {
  if (
    typeof connection?.baseUrl !== 'string'
    || typeof connection.bearerToken !== 'string'
    || !/^https?:\/\/(127\.0\.0\.1|localhost|\[::1\]):\d+$/u.test(connection.baseUrl)
    || !isVisibleAscii(connection.bearerToken, 256)
  ) throw new AgentTaskClientError('agent_task.request_failed', { retryable: true })
  return connection
}

function jsonHeaders(extra: Record<string, string> = {}): Record<string, string> {
  return { accept: 'application/json', 'content-type': 'application/json', ...extra }
}

function recordHeaders(headers: HeadersInit | undefined): Record<string, string> {
  if (!headers) return {}
  if (Array.isArray(headers)) return Object.fromEntries(headers)
  if (headers instanceof Headers) return Object.fromEntries(headers.entries())
  return { ...(headers as Record<string, string>) }
}

function timedSignal(external: AbortSignal | undefined, timeoutMs: number): { signal: AbortSignal; timedOut(): boolean; dispose(): void } {
  const controller = new AbortController()
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    controller.abort()
  }, timeoutMs)
  const abort = () => controller.abort()
  if (external?.aborted) controller.abort()
  external?.addEventListener('abort', abort, { once: true })
  return {
    signal: controller.signal,
    timedOut: () => timedOut,
    dispose: () => {
      clearTimeout(timer)
      external?.removeEventListener('abort', abort)
    },
  }
}

function requireUuid(value: string): string {
  if (typeof value !== 'string' || !UUID.test(value)) throw requestInvalid()
  return value.toLowerCase()
}

function requireRevision(value: number): void {
  if (!isPositiveInteger(value)) throw requestInvalid()
}

function requireTitle(value: string): string {
  if (!isNonBlankText(value, MAX_TITLE_BYTES)) throw requestInvalid()
  return value
}

function requireArtifactBody(value: string): string {
  if (typeof value !== 'string' || Buffer.byteLength(value, 'utf8') > MAX_ARTIFACT_BYTES || value.includes('\0')) {
    throw requestInvalid()
  }
  return value
}

function requireEditedBy(value: AgentEditedBy): AgentEditedBy {
  if (!isEditedBy(value)) throw requestInvalid()
  return value
}

function requireProvenance(value: Record<string, unknown>): Record<string, unknown> {
  if (!isRecord(value) || Buffer.byteLength(JSON.stringify(value), 'utf8') > MAX_PROVENANCE_BYTES) throw requestInvalid()
  return value
}

function requestInvalid(): AgentTaskClientError {
  return new AgentTaskClientError('agent_task.request_invalid')
}

function responseInvalid(status?: number): AgentTaskClientError {
  return new AgentTaskClientError('agent_task.response_invalid', { status })
}

function boundedInteger(value: number, min: number, max: number): number {
  if (!Number.isSafeInteger(value)) return min
  return Math.min(max, Math.max(min, value))
}

function isPositiveInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 1
}

function isNonNegativeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

/** Non-blank UTF-8 text within a byte bound, mirroring the Gateway's checks. */
function isNonBlankText(value: unknown, maxBytes: number): value is string {
  return typeof value === 'string'
    && value.trim().length > 0
    && !value.includes('\0')
    && Buffer.byteLength(value, 'utf8') <= maxBytes
}

function isUuidValue(value: unknown): value is string {
  return typeof value === 'string' && UUID.test(value)
}

function isEditedBy(value: unknown): value is AgentEditedBy {
  return value === 'model' || value === 'user'
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isVisibleAscii(value: string, maxBytes: number): boolean {
  return value.length > 0 && value.length <= maxBytes && /^[\x21-\x7e]+$/u.test(value)
}
