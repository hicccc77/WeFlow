import { isAgentHistoryRead } from './agent-history-routes.ts'
import {
  AGENT_ACTION_KINDS,
  AGENT_ACTION_STATES,
  AGENT_OBJECTIVE_STATES,
  AGENT_OBJECTIVE_USER_STATES,
  AGENT_OCCURRENCE_DECISIONS,
  AGENT_OCCURRENCE_OUTCOMES,
  AGENT_WORKSPACE_MODES,
  type AgentAction,
  type AgentActionKind,
  type AgentObjective,
  type AgentObjectiveDetail,
  type AgentObjectiveGoalVersion,
  type AgentObjectiveOccurrence,
  type AgentObjectiveUserState,
  type AgentObjectiveWake,
  type AgentRecalcSummary,
  type AgentWorkspaceFileRead,
  type AgentWorkspaceLease,
  type AgentWorkspaceMode,
  type CreateAgentObjectiveInput,
  type ProposeAgentActionInput,
} from '../shared/agent-product.ts'
import { AGENT_ARTIFACT_KINDS, type AgentArtifact, type AgentArtifactKind } from '../shared/agent-task.ts'
import type { PersonaGatewayConnection } from './persona-gateway.ts'

const DEFAULT_REQUEST_TIMEOUT_MS = 15_000
const MAX_JSON_BYTES = 4 * 1024 * 1024
const MAX_LIST = 200
const DEFAULT_LIST = 50
const MAX_TITLE_BYTES = 256
const MAX_STOP_CONDITION_BYTES = 2_048
const MAX_REASON_BYTES = 512
const MAX_PATH_BYTES = 1_024
const DEFAULT_READ_BYTES = 65_536
const MAX_READ_BYTES = 262_144
const MAX_APPROVAL_ID_BYTES = 128
const MIN_EVERY_MS = 60_000
const MAX_EVERY_MS = 2_678_400_000
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const DIGEST = /^[0-9a-f]{64}$/i

export type AgentProductClientErrorCode =
  | 'agent_product.request_invalid'
  | 'agent_product.response_invalid'
  | 'agent_product.request_failed'
  | 'agent_product.request_timeout'
  | 'agent_product.request_canceled'
  | 'agent_product.not_found'
  | 'agent_product.forbidden'
  | 'agent_product.revision_conflict'
  | 'agent_product.conflict'
  | 'agent_product.unavailable'
  | 'agent_product.gateway_error'

export class AgentProductClientError extends Error {
  readonly code: AgentProductClientErrorCode
  readonly retryable: boolean
  readonly status?: number
  /** The Gateway problem code, when the Gateway answered with one. */
  readonly gatewayCode?: string

  constructor(
    code: AgentProductClientErrorCode,
    options: { retryable?: boolean; status?: number; gatewayCode?: string } = {},
  ) {
    super(code)
    this.name = 'AgentProductClientError'
    this.code = code
    this.retryable = options.retryable ?? false
    this.status = options.status
    this.gatewayCode = options.gatewayCode
  }
}

export interface AgentProductGatewayProvider {
  getOrStart(): Promise<PersonaGatewayConnection>
}

interface AgentProductClientDependencies {
  fetch(input: string, init: RequestInit): Promise<Response>
}

export interface AgentProductClientOptions {
  historyGateway?: AgentProductGatewayProvider
  requestTimeoutMs?: number
}

/**
 * Typed Main-side client for the Gateway's objective, workspace, action-ledger and table routes.
 * Every request goes to the loopback Gateway with the bearer token, never follows a redirect, and
 * reads a bounded response. Responses are checked field by field before a caller sees them.
 */
export class AgentProductClient {
  private readonly historyGateway?: AgentProductGatewayProvider
  private readonly gateway: AgentProductGatewayProvider
  private readonly requestTimeoutMs: number
  private readonly dependencies: AgentProductClientDependencies

  constructor(
    gateway: AgentProductGatewayProvider,
    options: AgentProductClientOptions = {},
    dependencies: Partial<AgentProductClientDependencies> = {},
  ) {
    this.gateway = gateway
    this.historyGateway = options.historyGateway
    this.requestTimeoutMs = boundedInteger(options.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS, 250, 60_000)
    this.dependencies = { fetch: (input, init) => fetch(input, init), ...dependencies }
  }

