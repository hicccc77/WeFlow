import type { AgentMode } from './agent-settings'
import type { AgentToolResultDigest } from './agent-tool-result'

export const AGENT_CHAT_MAX_PROMPT_BYTES = 16 * 1024

/** Thinking depth, from fastest to deepest (WeFlow's 最低…极高 scale). */
export type AgentReasoningEffort = 'none' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max' | 'ultra'
export const AGENT_REASONING_EFFORTS: readonly AgentReasoningEffort[] = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra']
export const AGENT_DEFAULT_REASONING_EFFORT: AgentReasoningEffort = 'high'

/** New chats use auto. detailed remains valid for legacy clients and Run recovery. */
export type AgentAnswerDepth = 'auto' | 'detailed'
export const AGENT_ANSWER_DEPTHS: readonly AgentAnswerDepth[] = ['auto', 'detailed']

/** The single transcript a memory range kept before chats were split into threads. */
export const AGENT_LEGACY_THREAD = 'legacy'

/** Model requests of one purpose within a reply, summed. Input includes cached tokens; output includes thinking. */
export interface AgentUsageBucket {
  requests: number
  inputTokens: number
  outputTokens: number
  cacheReadTokens?: number
  cacheWriteTokens?: number
  reasoningTokens?: number
  /** Estimated from public list prices; absent for a model without a known price. */
  costUsd?: number
}

/** How one reply was produced: where its time went, what the model requests cost and which tools ran. */
export interface AgentReplyStats {
  /** Present only on task-wide display figures, never on raw Run counters. */
  taskScope?: {
    segments: number
    knownSegments: number
    /** False means the segment count is a known lower bound and some figures are unavailable. */
    complete: boolean
    /** False when any processing segment has no authoritative token usage. */
    usageComplete?: boolean
    reportedUsageSegments?: number
    models: string[]
    current: { requests: number; inputTokens?: number; outputTokens?: number; totalMs?: number }
  }
  /** Model name as set when the reply finished. */
  model?: string
  /** From the run's start to its end. */
  totalMs?: number
  /** From the run's start to the first text, thinking or tool call. */
  firstOutputMs?: number
  thinkingMs?: number
  /** Model requests made for this reply, context summaries included; tool results are sent back in a new request. */
  requests: number
  /** Summed over those requests, when the provider reported them. */
  inputTokens?: number
  outputTokens?: number
  cacheReadTokens?: number
  cacheWriteTokens?: number
  /** The part of `outputTokens` spent thinking, when the provider says so. */
  reasoningTokens?: number
  /** Estimated cost of all requests, in US dollars. */
  costUsd?: number
  /** Reported requests plus locally estimated requests with missing usage. Never used for billing. */
  usageEstimate?: {
    inputTokens: number; outputTokens: number; reasoningTokens: number
    requests: number; estimatedRequests: number; complete: boolean
  }
  /** Present together when the context was summarized during the reply: the answer's requests and the summaries' own. */
  answer?: AgentUsageBucket
  compaction?: AgentUsageBucket
  /** Delivery verification requests, included in totals but not the generation context gauge. */
  verification?: AgentUsageBucket
  /** Upstream-reported input of the last answer request, not cumulative usage or a prediction of the next request. */
  contextTokens?: number
  /** True only for a request-size estimate when the website supplies no token usage. */
  contextEstimated?: boolean
  contextWindow?: number
  /** Failed model requests that were tried again. */
  retries?: number
  /** Times the context was made smaller, with what was cleared and summarized. */
  compactions?: { count: number; clearedResults: number; summarizedMessages: number }
  tools: Array<{ name: string; ms?: number; failed?: boolean }>
}
export interface AgentChatRun {
  runId: string
  state: string
  eventSequence: string
  createdAt: string
  updatedAt: string
  finishedAt: string | null
  errorCode?: string
  text?: string
  /** Present on the read that sees the run finish. */
  stats?: AgentReplyStats
  /** Display/report only: reported usage across this Run and its predecessors. */
  taskStats?: AgentReplyStats
}
export interface AgentChatAttachment { id: string; name: string; mediaType: string; sizeBytes: number }
export interface AgentChatRequest {
  attachments?: AgentChatAttachment[]
  requestId: string
  outcome: 'unknown' | 'accepted' | 'rejected'
  threadId?: string
  run?: AgentChatRun
  errorCode?: string
  resumedFromRunId?: string
}
/** `outcome` marks the place of a reply that was never saved: its question failed or was stopped. */
export interface AgentChatHistoryMessage { id: string; role: string; content: string; createdAt: string; outcome?: 'failed' | 'canceled'; errorCode?: string; stats?: AgentReplyStats
  /** Settled display projection; present even when a run had no execution parts. */
  parts?: import('./agent-reply').ReplyPart[]
  attachments?: AgentChatAttachment[]
  /** Identity of the run that saved this message, for reconciliation with its live stream. */
  runId?: string; resumedFromRunId?: string }
