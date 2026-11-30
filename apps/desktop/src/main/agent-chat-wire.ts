import type { AgentChatHistory, AgentChatRun, AgentChatTool, AgentReplyStats, AgentRunEvent, AgentRunEvents, AgentToolApproval, AgentUsageBucket } from '../shared/agent-chat.ts'
import { estimateCostUsd } from '../shared/agent-model-pricing.ts'
import { addEstimatedText, estimatedTextTokens, type TokenEstimateCounter } from '../shared/agent-token-estimate.ts'
import { agentToolResultDigest } from '../shared/agent-tool-result.ts'
import { agentSourceView, sourceContextRank, sourceMessageIds } from './agent-chat-source.ts'
import { WORK_NOTE_TOOLS } from '../shared/agent-work-notes.ts'
import { retainedWorkNotes } from './agent-work-notes.ts'

export class AgentChatError extends Error {
  readonly code: string
  readonly status: number
  constructor(code: string, status = 0) { super(code); this.code = code; this.status = status; this.name = 'AgentChatError' }
}
export function invalid(): never { throw new AgentChatError('AGENT_CHAT_RESPONSE_INVALID') }
export function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalid()
  return value as Record<string, unknown>
}
export function fields(value: unknown, required: string[], optional: string[] = []): Record<string, unknown> {
  const row = object(value)
  if (required.some(key => !(key in row)) || Object.keys(row).some(key => !required.includes(key) && !optional.includes(key))) invalid()
  return row
}
export function text(value: unknown, max: number, empty = false): string {
  if (typeof value !== 'string' || (!empty && !value) || Buffer.byteLength(value) > max) invalid()
  return value
}
export function uuid(value: unknown): string {
  const id = text(value, 36)
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id) || /^0{8}-0{4}-0{4}-0{4}-0{12}$/.test(id)) invalid()
  return id
}
export function digest(value: unknown): string { const hash = text(value, 64); if (!/^[a-f0-9]{64}$/.test(hash)) invalid(); return hash }
export function decimal(value: unknown): string { const number = text(value, 20); if (!/^(0|[1-9][0-9]{0,18})$/.test(number)) invalid(); return number }
export function name(value: unknown): string { const name = text(value, 128); if (!/^[a-z][a-z0-9_.-]*$/.test(name)) invalid(); return name }
function date(value: unknown): string { const raw = text(value, 40); if (!Number.isFinite(Date.parse(raw))) invalid(); return raw }

const RUN_FIELDS = ['run_id', 'kind', 'state', 'latest_event_seq', 'created_at', 'updated_at', 'finished_at']
const RUN_STATES = ['queued', 'leasing', 'starting', 'running', 'waiting_tool', 'waiting_approval', 'waiting_input', 'checkpointing', 'retry_wait', 'cancel_requested', 'canceled', 'completed', 'completed_with_errors', 'failed']
export function parseRun(value: unknown, expected?: string): AgentChatRun {
  const row = fields(value, RUN_FIELDS, ['error'])
  const runId = uuid(row.run_id)
  if ((expected && runId !== expected) || row.kind !== 'agent' || typeof row.state !== 'string' || !RUN_STATES.includes(row.state)
    || typeof row.latest_event_seq !== 'number' || !Number.isSafeInteger(row.latest_event_seq) || row.latest_event_seq < 0) invalid()
  const error = row.error == null ? undefined : object(row.error)
  const errorCode = error ? text(error.code, 128) : undefined
  if (errorCode && !/^[A-Za-z0-9_.-]+$/.test(errorCode)) invalid()
  return { runId, state: String(row.state), eventSequence: String(row.latest_event_seq), createdAt: date(row.created_at), updatedAt: date(row.updated_at),
    finishedAt: row.finished_at === null ? null : date(row.finished_at), ...(errorCode ? { errorCode } : {}) }
}
export function parseAccepted(value: unknown): AgentChatRun {
  const row = fields(value, [...RUN_FIELDS, 'status_url', 'events_url', 'result_url'], ['error'])
  const id = uuid(row.run_id)
  if (row.status_url !== `/api/v1/runs/${id}` || row.events_url !== `/api/v1/runs/${id}/events` || row.result_url !== `/api/v1/runs/${id}/result`) invalid()
  const { status_url: _status, events_url: _events, result_url: _result, ...run } = row
  return parseRun(run)
}
export function parseResult(value: unknown, expected: string): AgentChatRun {
  const row = fields(value, ['run', 'artifacts'], ['final_message'])
  if (!Array.isArray(row.artifacts) || row.artifacts.length > 256) invalid()
  const run = parseRun(row.run, expected)
  if (row.final_message === undefined || row.final_message === null) return run
  const message = fields(row.final_message, ['message_id', 'role', 'parts'])
  text(message.message_id, 256)
  if (message.role !== 'assistant' || !Array.isArray(message.parts) || message.parts.length > 256) invalid()
  const parts = message.parts.map(part => { const v = fields(part, ['type', 'text']); if (v.type !== 'text') invalid(); return text(v.text, 1024 * 1024, true) })
  const output = parts.join('')
  if (Buffer.byteLength(output) > 1024 * 1024) invalid()
  return { ...run, text: output }
}

