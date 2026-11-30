import {
  AGENT_ANALYSIS_STRATEGIES,
  AGENT_ASSOCIATION_KINDS,
  AGENT_TASK_STATES,
  AGENT_TASK_KINDS,
  type AgentAnalysisStrategy,
  type AgentAssociationChange,
  type AgentTaskState,
  type AgentTaskKind,
  type ChangeAgentAssociationInput,
  type CreateAgentArtifactInput,
  type CreateAgentAssociationInput,
  type CreateAgentTaskDelegationInput,
  type CreateAgentTaskInput,
  type ReviseAgentArtifactInput,
} from '../shared/agent-task.ts'
import {
  AGENT_OBJECTIVE_USER_STATES,
  AGENT_WORKSPACE_MODES,
  type AgentObjectiveUserState,
  type AgentWorkspaceMode,
  type CreateAgentObjectiveInput,
} from '../shared/agent-product.ts'

/** A malformed argument from the renderer. It is refused before any Gateway request is made. */
export class AgentWorkbenchInputError extends Error {
  constructor() {
    super('agent_workbench.request_invalid')
    this.name = 'AgentWorkbenchInputError'
  }
}

// Each renderer argument is checked for its type here, because the clients read properties and
// call string methods on what they receive. Ranges and identifiers are checked by the clients.

export function text(value: unknown): string {
  if (typeof value !== 'string') throw new AgentWorkbenchInputError()
  return value
}

export function integer(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value)) throw new AgentWorkbenchInputError()
  return value
}

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new AgentWorkbenchInputError()
  return value as Record<string, unknown>
}

function optionalRecord(value: unknown): Record<string, unknown> {
  return value === undefined ? {} : record(value)
}

function strings(value: unknown): string[] {
  if (!Array.isArray(value) || !value.every(item => typeof item === 'string')) throw new AgentWorkbenchInputError()
  return value as string[]
}

function oneOf<T extends string>(value: unknown, allowed: readonly T[]): T {
  if (typeof value !== 'string' || !(allowed as readonly string[]).includes(value)) throw new AgentWorkbenchInputError()
  return value as T
}

export function idempotencyKey(value: unknown): string {
  return text(value)
}

export function taskState(value: unknown): AgentTaskState {
  return oneOf(value, AGENT_TASK_STATES)
}

/** The reading an analysis asked for; an absent reading is the default. */
export function analysisStrategy(value: unknown): AgentAnalysisStrategy {
  return value === undefined ? 'default' : oneOf(value, AGENT_ANALYSIS_STRATEGIES)
}

export function objectiveUserState(value: unknown): AgentObjectiveUserState {
  return oneOf(value, AGENT_OBJECTIVE_USER_STATES)
}

// Deep-analysis tasks, their artifacts and associations ----------------------

/** Main fixes the origin of tasks made here, so a renderer cannot label its own work as another origin. */
export function deepAnalysisTaskInput(value: unknown): CreateAgentTaskInput {
  const row = record(value)
  return { kind: 'deep_analysis', origin: 'workbench', accountId: text(row.accountId), scope: record(row.scope) }
}

export function taskListOptions(value: unknown): { state?: AgentTaskState; kind?: AgentTaskKind; limit?: number } {
  const row = optionalRecord(value)
  if (row.kind !== undefined && !AGENT_TASK_KINDS.includes(row.kind as AgentTaskKind)) throw new AgentWorkbenchInputError()
  return {
    ...(row.state !== undefined ? { state: taskState(row.state) } : {}),
    ...(row.kind !== undefined ? { kind: row.kind as AgentTaskKind } : {}),
    ...(row.limit !== undefined ? { limit: integer(row.limit) } : {}),
  }
}

/** A user's edit of an artifact. The edit is always recorded as the user's, never as the model's. */
export function artifactRevisionInput(value: unknown): ReviseAgentArtifactInput {
  const row = record(value)
  return {
    ...(row.title !== undefined ? { title: text(row.title) } : {}),
    body: text(row.body),
    editedBy: 'user',
    provenance: { via: 'agent_workbench' },
  }
}