export interface AgentChatHistory { scopeId: string | null; messages: AgentChatHistoryMessage[]; hasMore: boolean; nextCursor: string | null }
export interface AgentChatSession {
  model?:string
  /** Local metadata is ready; archived executors' requests will be recovered separately. */
  recoveryPending?: boolean
  /** Stable opaque data range; provider changes keep background conversations in this range. */
  scopeKey?: string
  /** Already authenticated local titles; opening the picker does not need another round trip. */
  threads?: AgentThread[]
  contextId: string
  mode: AgentMode
  scopeLabel: string
  /** Threads and long-term memory are kept (the memory range is not "none"). */
  persistentMemory: boolean
  ready: boolean
  requests: AgentChatRequest[]
}
export interface AgentThread { id: string; title: string; pinned: boolean; createdAt: number; updatedAt: number; branch?: import('./agent-branch').AgentBranchOrigin }
export interface AgentThreadUpdate { contextId: string; threadId: string; title?: string; pinned?: boolean }

export interface AgentChatTool {
  name: string
  version: string
  description: string
  inputSchemaId: string
  outputSchemaId: string
  requiredFeature: string
  requiredScopes: string[]
  sideEffect: string
  approvalPolicy: string
  inputSchema: Record<string, unknown>
}
export interface AgentChatCatalog { contextId: string; revision: string; tools: AgentChatTool[] }

/** Live projection with bounded tool display facts, not whole result lists. */
/** `at` is when the Engine recorded the event (Unix ms), when it could be read. */
export type AgentConfigurationCapability = 'send-text' | 'official-export' | 'cdn' | 'workspace-read' | 'workspace-write' | 'voice-transcription'
export type AgentRunEvent = (
  | {kind:'context';inputTokens:number;contextWindow:number;estimated:boolean;model:string}
  | { kind: 'configuration'; capability: AgentConfigurationCapability; required: boolean; toolCallId?: string; reason?: string; accountId?: string }
  | { kind: 'text'; delta: string; phase?: 'commentary' | 'final_answer' }
  | { kind: 'reasoning'; delta: string }
  | { kind: 'tool'; toolCallId: string; toolName: string; phase: 'called' | 'completed' | 'failed'; arguments?: string; taskId?: string; taskState?: string; result?: AgentToolResultDigest }
  /** The model host is waiting to try a failed request again. */
  | { kind: 'retry'; reason: string; attempt: number; maxAttempts: number; delayMs: number; continuesText: boolean }
  /** The host made the context smaller to fit the model's window. */
  | { kind: 'compaction'; trigger: string; clearedResults: number; summarizedMessages: number; tokensBefore?: number; tokensAfter?: number }
) & { at?: number }
export interface AgentRunEvents { cursor: string; events: AgentRunEvent[]; ended: boolean; observedAt?: number }

export interface AgentToolApproval {
  approvalId: string; runId: string; turnId: string; toolCallId: string; toolName: string
  descriptorSha256: string; argumentsSha256: string; state: string; revision: string
  decisionId: string | null; decisionApproved: boolean | null
  createdAt: string; updatedAt: string; expiresAt: string
  /** Decided by the user's standing rule (完全访问权限 or 总是允许), not on this card. */
  automatic?: boolean
}
export interface AgentToolApprovalView {
  record: AgentToolApproval; arguments: Record<string, unknown>; viewId: string; decision?: AgentApprovalDecision
  /** none / local_write / external_write, when the catalog is known. */
  sideEffect?: string
}
export interface AgentApprovalDecision { outcome: 'confirmed' | 'unknown' | 'rejected'; decisionId: string; record?: AgentToolApproval; errorCode?: string }

export type AgentMemoryCategory = 'preference' | 'communication' | 'goal' | 'project' | 'identity' | 'other'
export const AGENT_MEMORY_CATEGORIES: readonly AgentMemoryCategory[] = ['preference', 'communication', 'goal', 'project', 'identity', 'other']
export interface AgentMemoryEntry {
  id: string
  title: string
  detail: string
  category: AgentMemoryCategory
  source: 'auto' | 'user'
  createdAt: number
  updatedAt: number
}
export interface AgentMemorySnapshot {
  /** Personal-memory use and AI upkeep; independent of chat transcript retention. Legacy snapshots default to enabled. */
  enabled?: boolean
  initialization?: AgentMemoryInitialization
  /** False when the memory range is "none" or AI is off; nothing is stored then. */
  available: boolean
  /** Let the AI add or revise entries after each finished reply. */
  autoUpdate: boolean
  entries: AgentMemoryEntry[]
  updatedAt: number | null
  lastReview: { at: number; status: 'changed' | 'unchanged' | 'failed' } | null
}
export interface AgentMemoryInitialization {
  status: 'running' | 'completed' | 'deferred' | 'declined' | 'failed' | 'canceled'
  stage: 'starting' | 'reading' | 'saving'
  requestId: string
  threadId: string
  runId?: string
  startedAt: number
  updatedAt: number
  eventSequence?: string
  runState?: string
}
export interface AgentMemoryDraft { contextId: string; id?: string; title: string; detail: string; category: AgentMemoryCategory }

