import type { AgentRunEvent } from './agent-chat.ts'
import type { AgentToolResultDigest } from './agent-tool-result.ts'

export interface ToolActivity { id: string; name: string; phase: 'called' | 'completed' | 'failed'; interrupted?: boolean; arguments?: string; result?: AgentToolResultDigest; taskId?: string; taskState?: string; startedAt?: number; endedAt?: number }
/**
 * One stretch of a reply, in the order it happened: thinking, the tools one model turn called, or
 * text. A reply that thinks again after its tools come back gets a new thinking part below them.
 * `startedAt`/`endedAt` are the Engine's times for the thinking's first delta and what followed it.
 */
export type ReplyPart =
  | { kind: 'reasoning'; text: string; startedAt?: number; endedAt?: number }
  | { kind: 'tools'; tools: ToolActivity[] }
  | { kind: 'text'; text: string; phase?: 'commentary' | 'final_answer' }
  | Extract<AgentRunEvent, { kind: 'compaction' }>
/**
 * What the model host is doing besides writing: waiting to try a failed request again (`resumeAt` is when,
 * in the Engine's clock, when it could be read) or making the context smaller. It ends with the next output.
 */
export type ReplyNotice =
  | { kind: 'retry'; reason: string; attempt: number; maxAttempts: number; delayMs: number; resumeAt?: number; continuesText: boolean }
  | { kind: 'compaction'; trigger: string; clearedResults: number; summarizedMessages: number }
