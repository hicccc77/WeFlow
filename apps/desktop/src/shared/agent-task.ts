/** Durable agent tasks shared by Main, the renderer contract and tests. Wire fields are mapped in Main. */

export type AgentTaskKind = 'deep_analysis' | 'reply_draft' | 'research' | 'persona' | 'memory' | 'general'

export type AgentTaskState = 'open' | 'running' | 'waiting' | 'completed' | 'canceled' | 'failed'

export type AgentTaskRunRole = 'primary' | 'child' | 'review'

export type AgentArtifactKind = 'reply_draft' | 'analysis' | 'timeline' | 'table' | 'document' | 'file'

export type AgentEditedBy = 'model' | 'user'

/** A bounded intent: its scope, guidance versions, attempted Runs and editable artifacts. */
export interface AgentTask {
  taskId: string
  kind: AgentTaskKind
  origin: string
  accountId: string | null
  scope: Record<string, unknown>
  state: AgentTaskState
  guidanceRevision: number
  revision: number
  legacyKind: string | null
  legacyId: string | null
  createdAtUnixMs: number
  updatedAtUnixMs: number
}

export interface AgentTaskGuidance {
  guidanceRevision: number
  body: string
  author: 'user' | 'system'
  createdAtUnixMs: number
}

export interface AgentTaskRunLink {
  runId: string
  role: AgentTaskRunRole
  guidanceRevision: number
  createdAtUnixMs: number
}

export interface AgentTaskDetail {
  task: AgentTask
  guidance: AgentTaskGuidance[]
  runs: AgentTaskRunLink[]
}

export interface AgentArtifact {
  artifactId: string
  taskId: string
  kind: AgentArtifactKind
  title: string
  revision: number
  body: string
  bodySha256: string
  editedBy: AgentEditedBy
  provenance: Record<string, unknown>
  createdAtUnixMs: number
  updatedAtUnixMs: number
}

export interface AgentArtifactRevision {
  revision: number
  body: string
  bodySha256: string
  editedBy: AgentEditedBy
  provenance: Record<string, unknown>
  createdAtUnixMs: number
}

export interface AgentArtifactDetail {
  artifact: AgentArtifact
  revisions: AgentArtifactRevision[]
}

export interface CreateAgentTaskInput {
  kind: AgentTaskKind
  origin: string
  accountId?: string
  scope: Record<string, unknown>
}

export interface CreateAgentArtifactInput {
  kind: AgentArtifactKind
  title: string
  body: string
  editedBy: AgentEditedBy
  provenance: Record<string, unknown>
}

export interface ReviseAgentArtifactInput {
  title?: string
  body: string
  editedBy: AgentEditedBy
  provenance: Record<string, unknown>
}

export const AGENT_TASK_KINDS: readonly AgentTaskKind[] = ['deep_analysis', 'reply_draft', 'research', 'persona', 'memory', 'general']
export const AGENT_TASK_STATES: readonly AgentTaskState[] = ['open', 'running', 'waiting', 'completed', 'canceled', 'failed']
export const AGENT_ARTIFACT_KINDS: readonly AgentArtifactKind[] = ['reply_draft', 'analysis', 'timeline', 'table', 'document', 'file']

export type AgentAssociationKind = 'person' | 'event'

export type AgentAssociationStatus = 'candidate' | 'confirmed' | 'rejected' | 'retired'

export const AGENT_ASSOCIATION_KINDS: readonly AgentAssociationKind[] = ['person', 'event']
export const AGENT_ASSOCIATION_STATUSES: readonly AgentAssociationStatus[] = ['candidate', 'confirmed', 'rejected', 'retired']

/** A person or event grouping inside one analysis task. Members are evidence references the analysis read. */
export interface AgentAssociation {
  associationId: string
  taskId: string
  kind: AgentAssociationKind
  label: string
  members: string[]
  status: AgentAssociationStatus
  version: number
  createdAtUnixMs: number
  updatedAtUnixMs: number
}

export type AgentAssociationChange =
  | { type: 'merge'; other: string; otherExpectedVersion: number }
  | { type: 'split'; members: string[]; label: string }
  | { type: 'unlink'; member: string }
  | { type: 'reject' }
  | { type: 'revise'; label?: string; members?: string[] }
  | { type: 'confirm' }

export interface CreateAgentAssociationInput {
  kind: AgentAssociationKind
  label: string
  members: string[]
  reason: string
}

export interface ChangeAgentAssociationInput {
  expectedVersion: number
  reason: string
  change: AgentAssociationChange
}

/** What one conversation contributed to an analysis. Truncation is reported here, never hidden. */
export interface AgentAnalysisCoverage {
  conversationId: string
  pages: number
  messagesRead: number
  oldestUnixMs: number | null
  newestUnixMs: number | null
  budgetReached: boolean
  exhausted: boolean
}