export function parseTools(value: unknown): { tools: AgentChatTool[]; truncated: boolean; nextCursor: string | null } {
  const row = fields(value, ['tools', 'truncated', 'next_cursor'])
  if (!Array.isArray(row.tools) || row.tools.length > 256 || typeof row.truncated !== 'boolean') invalid()
  const tools = row.tools.map(item => {
    const v = fields(item, ['tool_name', 'version', 'description', 'input_schema_id', 'output_schema_id', 'required_feature', 'required_caller_scopes', 'side_effect_class', 'approval_policy', 'input_json_schema'])
    if (!Array.isArray(v.required_caller_scopes) || v.required_caller_scopes.length > 64) invalid()
    return { name: name(v.tool_name), version: text(v.version, 128), description: text(v.description, 16384, true),
      inputSchemaId: text(v.input_schema_id, 256), outputSchemaId: text(v.output_schema_id, 256), requiredFeature: text(v.required_feature, 256, true),
      requiredScopes: v.required_caller_scopes.map(scope => text(scope, 128)), sideEffect: text(v.side_effect_class, 64), approvalPolicy: text(v.approval_policy, 128), inputSchema: object(v.input_json_schema) }
  })
  const nextCursor = row.next_cursor === null ? null : name(row.next_cursor)
  if (row.truncated !== (nextCursor !== null) || (row.truncated && (!tools.length || nextCursor !== tools.at(-1)!.name))) invalid()
  return { tools, truncated: row.truncated, nextCursor }
}

export function parseHistory(value: unknown): AgentChatHistory {
  const row = fields(value, ['scope_id', 'messages', 'has_more', 'next_cursor'])
  if (!Array.isArray(row.messages) || row.messages.length > 100 || typeof row.has_more !== 'boolean') invalid()
  const messages = row.messages.map(item => {
    const v = fields(item, ['id', 'role', 'content', 'created_at_unix_ms'], ['run_id', 'outcome', 'error_code', 'resumed_from_run_id'])
    if (typeof v.role !== 'string' || !['system', 'user', 'assistant', 'tool'].includes(v.role)) invalid()
    if (v.outcome !== undefined && v.outcome !== 'canceled' && v.outcome !== 'failed') invalid()
    return {
      id: uuid(v.id), role: String(v.role), content: text(v.content, 1024 * 1024, true), createdAt: decimal(v.created_at_unix_ms),
      ...(v.run_id !== undefined ? { runId: uuid(v.run_id) } : {}),
      ...(v.resumed_from_run_id !== undefined ? { resumedFromRunId: uuid(v.resumed_from_run_id) } : {}),
      ...(v.outcome !== undefined ? { outcome: v.outcome as 'canceled' | 'failed' } : {}),
      ...(v.error_code !== undefined ? { errorCode: text(v.error_code, 128) } : {}),
    }
  })
  const nextCursor = row.next_cursor === null ? null : uuid(row.next_cursor)
  if (row.has_more !== (nextCursor !== null) || (row.has_more && messages[0]?.id !== nextCursor)) invalid()
  return { scopeId: row.scope_id === null ? null : text(row.scope_id, 128), messages, hasMore: row.has_more, nextCursor }
}

const APPROVAL_FIELDS = ['approval_id', 'run_id', 'turn_id', 'tool_call_id', 'tool_name', 'descriptor_sha256', 'arguments_sha256', 'state', 'revision', 'decision_id', 'decision_approved', 'created_at_unix_ms', 'updated_at_unix_ms', 'expires_at_unix_ms']
export function parseApproval(value: unknown, detailed = false): { record: AgentToolApproval; arguments?: Record<string, unknown> } {
  const row = fields(value, detailed ? [...APPROVAL_FIELDS, 'arguments'] : APPROVAL_FIELDS)
  if (typeof row.state !== 'string' || !['pending', 'approved', 'denied', 'dispatching', 'completed', 'failed', 'unknown', 'interrupted'].includes(row.state)
    || (row.decision_approved !== null && typeof row.decision_approved !== 'boolean')) invalid()
  const record: AgentToolApproval = { approvalId: uuid(row.approval_id), runId: uuid(row.run_id), turnId: text(row.turn_id, 256), toolCallId: text(row.tool_call_id, 256), toolName: name(row.tool_name),
    descriptorSha256: digest(row.descriptor_sha256), argumentsSha256: digest(row.arguments_sha256), state: String(row.state), revision: decimal(row.revision),
    decisionId: row.decision_id === null ? null : uuid(row.decision_id), decisionApproved: row.decision_approved,
    createdAt: decimal(row.created_at_unix_ms), updatedAt: decimal(row.updated_at_unix_ms), expiresAt: decimal(row.expires_at_unix_ms) }
  return { record, ...(detailed ? { arguments: object(row.arguments) } : {}) }
}

