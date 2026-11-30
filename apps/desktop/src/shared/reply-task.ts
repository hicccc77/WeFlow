/** A reply drafted for a reviewed account, conversation and message, held by a reply task.
 * These DTOs contain no credentials, transport addresses or send authority. */
export interface ReplyTaskTarget {
  accountId: string
  conversationId: string
  anchorMessageId: string
  anchorSourceId: string
  anchorSentAtUnixMs: string
  anchorServerId: string
}

export interface ReplyTaskEvidence {
  refId: string
  messageId: string
  sourceId: string
  sourceType: string
  exactIdentity: boolean
  accountId: string
  conversationId: string
  senderId: string
  senderName: string
  sentAtUnixMs: string
  text: string
  kind: string
  isOutgoing: boolean
}

export interface ReplyTaskCoverage {
  beforeLimit: number
  afterLimit: number
  hasBefore: boolean
  hasAfter: boolean
  latestMessageId: string
  bounded: true
  mediaContentIncluded: false
}

/** The reviewed context. Its task holds the binding; starting a draft needs these revisions back. */
export interface ReplyTaskReview extends ReplyTaskTarget {
  taskId: string
  sourceRevision: string
  providerRevision: string
  /** Display only. All model routing and credentials remain in Main/Gateway. */
  provider: { kind: string; modelId: string; destination: string }
  evidence: ReplyTaskEvidence[]
  coverage: ReplyTaskCoverage
  expiresAtUnixMs: number
}

export interface ReplyTaskGoal {
  intent: string
  mustInclude: string
  mustAvoid: string
  allowedCommitments: string
}

export interface ReplyTaskStart {
  /** Retain this id after an uncertain submission. Recovery only reads it. */
  requestId: string
  taskId: string
  sourceRevision: string
  providerRevision: string
  goal: ReplyTaskGoal
}

export type ReplyTaskRunStatus =
  | 'queued' | 'leasing' | 'starting' | 'running' | 'waiting_tool'
  | 'waiting_approval' | 'waiting_input' | 'checkpointing' | 'retry_wait'
  | 'cancel_requested' | 'canceled' | 'completed' | 'completed_with_errors' | 'failed'

export interface ReplyTaskAccepted {
  runId: string
  taskId: string | null
  status: ReplyTaskRunStatus
}

export interface ReplyTaskResult extends ReplyTaskTarget, ReplyTaskAccepted {
  taskId: string
  sourceRevision: string
  /** A draft from before reply tasks: shown as written, never adopted. */
  legacy: boolean
  /** The task was canceled; its draft text is not offered again. */
  discarded?: true
  draft?: string
  evidenceRefs?: string[]
  missingFacts?: string[]
  evidence?: ReplyTaskEvidence[]
  resultDigest?: string
  /** Citation identity validation does not certify semantic correctness. */
  checkStatus?: 'citation_ids_validated' | 'legacy_unchecked'
}

export interface ReplyTaskAdopt {
  runId: string
  resultDigest: string
  editedText: string
}

export interface ReplyTaskAdoption extends ReplyTaskTarget {
  runId: string
  taskId: string
  resultDigest: string
  sourceRevision: string
  text: string
}

export interface ReplyTaskRecovery extends ReplyTaskTarget {
  requestId: string
  createdAtUnixMs: number
  runId?: string
  taskId?: string
  /** Made before reply tasks: read-only, never submitted again. */
  legacy: boolean
  /** An uncertain submission remains recoverable by its original request id. */
  status: 'unknown' | 'accepted' | 'rejected'
  errorCode?: string
}

export interface ReplyTaskApi {
  review(target: ReplyTaskTarget): Promise<ReplyTaskReview>
  start(input: ReplyTaskStart): Promise<ReplyTaskAccepted>
  result(runId: string): Promise<ReplyTaskResult>
  cancel(runId: string): Promise<ReplyTaskAccepted>
  adopt(input: ReplyTaskAdopt): Promise<ReplyTaskAdoption>
  readRequest(requestId: string): Promise<ReplyTaskAccepted | null>
  recovery(target: { accountId: string; conversationId: string }): Promise<ReplyTaskRecovery[]>
  /** Closes a reviewed context that was never started. */
  discard(taskId: string): Promise<void>
}