/** `text` is the whole streamed text, for copying; `parts` is how it is shown. */
export interface AssistantDraft { text: string; parts: ReplyPart[]; context?:Extract<AgentRunEvent,{kind:'context'}>; notice?: ReplyNotice; firstOutputAt?: number; configuration?: import('./agent-chat').AgentConfigurationCapability; configurationId?: string; configurationReason?: string; configurationAccountId?: string }
/** Folds streamed run events into the reply being written, each after what came before it. */
export function applyRunEvents(draft: AssistantDraft, events: readonly AgentRunEvent[]): AssistantDraft {
  if (!events.length) return draft
  let { text } = draft
  let context=draft.context
  let firstOutputAt = draft.firstOutputAt
  let notice = draft.notice
  let configuration = draft.configuration
  let configurationId = draft.configurationId, configurationReason = draft.configurationReason, configurationAccountId = draft.configurationAccountId
  const parts = [...draft.parts]
  for (const event of events) {
    if(event.kind==='context'){context={...event,contextWindow:event.contextWindow||context?.contextWindow||0,model:event.model||context?.model||''};continue}
    if (event.kind === 'configuration') {
      if (event.required) { configuration = event.capability; configurationId = event.toolCallId; configurationReason = event.reason; configurationAccountId = event.accountId }
      else if (!event.toolCallId || !configurationId || configurationId === event.toolCallId) { configuration = undefined; configurationId = undefined; configurationReason = undefined; configurationAccountId = undefined }
      continue
    }
    if (event.kind === 'retry') {
      notice = { kind: 'retry', reason: event.reason, attempt: event.attempt, maxAttempts: event.maxAttempts, delayMs: event.delayMs, continuesText: event.continuesText,
        ...(event.at !== undefined ? { resumeAt: event.at + event.delayMs } : {}) }
      continue
    }
    if (event.kind === 'compaction') {
      const last = parts.at(-1)
      if (last?.kind === 'reasoning' && last.endedAt === undefined && event.at !== undefined) parts[parts.length - 1] = { ...last, endedAt: event.at }
      // Keep the actual transition in the transcript. A temporary notice alone
      // disappears at the next token and conceals why the request became smaller.
      parts.push({ ...event })
      notice = { kind: 'compaction', trigger: event.trigger, clearedResults: event.clearedResults, summarizedMessages: event.summarizedMessages }
      continue
    }
    // Use the recorded output time, including when replaying a run after reopening the app.
    // Retry/compaction notices and tool results are not the model's first token.
    if (firstOutputAt === undefined && event.at !== undefined && Number.isFinite(event.at)
      && (event.kind === 'tool' ? event.phase === 'called' : Boolean(event.delta))) firstOutputAt = event.at
    // Any output means the wait or the housekeeping is over.
    notice = undefined
    const last = parts.at(-1)
    // Thinking ends with whatever the model does next.
    if (event.kind !== 'reasoning' && last?.kind === 'reasoning' && last.endedAt === undefined && event.at !== undefined) parts[parts.length - 1] = { ...last, endedAt: event.at }
    if (event.kind === 'text') {
      text += event.delta
      const phase = event.phase ? { phase: event.phase } : {}
      if (last?.kind === 'text' && last.phase === event.phase) parts[parts.length - 1] = { ...last, text: last.text + event.delta }
      else parts.push({ kind: 'text', text: event.delta, ...phase })
    } else if (event.kind === 'reasoning') {
      if (last?.kind === 'reasoning') parts[parts.length - 1] = { ...last, text: last.text + event.delta, ...(last.startedAt === undefined && event.at !== undefined ? { startedAt: event.at } : {}) }
      else parts.push({ kind: 'reasoning', text: event.delta, ...(event.at !== undefined ? { startedAt: event.at } : {}) })
    } else {
      // A tool's later progress updates it where it was called.
      const home = parts.findIndex(part => part.kind === 'tools' && part.tools.some(tool => tool.id === event.toolCallId))
      const group = home >= 0 ? home : parts.at(-1)?.kind === 'tools' ? parts.length - 1 : -1
      const tools = group >= 0 ? [...(parts[group] as Extract<ReplyPart, { kind: 'tools' }>).tools] : []
      const index = tools.findIndex(tool => tool.id === event.toolCallId)
      const next: ToolActivity = { id: event.toolCallId, name: event.toolName, phase: event.phase, ...(event.arguments ? { arguments: event.arguments } : index >= 0 && tools[index]!.arguments ? { arguments: tools[index]!.arguments } : {}) }
      if (event.result) next.result = event.result
      const previous = tools[index]
      if (event.taskId ?? previous?.taskId) next.taskId = event.taskId ?? previous?.taskId
      if (event.taskState ?? previous?.taskState) next.taskState = event.taskState ?? previous?.taskState
      const startedAt = previous?.startedAt ?? event.at
      if (startedAt !== undefined) next.startedAt = startedAt
      const endedAt = event.phase !== 'called' ? event.at ?? previous?.endedAt : undefined
      if (endedAt !== undefined) next.endedAt = endedAt
      if (index >= 0) tools[index] = next
      else tools.push(next)
      if (group >= 0) parts[group] = { kind: 'tools', tools }
      else parts.push({ kind: 'tools', tools })
    }
  }
  return { text, parts, ...(context?{context}:{}), ...(notice ? { notice } : {}), ...(firstOutputAt !== undefined ? { firstOutputAt } : {}), ...(configuration ? { configuration, ...(configurationId ? { configurationId } : {}), ...(configurationReason ? { configurationReason } : {}), ...(configurationAccountId ? { configurationAccountId } : {}) } : {}) }
}

/**
 * The parts a finished reply keeps. The run's final message is the last model turn's text; when the
 * stream missed some of it, that text replaces what was shown for the turn so the answer stays whole.
 */
export function settledParts(draft: AssistantDraft, finalText: string | undefined): ReplyPart[] {
  // A restored reply must not restart the timer of a tool that never returned.
  const parts: ReplyPart[] = draft.parts.map(part => part.kind === 'tools'
    ? { ...part, tools: part.tools.map(tool => tool.phase === 'called' ? { ...tool, phase: 'failed', interrupted: true } : tool) }
    : part)
  if (finalText === undefined || draft.text.endsWith(finalText)) return parts
  if (parts.at(-1)?.kind === 'text') parts.pop()
  if (finalText) parts.push({ kind: 'text', text: finalText })
  return parts
}