function tokenCount(value: unknown): number { return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : 0 }
const MAX_TOOL_ARGUMENT_CHARS = 600
// A bounded display history, not a 32-call truncation of ordinary task statistics.
const MAX_TALLY_TOOLS = 4096
interface RunFrame { sequence: bigint; type: unknown; payload: Record<string, unknown>; at: number }
/** The SSE frames of `/runs/{id}/events` after `after`, in order; `at` is when the Engine recorded each (NaN if unreadable). */
function* runFrames(stream: string, after: bigint): Generator<RunFrame> {
  let cursor = after
  for (const frame of stream.split('\n\n')) {
    const data = frame.split('\n').filter(line => line.startsWith('data:')).map(line => line.slice(5).replace(/^ /, '')).join('\n')
    if (!data) continue
    let row: Record<string, unknown>
    try { row = object(JSON.parse(data)) } catch { invalid() }
    if (typeof row.event_seq !== 'number' || !Number.isSafeInteger(row.event_seq) || row.event_seq < 0) continue
    const sequence = BigInt(row.event_seq)
    if (sequence <= cursor) continue
    cursor = sequence
    const payload=row.payload && typeof row.payload==='object'&&!Array.isArray(row.payload)?row.payload as Record<string,unknown>:{}
    const at=typeof row.created_at==='string'?Date.parse(row.created_at):NaN
    if(row.event_type==='agent.provider.local_tool_started'){
      yield {sequence,type:'agent.provider.tool_call',at,payload}
    }else if(row.event_type==='agent.provider.local_tool'){
      yield {sequence,type:'agent.provider.tool_call',at,payload}
      yield {sequence,type:'agent.tool.completed',at,payload}
    }else yield {sequence,type:row.event_type,at,payload}
  }
}
function toolIdentity(payload: Record<string, unknown>): { toolCallId: string; toolName: string } {
  return { toolCallId: typeof payload.tool_call_id === 'string' ? payload.tool_call_id.slice(0, 256) : '',
    toolName: typeof payload.tool_name === 'string' && /^[A-Za-z][A-Za-z0-9_.-]{0,127}$/.test(payload.tool_name) ? payload.tool_name : '' }
}

/** Live observation flushes lifecycle changes rather than waiting for the text batching window. */
export function hasToolLifecycleFrame(stream: string): boolean {
  for (const frame of runFrames(stream, -1n)) if (['agent.provider.tool_call', 'agent.tool.completed', 'agent.tool.task'].includes(String(frame.type))) return true
  return false
}

/** A tool's output arrives in its schema envelope (`{ schema_id, value }`); the value is the output itself. */
function toolOutput(result: unknown): unknown {
  const envelope = result && typeof result === 'object' && !Array.isArray(result) ? result as Record<string, unknown> : null
  return envelope && 'value' in envelope ? envelope.value : result
}

/** Reconstructs the Worker's run-local ref:mN namespace from retained receipts.
 * IDs follow call order (not parallel completion order). No source query or
 * model inference participates; a resolved pointer still goes through source().
 * Keep the route key/cap compatible with Worker MessageReferences.compact. */
export class SourceMessageReferenceReplay {
  private readonly routes=new Set<string>()
  private readonly pending=new Map<string,{tool:string;runId:string;sequence?:string;output?:unknown;done:boolean}>()
  private readonly cursors=new Map<string,bigint>()
  private found?:import('../shared/agent-source.ts').AgentSourceRef
  private terminal=false
  private lateSource=false
  private readonly target:number
  constructor(reference:string){
    this.target=/^ref:m[1-9][0-9]{0,4}$/.test(reference)?Number(reference.slice(5)):0
  }
  get result(){return this.found}
  accept(stream:string,runId:string){
    if(!this.target||this.target>50000||this.found)return
    const after=this.cursors.get(runId)??0n
    for(const frame of runFrames(stream,after)){
      this.cursors.set(runId,frame.sequence)
      const {type,payload}=frame
      const {toolName,toolCallId}=toolIdentity(payload)
      const relevant=['alpha.messages.search_page','wechat.chat.get_messages','wechat.biz.get_messages','wechat.chat.get_message_around','alpha.media.transcribe_voice','alpha.messages.resolve_search_hit'].includes(toolName)
      const key=`${runId}:${toolCallId}`
      if(type==='agent.provider.tool_call'&&relevant){
        if(!this.pending.has(key))this.pending.set(key,{tool:toolName,runId,done:false})
      }else if(type==='agent.tool.completed'&&relevant){
        if(this.terminal)this.lateSource=true
        const call=this.pending.get(key)
        if(call){call.done=true;call.sequence=frame.sequence.toString();call.output=payload.error?undefined:toolOutput(payload.result)}
      }else if(['agent.provider.usage','agent.provider.text_delta','agent.provider.reasoning_delta','agent.provider.compaction'].includes(String(type))){
        if([...this.pending.values()].every(call=>call.done))this.flush()
      }else if(type==='run.state_changed'&&['completed','failed','canceled','completed_with_errors'].includes(String(payload.state??payload.to))){this.terminal=true}
      if(this.found)return
    }
  }
  /** Recovery inserts interrupted-result placeholders. Late receipts cannot be
   * assumed to belong to that earlier immutable recovery snapshot. Fail closed. */
  nextRun():boolean{
    if(this.lateSource)return false
    this.flush();this.terminal=false;return true
  }
  private flush(){
    for(const call of this.pending.values()){
      if(!call.done||!call.sequence||!call.output||typeof call.output!=='object'||Array.isArray(call.output))continue
      const root=call.output as Record<string,any>
      if(!Array.isArray(root.items))continue
      const account=root.context_scope?.account??root.account_id??root.items[0]?.context_anchor?.account
      for(const item of root.items){
        if(!item||typeof item!=='object'||typeof item.id!=='string')continue
        const anchor=item.context_anchor
        const key=JSON.stringify([anchor?.account??account,anchor?.username??root.context_scope?.username??root.conversation_id??item.conversation_id,item.id])
        if(this.routes.has(key)||this.routes.size>=50000)continue
        this.routes.add(key)
        if(this.routes.size===this.target){this.found={runId:call.runId,eventSequence:call.sequence,messageId:item.id};return}
      }
    }
    this.pending.clear()
  }
}

/**
 * Projects SSE frames from `/runs/{id}/events` into display events, each with the Engine's time when readable.
 * Tool results are reduced to bounded display facts; a selected anchor or first message may keep
 * a short plain preview, while message lists and media payloads stay in Main.
 */