  // Objectives ---------------------------------------------------------------

  async createObjective(
    input: CreateAgentObjectiveInput,
    idempotencyKey: string,
    signal?: AbortSignal,
  ): Promise<{ objective: AgentObjective; created: boolean; analysisTaskId: string }> {
    requireText(input.title, MAX_TITLE_BYTES)
    requireText(input.stopCondition, MAX_STOP_CONDITION_BYTES)
    requireNonNegativeInteger(input.budgetLimit)
    if (input.expiresAtUnixMs !== undefined) requirePositiveInteger(input.expiresAtUnixMs)
    if (!isRecord(input.analysis.scope)) throw requestInvalid()
    requireIdempotencyKey(idempotencyKey)
    const body = {
      title: input.title,
      stop_condition: input.stopCondition,
      budget_limit: input.budgetLimit,
      ...(input.expiresAtUnixMs !== undefined ? { expires_at_unix_ms: input.expiresAtUnixMs } : {}),
      analysis: {
        ...(input.analysis.accountId ? { account_id: input.analysis.accountId } : {}),
        scope: input.analysis.scope,
      },
    }
    const response = await this.request(
      '/api/v1/agent/objectives',
      { method: 'POST', headers: jsonHeaders({ 'idempotency-key': idempotencyKey }), body: JSON.stringify(body) },
      signal,
    )
    if (response.status !== 200 && response.status !== 201) await throwResponseError(response)
    const value = record(await readBoundedJson(response), response.status)
    const analysis = record(value.analysis_task, response.status)
    return {
      objective: parseObjective(value.objective, response.status),
      created: bool(value.created, response.status),
      analysisTaskId: uuid(analysis.task_id, response.status),
    }
  }

  async listObjectives(options: { limit?: number } = {}, signal?: AbortSignal): Promise<AgentObjective[]> {
    const query = new URLSearchParams({ limit: String(boundedInteger(options.limit ?? DEFAULT_LIST, 1, MAX_LIST)) })
    const response = await this.request(`/api/v1/agent/objectives?${query.toString()}`, { method: 'GET', headers: jsonHeaders() }, signal)
    if (response.status !== 200) await throwResponseError(response)
    const value = record(await readBoundedJson(response), response.status)
    return list(value.objectives, response.status, MAX_LIST, (item) => parseObjective(item, response.status))
  }

  async getObjective(objectiveId: string, signal?: AbortSignal): Promise<AgentObjectiveDetail> {
    const id = requireUuid(objectiveId)
    const response = await this.request(`/api/v1/agent/objectives/${id}`, { method: 'GET', headers: jsonHeaders() }, signal)
    if (response.status !== 200) await throwResponseError(response)
    const value = record(await readBoundedJson(response), response.status)
    return {
      objective: parseObjective(value.objective, response.status),
      goals: list(value.goals, response.status, 1_024, (item) => parseGoal(item, response.status)),
      wakes: list(value.wakes, response.status, 50, (item) => parseWake(item, response.status)),
      occurrences: list(value.occurrences, response.status, 50, (item) => parseOccurrence(item, response.status)),
      artifacts: list(value.artifacts, response.status, 1_024, (item) => parseArtifact(item, response.status)),
    }
  }

  async changeObjectiveState(
    objectiveId: string,
    expectedRevision: number,
    to: AgentObjectiveUserState,
    reason: string,
    signal?: AbortSignal,
  ): Promise<AgentObjective> {
    const id = requireUuid(objectiveId)
    requirePositiveInteger(expectedRevision)
    if (!AGENT_OBJECTIVE_USER_STATES.includes(to)) throw requestInvalid()
    requireText(reason, MAX_REASON_BYTES)
    const response = await this.request(
      `/api/v1/agent/objectives/${id}/state`,
      { method: 'POST', headers: jsonHeaders(), body: JSON.stringify({ expected_revision: expectedRevision, to, reason }) },
      signal,
    )
    if (response.status !== 200) await throwResponseError(response)
    return parseObjective(record(await readBoundedJson(response), response.status).objective, response.status)
  }