export function delegationInput(value: unknown): CreateAgentTaskDelegationInput {
  const row = record(value)
  return { question: text(row.question), conversations: strings(row.conversations), budgetShare: integer(row.budgetShare) }
}

/** Only tables can be started from the workbench; other artifact kinds come from the analysis itself. */
export function tableArtifactInput(value: unknown): CreateAgentArtifactInput {
  const row = record(value)
  return { kind: 'table', title: text(row.title), body: text(row.body), editedBy: 'user', provenance: { via: 'agent_workbench' } }
}

export function associationCreateInput(value: unknown): CreateAgentAssociationInput {
  const row = record(value)
  return {
    kind: oneOf(row.kind, AGENT_ASSOCIATION_KINDS),
    label: text(row.label),
    members: strings(row.members),
    reason: text(row.reason),
  }
}

export function associationChangeInput(value: unknown): ChangeAgentAssociationInput {
  const row = record(value)
  return { expectedVersion: integer(row.expectedVersion), reason: text(row.reason), change: associationChange(record(row.change)) }
}

function associationChange(row: Record<string, unknown>): AgentAssociationChange {
  switch (row.type) {
    case 'merge':
      return { type: 'merge', other: text(row.other), otherExpectedVersion: integer(row.otherExpectedVersion) }
    case 'split':
      return { type: 'split', members: strings(row.members), label: text(row.label) }
    case 'unlink':
      return { type: 'unlink', member: text(row.member) }
    case 'reject':
      return { type: 'reject' }
    case 'confirm':
      return { type: 'confirm' }
    case 'revise':
      return {
        type: 'revise',
        ...(row.label !== undefined ? { label: text(row.label) } : {}),
        ...(row.members !== undefined ? { members: strings(row.members) } : {}),
      }
    default:
      throw new AgentWorkbenchInputError()
  }
}

// Objectives, workspaces and the action ledger -------------------------------

export function objectiveInput(value: unknown): CreateAgentObjectiveInput {
  const row = record(value)
  const analysis = record(row.analysis)
  return {
    title: text(row.title),
    stopCondition: text(row.stopCondition),
    budgetLimit: integer(row.budgetLimit),
    ...(row.expiresAtUnixMs !== undefined ? { expiresAtUnixMs: integer(row.expiresAtUnixMs) } : {}),
    analysis: {
      ...(analysis.accountId !== undefined ? { accountId: text(analysis.accountId) } : {}),
      scope: record(analysis.scope),
    },
  }
}

export function goalChange(value: unknown): { title?: string; stopCondition?: string } {
  const row = record(value)
  return {
    ...(row.title !== undefined ? { title: text(row.title) } : {}),
    ...(row.stopCondition !== undefined ? { stopCondition: text(row.stopCondition) } : {}),
  }
}

export function wakeInput(value: unknown): { notBeforeUnixMs: number; everyMs?: number } {
  const row = record(value)
  return {
    notBeforeUnixMs: integer(row.notBeforeUnixMs),
    ...(row.everyMs !== undefined ? { everyMs: integer(row.everyMs) } : {}),
  }
}

export function workspaceGrantInput(value: unknown): { taskId?: string; rootPath: string; mode: AgentWorkspaceMode; expiresAtUnixMs: number } {
  const row = record(value)
  return {
    ...(row.taskId !== undefined ? { taskId: text(row.taskId) } : {}),
    rootPath: text(row.rootPath),
    mode: oneOf(row.mode, AGENT_WORKSPACE_MODES),
    expiresAtUnixMs: integer(row.expiresAtUnixMs),
  }
}

export function limitOptions(value: unknown): { limit?: number } {
  const row = optionalRecord(value)
  return row.limit !== undefined ? { limit: integer(row.limit) } : {}
}

export function taskScopedOptions(value: unknown): { taskId?: string; limit?: number } {
  const row = optionalRecord(value)
  return {
    ...(row.taskId !== undefined ? { taskId: text(row.taskId) } : {}),
    ...(row.limit !== undefined ? { limit: integer(row.limit) } : {}),
  }
}

export function readOptions(value: unknown): { maxBytes?: number } {
  const row = optionalRecord(value)
  return row.maxBytes !== undefined ? { maxBytes: integer(row.maxBytes) } : {}
}