export function parseRunEvents(stream: string, after: string, ended: boolean, runId?: string): AgentRunEvents {
  let cursor = BigInt(after)
  const events: AgentRunEvent[] = []
  for (const { sequence, type, payload, at } of runFrames(stream, cursor)) {
    cursor = sequence
    const delta = typeof payload.delta === 'string' ? payload.delta : ''
    const identity = toolIdentity(payload), toolName = identity.toolName
    // A resumed provider can reuse a call id. Keep predecessor display steps separate.
    const toolCallId = identity.toolCallId && runId ? `${runId}:${identity.toolCallId}` : identity.toolCallId
    const time = Number.isFinite(at) ? { at } : {}
    switch (type) {
      case 'agent.provider.text_delta':
        if (delta) events.push({ kind: 'text', delta, ...(payload.output_phase === 'commentary' || payload.output_phase === 'final_answer' ? { phase: payload.output_phase } : {}), ...time })
        break
      case 'agent.provider.reasoning_delta': if (delta) events.push({ kind: 'reasoning', delta, ...time }); break
      case 'agent.provider.context_usage':
        if(tokenCount(payload.context_window)>0)events.push({kind:'context',inputTokens:tokenCount(payload.input_tokens),contextWindow:tokenCount(payload.context_window),estimated:payload.estimated===true,model:typeof payload.model_id==='string'?payload.model_id.slice(0,256):'',...time})
        break
      case 'agent.provider.usage':
        if(!['compaction','verification','understanding'].includes(String(payload.purpose))&&tokenCount(payload.input_tokens)>0)events.push({kind:'context',inputTokens:tokenCount(payload.input_tokens),contextWindow:0,estimated:false,model:'',...time})
        break
      case 'agent.provider.tool_call': {
        if (!toolCallId || !toolName) break
        const wrapped = payload.arguments && typeof payload.arguments === 'object' ? (payload.arguments as Record<string, unknown>).value : undefined
        let display=wrapped
        if (toolName.startsWith('alpha.workspace.') || toolName === 'alpha.messages.send_text') {
          const value = wrapped && typeof wrapped === 'object' && !Array.isArray(wrapped) ? wrapped as Record<string, unknown> : {}
          display = Object.fromEntries(Object.entries(value).filter(([key]) => ['path', 'destination', 'offset', 'limit', 'max_bytes', 'conversation_id'].includes(key)))
          for (const key of ['text', 'old_text', 'new_text']) if (typeof value[key] === 'string') (display as Record<string, unknown>)[`${key}_chars`] = Array.from(value[key] as string).length
        }
        if(toolName==='alpha.agent.save_working_state'){
          let notes=wrapped
          if(typeof notes==='string'){try{notes=JSON.parse(notes)}catch{notes=undefined}}
          const value=notes && typeof notes==='object' && !Array.isArray(notes) ? notes as Record<string,unknown> : {}
          display={memo_chars:typeof value.memo==='string'?Array.from(value.memo).length:0,source_count:Array.isArray(value.source_result_ids)?value.source_result_ids.length:0,...(Array.isArray(value.released_result_ids)&&value.released_result_ids.length?{released_count:value.released_result_ids.length}:{})}
          const state=value.investigation&&typeof value.investigation==='object'?value.investigation as Record<string,unknown>:undefined
          if(Array.isArray(state?.checks))display={...(display as Record<string, unknown>),check_count:state.checks.length}
        }
        if(['alpha.workspace.create_document','alpha.workspace.edit_document'].includes(toolName)) {
          const value=wrapped&&typeof wrapped==='object'&&!Array.isArray(wrapped)?wrapped as Record<string,unknown>:{}
          display={lease_id:value.lease_id,path:value.path,destination:value.destination,format:value.format,...(Array.isArray(value.commands)?{command_count:value.commands.length}:{})}
        }
        if(['alpha.agent.list_notes','alpha.agent.read_note','alpha.agent.update_notes','alpha.agent.set_work_context'].includes(toolName)){
          const value=wrapped&&typeof wrapped==='object'&&!Array.isArray(wrapped)?wrapped as Record<string,unknown>:{}
          const changes=Array.isArray(value.changes)?value.changes as Array<Record<string,unknown>>:[]
          display={note_count:changes.length,body_chars:changes.reduce((sum,note)=>sum+(typeof note.body==='string'?Array.from(note.body).length:0),0)}
        }
        if (runId && (WORK_NOTE_TOOLS as readonly string[]).includes(toolName)) display = { ...(display as Record<string, unknown>), details_ref: { runId, eventSequence: sequence.toString() } }
        const json = display === undefined || display === null ? '' : JSON.stringify(display)
        events.push({ kind: 'tool', toolCallId, toolName, phase: 'called', ...(json ? { arguments: json.length > MAX_TOOL_ARGUMENT_CHARS ? `${json.slice(0, MAX_TOOL_ARGUMENT_CHARS)}…` : json } : {}), ...time })
        break
      }
      case 'agent.tool.task':
        if (toolCallId && toolName && typeof payload.task_id === 'string' && typeof payload.state === 'string') {
          events.push({ kind: 'tool', toolCallId, toolName, phase: 'called', taskId: payload.task_id, taskState: payload.state, ...time })
        }
        break
      case 'agent.tool.completed': {
        if (toolCallId && toolName) {
          const digest=agentToolResultDigest(toolOutput(payload.result),payload.error,toolName)
          const messageId = digest.facts?.message?.id
          if (runId && !digest.failed && agentSourceView(toolName, toolOutput(payload.result), messageId)) digest.source = { runId, eventSequence: sequence.toString(), ...(messageId ? { messageId } : {}) }
          const envelope=payload.result&&typeof payload.result==='object'?payload.result as Record<string,unknown>:undefined
          if(toolName==='alpha.agent.save_working_state'&&envelope?.schema_id==='alpha.agent.working_state.validation.v1'&&digest.failed)digest.error='工作笔记未保存，需要修正引用。'
          events.push({kind:'tool',toolCallId,toolName,phase:digest.failed?'failed':'completed',result:digest,...time})
        }
        break
      }
      case 'agent.provider.retry': {
        const reason = typeof payload.reason === 'string' && /^[a-z_]{1,32}$/.test(payload.reason) ? payload.reason : 'server'
        events.push({ kind: 'retry', reason, attempt: tokenCount(payload.attempt), maxAttempts: tokenCount(payload.max_attempts), delayMs: tokenCount(payload.delay_ms),
          continuesText: payload.continues_text === true, ...time })
        break
      }
      case 'agent.provider.compaction':
        events.push({ kind: 'compaction', trigger: ['overflow', 'proactive', 'search-navigation'].includes(String(payload.trigger)) ? String(payload.trigger) : 'proactive', clearedResults: tokenCount(payload.cleared_results),
          summarizedMessages: tokenCount(payload.summarized_messages),
          ...(payload.tokens_before !== undefined ? { tokensBefore: tokenCount(payload.tokens_before) } : {}),
          ...(payload.tokens_after !== undefined ? { tokensAfter: tokenCount(payload.tokens_after) } : {}), ...time })
        break
      case 'agent.configuration.required':
      case 'agent.configuration.ready':
        if (['send-text', 'official-export', 'cdn', 'workspace-read', 'workspace-write', 'voice-transcription'].includes(String(payload.capability))) events.push({ kind: 'configuration', capability: payload.capability as import('../shared/agent-chat').AgentConfigurationCapability, required: type === 'agent.configuration.required',
          ...(typeof payload.tool_call_id === 'string' ? { toolCallId: payload.tool_call_id } : {}),
          ...(typeof payload.reason === 'string' ? { reason: payload.reason.slice(0, 600) } : {}),
          ...(typeof payload.account_id === 'string' && payload.account_id.length <= 256 ? { accountId: payload.account_id } : {}), ...time })
        break
    }
  }
  return { cursor: cursor.toString(), events, ended }
}