  async changeObjectiveGoal(
    objectiveId: string,
    expectedRevision: number,
    change: { title?: string; stopCondition?: string },
    signal?: AbortSignal,
  ): Promise<AgentObjective> {
    const id = requireUuid(objectiveId)
    requirePositiveInteger(expectedRevision)
    if (change.title === undefined && change.stopCondition === undefined) throw requestInvalid()
    if (change.title !== undefined) requireText(change.title, MAX_TITLE_BYTES)
    if (change.stopCondition !== undefined) requireText(change.stopCondition, MAX_STOP_CONDITION_BYTES)
    const response = await this.request(
      `/api/v1/agent/objectives/${id}/goal`,
      {
        method: 'POST',
        headers: jsonHeaders(),
        body: JSON.stringify({
          expected_revision: expectedRevision,
          ...(change.title !== undefined ? { title: change.title } : {}),
          ...(change.stopCondition !== undefined ? { stop_condition: change.stopCondition } : {}),
        }),
      },
      signal,
    )
    if (response.status !== 200) await throwResponseError(response)
    return parseObjective(record(await readBoundedJson(response), response.status).objective, response.status)
  }

  async raiseObjectiveBudget(objectiveId: string, expectedRevision: number, budgetLimit: number, signal?: AbortSignal): Promise<AgentObjective> {
    const id = requireUuid(objectiveId)
    requirePositiveInteger(expectedRevision)
    requireNonNegativeInteger(budgetLimit)
    const response = await this.request(
      `/api/v1/agent/objectives/${id}/budget`,
      { method: 'POST', headers: jsonHeaders(), body: JSON.stringify({ expected_revision: expectedRevision, budget_limit: budgetLimit }) },
      signal,
    )
    if (response.status !== 200) await throwResponseError(response)
    return parseObjective(record(await readBoundedJson(response), response.status).objective, response.status)
  }

  async scheduleObjectiveWake(
    objectiveId: string,
    expectedRevision: number,
    wake: { notBeforeUnixMs: number; everyMs?: number },
    signal?: AbortSignal,
  ): Promise<AgentObjectiveWake> {
    const id = requireUuid(objectiveId)
    requirePositiveInteger(expectedRevision)
    requirePositiveInteger(wake.notBeforeUnixMs)
    if (wake.everyMs !== undefined && (!Number.isSafeInteger(wake.everyMs) || wake.everyMs < MIN_EVERY_MS || wake.everyMs > MAX_EVERY_MS)) {
      throw requestInvalid()
    }
    const response = await this.request(
      `/api/v1/agent/objectives/${id}/wakes`,
      {
        method: 'POST',
        headers: jsonHeaders(),
        body: JSON.stringify({
          expected_revision: expectedRevision,
          not_before_unix_ms: wake.notBeforeUnixMs,
          ...(wake.everyMs !== undefined ? { every_ms: wake.everyMs } : {}),
        }),
      },
      signal,
    )
    if (response.status !== 201) await throwResponseError(response)
    return parseWake(record(await readBoundedJson(response), response.status).wake, response.status)
  }

  // Workspaces ---------------------------------------------------------------

  async grantWorkspace(
    grant: { taskId?: string; rootPath: string; mode: AgentWorkspaceMode; expiresAtUnixMs: number },
    signal?: AbortSignal,
  ): Promise<AgentWorkspaceLease> {
    if (grant.taskId !== undefined) requireUuid(grant.taskId)
    requireText(grant.rootPath, MAX_PATH_BYTES)
    if (!AGENT_WORKSPACE_MODES.includes(grant.mode)) throw requestInvalid()
    requirePositiveInteger(grant.expiresAtUnixMs)
    const response = await this.request(
      '/api/v1/agent/workspaces',
      {
        method: 'POST',
        headers: jsonHeaders(),
        body: JSON.stringify({
          ...(grant.taskId !== undefined ? { task_id: grant.taskId } : {}),
          root_path: grant.rootPath,
          mode: grant.mode,
          expires_at_unix_ms: grant.expiresAtUnixMs,
        }),
      },
      signal,
    )
    if (response.status !== 201) await throwResponseError(response)
    return parseLease(record(await readBoundedJson(response), response.status).lease, response.status)
  }