export interface AgentChatBridge {
  branchThread?(input: import('./agent-branch').AgentBranchRequest): Promise<import('./agent-branch').AgentBranchDraft>
  openAttachment(contextId: string, attachmentId: string, theme?: 'light' | 'dark'): Promise<boolean>
  previewAttachment(contextId: string, name: string, bytes: Uint8Array, theme?: 'light' | 'dark'): Promise<boolean>
  session(metadataOnly?: boolean, threadId?: string): Promise<AgentChatSession>
  /** Bounded local preparation; does not create a Run or invoke a model. */
  prepare?(input: { contextId: string; threadId: string }): Promise<void>
  /** localOnly reads the encrypted title index without waiting for legacy Engine discovery. */
  threads(contextId: string, localOnly?: boolean): Promise<AgentThread[]>
  history(contextId: string, threadId: string, before?: string): Promise<AgentChatHistory>
  /** The first page this app kept for display, without asking the Engine; null when none is kept. */
  cachedHistory(contextId: string, threadId: string): Promise<AgentChatHistory | null>
  updateThread(input: AgentThreadUpdate): Promise<AgentThread>
  deleteThread(contextId: string, threadId: string): Promise<void>
  clearThreads(contextId: string): Promise<number>
  /** Up to four explicit images/text files combined. Main validates bytes, bounds text and re-encodes images. */
  send(input: { contextId: string; requestId: string; threadId: string; text: string; reasoningEffort: AgentReasoningEffort; answerDepth?: AgentAnswerDepth; correction?: import('./agent-source.ts').AgentAnswerCorrection; images?: Uint8Array[]; imageNames?: string[]; files?: Array<{ name: string; bytes: Uint8Array }> }): Promise<AgentChatRequest>
  resume(input: {contextId: string; requestId: string; threadId: string; runId: string; reasoningEffort: AgentReasoningEffort}): Promise<AgentChatRequest>
  /** Complete bounded display trace, including the stopped predecessors of a resumed turn. */
  trace(runId: string): Promise<AgentRunEvent[]>
  source(runId: string, eventSequence: string, messageId?: string): Promise<import('./agent-source.ts').AgentSourceView>
  sourceMessage(runId: string, messageId: string): Promise<import('./agent-source.ts').AgentSourceView>
  workNotes(runId: string, eventSequence: string, cursor?: string): Promise<import('./agent-work-notes.ts').AgentWorkNotesPage>
  events(runId: string, after?: string): Promise<AgentRunEvents>
  readRequest(requestId: string): Promise<AgentChatRequest>
  readRun(runId: string): Promise<AgentChatRun>
  /** `partialText` is the reply streamed so far; a chat without persistent memory keeps it for the next message. */
  cancel(runId: string, partialText?: string): Promise<AgentChatRun>
  approvals(runId: string): Promise<AgentToolApproval[]>
  inspectApproval(approvalId: string): Promise<AgentToolApprovalView>
  /** `remember` (with approve) also adds the tool to the ones that never ask. */
  decide(input: { viewId: string; approve: boolean; remember?: boolean }): Promise<AgentApprovalDecision>
  /** Null while settings are changing or the requested context has been retired. */
  memory(contextId: string): Promise<AgentMemorySnapshot | null>
  initializeMemory(contextId: string, action: 'start' | 'later' | 'decline' | 'cancel'): Promise<AgentMemorySnapshot>
  setMemoryAutoUpdate(contextId: string, enabled: boolean): Promise<AgentMemorySnapshot>
  setMemoryEnabled(contextId: string, enabled: boolean): Promise<AgentMemorySnapshot>
  saveMemory(draft: AgentMemoryDraft): Promise<AgentMemorySnapshot>
  deleteMemory(contextId: string, id: string): Promise<AgentMemorySnapshot>
  clearMemory(contextId: string): Promise<AgentMemorySnapshot>
  /** Tell the AI in plain words what to remember, correct or forget. */
  instructMemory(contextId: string, instruction: string): Promise<AgentMemorySnapshot>
}