/** Re-open one exact durable receipt. All other tool payloads remain in Main. */
export function sourceFromRunEvents(stream: string, eventSequence: string, messageId?: string) {
  const sequence = BigInt(eventSequence)
  for (const frame of runFrames(stream, sequence - 1n)) {
    if (frame.sequence !== sequence) break
    if (frame.type !== 'agent.tool.completed' || frame.payload.error) continue
    return agentSourceView(toolIdentity(frame.payload).toolName, toolOutput(frame.payload.result), messageId)
  }
  return undefined
}

/** Seek from the precise call event; retain only this call until its matching receipt arrives. */
export class WorkNotesReplay {
  cursor: string
  private readonly sequence: string
  private call?: { id: string; name: string; input: unknown }
  private readonly committedBody?: import('./agent-work-notes.ts').CommittedNoteBody
  result?: ReturnType<typeof retainedWorkNotes>
  constructor(sequence: string, committedBody?: import('./agent-work-notes.ts').CommittedNoteBody) { this.sequence = sequence; this.cursor = (BigInt(sequence) - 1n).toString(); this.committedBody = committedBody }
  accept(stream: string) {
    for (const frame of runFrames(stream, BigInt(this.cursor))) {
      this.cursor = frame.sequence.toString()
      const identity = toolIdentity(frame.payload)
      if (!this.call) {
        if (frame.sequence !== BigInt(this.sequence) || frame.type !== 'agent.provider.tool_call' || !identity.toolCallId || !(WORK_NOTE_TOOLS as readonly string[]).includes(identity.toolName)) throw new AgentChatError('AGENT_CHAT_WORK_NOTES_UNAVAILABLE')
        this.call = { id: identity.toolCallId, name: identity.toolName, input: toolOutput(frame.payload.arguments) }
      }
      if (identity.toolCallId !== this.call.id) continue
      if (identity.toolName !== this.call.name) throw new AgentChatError('AGENT_CHAT_WORK_NOTES_UNAVAILABLE')
      if (frame.type === 'agent.tool.completed') {
        if (frame.payload.error) throw new AgentChatError('AGENT_CHAT_WORK_NOTES_UNAVAILABLE')
        this.result = retainedWorkNotes(this.call.name, this.call.input, toolOutput(frame.payload.result), this.committedBody)
        return
      }
    }
  }
}

export function sourceRefsFromRunEvents(stream: string, runId: string): (import('../shared/agent-source.ts').AgentSourceRef & { contextRank: number })[] {
  const refs: (import('../shared/agent-source.ts').AgentSourceRef & { contextRank: number })[] = []
  for (const frame of runFrames(stream, 0n)) {
    if (frame.type !== 'agent.tool.completed' || frame.payload.error) continue
    const tool = toolIdentity(frame.payload).toolName, output = toolOutput(frame.payload.result)
    for (const messageId of sourceMessageIds(tool, output)) {
      refs.push({ runId, eventSequence: frame.sequence.toString(), messageId, contextRank: sourceContextRank(tool, output) })
    }
  }
  return refs
}