  async listWorkspaces(options: { taskId?: string; limit?: number } = {}, signal?: AbortSignal): Promise<AgentWorkspaceLease[]> {
    const query = new URLSearchParams({ limit: String(boundedInteger(options.limit ?? DEFAULT_LIST, 1, MAX_LIST)) })
    if (options.taskId !== undefined) query.set('task_id', requireUuid(options.taskId))
    const response = await this.request(`/api/v1/agent/workspaces?${query.toString()}`, { method: 'GET', headers: jsonHeaders() }, signal)
    if (response.status !== 200) await throwResponseError(response)
    const value = record(await readBoundedJson(response), response.status)
    return list(value.leases, response.status, MAX_LIST, (item) => parseLease(item, response.status))
  }

  async revokeWorkspace(leaseId: string, expectedRevision: number, signal?: AbortSignal): Promise<AgentWorkspaceLease> {
    const id = requireUuid(leaseId)
    requirePositiveInteger(expectedRevision)
    const response = await this.request(
      `/api/v1/agent/workspaces/${id}/revoke`,
      { method: 'POST', headers: jsonHeaders(), body: JSON.stringify({ expected_revision: expectedRevision }) },
      signal,
    )
    if (response.status !== 200) await throwResponseError(response)
    return parseLease(record(await readBoundedJson(response), response.status).lease, response.status)
  }

  /** Reads one text file under a read lease. The path is relative to the leased root. */
  async readWorkspaceFile(
    leaseId: string,
    path: string,
    options: { maxBytes?: number } = {},
    signal?: AbortSignal,
  ): Promise<AgentWorkspaceFileRead> {
    const id = requireUuid(leaseId)
    requireText(path, MAX_PATH_BYTES)
    if (path.startsWith('/') || path.startsWith('\\') || /^[a-zA-Z]:/.test(path)) throw requestInvalid()
    const maxBytes = options.maxBytes ?? DEFAULT_READ_BYTES
    if (!Number.isSafeInteger(maxBytes) || maxBytes < 1 || maxBytes > MAX_READ_BYTES) throw requestInvalid()
    const response = await this.request(
      `/api/v1/agent/workspaces/${id}/files/read`,
      { method: 'POST', headers: jsonHeaders(), body: JSON.stringify({ path, max_bytes: maxBytes }) },
      signal,
    )
    if (response.status !== 200) await throwResponseError(response)
    const value = record(await readBoundedJson(response), response.status)
    return {
      path: text(value.path, response.status),
      size_bytes: nonNegativeInteger(value.size_bytes, response.status),
      read_bytes: nonNegativeInteger(value.read_bytes, response.status),
      truncated: bool(value.truncated, response.status),
      text: text(value.text, response.status),
    }
  }

  // Actions ------------------------------------------------------------------

  /** Records a proposed action. The payload stays with the caller; only its digest is sent. */
  async proposeAction(
    input: ProposeAgentActionInput,
    idempotencyKey: string,
    signal?: AbortSignal,
  ): Promise<{ action: AgentAction; created: boolean }> {
    if (!AGENT_ACTION_KINDS.includes(input.kind as AgentActionKind)) throw requestInvalid()
    requireText(input.accountId, 256)
    if (!DIGEST.test(input.payloadSha256)) throw requestInvalid()
    if (input.taskId !== undefined) requireUuid(input.taskId)
    requireIdempotencyKey(idempotencyKey)
    const response = await this.request(
      '/api/v1/agent/actions',
      {
        method: 'POST',
        headers: jsonHeaders({ 'idempotency-key': idempotencyKey }),
        body: JSON.stringify({
          ...(input.taskId !== undefined ? { task_id: input.taskId } : {}),
          kind: input.kind,
          account_id: input.accountId,
          payload_sha256: input.payloadSha256.toLowerCase(),
        }),
      },
      signal,
    )
    if (response.status !== 200 && response.status !== 201) await throwResponseError(response)
    const value = record(await readBoundedJson(response), response.status)
    return { action: parseAction(value.action, response.status), created: bool(value.created, response.status) }
  }

