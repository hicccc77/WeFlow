import type { AgentArtifact } from './agent-task.ts'

/**
 * Wire shapes of the Gateway routes for durable objectives, workspace leases and reads, the approved
 * action ledger and table recalculation. Records keep the Gateway's snake_case field names.
 */

export const AGENT_OBJECTIVE_STATES = [
  'active',
  'waiting',
  'paused',
  'budget_limited',
  'cancelled',
  'expired',
  'completed',
] as const
export type AgentObjectiveState = (typeof AGENT_OBJECTIVE_STATES)[number]

/** The user may ask for these transitions; expiry, budget limits and budget raises are system changes. */
export const AGENT_OBJECTIVE_USER_STATES = ['active', 'waiting', 'paused', 'cancelled', 'completed'] as const
export type AgentObjectiveUserState = (typeof AGENT_OBJECTIVE_USER_STATES)[number]

export interface AgentObjective {
  objective_id: string
  task_id: string
  title: string
  stop_condition: string
  state: AgentObjectiveState
  budget_limit: number
  budget_spent: number
  budget_reserved: number
  expires_at_unix_ms: number | null
  revision: number
  created_at_unix_ms: number
  updated_at_unix_ms: number
}

export interface AgentObjectiveGoalVersion {
  revision: number
  title: string
  stop_condition: string
  created_at_unix_ms: number
}

export interface AgentObjectiveWake {
  wake_id: string
  objective_id: string
  slot_unix_ms: number
  every_ms: number | null
  status: 'pending' | 'fired' | 'cancelled'
  created_at_unix_ms: number
  fired_at_unix_ms: number | null
}

export const AGENT_OCCURRENCE_DECISIONS = [
  'start_work',
  'ignored_paused',
  'ignored_budget',
  'discarded_finished',
  'discarded_expired',
  'dispatch_failed',
] as const
export type AgentOccurrenceDecision = (typeof AGENT_OCCURRENCE_DECISIONS)[number]

export const AGENT_OCCURRENCE_OUTCOMES = ['changed', 'unchanged', 'failed', 'discarded'] as const
export type AgentOccurrenceOutcome = (typeof AGENT_OCCURRENCE_OUTCOMES)[number]

export interface AgentObjectiveOccurrence {
  occurrence_key: string
  objective_id: string
  wake_id: string
  slot_unix_ms: number
  state: 'pending' | 'decided' | 'dispatched' | 'settled'
  decision: AgentOccurrenceDecision | null
  objective_revision: number | null
  reserved_units: number
  run_id: string | null
  outcome: AgentOccurrenceOutcome | null
  spent_units: number | null
  created_at_unix_ms: number
  decided_at_unix_ms: number | null
  dispatched_at_unix_ms: number | null
  settled_at_unix_ms: number | null
}

export interface AgentObjectiveDetail {
  objective: AgentObjective
  goals: AgentObjectiveGoalVersion[]
  wakes: AgentObjectiveWake[]
  occurrences: AgentObjectiveOccurrence[]
  artifacts: AgentArtifact[]
}

export interface CreateAgentObjectiveInput {
  title: string
  stopCondition: string
  budgetLimit: number
  expiresAtUnixMs?: number
  analysis: { accountId?: string; scope: Record<string, unknown> }
}

export const AGENT_WORKSPACE_MODES = ['read', 'read_write'] as const
export type AgentWorkspaceMode = (typeof AGENT_WORKSPACE_MODES)[number]

export interface AgentWorkspaceLease {
  lease_id: string
  task_id: string | null
  root_path: string
  mode: AgentWorkspaceMode
  state: 'active' | 'revoked' | 'expired'
  expires_at_unix_ms: number
  revision: number
  created_at_unix_ms: number
  updated_at_unix_ms: number
  revoked_at_unix_ms: number | null
}

export interface AgentWorkspaceFileRead {
  path: string
  size_bytes: number
  read_bytes: number
  truncated: boolean
  text: string
}

export const AGENT_ACTION_KINDS = ['send_text', 'edit_message', 'export', 'other'] as const
export type AgentActionKind = (typeof AGENT_ACTION_KINDS)[number]

export const AGENT_ACTION_STATES = ['proposed', 'approved', 'executing', 'succeeded', 'failed', 'unknown', 'canceled'] as const
export type AgentActionState = (typeof AGENT_ACTION_STATES)[number]

export interface AgentAction {
  action_id: string
  task_id: string | null
  kind: AgentActionKind
  account_id: string
  operation_key: string
  payload_sha256: string
  state: AgentActionState
  approval_id: string | null
  approval_expires_at_unix_ms: number | null
  attempts: number
  attempt_id: string | null
  lease_expires_at_unix_ms: number | null
  receipt: string | null
  last_error_code: string | null
  revision: number
  created_at_unix_ms: number
  updated_at_unix_ms: number
}

export interface ProposeAgentActionInput {
  taskId?: string
  kind: AgentActionKind
  accountId: string
  payloadSha256: string
}

export interface AgentRecalcSummary {
  computed: number
  missing_inputs: number
  user_kept: number
  errors: number
}

/**
 * The renderer-facing product surface. Action proposal, approval and revocation are not exposed:
 * an approval must reference a real approval record, and no executor is connected yet, so the
 * renderer can only read the ledger.
 */
export interface AgentProductBridge {
  createObjective(input: CreateAgentObjectiveInput, idempotencyKey: string): Promise<{ objective: AgentObjective; created: boolean; analysisTaskId: string }>
  listObjectives(options?: { limit?: number }): Promise<AgentObjective[]>
  getObjective(objectiveId: string): Promise<AgentObjectiveDetail>
  changeObjectiveState(objectiveId: string, expectedRevision: number, to: AgentObjectiveUserState, reason: string): Promise<AgentObjective>
  changeObjectiveGoal(objectiveId: string, expectedRevision: number, change: { title?: string; stopCondition?: string }): Promise<AgentObjective>
  raiseObjectiveBudget(objectiveId: string, expectedRevision: number, budgetLimit: number): Promise<AgentObjective>
  scheduleObjectiveWake(objectiveId: string, expectedRevision: number, wake: { notBeforeUnixMs: number; everyMs?: number }): Promise<AgentObjectiveWake>
  /** Opens the system folder picker; `null` when the user cancels. The grant still goes through the Gateway. */
  chooseWorkspaceFolder(): Promise<string | null>
  grantWorkspace(grant: { taskId?: string; rootPath: string; mode: AgentWorkspaceMode; expiresAtUnixMs: number }): Promise<AgentWorkspaceLease>
  listWorkspaces(options?: { taskId?: string; limit?: number }): Promise<AgentWorkspaceLease[]>
  revokeWorkspace(leaseId: string, expectedRevision: number): Promise<AgentWorkspaceLease>
  readWorkspaceFile(leaseId: string, path: string, options?: { maxBytes?: number }): Promise<AgentWorkspaceFileRead>
  listActions(options?: { taskId?: string; limit?: number }): Promise<AgentAction[]>
  getAction(actionId: string): Promise<AgentAction>
  recalculateArtifact(artifactId: string, expectedRevision: number): Promise<{ artifact: AgentArtifact; summary: AgentRecalcSummary }>
}