/** Only bounded, body-free provenance of successful provider requests. */
export function sourceReadRangesFromRunEvents(stream: string): { recorded: boolean; ranges: (import('../shared/agent-source.ts').AgentSourceTextRange & { conversationId: string })[] } {
  const ranges: (import('../shared/agent-source.ts').AgentSourceTextRange & { conversationId: string })[] = []
  let recorded = false
  for (const frame of runFrames(stream, 0n)) {
    if (frame.type !== 'agent.provider.usage') continue
    const coverage = frame.payload.read_coverage
    if (!coverage || typeof coverage !== 'object' || !Array.isArray((coverage as any).messages) || (coverage as any).messages.length > 4096) continue
    recorded = true
    for (const row of (coverage as any).messages) {
      if (!row || typeof row.message_id !== 'string' || row.message_id.length > 512 || typeof row.conversation_id !== 'string' || row.conversation_id.length > 512
        || !Number.isSafeInteger(row.start_utf16) || !Number.isSafeInteger(row.end_utf16) || row.start_utf16 < 0 || row.end_utf16 <= row.start_utf16
        || row.end_utf16 > 100_000_000 || !/^[a-f0-9]{64}$/.test(row.text_sha256)) continue
      ranges.push({ messageId: row.message_id, conversationId: row.conversation_id, startUtf16: row.start_utf16, endUtf16: row.end_utf16, textSha256: row.text_sha256 })
    }
  }
  return { recorded, ranges }
}