  async listActions(options: { taskId?: string; limit?: number } = {}, signal?: AbortSignal): Promise<AgentAction[]> {
    const query = new URLSearchParams({ limit: String(boundedInteger(options.limit ?? DEFAULT_LIST, 1, MAX_LIST)) })
    if (options.taskId !== undefined) query.set('task_id', requireUuid(options.taskId))
    const response = await this.request(`/api/v1/agent/actions?${query.toString()}`, { method: 'GET', headers: jsonHeaders() }, signal)
    if (response.status !== 200) await throwResponseError(response)
    const value = record(await readBoundedJson(response), response.status)
    return list(value.actions, response.status, MAX_LIST, (item) => parseAction(item, response.status))
  }

  async getAction(actionId: string, signal?: AbortSignal): Promise<AgentAction> {
    const id = requireUuid(actionId)
    const response = await this.request(`/api/v1/agent/actions/${id}`, { method: 'GET', headers: jsonHeaders() }, signal)
    if (response.status !== 200) await throwResponseError(response)
    return parseAction(record(await readBoundedJson(response), response.status).action, response.status)
  }

  /** The user's approval, with its own expiry. An expired approval must be given again. */
  async approveAction(
    actionId: string,
    expectedRevision: number,
    approvalId: string,
    approvalExpiresAtUnixMs: number,
    signal?: AbortSignal,
  ): Promise<AgentAction> {
    const id = requireUuid(actionId)
    requirePositiveInteger(expectedRevision)
    requireText(approvalId, MAX_APPROVAL_ID_BYTES)
    requirePositiveInteger(approvalExpiresAtUnixMs)
    const response = await this.request(
      `/api/v1/agent/actions/${id}/approve`,
      {
        method: 'POST',
        headers: jsonHeaders(),
        body: JSON.stringify({
          expected_revision: expectedRevision,
          approval_id: approvalId,
          approval_expires_at_unix_ms: approvalExpiresAtUnixMs,
        }),
      },
      signal,
    )
    if (response.status !== 200) await throwResponseError(response)
    return parseAction(record(await readBoundedJson(response), response.status).action, response.status)
  }

  async revokeAction(actionId: string, expectedRevision: number, signal?: AbortSignal): Promise<AgentAction> {
    const id = requireUuid(actionId)
    requirePositiveInteger(expectedRevision)
    const response = await this.request(
      `/api/v1/agent/actions/${id}/revoke`,
      { method: 'POST', headers: jsonHeaders(), body: JSON.stringify({ expected_revision: expectedRevision }) },
      signal,
    )
    if (response.status !== 200) await throwResponseError(response)
    return parseAction(record(await readBoundedJson(response), response.status).action, response.status)
  }

  // Tables -------------------------------------------------------------------

  /** Recalculates a table artifact; the result is saved as a new model revision of that artifact. */
  async recalculateArtifact(
    artifactId: string,
    expectedRevision: number,
    signal?: AbortSignal,
  ): Promise<{ artifact: AgentArtifact; summary: AgentRecalcSummary }> {
    const id = requireUuid(artifactId)
    requirePositiveInteger(expectedRevision)
    const response = await this.request(
      `/api/v1/agent/artifacts/${id}/recalculate`,
      { method: 'POST', headers: jsonHeaders(), body: JSON.stringify({ expected_revision: expectedRevision }) },
      signal,
    )
    if (response.status !== 200) await throwResponseError(response)
    const value = record(await readBoundedJson(response), response.status)
    const summary = record(value.summary, response.status)
    return {
      artifact: parseArtifact(value.artifact, response.status),
      summary: {
        computed: nonNegativeInteger(summary.computed, response.status),
        missing_inputs: nonNegativeInteger(summary.missing_inputs, response.status),
        user_kept: nonNegativeInteger(summary.user_kept, response.status),
        errors: nonNegativeInteger(summary.errors, response.status),
      },
    }
  }