/** How an analysis reads its evidence. `default` is the stanced-claim reading. */
export type AgentAnalysisStrategy = 'default' | 'interleaved_topics' | 'cross_period' | 'opinion_comparison' | 'independent_counter_evidence'
export const AGENT_ANALYSIS_STRATEGIES: readonly AgentAnalysisStrategy[] = ['default', 'interleaved_topics', 'cross_period', 'opinion_comparison', 'independent_counter_evidence']

export interface AgentAnalysisStart {
  task: AgentTask
  runId: string
  runState: string
  created: boolean
  evidenceCount: number
  coverage: AgentAnalysisCoverage[]
}

export interface AgentAnalysisResult {
  task: AgentTask
  runState: string
  /** Present once the analysis Run completed and its answer passed the evidence check. */
  analysis: { artifact: AgentArtifact; accepted: number; rejected: { index: number; reason: string }[] } | null
}

/** How many analysis runs a task may hand to its delegated children. `available` is what a new child can still reserve. */
export interface AgentTaskBudget {
  taskId: string
  budgetLimit: number | null
  reserved: number
  spent: number
  available: number
}

export type AgentDelegationState = 'reserved' | 'settled' | 'released'

export interface AgentDelegationClaim {
  key: string
  value: string
}

/** What a child returned: the claims it reached, the evidence behind them, and what it could not settle. */
export interface AgentDelegationResult {
  claims: AgentDelegationClaim[]
  evidenceRefs: string[]
  openItems: string[]
}

export interface AgentDelegation {
  childTaskId: string
  parentTaskId: string
  questionLabel: string
  inputRefs: string[]
  budgetShare: number
  budgetSpent: number
  state: AgentDelegationState
  result: AgentDelegationResult | null
  createdAtUnixMs: number
  settledAtUnixMs: number | null
}

/** The parent's view of its children. Disagreements are listed with each value's children; nothing is chosen for the user. */
export interface AgentDelegationMerge {
  settledChildren: number
  pendingChildren: number
  agreed: { key: string; value: string; children: string[] }[]
  conflicts: { key: string; values: { value: string; children: string[] }[] }[]
  openItems: { childTaskId: string; text: string }[]
  evidenceRefs: string[]
}

export interface AgentTaskDelegations {
  budget: AgentTaskBudget
  delegations: AgentDelegation[]
  merge: AgentDelegationMerge
}

export interface CreateAgentTaskDelegationInput {
  question: string
  conversations: string[]
  budgetShare: number
}

export interface AgentTaskDelegationCreated {
  delegation: AgentDelegation
  created: boolean
}

/** The renderer-facing task surface. Main fixes `origin` for user-created tasks. */
export interface AgentTaskBridge {
  createDeepAnalysisTask(input: { accountId: string; scope: Record<string, unknown> }, idempotencyKey: string): Promise<{ task: AgentTask; created: boolean }>
  listTasks(options?: { state?: AgentTaskState; kind?: AgentTaskKind; limit?: number }): Promise<AgentTask[]>
  getTask(taskId: string): Promise<AgentTaskDetail>
  addGuidance(taskId: string, expectedRevision: number, body: string): Promise<AgentTask>
  transitionTask(taskId: string, expectedRevision: number, to: AgentTaskState): Promise<AgentTask>
  listArtifacts(taskId: string): Promise<AgentArtifact[]>
  getArtifact(artifactId: string): Promise<AgentArtifactDetail>
  reviseArtifact(artifactId: string, expectedRevision: number, input: ReviseAgentArtifactInput): Promise<AgentArtifact>
  /** A table the user starts from a template; Main records it as the user's own artifact. */
  createTableArtifact(taskId: string, input: { title: string; body: string }): Promise<AgentArtifact>
  /** Starts an analysis under a reading; absent means the default reading. */
  startAnalysis(taskId: string, expectedRevision: number, idempotencyKey: string, strategy?: AgentAnalysisStrategy): Promise<AgentAnalysisStart>
  /** `null` when no analysis has been started for the task yet. */
  readAnalysis(taskId: string): Promise<AgentAnalysisResult | null>
  listAssociations(taskId: string): Promise<AgentAssociation[]>
  createAssociation(taskId: string, input: CreateAgentAssociationInput): Promise<AgentAssociation>
  changeAssociation(taskId: string, associationId: string, input: ChangeAgentAssociationInput): Promise<AgentAssociation[]>
  /** Sets how many runs the task may delegate; it cannot go below what is already reserved or spent. */
  setTaskBudget(taskId: string, budgetLimit: number): Promise<AgentTaskBudget>
  listDelegations(taskId: string): Promise<AgentTaskDelegations>
  createDelegation(taskId: string, input: CreateAgentTaskDelegationInput, idempotencyKey: string): Promise<AgentTaskDelegationCreated>
}