/** input, output, cache read, cache write, reasoning — input counts every prompt token, output every generated one. */
type TokenUse = [input: number, output: number, cacheRead: number, cacheWrite: number, reasoning: number]
type Purpose = 'answer' | 'compaction' | 'verification'
/** What one run's events add up to so far; `cursor` is the last event counted. */
export interface RunTally {
  cursor: bigint
  model?: string
  firstOutputAt?: number
  thinkingSince?: number
  lastThinkingAt?: number
  thinkingMs: number
  /** One entry per model request, found by the provider's request id; a request reported twice keeps the larger figures. */
  requests: Map<string, { purpose: Purpose; use: TokenUse; estimate?: TokenUse }>
  pendingEstimate?: { input: number; text: TokenEstimateCounter; reasoning: TokenEstimateCounter }
  /** Prompt size of the newest answer request. */
  lastPrompt?: number
  lastContext?: { input: number; window: number; estimated: boolean }
  reported: boolean
  retries: number
  compactions: { count: number; clearedResults: number; summarizedMessages: number }
  tools: Array<{ id: string; name: string; calledAt: number; ms?: number; failed?: boolean }>
}
const MAX_TALLY_REQUESTS = 1024
export function emptyRunTally(): RunTally {
  return { cursor: 0n, thinkingMs: 0, requests: new Map(), reported: false, retries: 0, compactions: { count: 0, clearedResults: 0, summarizedMessages: 0 }, tools: [] }
}
function endThinking(tally: RunTally, at: number): void {
  if (tally.thinkingSince !== undefined && Number.isFinite(at)) tally.thinkingMs += Math.max(0, at - tally.thinkingSince)
  tally.thinkingSince = undefined
}
/** Counts the frames after the tally's cursor. Frames already counted are skipped, so chunks may overlap. */
export function tallyRunEvents(tally: RunTally, stream: string): void {
  for (const { sequence, type, payload, at } of runFrames(stream, tally.cursor)) {
    tally.cursor = sequence
    const { toolCallId, toolName } = toolIdentity(payload)
    const output = type === 'agent.provider.text_delta' || type === 'agent.provider.reasoning_delta' || type === 'agent.provider.tool_call'
    if (output && tally.firstOutputAt === undefined && Number.isFinite(at)) tally.firstOutputAt = at
    switch (type) {
      case 'agent.host_started':
        if(typeof payload.model_id==='string'&&payload.model_id.length>0&&payload.model_id.length<=256)tally.model=payload.model_id
        break
      case 'agent.provider.reasoning_delta':
        if (tally.pendingEstimate && typeof payload.delta === 'string') addEstimatedText(tally.pendingEstimate.reasoning, payload.delta)
        if (Number.isFinite(at)) { tally.thinkingSince ??= at; tally.lastThinkingAt = at }
        break
      case 'agent.provider.text_delta':
        if (tally.pendingEstimate && typeof payload.delta === 'string') addEstimatedText(tally.pendingEstimate.text, payload.delta)
        endThinking(tally, at); break
      case 'agent.provider.tool_call':
        if (tally.pendingEstimate) addEstimatedText(tally.pendingEstimate.text, JSON.stringify({name:toolName,arguments:payload.arguments}))
        endThinking(tally, at)
        if (toolCallId && toolName && tally.tools.length < MAX_TALLY_TOOLS && !tally.tools.some(tool => tool.id === toolCallId)) tally.tools.push({ id: toolCallId, name: toolName, calledAt: at })
        break
      case 'agent.provider.usage': {
        const purpose: Purpose = payload.purpose === 'compaction' ? 'compaction' : (['verification','understanding'] as readonly unknown[]).includes(payload.purpose) ? 'verification' : 'answer'
        const reported: TokenUse = [tokenCount(payload.input_tokens), tokenCount(payload.output_tokens), tokenCount(payload.cache_read_tokens), tokenCount(payload.cache_write_tokens), tokenCount(payload.reasoning_tokens)]
        // The worker reports each request once; an id seen again (a provider repeating its figures) keeps the larger numbers.
        const id = `${purpose}:${typeof payload.provider_request_id === 'string' && payload.provider_request_id ? payload.provider_request_id : `seq-${sequence}`}`
        const known = tally.requests.get(id)
        if (known) known.use = known.use.map((value, index) => Math.max(value, reported[index]!)) as TokenUse
        else if (tally.requests.size < MAX_TALLY_REQUESTS) tally.requests.set(id, { purpose, use: reported })
        const row = tally.requests.get(id)
        if (row && (row.use[0] > 0 || row.use[1] > 0)) delete row.estimate
        else if (row && !known && purpose === 'answer' && tally.pendingEstimate) {
          const pending = tally.pendingEstimate, reasoning = estimatedTextTokens(pending.reasoning)
          row.estimate = [pending.input, estimatedTextTokens(pending.text) + reasoning, 0, 0, reasoning]
        }
        if (purpose === 'answer' && !known) tally.pendingEstimate = undefined
        if (reported[0] > 0 || reported[1] > 0) tally.reported = true
        if (purpose === 'answer' && reported[0] > 0) { tally.lastPrompt = reported[0]; tally.lastContext = {input:reported[0],window:tally.lastContext?.window??0,estimated:false} }
        break
      }
      case 'agent.provider.context_usage':
        tally.lastContext = {input:tokenCount(payload.input_tokens),window:tokenCount(payload.context_window),estimated:payload.estimated===true}
        tally.pendingEstimate = payload.estimated === true ? {input:tally.lastContext.input,text:{ascii:0,other:0},reasoning:{ascii:0,other:0}} : undefined
        break
      case 'agent.provider.retry': tally.retries++; break
      case 'agent.provider.compaction':
        tally.compactions.count++
        tally.compactions.clearedResults += tokenCount(payload.cleared_results)
        tally.compactions.summarizedMessages += tokenCount(payload.summarized_messages)
        break
      case 'agent.tool.completed': {
        const tool = tally.tools.find(item => item.id === toolCallId)
        if (tool && tool.ms === undefined) {
          if (Number.isFinite(at) && Number.isFinite(tool.calledAt)) tool.ms = Math.max(0, at - tool.calledAt)
          if (payload.error) tool.failed = true
        }
        break
      }
    }
  }
}
function bucket(tally: RunTally, purpose: Purpose, model: string | undefined): AgentUsageBucket | undefined {
  const rows = [...tally.requests.values()].filter(row => row.purpose === purpose)
  if (rows.length === 0) return undefined
  const sum = rows.reduce<TokenUse>((total, row) => total.map((value, index) => value + row.use[index]!) as TokenUse, [0, 0, 0, 0, 0])
  const costUsd = estimateCostUsd(model, { inputTokens: sum[0], outputTokens: sum[1], cacheReadTokens: sum[2], cacheWriteTokens: sum[3] })
  return { requests: rows.length, inputTokens: sum[0], outputTokens: sum[1], ...(sum[2] ? { cacheReadTokens: sum[2] } : {}), ...(sum[3] ? { cacheWriteTokens: sum[3] } : {}),
    ...(sum[4] ? { reasoningTokens: sum[4] } : {}), ...(costUsd !== undefined ? { costUsd } : {}) }
}
/** The finished reply's figures. Times are measured from the run's creation, as the user waited for them. */
export function replyStats(tally: RunTally, run: AgentChatRun, model?: string, contextWindow?: number): AgentReplyStats {
  if(tally.model&&tally.model!==model){model=tally.model;contextWindow=undefined}
  const started = Date.parse(run.createdAt)
  const finished = run.finishedAt ? Date.parse(run.finishedAt) : NaN
  const span = (end: number | undefined) => end !== undefined && Number.isFinite(end) && Number.isFinite(started) ? Math.max(0, end - started) : undefined
  const thinkingMs = tally.thinkingMs + (tally.thinkingSince !== undefined && tally.lastThinkingAt !== undefined ? Math.max(0, tally.lastThinkingAt - tally.thinkingSince) : 0)
  const answer = bucket(tally, 'answer', model); const compaction = bucket(tally, 'compaction', model)
  const verification = bucket(tally, 'verification', model)
  const parts = [answer, compaction, verification].filter((part): part is AgentUsageBucket => part !== undefined)
  const total = (key: 'inputTokens' | 'outputTokens' | 'cacheReadTokens' | 'cacheWriteTokens' | 'reasoningTokens') => parts.reduce((sum, part) => sum + (part[key] ?? 0), 0)
  const costs = parts.map(part => part.costUsd)
  const costUsd = parts.length > 0 && costs.every(cost => cost !== undefined) ? costs.reduce<number>((sum, cost) => sum + cost!, 0) : undefined
  const totalMs = span(finished); const firstOutputMs = span(tally.firstOutputAt)
  const estimatedRows = [...tally.requests.values()].filter(row => row.estimate)
  const coveredRows = [...tally.requests.values()].filter(row => row.estimate || row.use[0] > 0 || row.use[1] > 0)
  const estimatedTotal = (index: number) => coveredRows.reduce((sum, row) => sum + (row.estimate ?? row.use)[index]!, 0)
  return { ...(model ? { model } : {}), ...(totalMs !== undefined ? { totalMs } : {}), ...(firstOutputMs !== undefined ? { firstOutputMs } : {}),
    ...(thinkingMs > 0 ? { thinkingMs } : {}), requests: tally.requests.size,
    ...(tally.reported ? { inputTokens: total('inputTokens'), outputTokens: total('outputTokens'), ...(total('cacheReadTokens') ? { cacheReadTokens: total('cacheReadTokens') } : {}),
      ...(total('cacheWriteTokens') ? { cacheWriteTokens: total('cacheWriteTokens') } : {}), ...(total('reasoningTokens') ? { reasoningTokens: total('reasoningTokens') } : {}) } : {}),
    ...(tally.reported && !estimatedRows.length && coveredRows.length === tally.requests.size && costUsd !== undefined ? { costUsd } : {}),
    ...(estimatedRows.length ? {usageEstimate:{inputTokens:estimatedTotal(0),outputTokens:estimatedTotal(1),reasoningTokens:estimatedTotal(4),
      requests:coveredRows.length,estimatedRequests:estimatedRows.length,complete:coveredRows.length === tally.requests.size}} : {}),
    ...((compaction || verification) && answer ? { answer } : {}), ...(compaction ? { compaction } : {}), ...(verification ? { verification } : {}),
    ...(tally.lastContext || tally.lastPrompt ? { contextTokens: tally.lastContext?.input ?? tally.lastPrompt,
      ...((tally.lastContext?.window || contextWindow) ? {contextWindow:tally.lastContext?.window || contextWindow} : {}),
      ...(tally.lastContext?.estimated ? {contextEstimated:true} : {}) } : {}),
    ...(tally.retries > 0 ? { retries: tally.retries } : {}), ...(tally.compactions.count > 0 ? { compactions: { ...tally.compactions } } : {}),
    tools: tally.tools.map(tool => ({ name: tool.name, ...(tool.ms !== undefined ? { ms: tool.ms } : {}), ...(tool.failed ? { failed: true } : {}) })) }
}
/** Stored figures read back from private state; anything out of shape is dropped. */
export function validReplyStats(value: unknown): value is AgentReplyStats {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const stats = value as Record<string, unknown>
  const count = (item: unknown) => item === undefined || (typeof item === 'number' && Number.isSafeInteger(item) && item >= 0)
  const money = (item: unknown) => item === undefined || (typeof item === 'number' && Number.isFinite(item) && item >= 0)
  const validBucket = (item: unknown): boolean => item === undefined || (!!item && typeof item === 'object' && !Array.isArray(item)
    && ['requests', 'inputTokens', 'outputTokens', 'cacheReadTokens', 'cacheWriteTokens', 'reasoningTokens'].every(key => count((item as Record<string, unknown>)[key]))
    && money((item as Record<string, unknown>).costUsd))
  const compactions = stats.compactions
  const estimate = stats.usageEstimate as AgentReplyStats['usageEstimate']
  const validEstimate = estimate === undefined || Boolean(estimate && typeof estimate === 'object' && !Array.isArray(estimate)
    && ['inputTokens','outputTokens','reasoningTokens','requests','estimatedRequests'].every(key => typeof (estimate as any)[key] === 'number' && count((estimate as any)[key]))
    && estimate.requests <= Number(stats.requests) && estimate.estimatedRequests > 0 && estimate.estimatedRequests <= estimate.requests
    && typeof estimate.complete === 'boolean' && (!estimate.complete || estimate.requests === stats.requests))
  const scope=stats.taskScope as AgentReplyStats['taskScope']
  const validScope=scope===undefined||Boolean(scope&&typeof scope==='object'&&!Array.isArray(scope)
    &&Number.isSafeInteger(scope.segments)&&scope.segments>=1&&scope.segments<=65&&Number.isSafeInteger(scope.knownSegments)&&scope.knownSegments>=1&&scope.knownSegments<=scope.segments
    &&typeof scope.complete==='boolean'&&(!scope.complete||scope.knownSegments===scope.segments)
    &&(scope.usageComplete===undefined||typeof scope.usageComplete==='boolean')
    &&(scope.reportedUsageSegments===undefined||Number.isSafeInteger(scope.reportedUsageSegments)&&scope.reportedUsageSegments>=0&&scope.reportedUsageSegments<=scope.knownSegments)
    &&(!scope.usageComplete||scope.complete&&scope.reportedUsageSegments===scope.segments)
    &&Array.isArray(scope.models)&&scope.models.length<=65&&scope.models.every(model=>typeof model==='string'&&model.length>0&&model.length<=256)
    &&scope.current&&typeof scope.current==='object'&&typeof scope.current.requests==='number'&&count(scope.current.requests)&&['inputTokens','outputTokens','totalMs'].every(key=>count((scope.current as Record<string,unknown>)[key])))
  return (stats.model === undefined || (typeof stats.model === 'string' && stats.model.length <= 256))
    && ['totalMs', 'firstOutputMs', 'thinkingMs', 'inputTokens', 'outputTokens', 'cacheReadTokens', 'cacheWriteTokens', 'reasoningTokens', 'contextTokens', 'contextWindow', 'retries'].every(key => count(stats[key]))
    && (stats.contextEstimated === undefined || typeof stats.contextEstimated === 'boolean')
    && validEstimate && money(stats.costUsd) && validBucket(stats.answer) && validBucket(stats.compaction) && validBucket(stats.verification)
    && (compactions === undefined || (!!compactions && typeof compactions === 'object' && ['count', 'clearedResults', 'summarizedMessages'].every(key => count((compactions as Record<string, unknown>)[key]))))
    && validScope && typeof stats.requests === 'number' && count(stats.requests) && Array.isArray(stats.tools) && stats.tools.length <= MAX_TALLY_TOOLS*(scope?.segments??1)
    && stats.tools.every(tool => tool && typeof tool === 'object' && typeof (tool as { name?: unknown }).name === 'string' && count((tool as { ms?: unknown }).ms))
}