  private async request(path: string, init: RequestInit, externalSignal?: AbortSignal): Promise<Response> {
    const connection = validateConnection(await ((init.method ?? 'GET') === 'GET' && isAgentHistoryRead(path) ? this.historyGateway ?? this.gateway : this.gateway).getOrStart())
    const timeout = new AbortController()
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      timeout.abort()
    }, this.requestTimeoutMs)
    const onAbort = (): void => timeout.abort()
    externalSignal?.addEventListener('abort', onAbort, { once: true })
    if (externalSignal?.aborted) timeout.abort()
    try {
      return await this.dependencies.fetch(`${connection.baseUrl}${path}`, {
        ...init,
        redirect: 'error',
        cache: 'no-store',
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        signal: timeout.signal,
        headers: { ...recordHeaders(init.headers), authorization: `Bearer ${connection.bearerToken}` },
      })
    } catch {
      if (externalSignal?.aborted) throw new AgentProductClientError('agent_product.request_canceled')
      if (timedOut) throw new AgentProductClientError('agent_product.request_timeout', { retryable: true })
      throw new AgentProductClientError('agent_product.request_failed', { retryable: true })
    } finally {
      clearTimeout(timer)
      externalSignal?.removeEventListener('abort', onAbort)
    }
  }
}

// Parsing ----------------------------------------------------------------------

function parseObjective(value: unknown, status: number): AgentObjective {
  const item = record(value, status)
  return {
    objective_id: uuid(item.objective_id, status),
    task_id: uuid(item.task_id, status),
    title: text(item.title, status),
    stop_condition: text(item.stop_condition, status),
    state: oneOf(item.state, AGENT_OBJECTIVE_STATES, status),
    budget_limit: nonNegativeInteger(item.budget_limit, status),
    budget_spent: nonNegativeInteger(item.budget_spent, status),
    budget_reserved: nonNegativeInteger(item.budget_reserved, status),
    expires_at_unix_ms: nullableInteger(item.expires_at_unix_ms, status),
    revision: positiveInteger(item.revision, status),
    created_at_unix_ms: integer(item.created_at_unix_ms, status),
    updated_at_unix_ms: integer(item.updated_at_unix_ms, status),
  }
}

function parseGoal(value: unknown, status: number): AgentObjectiveGoalVersion {
  const item = record(value, status)
  return {
    revision: positiveInteger(item.revision, status),
    title: text(item.title, status),
    stop_condition: text(item.stop_condition, status),
    created_at_unix_ms: integer(item.created_at_unix_ms, status),
  }
}

function parseWake(value: unknown, status: number): AgentObjectiveWake {
  const item = record(value, status)
  const wakeStatus = text(item.status, status)
  if (wakeStatus !== 'pending' && wakeStatus !== 'fired' && wakeStatus !== 'cancelled') throw responseInvalid(status)
  return {
    wake_id: uuid(item.wake_id, status),
    objective_id: uuid(item.objective_id, status),
    slot_unix_ms: integer(item.slot_unix_ms, status),
    every_ms: nullableInteger(item.every_ms, status),
    status: wakeStatus,
    created_at_unix_ms: integer(item.created_at_unix_ms, status),
    fired_at_unix_ms: nullableInteger(item.fired_at_unix_ms, status),
  }
}

function parseOccurrence(value: unknown, status: number): AgentObjectiveOccurrence {
  const item = record(value, status)
  const state = text(item.state, status)
  if (state !== 'pending' && state !== 'decided' && state !== 'dispatched' && state !== 'settled') throw responseInvalid(status)
  return {
    occurrence_key: text(item.occurrence_key, status),
    objective_id: uuid(item.objective_id, status),
    wake_id: uuid(item.wake_id, status),
    slot_unix_ms: integer(item.slot_unix_ms, status),
    state,
    decision: nullableOneOf(item.decision, AGENT_OCCURRENCE_DECISIONS, status),
    objective_revision: nullableInteger(item.objective_revision, status),
    reserved_units: nonNegativeInteger(item.reserved_units, status),
    run_id: nullableUuid(item.run_id, status),
    outcome: nullableOneOf(item.outcome, AGENT_OCCURRENCE_OUTCOMES, status),
    spent_units: nullableInteger(item.spent_units, status),
    created_at_unix_ms: integer(item.created_at_unix_ms, status),
    decided_at_unix_ms: nullableInteger(item.decided_at_unix_ms, status),
    dispatched_at_unix_ms: nullableInteger(item.dispatched_at_unix_ms, status),
    settled_at_unix_ms: nullableInteger(item.settled_at_unix_ms, status),
  }
}

function parseLease(value: unknown, status: number): AgentWorkspaceLease {
  const item = record(value, status)
  const state = text(item.state, status)
  if (state !== 'active' && state !== 'revoked' && state !== 'expired') throw responseInvalid(status)
  return {
    lease_id: uuid(item.lease_id, status),
    task_id: nullableUuid(item.task_id, status),
    root_path: text(item.root_path, status),
    mode: oneOf(item.mode, AGENT_WORKSPACE_MODES, status),
    state,
    expires_at_unix_ms: integer(item.expires_at_unix_ms, status),
    revision: positiveInteger(item.revision, status),
    created_at_unix_ms: integer(item.created_at_unix_ms, status),
    updated_at_unix_ms: integer(item.updated_at_unix_ms, status),
    revoked_at_unix_ms: nullableInteger(item.revoked_at_unix_ms, status),
  }
}

function parseAction(value: unknown, status: number): AgentAction {
  const item = record(value, status)
  return {
    action_id: uuid(item.action_id, status),
    task_id: nullableUuid(item.task_id, status),
    kind: oneOf(item.kind, AGENT_ACTION_KINDS, status),
    account_id: text(item.account_id, status),
    operation_key: text(item.operation_key, status),
    payload_sha256: text(item.payload_sha256, status),
    state: oneOf(item.state, AGENT_ACTION_STATES, status),
    approval_id: nullableText(item.approval_id, status),
    approval_expires_at_unix_ms: nullableInteger(item.approval_expires_at_unix_ms, status),
    attempts: nonNegativeInteger(item.attempts, status),
    attempt_id: nullableUuid(item.attempt_id, status),
    lease_expires_at_unix_ms: nullableInteger(item.lease_expires_at_unix_ms, status),
    receipt: nullableText(item.receipt, status),
    last_error_code: nullableText(item.last_error_code, status),
    revision: positiveInteger(item.revision, status),
    created_at_unix_ms: integer(item.created_at_unix_ms, status),
    updated_at_unix_ms: integer(item.updated_at_unix_ms, status),
  }
}

/** Artifacts are mapped to the camelCase shape the task client also uses, with every field checked. */
function parseArtifact(value: unknown, status: number): AgentArtifact {
  const item = record(value, status)
  const kind = text(item.kind, status)
  if (!AGENT_ARTIFACT_KINDS.includes(kind as AgentArtifactKind)) throw responseInvalid(status)
  const editedBy = text(item.edited_by, status)
  if (editedBy !== 'model' && editedBy !== 'user') throw responseInvalid(status)
  return {
    artifactId: uuid(item.artifact_id, status),
    taskId: uuid(item.task_id, status),
    kind: kind as AgentArtifactKind,
    title: text(item.title, status),
    revision: positiveInteger(item.revision, status),
    body: text(item.body, status),
    bodySha256: text(item.body_sha256, status),
    editedBy,
    provenance: record(item.provenance, status),
    createdAtUnixMs: integer(item.created_at_unix_ms, status),
    updatedAtUnixMs: integer(item.updated_at_unix_ms, status),
  }
}

// Helpers ----------------------------------------------------------------------

function list<T>(value: unknown, status: number, max: number, parse: (item: unknown) => T): T[] {
  if (!Array.isArray(value) || value.length > max) throw responseInvalid(status)
  return value.map(parse)
}

function record(value: unknown, status: number): Record<string, unknown> {
  if (!isRecord(value)) throw responseInvalid(status)
  return value
}

function text(value: unknown, status: number): string {
  if (typeof value !== 'string') throw responseInvalid(status)
  return value
}

function nullableText(value: unknown, status: number): string | null {
  if (value === null) return null
  return text(value, status)
}

function uuid(value: unknown, status: number): string {
  const parsed = text(value, status)
  if (!UUID.test(parsed)) throw responseInvalid(status)
  return parsed
}

function nullableUuid(value: unknown, status: number): string | null {
  if (value === null) return null
  return uuid(value, status)
}

function bool(value: unknown, status: number): boolean {
  if (typeof value !== 'boolean') throw responseInvalid(status)
  return value
}

function integer(value: unknown, status: number): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value)) throw responseInvalid(status)
  return value
}

function nullableInteger(value: unknown, status: number): number | null {
  if (value === null) return null
  return integer(value, status)
}

function nonNegativeInteger(value: unknown, status: number): number {
  const parsed = integer(value, status)
  if (parsed < 0) throw responseInvalid(status)
  return parsed
}

function positiveInteger(value: unknown, status: number): number {
  const parsed = integer(value, status)
  if (parsed < 1) throw responseInvalid(status)
  return parsed
}

function oneOf<T extends string>(value: unknown, allowed: readonly T[], status: number): T {
  const parsed = text(value, status)
  if (!allowed.includes(parsed as T)) throw responseInvalid(status)
  return parsed as T
}

function nullableOneOf<T extends string>(value: unknown, allowed: readonly T[], status: number): T | null {
  if (value === null) return null
  return oneOf(value, allowed, status)
}

function requireUuid(value: string): string {
  if (!UUID.test(value)) throw requestInvalid()
  return value
}

function requireText(value: string, maxBytes: number): void {
  if (value.trim().length === 0 || Buffer.byteLength(value, 'utf8') > maxBytes) throw requestInvalid()
}

function requirePositiveInteger(value: number): void {
  if (!Number.isSafeInteger(value) || value < 1) throw requestInvalid()
}

function requireNonNegativeInteger(value: number): void {
  if (!Number.isSafeInteger(value) || value < 0) throw requestInvalid()
}

/** The Gateway accepts 16 to 128 visible ASCII characters as an idempotency key. */
function requireIdempotencyKey(value: string): void {
  if (value.length < 16 || value.length > 128 || !/^[\x21-\x7e]+$/.test(value)) throw requestInvalid()
}

function requestInvalid(): AgentProductClientError {
  return new AgentProductClientError('agent_product.request_invalid')
}

function responseInvalid(status?: number): AgentProductClientError {
  return new AgentProductClientError('agent_product.response_invalid', { status })
}

async function throwResponseError(response: Response): Promise<never> {
  let code: string | undefined
  let retryable = false
  try {
    const value = await readBoundedJson(response)
    if (isRecord(value)) {
      if (typeof value.code === 'string') code = value.code
      if (typeof value.retryable === 'boolean') retryable = value.retryable
    }
  } catch {
    // The status alone still says what kind of failure this was.
  }
  throw revisionAware(new AgentProductClientError(mapStatus(response.status), { retryable, status: response.status, gatewayCode: code }))
}

function mapStatus(status: number): AgentProductClientErrorCode {
  if (status === 400 || status === 415) return 'agent_product.request_invalid'
  if (status === 403) return 'agent_product.forbidden'
  if (status === 404) return 'agent_product.not_found'
  if (status === 409) return 'agent_product.conflict'
  if (status === 503) return 'agent_product.unavailable'
  return 'agent_product.gateway_error'
}

/** A 409 that names a stale revision is reported as a revision conflict, so callers can re-read. */
function revisionAware(error: AgentProductClientError): AgentProductClientError {
  if (error.code === 'agent_product.conflict' && error.gatewayCode?.endsWith('revision_conflict')) {
    return new AgentProductClientError('agent_product.revision_conflict', error)
  }
  return error
}

async function readBoundedJson(response: Response): Promise<unknown> {
  const body = await response.text()
  if (Buffer.byteLength(body, 'utf8') > MAX_JSON_BYTES) throw responseInvalid(response.status)
  if (body.length === 0) return null
  try {
    return JSON.parse(body) as unknown
  } catch {
    throw responseInvalid(response.status)
  }
}

function validateConnection(connection: PersonaGatewayConnection): PersonaGatewayConnection {
  let url: URL
  try {
    url = new URL(connection.baseUrl)
  } catch {
    throw new AgentProductClientError('agent_product.request_failed')
  }
  const loopback = url.hostname === '127.0.0.1' || url.hostname === 'localhost' || url.hostname === '[::1]'
  if (url.protocol !== 'http:' || !loopback || connection.bearerToken.length < 16) {
    throw new AgentProductClientError('agent_product.request_failed')
  }
  return connection
}

function jsonHeaders(extra: Record<string, string> = {}): Record<string, string> {
  return { accept: 'application/json', 'content-type': 'application/json', ...extra }
}

function recordHeaders(headers: HeadersInit | undefined): Record<string, string> {
  if (!headers) return {}
  return Object.fromEntries(new Headers(headers).entries())
}

function boundedInteger(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, Math.trunc(value)))
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
