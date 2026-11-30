import { agentHistoryRanges, agentHistoryScopes, ownsAgentHistoryRange } from './agent-history-scope.ts'
import { createHash, randomUUID } from 'node:crypto'
import { MEMORY_INITIALIZATION_PROMPT } from './agent-memory-initialization.ts'
import type { AgentApprovalDecision, AgentChatCatalog, AgentChatHistory, AgentChatRequest, AgentChatRun, AgentChatSession, AgentMemoryCategory, AgentMemorySnapshot, AgentReasoningEffort, AgentReplyStats, AgentRunEvents, AgentThread, AgentToolApproval, AgentToolApprovalView } from '../shared/agent-chat.ts'
import { AGENT_CHAT_MAX_PROMPT_BYTES, AGENT_LEGACY_THREAD, AGENT_MEMORY_CATEGORIES, AGENT_REASONING_EFFORTS, AGENT_ANSWER_DEPTHS, type AgentAnswerDepth } from '../shared/agent-chat.ts'
import type { AgentChatBinding } from './agent-settings.ts'
import type { PersonaGatewayConnection } from './persona-gateway.ts'
import { agentOfferedTools } from './agent-tool-catalog.ts'
import { hasToolLifecycleFrame, WorkNotesReplay } from './agent-chat-wire.ts'
import { pageWorkNotes } from './agent-work-notes.ts'
import { prepareAgentFiles } from './agent-files.ts'
import type { AgentAttachmentStore } from './agent-attachments.ts'
import { sniffViewerImage } from './image-viewer-actions.ts'
import { AgentChatError, decimal, digest, emptyRunTally, fields, invalid, parseAccepted, parseApproval, parseHistory, parseResult, parseRun, parseRunEvents, parseTools, replyStats, sourceFromRunEvents, type RunTally, tallyRunEvents, text, uuid } from './agent-chat-wire.ts'
import type { AgentHistoryCache } from './agent-history-cache.ts'
import { agentSystemMessages } from './agent-system-prompt.ts'
import { type AgentThreadStore, generatedThreadTitle, threadTitleOf, validThreadId } from './agent-threads.ts'
import type { AgentUserMemory } from './agent-user-memory.ts'
import type { AgentSourceRef } from '../shared/agent-source.ts'
import { sourceRefsFromRunEvents, sourceReadRangesFromRunEvents, SourceMessageReferenceReplay } from './agent-chat-wire.ts'
import { answerCorrectionContext, correctionSourceExcerpt, parseAnswerCorrection } from './agent-answer-correction.ts'
import { answerCorrectionMessage } from '../shared/agent-source.ts'
import {aggregateTaskStats,MAX_TASK_SEGMENTS,type TaskStatSegment} from './agent-task-stats.ts'
import {AgentDevelopmentReads} from './agent-development-reads.ts'
import type { AgentBranchStore } from './agent-chat-branches.ts'
import { applyRunEvents, settledParts, type AssistantDraft } from '../shared/agent-reply.ts'

interface RequestRecord { requestId: string; scopeKey: string; fingerprint: string; threadId?: string; run?: AgentChatRun; cancelId?: string; rejectedCode?: string; resumeFromRunId?: string }
interface DecisionRecord { approvalId: string; runId: string; scopeKey: string; decisionId: string; approve: boolean; argumentsSha256: string; revision: string; rejectedCode?: string }
interface Journal { version: 1; requests: RequestRecord[]; decisions: DecisionRecord[] }
export type AgentUserMemoryPort = Pick<AgentUserMemory, keyof AgentUserMemory>
interface Dependencies {
  branches?: AgentBranchStore
  readWorkNotes?(runId: string, eventSequence: string, cursor?: string): Promise<import('../shared/agent-work-notes.ts').AgentWorkNotesPage>
  readSource?(runs: string[], reference?: string, eventSequence?: string): Promise<import('../shared/agent-source.ts').AgentSourceView>
  historyGateway?: { getOrStart(): Promise<PersonaGatewayConnection>; currentConnection?(): PersonaGatewayConnection | null }
  /** Main may read archived data without reconciling an executor's live journal. */
  readOnlyHistory?: boolean
  /** Reads the original immutable execution owner's display events for archived runs. */
  historyTrace?(runId: string): Promise<import('../shared/agent-chat.ts').AgentRunEvent[]>
  archiveEvents?(runId: string, frontier: string): Promise<import('../shared/agent-chat.ts').AgentRunEvent[]>
  /** Older non-isolated conversations use the shared app run store for history only. */
  historyArchiveEvents?(runId: string, frontier: string): Promise<import('../shared/agent-chat.ts').AgentRunEvent[]>
  historyRun?(runId: string): Promise<AgentChatRun>
  attachments?: AgentAttachmentStore
  binding(): Promise<AgentChatBinding>
  /** Current scope/configuration only; always ready=false, never used for execution. */
  readBinding?(): Promise<AgentChatBinding>
  store: { load(): Promise<unknown | null>; save(value: unknown): Promise<void> }
  threads: AgentThreadStore
  memory?: AgentUserMemoryPort
  /** Controlled answer evaluation: keep the actual initial context and suspend post-reply upkeep. */
  freezeMemoryForEvaluation?: boolean
  /** Removes one thread's Engine transcript by the opaque scope id its history reported. */
  deleteTranscript?(scopeId: string, profileId: string): Promise<unknown>
  fetch(input: string, init: RequestInit): Promise<Response>
  randomId(): string
  now(): number
  /** Re-encodes one attached picture for a model's image input (Main's image codec). */
  prepareImage?(bytes: Uint8Array): Promise<{ mimeType: string; data: string }>
  /** Adds a tool to the ones the user always allows (approval card's 总是允许). */
  allowTool?(name: string): Promise<void>
  /** Names each new thread from its first message with a one-shot model run; tests that script the Engine turn it off. */
  nameThreads?: boolean | (() => Promise<boolean>)
  /** The first page of each conversation, kept for display so reopening paints before the Engine answers. */
  historyCache?: Pick<AgentHistoryCache, 'get' | 'put' | 'remove' | 'clear'>
}

/** Told to the model when the latest kept turn was cut short; the Gateway gives the same note to persistent memory. */
const INTERRUPTED_TURN_NOTE = '最近一轮对话没有完整结束：用户停止了生成，或回复因故中断。若用户接着要求继续（例如说“继续”），请接着上一条助手回复的末尾往下写，不要重复已经给出的内容；若用户改问别的问题，直接回答新问题。'
const THREAD_TITLE_SCHEMA_ID = 'alpha.agent.thread_title.v1'
const THREAD_TITLE_SYSTEM = '你负责给一段新对话起标题。只输出 JSON：{"title": "标题"}。标题使用 8 到 16 个汉字，概括用户问题的核心主题，不加引号、书名号或句号。'
const THREAD_TITLE_SCHEMA = { type: 'object', properties: { title: { type: 'string', minLength: 2, maxLength: 24 } }, required: ['title'], additionalProperties: false }
/** About a minute of polling; a title that is still not ready by then keeps the first message's words. */
const THREAD_TITLE_POLLS = 40
const THREAD_TITLE_POLL_MS = 1500
const THREAD_TITLE_FAILED_STATES = new Set(['failed', 'canceled', 'completed_with_errors'])
interface View { contextId: string; scopeKey: string; record: AgentToolApproval; expiresAt: number }
type ChatPart = { type: 'text'; text: string } | { type: 'data'; schema_id: string; data: { mime_type: string; data: string } | { name: string; text: string } | { answer_depth: AgentAnswerDepth } }
interface ChatMessage { role: 'system' | 'user' | 'assistant'; parts: ChatPart[] }

const RESPONSE_LIMIT = 2 * 1024 * 1024
const MAX_RECORDS = 4096
const USER_IMAGE_SCHEMA = 'alpha.agent.image.v1'
const MAX_IMAGES = 4
const MAX_IMAGE_SOURCE_BYTES = 20 * 1024 * 1024
/** Encoded pictures of one prompt; the Gateway accepts 2 MB bodies. */
const MAX_IMAGE_PAYLOAD_CHARS = 1_500_000
const TERMINAL = new Set(['canceled', 'completed', 'completed_with_errors', 'failed'])

// The journal holds only intent identifiers/bindings, never prompts, results,
// provider credentials, Gateway tokens or tool argument bodies.
export class AgentChatClient {
  private developmentReads?:AgentDevelopmentReads
  private readonly memoryInitializationJobs = new Map<string, Promise<void>>()
  private readonly gateway: { getOrStart(): Promise<PersonaGatewayConnection>; currentConnection?(): PersonaGatewayConnection | null }
  private readonly deps: Dependencies
  private journal: Journal = { version: 1, requests: [], decisions: [] }
  private loading: Promise<void> | null = null
  private readonly operations = new Map<string, Promise<unknown>>()
  private readonly views = new Map<string, View>()
  private contextId = ''
  private ephemeral = new Map<string, { messages: ChatMessage[]; interrupted: boolean }>()
  private catalogCache: { contextId: string; at: number; catalog: AgentChatCatalog } | null = null
  private evaluationMemory?: { contextId: string; scopeKey: string; text: string }
  private readonly pendingPrompts = new Map<string, { contextId: string; threadId: string; prompt: string; message: ChatMessage; partial?: string; skipMemoryReview?: boolean }>()
  private readonly sourceIndex = new Map<string, Map<string, AgentSourceRef & { contextRank: number }>>()
  private readonly shortSources = new Map<string, Map<string, AgentSourceRef>>()
  private readonly sourceReads = new Map<string, { recorded: boolean; ranges: Map<string, import('../shared/agent-source.ts').AgentSourceTextRange & { conversationId: string }> }>()
  private readonly completedPrompts = new Set<string>()
  /** Timing and usage counted from each watched run's events, and the figures of runs that just ended. */
  private readonly tallies = new Map<string, RunTally>()
  private readonly finishedStats = new Map<string, AgentReplyStats>()
  private readonly cachedFinished = new Set<string>()
  private readonly displayDrafts = new Map<string, { cursor: string; draft: AssistantDraft }>()
  private readonly taskFigures=new Map<string,{raw:AgentReplyStats;scopeKey:string;stats:AgentReplyStats}>()
  /** Memory ranges whose pre-thread transcript has been looked for, so the Engine is asked once per range. */
  private readonly legacyChecked = new Set<string>()
  private readonly legacyReads = new Map<string, Promise<void>>()
  private readonly pendingThreadNames = new Map<string, { binding: AgentChatBinding; threadId: string; prompt: string }>()

  constructor(gateway: { getOrStart(): Promise<PersonaGatewayConnection>; currentConnection?(): PersonaGatewayConnection | null }, dependencies: Pick<Dependencies, 'binding' | 'store' | 'threads'> & Partial<Dependencies>) {
    this.gateway = gateway
    this.deps = { fetch: (url, init) => fetch(url, init), randomId: randomUUID, now: Date.now, nameThreads: true, ...dependencies }
  }

  async session(metadataOnly = false, threadId?: string): Promise<AgentChatSession> {
    if (typeof metadataOnly !== 'boolean' || threadId !== undefined && !validThreadId(threadId)) throw new AgentChatError('AGENT_CHAT_REQUEST_INVALID')
    await this.load()
    const binding = await this.currentBinding(metadataOnly || threadId !== undefined && Boolean(this.deps.historyRun))
    const owned = this.journal.requests.filter(record => ownsAgentHistoryRange(binding, record.scopeKey) && (threadId === undefined || record.threadId === threadId))
    const recent = new Set(owned.slice(-50).map(record => record.requestId))
    const requests = owned.filter(record => recent.has(record.requestId) || (!record.rejectedCode && (!record.run || !TERMINAL.has(record.run.state)))).map(projectRequest)
    if (!metadataOnly && this.deps.historyRun) {
      let next = 0
      await Promise.all(Array.from({ length: Math.min(2, requests.length) }, async () => {
        for (;;) {
          const row = requests[next++]
          if (!row) return
          if (!row.run || TERMINAL.has(row.run.state)) continue
          const run = await this.deps.historyRun!(row.run.runId)
          if (run.runId !== row.run.runId) throw new AgentChatError('AGENT_CHAT_TRACE_INVALID')
          const { text: _text, ...safeRun } = run
          row.run = safeRun
        }
      }))
      await this.bound(binding.contextId, true)
    }
    return { model:binding.model, contextId: binding.contextId, scopeKey: binding.scopeKey, mode: binding.mode, scopeLabel: binding.scopeLabel, persistentMemory: binding.persistentMemory, ready: binding.ready,
      ...(metadataOnly && this.deps.readBinding ? { recoveryPending: true } : {}),
      ...(binding.persistentMemory && !this.deps.readOnlyHistory ? { threads: await this.deps.threads.list(binding.scopeKey) } : {}),
      requests }
  }

  async tools(contextId: string): Promise<AgentChatCatalog> {
    const binding = await this.bound(contextId)
    if (binding.mode !== 'agent') return { contextId, revision: hash([]), tools: [] }
    const tools: AgentChatCatalog['tools'] = []
    let cursor = ''
    let total = 0
    for (let page = 0; page < 16; page++) {
      const response = await this.request(`/api/v1/agent/tools?limit=128${cursor ? `&after=${encodeURIComponent(cursor)}` : ''}`)
      requireStatus(response.status, [200])
      const parsed = parseTools(response.value)
      for (const tool of parsed.tools) {
        if (tool.name <= cursor) invalid()
        cursor = tool.name
        total += Buffer.byteLength(JSON.stringify(tool))
        if (total > 8 * 1024 * 1024 || tools.length >= 2048) throw new AgentChatError('AGENT_CHAT_CATALOG_LIMIT')
        tools.push(tool)
      }
      if (!parsed.truncated) {
        await this.bound(contextId)
        return { contextId, revision: hash(tools), tools }
      }
      if (parsed.nextCursor !== cursor) invalid()
    }
    throw new AgentChatError('AGENT_CHAT_CATALOG_LIMIT')
  }

  /** Only the explicitly enabled development driver exposes this transport.
   * The normal Gateway owns read-only admission, durable identity and results. */
  async developmentReadQuery(input:unknown):Promise<unknown>{
    this.developmentReads??=new AgentDevelopmentReads({bound:id=>this.bound(id),catalog:id=>this.tools(id),request:(path,options)=>this.request(path,options)})
    return this.developmentReads.invoke(input)
  }

  /**
   * A conversation's history from the Engine. Its first page is also kept for display, so the next open can paint
   * at once; the Engine's page replaces that copy every time.
   */
  async history(contextId: string, threadId: string, before?: string): Promise<AgentChatHistory> {
    let page = await this.engineHistory(contextId, threadId, before)
    // Opening a conversation returns its entire transcript, not a body-only first page.
    const messages = new Map(page.messages.map(message => [message.id, message]))
    const cursors = new Set<string>()
    while (before === undefined && page.hasMore) {
      if (!page.nextCursor || cursors.has(page.nextCursor) || cursors.size >= 256) throw new AgentChatError('AGENT_CHAT_HISTORY_INCOMPLETE')
      cursors.add(page.nextCursor)
      page = await this.engineHistory(contextId, threadId, page.nextCursor)
      for (const message of page.messages) messages.set(message.id, message)
    }
    page = { ...page, messages: [...messages.values()].sort((a,b) => Number(a.createdAt)-Number(b.createdAt)) }
    if(this.deps.branches)page=await this.deps.branches.project(await this.bound(contextId,true),threadId,page)
    page = await this.attachmentHistory(contextId, threadId, page)
    const cached = await this.deps.historyCache?.get(contextId, threadId).catch(() => null)
    const previous = new Map(cached?.messages.filter(message => message.role === 'assistant' && message.runId && message.parts).map(message => [message.runId, message]))
    let next = 0
    const complete = [...page.messages]
    // Migration of old transcripts is bounded, but none of its partial results are published.
    await Promise.all(Array.from({ length: Math.min(4, complete.length) }, async () => {
      for (;;) {
        const index = next++, message = complete[index]
        if (!message) return
        if (message.role !== 'assistant' || !message.runId) continue
        const kept = previous.get(message.runId)
        const compactions = message.stats?.compactions?.count ?? kept?.stats?.compactions?.count ?? 0
        if (kept?.content === message.content && kept.outcome === message.outcome && kept.resumedFromRunId === message.resumedFromRunId
          && (!compactions || kept.parts?.filter(part => part.kind === 'compaction').length === compactions)) {
          complete[index] = { ...message, parts: kept.parts }; continue
        }
        const record = this.journal.requests.find(row => row.run?.runId === message.runId)
        const streamed = this.displayDrafts.get(message.runId)
        const draft = !this.deps.historyTrace && !record?.resumeFromRunId && record?.run && TERMINAL.has(record.run.state) && streamed && BigInt(streamed.cursor) >= BigInt(record.run.eventSequence)
          ? streamed.draft
          : applyRunEvents({ text: '', parts: [] }, await (this.deps.historyTrace ? this.deps.historyTrace(message.runId) : this.trace(message.runId, true)))
        complete[index] = { ...message, parts: settledParts(draft, message.content || undefined) }
      }
    }))
    page = { ...page, messages: complete }
    await this.bound(contextId, true)
    if (before === undefined && this.deps.historyCache) {
      const kept = page.messages.length ? this.deps.historyCache.put(contextId, threadId, page) : this.deps.historyCache.remove(contextId, threadId)
      void kept.catch(() => undefined)
    }
    return page
  }

  /** The kept first page of a conversation, read without the Engine; null when none is kept. */
  async cachedHistory(contextId: string, threadId: string): Promise<AgentChatHistory | null> {
    if (!validThreadId(threadId) || !this.deps.historyCache) return null
    await this.bound(contextId, true)
    const page = await this.deps.historyCache.get(contextId, threadId)
    // Old body-only caches cannot be painted as if they were a complete conversation.
    if (!page || page.hasMore || page.messages.some(message => message.role === 'assistant' && message.runId && !Array.isArray(message.parts))) return null
    await this.bound(contextId, true)
    return { scopeId: null, ...page }
  }

  private async attachmentHistory(contextId:string,threadId:string,page:AgentChatHistory):Promise<AgentChatHistory>{
    if(!this.deps.attachments)return page
    const binding=await this.bound(contextId, true)
    const messages=await Promise.all(page.messages.map(async m=>{
      if(m.role!=='user')return m
      const record=this.journal.requests.find(r=>ownsAgentHistoryRange(binding, r.scopeKey)&&r.threadId===threadId&&(m.runId ? r.run?.runId===m.runId : m.id===`${r.requestId}:user`))
      let attachments=record?await this.deps.attachments!.list(record.scopeKey,threadId,record.requestId):[]
      if(!this.deps.readOnlyHistory && record?.run && !attachments.length && /\[图片\]|\[附件：/.test(m.content)){
        attachments=await this.restoreAttachments(binding,record).catch(()=>[])
      }
      return attachments.length ? {...m,attachments} : m
    }))
    await this.bound(contextId, true);return {...page,messages}
  }

  async attachment(contextId:string,id:string) {
    const binding=await this.bound(contextId);uuid(id)
    if(!this.deps.attachments)throw new AgentChatError('AGENT_CHAT_ATTACHMENT_UNAVAILABLE')
    const result=await this.deps.attachments.read(agentHistoryRanges(binding),id)
    await this.bound(contextId);return result
  }
  async draftAttachment(contextId:string,name:string,bytes:Uint8Array){
    const binding=await this.bound(contextId)
    if(!this.deps.attachments || !(bytes instanceof Uint8Array)||!bytes.length||bytes.length>MAX_IMAGE_SOURCE_BYTES||typeof name!=='string'||!name||name.length>255||/[\x00-\x1f/\\]/.test(name))throw new AgentChatError('AGENT_CHAT_FILE_INVALID')
    const format=sniffViewerImage(bytes)
    if(!format)prepareAgentFiles([{name,bytes}])
    const [attachment]=await this.deps.attachments.put(binding.scopeKey,'draft',hash({name,bytes:createHash('sha256').update(bytes).digest('hex')}),[{name,mediaType:format?`image/${format.extension==='jpg'?'jpeg':format.extension}`:'text/plain',bytes}],false)
    await this.bound(contextId);return attachment!
  }
  private async restoreAttachments(binding:AgentChatBinding,record:RequestRecord){
    if(!record.run||!record.threadId||!this.deps.attachments)return []
    const response=await this.request(`/api/v1/agent/runs/${record.run.runId}/attachments`,{binding})
    requireStatus(response.status,[200]);const raw=response.value as {attachments?:unknown[]}
    if(!Array.isArray(raw.attachments)||raw.attachments.length>4)invalid()
    const uploads=raw.attachments.map((item,index)=>{
      const v=item as Record<string,unknown>
      if(v.kind==='file') {const [file]=prepareAgentFiles([{name:v.name,bytes:typeof v.text==='string'?Buffer.from(v.text):null}]);return {name:file!.name,mediaType:'text/plain',bytes:file!.bytes}}
      if(v.kind!=='image'||typeof v.data!=='string'||v.data.length>1_500_000||!/^[A-Za-z0-9+/]+={0,2}$/.test(v.data))invalid()
      const bytes=Buffer.from(v.data as string,'base64'),format=sniffViewerImage(bytes);if(!format)invalid()
      return {name:`图片 ${index+1}.${format!.extension}`,mediaType:`image/${format!.extension==='jpg'?'jpeg':format!.extension}`,bytes}
    })
    await this.bound(binding.contextId)
    return this.deps.attachments.put(binding.scopeKey,record.threadId,record.requestId,uploads,binding.persistentMemory)
  }

  private async engineHistory(contextId: string, threadId: string, before?: string): Promise<AgentChatHistory> {
    if (!validThreadId(threadId)) throw new AgentChatError('AGENT_CHAT_REQUEST_INVALID')
    await this.load()
    const binding = await this.bound(contextId, true)
    if (!binding.persistentMemory) return { scopeId: null, messages: [], hasMore: false, nextCursor: null }
    const page = await this.readThreadHistory(binding, threadId, before === undefined ? undefined : uuid(before))
    if (before === undefined && !this.deps.readOnlyHistory) await this.settleStaleQuestions(binding, threadId)
    let asked = await this.deps.threads.asked(binding.scopeKey, threadId)
    if (this.deps.readOnlyHistory && this.deps.historyRun) {
      asked = await Promise.all(asked.map(async turn => {
        if (turn.state !== 'pending') return turn
        const record = this.journal.requests.find(row => row.requestId === turn.requestId && ownsAgentHistoryRange(binding, row.scopeKey) && row.threadId === threadId)
        if (!record?.run) return turn
        const run = TERMINAL.has(record.run.state) ? record.run : await this.deps.historyRun!(record.run.runId)
        if (run.runId !== record.run.runId) throw new AgentChatError('AGENT_CHAT_TRACE_INVALID')
        return ['failed','canceled'].includes(run.state) ? { ...turn, state: run.state as 'failed' | 'canceled', ...(run.errorCode ? { errorCode: run.errorCode } : {}) } : turn
      }))
    }
    await this.bound(contextId, true)
    // The Engine saves a turn only once it is answered. Failed and stopped questions are added from
    // the thread record, from this page's oldest message on; an older page repeats the later ones
    // under the same ids.
    const oldest = page.hasMore && page.messages[0] ? Number(page.messages[0].createdAt) : -Infinity
    const kept = new Set(page.messages.flatMap(message => message.runId ? [`${message.runId}:${message.role}`] : []))
    const unanswered = asked.filter(turn => turn.state !== 'pending' && turn.at >= oldest).flatMap((turn): Array<{ at: number; message: AgentChatHistory['messages'][number] }> => {
      const runId = this.journal.requests.find(record => record.requestId === turn.requestId && ownsAgentHistoryRange(binding, record.scopeKey))?.run?.runId
      const rows: Array<{ at: number; message: AgentChatHistory['messages'][number] }> = []
      if (!runId || !kept.has(`${runId}:user`)) rows.push({ at: turn.at, message: { id: `${turn.requestId}:user`, role: 'user', content: turn.text, createdAt: String(turn.at), ...(runId ? { runId } : {}) } })
      if (!runId || !kept.has(`${runId}:assistant`)) rows.push({ at: turn.at, message: { id: `${turn.requestId}:assistant`, role: 'assistant', content: '', createdAt: String(turn.at + 1), outcome: turn.state === 'canceled' ? 'canceled' : 'failed', ...(runId ? { runId } : {}), ...(turn.errorCode ? { errorCode: turn.errorCode } : {}) } })
      return rows
    })
    const figures = new Map<string, { stats?: AgentReplyStats; runId?: string }>()
    for (const reply of await this.deps.threads.replies(binding.scopeKey, threadId)) {
      figures.set(reply.id, reply)
      if (reply.userId && reply.runId) figures.set(reply.userId, { runId: reply.runId })
    }
    const saved = page.messages.map(message => {
      const reply = figures.get(message.id)
      return reply ? { ...message, ...(reply.stats ? { stats: reply.stats } : {}), ...(!message.runId && reply.runId ? { runId: reply.runId } : {}) } : message
    })
    const threadExists=await this.deps.threads.get(binding.scopeKey,threadId)
    const interruptedResumes=this.journal.requests.filter(record=>threadExists && ownsAgentHistoryRange(binding, record.scopeKey) && record.threadId===threadId && record.resumeFromRunId && record.run && ['failed','canceled'].includes(record.run.state) && !kept.has(`${record.run.runId}:assistant`)).map(record=>{
      let original=record
      for(let depth=0;original.resumeFromRunId && depth<64;depth++){
        const previous=this.journal.requests.find(row=>ownsAgentHistoryRange(binding, row.scopeKey) && row.threadId===threadId && row.run?.runId===original.resumeFromRunId)
        if(!previous)break
        original=previous
      }
      const questionAt=asked.find(turn=>turn.requestId===original.requestId)?.at ?? 0
      const savedAt=Math.max(0,...page.messages.filter(message=>message.runId===original.run?.runId).map(message=>Number(message.createdAt)))
      const run=record.run!,at=Math.max(Date.parse(run.finishedAt ?? run.updatedAt)||0,questionAt+1,savedAt+1)
      return {at,message:{id:`${run.runId}:assistant`,role:'assistant',content:'',createdAt:String(at),runId:run.runId,resumedFromRunId:record.resumeFromRunId,outcome:run.state as 'failed'|'canceled',...(run.errorCode ? {errorCode:run.errorCode} : {})}}
    })
    const messages=[...saved.map(message=>({at:Number(message.createdAt),message})),...unanswered,...interruptedResumes].sort((a,b)=>a.at-b.at).map(row=>row.message)
    const relations=new Map(this.journal.requests.filter(record=>ownsAgentHistoryRange(binding, record.scopeKey) && record.threadId===threadId && record.run && record.resumeFromRunId).map(record=>[record.run!.runId,record.resumeFromRunId!]))
    for(const message of messages)if(message.runId && message.resumedFromRunId)relations.set(message.runId,message.resumedFromRunId)
    const superseded=new Set<string>()
    for(const message of messages)if(message.role==='assistant' && message.runId){let id=relations.get(message.runId);for(let depth=0;id && depth<64;depth++){superseded.add(id);id=relations.get(id)}}
    return {...page,messages:messages.filter(message=>!message.runId || (message.role==='assistant' ? !superseded.has(message.runId) : !relations.has(message.runId))).map(message=>message.runId && relations.has(message.runId) ? {...message,resumedFromRunId:relations.get(message.runId)} : message)}
  }

  /** Saved threads of the current memory range, pinned first, then most recent. */
  async threads(contextId: string, localOnly = false): Promise<AgentThread[]> {
    if (typeof localOnly !== 'boolean') throw new AgentChatError('AGENT_CHAT_REQUEST_INVALID')
    const binding = await this.bound(contextId, true)
    if (!binding.persistentMemory) return []
    const listed = await this.deps.threads.list(binding.scopeKey)
    const initialization = (await this.deps.memory?.snapshot(binding.scopeKey))?.initialization
    const visible = (rows: AgentThread[]) => initialization?.status === 'completed' ? rows.filter(row => row.id !== initialization.threadId) : rows
    if (localOnly) { await this.bound(contextId, true); return visible(listed) }
    // The range's pre-thread transcript stays reachable as one thread until it is deleted. Asking the Engine
    // for it is needed once per range while the app runs; doing it on every listing delayed each page entry.
    if (!listed.some(thread => thread.id === AGENT_LEGACY_THREAD) && !this.legacyChecked.has(binding.scopeKey)) {
      let reading = this.legacyReads.get(binding.scopeKey)
      if (!reading) {
        reading = (async () => {
          const legacy = await this.readHistory(binding, binding.scope, 1)
          await this.bound(contextId, true)
          const last = legacy.messages.at(-1)
          if (last) await this.deps.threads.touch(binding.scopeKey, AGENT_LEGACY_THREAD, '早期对话', Number(last.createdAt))
          this.legacyChecked.add(binding.scopeKey)
        })()
        this.legacyReads.set(binding.scopeKey, reading)
      }
      try { await reading } finally { if (this.legacyReads.get(binding.scopeKey) === reading) this.legacyReads.delete(binding.scopeKey) }
    }
    await this.bound(contextId, true)
    return visible(await this.deps.threads.list(binding.scopeKey))
  }

  async updateThread(value: unknown): Promise<AgentThread> {
    let input: Record<string, unknown>
    try { input = fields(value, ['contextId', 'threadId'], ['title', 'pinned']) } catch { throw new AgentChatError('AGENT_CHAT_REQUEST_INVALID') }
    const { threadId, title, pinned } = input
    if (!validThreadId(threadId) || (title !== undefined && typeof title !== 'string') || (pinned !== undefined && typeof pinned !== 'boolean')) throw new AgentChatError('AGENT_CHAT_REQUEST_INVALID')
    const binding = await this.bound(String(input.contextId))
    if (!binding.persistentMemory) throw new AgentChatError('AGENT_CHAT_MEMORY_DISABLED')
    return this.deps.threads.update(binding.scopeKey, threadId, { ...(typeof title === 'string' ? { title } : {}), ...(typeof pinned === 'boolean' ? { pinned } : {}) })
  }

  /** Deletes the thread and its saved transcript. Running requests keep their journal entries. */
  async deleteThread(contextId: string, threadId: string): Promise<void> {
    if (!validThreadId(threadId)) throw new AgentChatError('AGENT_CHAT_REQUEST_INVALID')
    return this.serial(`thread:${contextId}:${threadId}`, async () => {
    const binding = await this.bound(contextId)
    if (!binding.persistentMemory) throw new AgentChatError('AGENT_CHAT_MEMORY_DISABLED')
    await this.requireIdleThread(binding, threadId)
    await this.removeTranscript(binding, threadId)
    await this.deps.threads.remove(binding.scopeKey, [threadId])
    await this.deps.attachments?.remove(binding.scopeKey,threadId)
    await this.deps.historyCache?.remove(contextId, threadId).catch(() => undefined)
    })
  }

  /** Deletes every thread of the current range; returns how many were removed. */
  async clearThreads(contextId: string): Promise<number> {
    const ids = (await this.threads(contextId)).map(thread => thread.id)
    const binding = await this.bound(contextId)
    if (!binding.persistentMemory) throw new AgentChatError('AGENT_CHAT_MEMORY_DISABLED')
    for (const id of ids) {
      await this.removeTranscript(binding, id)
      await this.deps.threads.remove(binding.scopeKey, [id])
      await this.deps.attachments?.remove(binding.scopeKey,id)
      await this.deps.historyCache?.remove(contextId, id).catch(() => undefined)
    }
    return ids.length
  }

  async memory(contextId: string): Promise<AgentMemorySnapshot> {
    const binding = await this.bound(contextId, true)
    if (!binding.persistentMemory || !this.deps.memory) return { available: false, autoUpdate: false, entries: [], updatedAt: null, lastReview: null }
    let snapshot = await this.deps.memory.snapshot(binding.scopeKey)
    const initialization = snapshot.initialization
    if (initialization?.status === 'canceled' && initialization.runId && !TERMINAL.has(initialization.runState ?? 'unknown')) {
      const run = await this.readRun(initialization.runId).catch(() => undefined)
      if (run) {
        await this.bound(contextId, true)
        snapshot = await this.deps.memory.initialization(binding.scopeKey, current => current.initialization?.requestId === initialization.requestId && current.initialization.status === 'canceled'
          ? { ...current.initialization, runState: run.state } : current.initialization)
      }
    }
    await this.bound(contextId, true)
    if (snapshot.initialization?.status === 'running') this.watchMemoryInitialization(contextId, binding.scopeKey, false, snapshot.initialization.requestId)
    return snapshot
  }

  async initializeMemory(contextId: string, action: unknown): Promise<AgentMemorySnapshot> {
    if (!['start', 'later', 'decline', 'cancel'].includes(String(action))) throw new AgentChatError('AGENT_CHAT_REQUEST_INVALID')
    const binding = await this.bound(contextId)
    const [memory, range] = await this.memoryRange(contextId)
    if (action === 'start' && !binding.ready) throw new AgentChatError('AGENT_CHAT_NOT_CONFIGURED')
    if (action === 'start' && (await memory.snapshot(range)).enabled === false) throw new AgentChatError('AGENT_CHAT_MEMORY_DISABLED')
    const requestId = randomUUID(), threadId = randomUUID(), at = this.deps.now()
    const snapshot = await memory.initialization(range, current => {
      const prior = current.initialization
      if (action === 'cancel') return prior?.status === 'running' ? { ...prior, status: 'canceled', updatedAt: at } : prior
      if (current.entries.length || prior?.status === 'running' || prior?.status === 'completed') return prior
      return { status: action === 'decline' ? 'declined' : action === 'later' ? 'deferred' : 'running', stage: 'starting', requestId, threadId, startedAt: at, updatedAt: at }
    })
    if (action === 'cancel' && snapshot.initialization?.runId) {
      const stopped = await this.cancel(snapshot.initialization.runId).catch(() => undefined)
      return memory.initialization(range, current => current.initialization?.requestId === snapshot.initialization!.requestId
        ? { ...current.initialization, runState: stopped?.state ?? 'unknown' } : current.initialization)
    }
    if (action === 'start' && snapshot.initialization?.requestId === requestId && snapshot.initialization.status === 'running') {
      this.watchMemoryInitialization(contextId, range, true, requestId)
    }
    return snapshot
  }

  private watchMemoryInitialization(contextId: string, range: string, submit = false, requestId?: string): void {
    if (this.memoryInitializationJobs.has(range)) return
    const job = this.runMemoryInitialization(contextId, range, submit)
      .catch(async () => { await this.deps.memory!.initialization(range, current => current.initialization?.status === 'running' && current.initialization.requestId === requestId
        ? { ...current.initialization, status: 'failed', updatedAt: this.deps.now() } : current.initialization) })
      .catch(() => undefined).finally(() => { if (this.memoryInitializationJobs.get(range) === job) this.memoryInitializationJobs.delete(range) })
    this.memoryInitializationJobs.set(range, job)
  }

  private async runMemoryInitialization(contextId: string, range: string, submit: boolean): Promise<void> {
    const memory = this.deps.memory!
    const initial = (await memory.snapshot(range)).initialization!
    if (initial.status !== 'running') return
    let result = submit ? await this.send({ contextId, requestId: initial.requestId, threadId: initial.threadId, text: MEMORY_INITIALIZATION_PROMPT, reasoningEffort: 'high' }, 'memory-initialize')
      : await this.readRequest(initial.requestId)
    if (result.outcome === 'accepted') await this.deps.threads.update(range, initial.threadId, { title: '了解你 · 记忆初始化' }).catch(() => undefined)
    for (;;) {
      const binding = await this.bound(contextId)
      const current = (await memory.snapshot(range)).initialization
      if (current?.status !== 'running' || current.requestId !== initial.requestId) {
        if (result.run && !TERMINAL.has(result.run.state)) await this.cancel(result.run.runId).catch(() => undefined)
        return
      }
      if (result.outcome === 'rejected') throw new Error('AGENT_MEMORY_INITIALIZATION_REJECTED')
      const run = result.run
      await memory.initialization(range, snapshot => snapshot.initialization?.status === 'running' && snapshot.initialization.requestId === initial.requestId
        ? { ...snapshot.initialization, ...(run ? { runId: run.runId, eventSequence: run.eventSequence, runState: run.state } : {}), stage: run?.state === 'completed' ? 'saving' : 'reading', updatedAt: this.deps.now() } : snapshot.initialization)
      if (run && TERMINAL.has(run.state)) {
        if (run.state !== 'completed' || !run.text?.trim()) throw new Error('AGENT_MEMORY_INITIALIZATION_FAILED')
        await memory.finishInitialization(range, binding.settingsRevision, initial.requestId, run.text)
        return
      }
      await new Promise(resolve => setTimeout(resolve, 1500))
      // Unknown admission is only read back; never repeat a possibly accepted POST.
      result = await this.readRequest(initial.requestId)
    }
  }
  async setMemoryAutoUpdate(contextId: string, enabled: unknown): Promise<AgentMemorySnapshot> {
    if (typeof enabled !== 'boolean') throw new AgentChatError('AGENT_CHAT_REQUEST_INVALID')
    const [memory, range] = await this.memoryRange(contextId)
    return memory.setAutoUpdate(range, enabled)
  }

  async setMemoryEnabled(contextId: string, enabled: unknown): Promise<AgentMemorySnapshot> {
    if (typeof enabled !== 'boolean') throw new AgentChatError('AGENT_CHAT_REQUEST_INVALID')
    const [memory, range] = await this.memoryRange(contextId)
    const snapshot = await memory.setEnabled(range, enabled)
    this.evaluationMemory = undefined
    if (!enabled && snapshot.initialization?.status === 'canceled' && snapshot.initialization.runId) {
      void this.cancel(snapshot.initialization.runId).catch(() => undefined)
    }
    return snapshot
  }
  async saveMemory(value: unknown): Promise<AgentMemorySnapshot> {
    let input: Record<string, unknown>
    try { input = fields(value, ['contextId', 'title', 'detail', 'category'], ['id']) } catch { throw new AgentChatError('AGENT_CHAT_REQUEST_INVALID') }
    const { title, detail, category, id } = input
    if (typeof title !== 'string' || typeof detail !== 'string' || !(AGENT_MEMORY_CATEGORIES as readonly unknown[]).includes(category)
      || (id !== undefined && (typeof id !== 'string' || id.length > 64))) throw new AgentChatError('AGENT_CHAT_REQUEST_INVALID')
    const [memory, range] = await this.memoryRange(String(input.contextId))
    return memory.save(range, { title, detail, category: category as AgentMemoryCategory, ...(typeof id === 'string' ? { id } : {}) })
  }
  async deleteMemory(contextId: string, id: unknown): Promise<AgentMemorySnapshot> {
    if (typeof id !== 'string' || id.length > 64) throw new AgentChatError('AGENT_CHAT_REQUEST_INVALID')
    const [memory, range] = await this.memoryRange(contextId)
    return memory.remove(range, id)
  }
  async clearMemory(contextId: string): Promise<AgentMemorySnapshot> {
    const [memory, range] = await this.memoryRange(contextId)
    const snapshot = await memory.clear(range)
    await this.deps.historyCache?.clear().catch(() => undefined)
    return snapshot
  }
  async instructMemory(contextId: string, instruction: unknown): Promise<AgentMemorySnapshot> {
    if (typeof instruction !== 'string') throw new AgentChatError('AGENT_CHAT_REQUEST_INVALID')
    const binding = await this.bound(contextId)
    if (!binding.ready) throw new AgentChatError('AGENT_CHAT_NOT_CONFIGURED')
    const [memory, range] = await this.memoryRange(contextId)
    return memory.instruct(range, binding.settingsRevision, instruction)
  }

  /**
   * Provider stream events committed after `after`, projected for display: text, thinking and
   * tool-call progress. Tool results never reach the renderer.
   */
  async events(runId: string, after?: string): Promise<AgentRunEvents> {
    await this.load()
    const binding = await this.currentBinding()
    this.knownRun(uuid(runId), binding)
    const cursor = after === undefined || after === '' ? '0' : decimal(after)
    // The gateway checks the binding's runtime revision as it connects, so the read is not repeated against the settings.
    const chunk = await this.readEventStream(`/api/v1/runs/${runId}/events`, cursor, binding, true)
    this.indexSources(chunk.text, runId)
    const events = parseRunEvents(chunk.text, cursor, chunk.ended, runId)
    this.keepDisplay(runId, cursor, events)
    // Counted only when it continues what was counted; a gap is read again when the run ends.
    const tally = this.tallyOf(runId)
    if (BigInt(cursor) <= tally.cursor) tallyRunEvents(tally, chunk.text)
    return { ...events, ...(chunk.observedAt !== undefined ? { observedAt: chunk.observedAt } : {}) }
  }

  private keepDisplay(runId: string, after: string, page: AgentRunEvents): void {
    const previous = this.displayDrafts.get(runId)
    if (previous ? previous.cursor !== after : after !== '0') return
    this.displayDrafts.set(runId, { cursor: page.cursor, draft: applyRunEvents(previous?.draft ?? { text: '', parts: [] }, page.events) })
    while (this.displayDrafts.size > 256) this.displayDrafts.delete(this.displayDrafts.keys().next().value!)
  }

  /** Prepare local execution/catalog only. No Run, model or transcript read. */
  async prepare(value: unknown): Promise<void> {
    const input = fields(value, ['contextId', 'threadId'])
    if (!validThreadId(input.threadId)) invalid()
    const binding = await this.bound(text(input.contextId, 128))
    if (binding.ready && binding.mode !== 'off') { await this.cachedTools(binding.contextId); await this.connect(binding) }
  }

  send(value: unknown, purpose?: 'memory-initialize', execution: {freezeMemoryForEvaluation?: boolean} = {}): Promise<AgentChatRequest> {
    if (purpose !== undefined && purpose !== 'memory-initialize') throw new AgentChatError('AGENT_CHAT_REQUEST_INVALID')
    const freezeForEvaluation = execution.freezeMemoryForEvaluation === true || this.deps.freezeMemoryForEvaluation === true
    const input = parseSendInput(value)
    const { contextId, requestId, threadId, prompt, effort, images, files } = input
    const fingerprint = hash({ ...(purpose ? { purpose } : {}), contextId, threadId, prompt, effort, ...(input.answerDepth === 'detailed' ? { answerDepth: input.answerDepth } : {}), ...(input.correction ? { correction: input.correction } : {}), ...(input.imageNames?{imageNames:input.imageNames}:{}), ...(files.length ? { files: files.map(({ name, sha256 }) => ({ name, sha256 })) } : {}), ...(images.length ? { images: images.map(image => createHash('sha256').update(image).digest('hex')) } : {}) })
    return this.serial(`thread:${contextId}:${threadId}`, () => this.serial(`request:${requestId}`, async () => {
      const binding = await this.bound(contextId)
      if (!binding.ready || binding.mode === 'off') throw new AgentChatError('AGENT_CHAT_NOT_CONFIGURED')
      if (input.correction && this.knownRun(input.correction.runId, binding).threadId !== threadId) throw new AgentChatError('AGENT_CHAT_CORRECTION_WRONG_THREAD')
      const previous = this.journal.requests.find(record => record.requestId === requestId)
      if (previous) {
        if (previous.scopeKey !== binding.scopeKey || previous.fingerprint !== fingerprint) throw new AgentChatError('AGENT_CHAT_REQUEST_CONFLICT')
        return this.attachmentRequest(previous, await this.readRequestNow(previous, binding)) // Never repeat POST, including after 404 readback.
      }
      await this.requireIdleThread(binding, threadId)
      if (threadId === AGENT_LEGACY_THREAD && !binding.persistentMemory) throw new AgentChatError('AGENT_CHAT_REQUEST_INVALID')
      if (images.length && binding.modelProfile?.imageInput !== true) throw new AgentChatError('AGENT_CHAT_IMAGE_INPUT_DISABLED')
      const memoryText = (async () => {
        if(!binding.persistentMemory || !this.deps.memory)return ''
        const previous=this.evaluationMemory
        if(freezeForEvaluation && previous?.contextId===binding.contextId && previous.scopeKey===binding.scopeKey)return previous.text
        const text=await Promise.resolve().then(()=>this.deps.memory!.contextText(binding.scopeKey)).catch(()=>'')
        if(freezeForEvaluation)this.evaluationMemory={contextId:binding.contextId,scopeKey:binding.scopeKey,text}
        return text
      })()
      const pictures = await this.preparePictures(images)
      // Pictures belong to the turn they were sent with; later turns see a marker.
      const question = [prompt, ...pictures.map(() => '[图片]'), ...files.map(file => `[附件：${file.name}]`)].filter(Boolean).join('\n')
      // Offered tools exclude duplicates and link tools; the Engine policy decides which run freely and which ask first.
      const offered = (await this.cachedTools(contextId)).tools
      const names = agentOfferedTools(offered.filter(tool => purpose !== 'memory-initialize' || tool.sideEffect === 'none').map(tool => tool.name), binding.modelProfile)
      const ephemeral = binding.persistentMemory ? undefined : this.ephemeralConversation(threadId)
      const branchSeed = this.deps.branches && binding.persistentMemory
        ? await this.deps.branches.seed(binding,threadId,()=>this.readThreadHistory(binding,threadId)) : []
      const record: RequestRecord = { requestId, scopeKey: binding.scopeKey, fingerprint, threadId }
      const attachments=images.length+files.length ? await this.deps.attachments?.put(binding.scopeKey,threadId,requestId,[
        ...images.map((bytes,index)=>{const format=sniffViewerImage(bytes);return {name:input.imageNames?.[index]??`图片 ${index+1}.${format?.extension??'png'}`,mediaType:`image/${format?.extension==='jpg'?'jpeg':format?.extension??'png'}`,bytes}}),
        ...files.map(file=>({name:file.name,mediaType:'text/plain',bytes:file.bytes})),
      ],binding.persistentMemory).catch(()=>{throw new AgentChatError('AGENT_CHAT_ATTACHMENT_SAVE_FAILED')}) : undefined
      await this.appendRequest(record)
      const newThread = binding.persistentMemory && !(await this.deps.threads.get(binding.scopeKey, threadId))
      if (binding.persistentMemory) await this.deps.threads.touch(binding.scopeKey, threadId, threadTitleOf(prompt || '图片'), this.deps.now(), { requestId, text: question })
      // A send that never reached the Engine leaves no thread and no kept question behind.
      const unsent = async () => {
        await this.deps.attachments?.remove(binding.scopeKey,threadId,requestId)
        if (!binding.persistentMemory) return
        await (newThread ? this.deps.threads.remove(binding.scopeKey, [threadId]) : this.deps.threads.resolveAsked(binding.scopeKey, threadId, requestId, null)).catch(() => undefined)
      }
      const message: ChatMessage = { role: 'user', parts: [...(prompt ? [{ type: 'text' as const, text: prompt }] : []),
        ...files.map(file => ({ type: 'data' as const, schema_id: 'alpha.agent.file.v1', data: { name: file.name, text: file.text } })),
        ...pictures.map(picture => ({ type: 'data' as const, schema_id: USER_IMAGE_SCHEMA, data: { mime_type: picture.mimeType, data: picture.data } }))] }
      const remembered: ChatMessage = { role: 'user', parts: [{ type: 'text', text: question }] }
      const memory = await memoryText
      const system: ChatMessage[] = agentSystemMessages({ now: this.deps.now(), memory,
        accountId: binding.selectedAccountId, imageInput: binding.modelProfile?.imageInput === true, toolApproval: binding.toolPolicy?.toolApproval, answerDepth: input.answerDepth })
        .map(text => ({ role: 'system', parts: [{ type: 'text' as const, text }] }))
      if (ephemeral?.interrupted) system.push({ role: 'system', parts: [{ type: 'text', text: INTERRUPTED_TURN_NOTE }] })
      if (input.correction) {
        const correction = input.correction
        const sources = await Promise.all([...new Set(correction.sourceMessageIds || [])].slice(0, 2).map(async messageId => {
          try {
            const view=await this.sourceMessage(correction.runId,messageId)
            // A ref:mN belongs to the old run, never the new correction's namespace.
            const canonical=/^ref:m[1-9][0-9]{0,4}$/.test(messageId)?view.messages[view.anchorIndex]?.id??messageId:messageId
            return correctionSourceExcerpt(canonical,view)
          }
          catch { return { messageId, available: false } }
        }))
        system.push({ role: 'system', parts: [{ type: 'text', text: answerCorrectionContext({...correction,sourceMessageIds:sources.map(source=>source.messageId)}, sources) }] })
      }
      this.pendingPrompts.set(requestId, { contextId, threadId, prompt, message: remembered, ...(input.correction || purpose || freezeForEvaluation ? { skipMemoryReview: true } : {}) })
      // Only this explicit send path performs creation. Recovery is GET-only.
      let creationStarted = false
      try {
        await this.bound(contextId)
        // The run asks (or not) under the rule the user sees now, even if a live update was missed.
        if (binding.toolPolicy) await this.applyToolPolicy(binding)
        if (purpose === 'memory-initialize') {
          const initialization = (await this.deps.memory!.snapshot(binding.scopeKey)).initialization
          if (initialization?.status !== 'running' || initialization.requestId !== requestId) {
            await this.updateRequest(requestId, { rejectedCode: 'AGENT_CHAT_CANCELED' })
            this.pendingPrompts.delete(requestId)
            await unsent()
            return { requestId, threadId, outcome: 'rejected', errorCode: 'AGENT_CHAT_CANCELED' }
          }
        }
        creationStarted = true
        const response = await this.request('/api/v1/agent/runs', { method: 'POST', idempotencyKey: requestId, binding,
          body: { conversation_id: hash({ scope: binding.scopeKey, threadId }), agent_profile_id: binding.profileId,
            scope: binding.persistentMemory ? threadScope(binding, threadId) : binding.scope,
            messages: binding.persistentMemory ? [...system, ...branchSeed, message] : [...system, ...ephemeral!.messages, message], enabled_tools: names, reasoning_effort: effort } })
        const rejectedCode = knownRejection(response, true)
        if (rejectedCode) {
          await this.updateRequest(requestId, { rejectedCode })
          this.pendingPrompts.delete(requestId); await unsent()
          return { requestId, threadId, outcome: 'rejected', errorCode: rejectedCode }
        }
        requireStatus(response.status, [202])
        const run = parseAccepted(response.value)
        await this.updateRequest(requestId, { run })
        await this.bound(contextId)
        const nameThreads=typeof this.deps.nameThreads==='function'?await this.deps.nameThreads().catch(()=>false):this.deps.nameThreads
        if (newThread && prompt.trim() && nameThreads && !purpose && !freezeForEvaluation) {
          // A website account can have a single interactive generation surface.
          // Wait for the actual answer before starting the optional title Run.
          this.pendingThreadNames.set(run.runId, { binding, threadId, prompt })
        }
        return { requestId, threadId, outcome: 'accepted', run, ...(attachments?.length ? {attachments} : {}) }
      } catch (error) {
        if (beforeSend(error) || !creationStarted && error instanceof AgentChatError && error.code === 'AGENT_CHAT_CONTEXT_CHANGED') {
          await this.updateRequest(requestId, { rejectedCode: error.code }); this.pendingPrompts.delete(requestId); await unsent()
          return { requestId, threadId, outcome: 'rejected', errorCode: error.code }
        }
        return { requestId, threadId, outcome: 'unknown', ...(attachments?.length ? {attachments} : {}) }
      }
    }))
  }

  readRequest(requestId: string): Promise<AgentChatRequest> {
    return this.serial(`request:${requestId}`, async () => {
      const binding = await this.currentBinding()
      const record=this.knownRequest(uuid(requestId), binding)
      return this.attachmentRequest(record,await this.readRequestNow(record, binding))
    })
  }
  private async attachmentRequest(record:RequestRecord,result:AgentChatRequest):Promise<AgentChatRequest>{
    const attachments=record.threadId?await this.deps.attachments?.list(record.scopeKey,record.threadId,record.requestId):undefined
    return attachments?.length?{...result,attachments}:result
  }

  resume(value: unknown): Promise<AgentChatRequest> {
    const input=fields(value,['contextId','requestId','threadId','runId','reasoningEffort'])
    const contextId=text(input.contextId,128),requestId=uuid(input.requestId),runId=uuid(input.runId)
    if(!validThreadId(input.threadId) || !(AGENT_REASONING_EFFORTS as readonly unknown[]).includes(input.reasoningEffort)) throw new AgentChatError('AGENT_CHAT_REQUEST_INVALID')
    const threadId=input.threadId,effort=input.reasoningEffort as string
    const fingerprint=hash({contextId,threadId,resumeFromRunId:runId,effort})
    return this.serial(`thread:${contextId}:${threadId}`,()=>this.serial(`request:${requestId}`,async()=>{
      const binding=await this.bound(contextId)
      if(!binding.ready || binding.mode==='off')throw new AgentChatError('AGENT_CHAT_NOT_CONFIGURED')
      const previous=this.journal.requests.find(record=>record.requestId===requestId)
      if(previous){if(previous.scopeKey!==binding.scopeKey || previous.fingerprint!==fingerprint)throw new AgentChatError('AGENT_CHAT_REQUEST_CONFLICT');return this.readRequestNow(previous,binding)}
      await this.requireIdleThread(binding,threadId)
      const source=this.knownRun(runId,binding)
      if(source.threadId!==threadId || !['failed','canceled','completed_with_errors'].includes(source.run!.state))throw new AgentChatError('AGENT_CHAT_RESUME_NOT_AVAILABLE')
      if(binding.persistentMemory && !await this.deps.threads.get(binding.scopeKey,threadId))throw new AgentChatError('AGENT_CHAT_RESUME_NOT_AVAILABLE')
      const names=agentOfferedTools((await this.cachedTools(contextId)).tools.map(tool=>tool.name),binding.modelProfile)
      await this.appendRequest({requestId,scopeKey:binding.scopeKey,fingerprint,threadId,resumeFromRunId:runId})
      try {
        await this.bound(contextId)
        if(binding.toolPolicy)await this.applyToolPolicy(binding)
        const response=await this.request(`/api/v1/agent/runs/${runId}/resume`,{method:'POST',idempotencyKey:requestId,binding,body:{agent_profile_id:binding.profileId,enabled_tools:names,reasoning_effort:effort}})
        const rejectedCode=knownRejection(response,true)
        if(rejectedCode){await this.updateRequest(requestId,{rejectedCode});return {requestId,threadId,outcome:'rejected',errorCode:rejectedCode}}
        requireStatus(response.status,[202])
        const run=parseAccepted(response.value)
        await this.updateRequest(requestId,{run});await this.bound(contextId)
        return {requestId,threadId,outcome:'accepted',run}
      }catch(error){
        if(beforeSend(error)){await this.updateRequest(requestId,{rejectedCode:error.code});return {requestId,threadId,outcome:'rejected',errorCode:error.code}}
        return {requestId,threadId,outcome:'unknown'}
      }
    }))
  }

  async trace(runId: string, history = false): Promise<import('../shared/agent-chat.ts').AgentRunEvent[]> {
    if (typeof history !== 'boolean') throw new AgentChatError('AGENT_CHAT_REQUEST_INVALID')
    await this.load();const binding=await this.currentBinding(history)
    let record=this.knownRun(uuid(runId),binding)
    const chain:RequestRecord[]=[],seen=new Set<string>()
    while(record.run){
      if(seen.has(record.run.runId) || chain.length>=64)throw new AgentChatError('AGENT_CHAT_TRACE_INVALID')
      seen.add(record.run.runId);chain.unshift(record)
      if(!record.resumeFromRunId)break
      record=this.knownRun(record.resumeFromRunId,binding)
    }
    const events:import('../shared/agent-chat.ts').AgentRunEvent[]=[]
    for(const record of chain){
      const archive = this.deps.archiveEvents ?? (history ? this.deps.historyArchiveEvents : undefined)
      if (archive) {
        events.push(...await archive(record.run!.runId, record.run!.eventSequence))
        if (events.length > 50000) throw new AgentChatError('AGENT_CHAT_TRACE_TOO_LARGE')
        continue
      }
      let cursor='0'
      let complete=false
      for(let page=0;page<128;page++){
        const chunk=await this.readEventStream(`/api/v1/runs/${record.run!.runId}/events`,cursor,binding)
        this.indexSources(chunk.text, record.run!.runId)
        const parsed=parseRunEvents(chunk.text,cursor,chunk.ended,record.run!.runId)
        events.push(...parsed.events)
        if(events.length>50000)throw new AgentChatError('AGENT_CHAT_TRACE_TOO_LARGE')
        if(chunk.ended || BigInt(parsed.cursor)>=BigInt(record.run!.eventSequence)){complete=true;break}
        if(parsed.cursor===cursor)throw new AgentChatError('AGENT_CHAT_TRACE_INCOMPLETE')
        cursor=parsed.cursor
      }
      if(!complete)throw new AgentChatError('AGENT_CHAT_TRACE_TOO_LARGE')
    }
    await this.bound(binding.contextId, history)
    return events
  }

  async source(runId: string, eventSequence: string, messageId?: string): Promise<import('../shared/agent-source.ts').AgentSourceView> {
    await this.load()
    const binding = await this.currentBinding(true)
    this.knownRun(uuid(runId), binding)
    const target = BigInt(decimal(eventSequence))
    if (messageId !== undefined) text(messageId, 512)
    if (target < 1n) invalid()
    // Seek to this exact receipt using the durable SSE cursor, rather than re-reading
    // all earlier tool results. No model request or new database lookup is performed.
    if (this.deps.readSource) {
      const source = await this.deps.readSource([runId], messageId, eventSequence)
      await this.bound(binding.contextId, true); this.knownRun(runId, binding)
      return this.sourceTarget(source, binding)
    }
    const chunk = await this.readEventStream(`/api/v1/runs/${runId}/events`, (target - 1n).toString(), binding)
    await this.bound(binding.contextId, true)
    this.knownRun(runId, binding)
    const source = sourceFromRunEvents(chunk.text, eventSequence, messageId)
    if (source) {
      return { ...this.sourceTarget(source, binding), readCoverage: this.sourceCoverage([runId], source.conversationId) }
    }
    throw new AgentChatError('AGENT_CHAT_SOURCE_UNAVAILABLE')
  }

  private sourceTarget(source: import('../shared/agent-source.ts').AgentSourceView, binding: AgentChatBinding): import('../shared/agent-source.ts').AgentSourceView {
      const anchor = source.messages[source.anchorIndex], accountId = binding.selectedAccountId
      const serverId = anchor?.serverId ? BigInt.asUintN(64, BigInt(anchor.serverId)).toString() : undefined
      const target = accountId && anchor?.id && /^msg-[a-f0-9]{64}$/.test(anchor.id) && anchor.at !== undefined
        ? { id: anchor.id, accountId, conversationId: source.conversationId, sentAtUnixMs: String(anchor.at), senderId: anchor.senderId || '', text: '', sourceType: '', exactIdentity: true, ...(serverId && serverId !== '0' ? { serverId } : {}) } : undefined
      return { ...source, ...(target ? { target, serverId: anchor?.serverId } : {}) }
  }

  async workNotes(runId: string, eventSequence: string, cursor?: string): Promise<import('../shared/agent-work-notes.ts').AgentWorkNotesPage> {
    await this.load()
    const binding = await this.currentBinding(true)
    this.knownRun(uuid(runId), binding)
    const sequence = decimal(eventSequence)
    if (BigInt(sequence) < 1n || cursor !== undefined && (typeof cursor !== 'string' || !/^(0|[1-9]\d{0,6}):(0|[1-9]\d{0,8})$/.test(cursor))) invalid()
    if (this.deps.readWorkNotes) {
      const notes = await this.deps.readWorkNotes(runId, sequence, cursor)
      await this.bound(binding.contextId, true); this.knownRun(runId, binding)
      return notes
    }
    const replay = new WorkNotesReplay(sequence)
    for (let page = 0; page < 128; page++) {
      const before = replay.cursor
      const chunk = await this.readEventStream(`/api/v1/runs/${runId}/events`, before, binding)
      await this.bound(binding.contextId, true)
      this.knownRun(runId, binding)
      replay.accept(chunk.text)
      if (replay.result) return pageWorkNotes(replay.result, cursor)
      if (chunk.ended || replay.cursor === before) break
    }
    throw new AgentChatError('AGENT_CHAT_WORK_NOTES_UNAVAILABLE')
  }

  private indexSources(stream: string, runId: string) {
    let index = this.sourceIndex.get(runId)
    if (!index) { index = new Map(); this.sourceIndex.set(runId, index) }
    for (const ref of sourceRefsFromRunEvents(stream, runId)) {
      if (ref.contextRank >= (index.get(ref.messageId!)?.contextRank ?? -1)) index.set(ref.messageId!, ref)
      while (index.size > 4096) index.delete(index.keys().next().value!)
    }
    while (this.sourceIndex.size > 256) this.sourceIndex.delete(this.sourceIndex.keys().next().value!)
    const coverage = sourceReadRangesFromRunEvents(stream)
    if (coverage.recorded) {
      let entry = this.sourceReads.get(runId)
      if (!entry) { entry = { recorded: true, ranges: new Map() }; this.sourceReads.set(runId, entry) }
      for (const range of coverage.ranges) entry.ranges.set(JSON.stringify(range), range)
      while (entry.ranges.size > 32768) entry.ranges.delete(entry.ranges.keys().next().value!)
      while (this.sourceReads.size > 256) this.sourceReads.delete(this.sourceReads.keys().next().value!)
    }
  }

  private sourceCoverage(runs: string[], conversationId: string) {
    const ranges = runs.flatMap(id => [...this.sourceReads.get(id)?.ranges.values() ?? []])
      .filter(range => range.conversationId === conversationId).map(({ conversationId: _, ...range }) => range)
    return { recorded: ranges.length > 0, ranges }
  }

  async sourceMessage(runId: string, messageId: string): Promise<import('../shared/agent-source.ts').AgentSourceView> {
    await this.load(); const binding = await this.currentBinding(true)
    text(messageId, 512)
    const runs: string[] = [], seen = new Set<string>()
    let current: string | undefined = uuid(runId)
    while (current) {
      if (seen.has(current) || runs.length >= 64) throw new AgentChatError('AGENT_CHAT_TRACE_INVALID')
      const record = this.knownRun(current, binding)
      seen.add(current); runs.push(current); current = record.resumeFromRunId
    }
    if (this.deps.readSource) {
      const source = await this.deps.readSource(runs, messageId)
      await this.bound(binding.contextId, true); this.knownRun(runId, binding)
      return this.sourceTarget(source, binding)
    }
    const locate = () => runs.map(id => this.sourceIndex.get(id)?.get(messageId)).find(Boolean)
    let ref:AgentSourceRef|undefined = locate()
    const short=/^ref:m[1-9][0-9]{0,4}$/.test(messageId)
    if(!ref&&short)ref=await this.shortSource(runs,messageId,binding)
    if (!ref&&!short) { await this.trace(runId); ref = locate() }
    await this.bound(binding.contextId, true)
    if (!ref) throw new AgentChatError('AGENT_CHAT_SOURCE_UNAVAILABLE')
    let view = await this.source(ref.runId, ref.eventSequence, ref.messageId??messageId)
    // A short alias identifies the original message, while its later transcript
    // may be the receipt with readable content. Verify the conversation before
    // using that receipt; equal IDs alone never merge different message routes.
    if (short && ref.messageId) {
      const transcript = runs.map(id => this.sourceIndex.get(id)?.get(ref!.messageId!)).find(candidate => candidate?.contextRank === 3)
      if (transcript && (transcript.runId !== ref.runId || transcript.eventSequence !== ref.eventSequence)) {
        const updated = await this.source(transcript.runId, transcript.eventSequence, transcript.messageId)
        if (updated.conversationId === view.conversationId && updated.messages[updated.anchorIndex]?.transcription) view = updated
      }
    }
    return { ...view, readCoverage: this.sourceCoverage(runs, view.conversationId) }
  }

  private async shortSource(runs:string[],reference:string,binding:AgentChatBinding):Promise<AgentSourceRef|undefined>{
    if(Number(reference.slice(5))>50000)return
    const owner=runs[0]!,cached=this.shortSources.get(owner)?.get(reference)
    if(cached)return cached
    const replay=new SourceMessageReferenceReplay(reference)
    for(const [index,id] of [...runs].reverse().entries()){
      if(index&&!replay.result&&!replay.nextRun())return
      const status=await this.request(`/api/v1/runs/${id}/result`,{binding})
      requireStatus(status.status,[200,202])
      const frontier=(status.status===202?parseRun(status.value,id):parseResult(status.value,id)).eventSequence
      let cursor='0'
      for(let page=0;page<128;page++){
        const chunk=await this.readEventStream(`/api/v1/runs/${id}/events`,cursor,binding)
        await this.bound(binding.contextId)
        this.indexSources(chunk.text,id);replay.accept(chunk.text,id)
        // Keep indexing through the frontier after resolving an alias, so a
        // transcript in a later event page is not hidden by its old placeholder.
        const parsed=parseRunEvents(chunk.text,cursor,chunk.ended,id)
        if(chunk.ended||BigInt(parsed.cursor)>=BigInt(frontier))break
        if(parsed.cursor===cursor)return
        cursor=parsed.cursor
      }
    }
    if(replay.result){
      let cache=this.shortSources.get(owner);if(!cache){cache=new Map();this.shortSources.set(owner,cache)}
      cache.set(reference,replay.result)
      while(cache.size>4096)cache.delete(cache.keys().next().value!)
      while(this.shortSources.size>256)this.shortSources.delete(this.shortSources.keys().next().value!)
      return replay.result
    }
  }

  async readRun(runId: string): Promise<AgentChatRun> {
    await this.load()
    const owner = this.knownRun(uuid(runId), await this.currentBinding())
    return this.serial(`request:${owner.requestId}`, async () => {
      const binding = await this.currentBinding(); const record = this.knownRun(uuid(runId), binding)
      return this.readRunNow(record, binding)
    })
  }

  /** Same event tally used by the UI, available while a development run is live. */
  async progress(runId: string): Promise<AgentReplyStats> {
    await this.load()
    const binding=await this.currentBinding(),record=this.knownRun(uuid(runId),binding)
    return replyStats(this.tallyOf(runId),record.run!,binding.model,binding.modelProfile?.contextWindow)
  }

  cancel(runId: string, partialText?: string): Promise<AgentChatRun> {
    // A slow result/statistics read must never delay cancellation, even for the same run.
    return this.serial(`cancel:${runId}`, async () => {
      const binding = await this.currentBinding(); const record = this.knownRun(uuid(runId), binding)
      if (record.cancelId || TERMINAL.has(record.run!.state)) return this.readRunNow(record, binding)
      const pending = this.pendingPrompts.get(record.requestId)
      if (pending && partialText !== undefined) pending.partial = text(partialText, 256 * 1024, true)
      const cancelId = uuid(this.deps.randomId())
      await this.updateRequest(record.requestId, { cancelId })
      try {
        const response = await this.request(`/api/v1/runs/${runId}:cancel`, { method: 'POST', idempotencyKey: cancelId, binding, body: { reason_code: 'user_requested' } })
        requireStatus(response.status, [202])
        const run = parseRun(response.value, runId)
        await this.updateRequest(record.requestId, { run })
        await this.bound(binding.contextId)
        return run
      } catch { throw new AgentChatError('AGENT_CHAT_CANCEL_READBACK_ONLY') }
    })
  }

  /**
   * One model turn whose reply must match `schema` (an AI 总结 card): no tools, no
   * thread and no memory, so it never shows in or shapes the chat. The caller keeps
   * the run id; `requestId` makes a repeated submit return the same run.
   */
  async structured(input: { requestId: string; system: string; prompt: string; schemaId: string; schema: Record<string, unknown>; answerDepth?: AgentAnswerDepth; reasoningEffort?: AgentReasoningEffort }): Promise<{ run: AgentChatRun; model?: string }> {
    if (input.answerDepth !== undefined && !(AGENT_ANSWER_DEPTHS as readonly unknown[]).includes(input.answerDepth)) throw new AgentChatError('AGENT_CHAT_REQUEST_INVALID')
    if (input.reasoningEffort !== undefined && !(AGENT_REASONING_EFFORTS as readonly unknown[]).includes(input.reasoningEffort)) throw new AgentChatError('AGENT_CHAT_REQUEST_INVALID')
    const binding = await this.currentBinding()
    if (!binding.ready || binding.mode === 'off') throw new AgentChatError('AGENT_CHAT_NOT_CONFIGURED')
    const requestId = uuid(input.requestId)
    const response = await this.request('/api/v1/agent/runs', { method: 'POST', idempotencyKey: requestId, binding,
      body: { conversation_id: hash({ structured: input.schemaId, requestId }), agent_profile_id: binding.profileId,
        messages: [{ role: 'system', parts: [{ type: 'text', text: input.system }, ...(input.answerDepth === 'detailed'
          ? [{ type: 'data', schema_id: 'alpha.agent.response_options.v1', data: { answer_depth: input.answerDepth } }] : [])] }, { role: 'user', parts: [{ type: 'text', text: input.prompt }] }],
        ...(input.reasoningEffort !== undefined ? { reasoning_effort: input.reasoningEffort } : {}),
        enabled_tools: [], structured_output: { schema_id: input.schemaId, json_schema: input.schema } } })
    const rejectedCode = knownRejection(response, true)
    if (rejectedCode) throw new AgentChatError(rejectedCode)
    requireStatus(response.status, [202])
    return { run: parseAccepted(response.value), ...(binding.model ? { model: binding.model } : {}) }
  }

  /** The current state of a `structured` run, with its reply text once it completed. */
  async structuredResult(runId: string, withStats = false): Promise<AgentChatRun> {
    const id = uuid(runId)
    const binding = await this.currentBinding()
    const response = await this.request(`/api/v1/runs/${id}/result`, { binding })
    requireStatus(response.status, [200, 202])
    const run = response.status === 202 ? parseRun(response.value, id) : parseResult(response.value, id)
    if (withStats && TERMINAL.has(run.state)) {
      const stats = this.finishedStats.get(id) ?? await this.collectStats(binding, run)
      await this.bound(binding.contextId)
      return { ...run, stats }
    }
    await this.bound(binding.contextId)
    return run
  }

  async approvals(runId: string): Promise<AgentToolApproval[]> {
    await this.load()
    const binding = await this.currentBinding(); this.knownRun(uuid(runId), binding)
    const response = await this.request(`/api/v1/agent/runs/${runId}/approvals`)
    requireStatus(response.status, [200])
    const row = fields(response.value, ['records'])
    if (!Array.isArray(row.records) || row.records.length > 256) invalid()
    const records = row.records.map(value => parseApproval(value).record)
    if (records.some(record => record.runId !== runId) || new Set(records.map(record => record.approvalId)).size !== records.length) invalid()
    await this.bound(binding.contextId)
    // A decision this client never sent was made by the user's standing rule.
    const mine = new Set(this.journal.decisions.map(decision => decision.decisionId))
    return records.map(record => record.decisionId && !mine.has(record.decisionId) ? { ...record, automatic: true } : record)
  }

  async inspectApproval(approvalId: string): Promise<AgentToolApprovalView> {
    await this.load()
    const binding = await this.currentBinding()
    const result = await this.getApproval(uuid(approvalId))
    this.knownRun(result.record.runId, binding)
    await this.bound(binding.contextId)
    for (const [key, view] of this.views) if (view.expiresAt < this.deps.now()) this.views.delete(key)
    if (this.views.size >= 128) throw new AgentChatError('AGENT_CHAT_APPROVAL_VIEW_LIMIT')
    const viewId = uuid(this.deps.randomId())
    this.views.set(viewId, { contextId: binding.contextId, scopeKey: binding.scopeKey, record: result.record, expiresAt: this.deps.now() + 5 * 60_000 })
    const prior = this.journal.decisions.find(record => record.approvalId === approvalId && ownsAgentHistoryRange(binding, record.scopeKey))
    const sideEffect = this.catalogCache?.contextId === binding.contextId ? this.catalogCache.catalog.tools.find(tool => tool.name === result.record.toolName)?.sideEffect : undefined
    return { ...result, viewId, ...(sideEffect ? { sideEffect } : {}), ...(prior ? { decision: decisionResult(prior, result.record) } : {}) }
  }

  decide(value: unknown): Promise<AgentApprovalDecision> {
    const input = fields(value, ['viewId', 'approve'], ['remember']); const viewId = uuid(input.viewId)
    if (typeof input.approve !== 'boolean' || (input.remember !== undefined && typeof input.remember !== 'boolean')) throw new AgentChatError('AGENT_CHAT_APPROVAL_INVALID')
    const approve = input.approve
    const remember = input.remember === true && approve
    const approvalId = this.views.get(viewId)?.record.approvalId ?? viewId
    return this.serial(`approval:${approvalId}`, async () => {
      const view = this.views.get(viewId)
      if (!view || view.expiresAt < this.deps.now()) throw new AgentChatError('AGENT_CHAT_APPROVAL_VIEW_REQUIRED')
      const binding = await this.bound(view.contextId)
      if (!binding.ready || binding.mode !== 'agent') throw new AgentChatError('AGENT_CHAT_APPROVAL_DISABLED')
      this.knownRun(view.record.runId, binding)
      const previous = this.journal.decisions.find(row => row.approvalId === view.record.approvalId)
      if (previous && !previous.rejectedCode) {
        const result = await this.readDecision(previous) // Unknown outcomes are always read-only.
        await this.bound(view.contextId)
        return result
      }
      if (view.record.state !== 'pending' || BigInt(view.record.expiresAt) <= BigInt(this.deps.now())) throw new AgentChatError('AGENT_CHAT_APPROVAL_EXPIRED')
      if (!previous && this.journal.decisions.length >= MAX_RECORDS) throw new AgentChatError('AGENT_CHAT_JOURNAL_CAPACITY')
      // 总是允许: later calls of this tool (in this reply too) stop asking; this one still needs its decision.
      if (remember) {
        if (!this.deps.allowTool) throw new AgentChatError('AGENT_CHAT_APPROVAL_INVALID')
        try { await this.deps.allowTool(view.record.toolName) } catch { throw new AgentChatError('AGENT_CHAT_TOOL_POLICY_FAILED') }
      }
      const decision: DecisionRecord = { approvalId: view.record.approvalId, runId: view.record.runId, scopeKey: view.scopeKey,
        decisionId: previous?.decisionId ?? uuid(this.deps.randomId()), approve, argumentsSha256: view.record.argumentsSha256, revision: view.record.revision }
      await this.mutateJournal(journal => {
        if (!previous && journal.decisions.length >= MAX_RECORDS) throw new AgentChatError('AGENT_CHAT_JOURNAL_CAPACITY')
        return { ...journal, decisions: previous ? journal.decisions.map(row => row.approvalId === decision.approvalId ? decision : row) : [...journal.decisions, decision] }
      })
      try {
        await this.bound(view.contextId)
        const response = await this.request(`/api/v1/agent/approvals/${decision.approvalId}/decision`, { method: 'POST', binding,
          body: { decision_id: decision.decisionId, expected_revision: decision.revision, arguments_sha256: decision.argumentsSha256, approve } })
        const rejectedCode = knownRejection(response, false)
        if (rejectedCode) {
          await this.mutateJournal(journal => ({ ...journal, decisions: journal.decisions.map(row => row.approvalId === decision.approvalId ? { ...decision, rejectedCode } : row) }))
          return { outcome: 'rejected', decisionId: decision.decisionId, errorCode: rejectedCode }
        }
        requireStatus(response.status, [200])
        const record = parseApproval(response.value, true).record
        await this.bound(view.contextId)
        return decisionResult(decision, record)
      } catch (error) {
        if (beforeSend(error)) {
          await this.mutateJournal(journal => ({ ...journal, decisions: journal.decisions.map(row => row.approvalId === decision.approvalId ? { ...decision, rejectedCode: error.code } : row) }))
          return { outcome: 'rejected', decisionId: decision.decisionId, errorCode: error.code }
        }
        return { outcome: 'unknown', decisionId: decision.decisionId }
      }
    })
  }

  /** Puts the binding's approval rule on the Gateway before a run is created. */
  private async applyToolPolicy(binding: AgentChatBinding): Promise<void> {
    const policy = binding.toolPolicy!
    let status: number
    try {
      status = (await this.request('/api/v1/agent/tool-policy', { method: 'PUT', binding,
        body: { mode: policy.toolApproval, approved_tools: policy.approvedTools } })).status
    } catch (error) {
      if (beforeSend(error)) throw error
      throw new AgentChatError('AGENT_CHAT_TOOL_POLICY_FAILED')
    }
    if (status !== 200) throw new AgentChatError('AGENT_CHAT_TOOL_POLICY_FAILED')
  }

  private async preparePictures(images: readonly Uint8Array[]): Promise<Array<{ mimeType: string; data: string }>> {
    if (!images.length) return []
    if (!this.deps.prepareImage) throw new AgentChatError('AGENT_CHAT_IMAGE_INPUT_DISABLED')
    const pictures: Array<{ mimeType: string; data: string }> = []
    for (const image of images) {
      try { pictures.push(await this.deps.prepareImage(image)) } catch { throw new AgentChatError('AGENT_CHAT_IMAGE_UNSUPPORTED') }
    }
    if (pictures.some(picture => !/^image\/(?:jpeg|png|gif|webp)$/.test(picture.mimeType) || !/^[A-Za-z0-9+/]+={0,2}$/.test(picture.data))) throw new AgentChatError('AGENT_CHAT_IMAGE_UNSUPPORTED')
    if (pictures.reduce((total, picture) => total + picture.data.length, 0) > MAX_IMAGE_PAYLOAD_CHARS) throw new AgentChatError('AGENT_CHAT_IMAGES_TOO_LARGE')
    return pictures
  }

  private async cachedTools(contextId: string): Promise<AgentChatCatalog> {
    const cached = this.catalogCache
    if (cached && cached.contextId === contextId && this.deps.now() - cached.at < 60_000) return cached.catalog
    const catalog = await this.tools(contextId)
    this.catalogCache = { contextId, at: this.deps.now(), catalog }
    return catalog
  }
  private async readHistory(binding: AgentChatBinding, scope: ThreadScope, limit: number, before?: string): Promise<AgentChatHistory> {
    const query = new URLSearchParams({ profile_id: binding.profileId, kind: scope.kind, limit: String(limit) })
    if ('value' in scope) query.set('value', scope.value)
    if (before !== undefined) query.set('before', before)
    const response = await this.request(`/api/v1/agent/memory/history?${query}`, { binding, readOnly: true, history: true })
    requireStatus(response.status, [200])
    return parseHistory(response.value)
  }
  private async readThreadHistory(binding: AgentChatBinding, threadId: string, before?: string): Promise<AgentChatHistory> {
    if (!binding.historyAccountIds || binding.historyAccountIds.length < 2) return this.readHistory(binding, threadScope(binding, threadId), 50, before)
    // A registration change never rewrites ciphertext/AAD, message IDs or old Run authority.
    const messages = new Map<string, AgentChatHistory['messages'][number]>()
    let pages = 0, scopeId: string | null = null
    for (const scope of agentHistoryScopes(binding)) {
      let cursor: string | undefined
      const seen = new Set<string>()
      for (;;) {
        if (++pages > 256) throw new AgentChatError('AGENT_CHAT_HISTORY_INCOMPLETE')
        const page = await this.readHistory(binding, threadScope({ ...binding, scope }, threadId), 50, cursor)
        scopeId ??= page.scopeId
        for (const message of page.messages) messages.set(message.id, message)
        if (!page.hasMore) break
        if (!page.nextCursor || seen.has(page.nextCursor)) throw new AgentChatError('AGENT_CHAT_HISTORY_INCOMPLETE')
        seen.add(page.nextCursor); cursor = page.nextCursor
      }
    }
    let complete = [...messages.values()].sort((a,b) => Number(a.createdAt) - Number(b.createdAt) || a.id.localeCompare(b.id))
    if (before !== undefined) {
      const index = complete.findIndex(message => message.id === before)
      if (index < 0) throw new AgentChatError('AGENT_CHAT_HISTORY_INCOMPLETE')
      complete = complete.slice(0, index)
    }
    await this.bound(binding.contextId, true)
    return { scopeId, messages: complete, hasMore: false, nextCursor: null }
  }
  private async removeTranscript(binding: AgentChatBinding, threadId: string): Promise<void> {
    for (const scope of agentHistoryScopes(binding)) {
      const { scopeId } = await this.readHistory(binding, threadScope({ ...binding, scope }, threadId), 1)
      if (!scopeId) continue
      if (!this.deps.deleteTranscript) throw new AgentChatError('AGENT_CHAT_MEMORY_UNAVAILABLE')
      try { await this.deps.deleteTranscript(scopeId, binding.profileId) } catch { throw new AgentChatError('AGENT_CHAT_THREAD_DELETE_FAILED') }
    }
  }
  private async memoryRange(contextId: string): Promise<[AgentUserMemoryPort, string]> {
    const binding = await this.bound(contextId)
    if (!binding.persistentMemory || !this.deps.memory) throw new AgentChatError('AGENT_CHAT_MEMORY_DISABLED')
    return [this.deps.memory, binding.scopeKey]
  }

  private async readDecision(decision: DecisionRecord): Promise<AgentApprovalDecision> {
    try { return decisionResult(decision, (await this.getApproval(decision.approvalId)).record) }
    catch { return { outcome: 'unknown', decisionId: decision.decisionId } }
  }
  private async getApproval(approvalId: string): Promise<{ record: AgentToolApproval; arguments: Record<string, unknown> }> {
    const response = await this.request(`/api/v1/agent/approvals/${approvalId}`)
    requireStatus(response.status, [200])
    const result = parseApproval(response.value, true)
    if (result.record.approvalId !== approvalId || !result.arguments) invalid()
    return { record: result.record, arguments: result.arguments }
  }
  private async readRequestNow(record: RequestRecord, binding: AgentChatBinding): Promise<AgentChatRequest> {
    if (record.rejectedCode) return projectRequest(record)
    const thread = { ...(record.threadId ? { threadId: record.threadId } : {}), ...(record.resumeFromRunId ? {resumedFromRunId:record.resumeFromRunId} : {}) }
    if (record.run) return { requestId: record.requestId, ...thread, outcome: 'accepted', run: await this.readRunNow(record, binding) }
    const response = await this.request(record.resumeFromRunId ? `/api/v1/agent/runs/${record.resumeFromRunId}/resume` : `/api/v1/agent/requests/${record.requestId}`)
    if (response.status === 404) return { requestId: record.requestId, ...thread, outcome: 'unknown' }
    requireStatus(response.status, [200])
    const run = parseAccepted(response.value)
    await this.updateRequest(record.requestId, { run })
    await this.bound(binding.contextId)
    return { requestId: record.requestId, ...thread, outcome: 'accepted', run: await this.readRunNow({ ...record, run }, binding) }
  }
  private async readRunNow(record: RequestRecord, binding: AgentChatBinding): Promise<AgentChatRun> {
    const id = record.run!.runId
    const justEnded = !TERMINAL.has(record.run!.state)
    const streamed = this.tallies.has(id)
    const response = await this.request(`/api/v1/runs/${id}/result`)
    requireStatus(response.status, [200, 202])
    let run = response.status === 202 ? parseRun(response.value, id) : parseResult(response.value, id)
    const { text: _text, ...safeRun } = run
    await this.updateRequest(record.requestId, { run: safeRun })
    await this.bound(binding.contextId)
    const current = this.knownRequest(record.requestId, binding).run!
    if (current.state !== run.state || BigInt(current.eventSequence) > BigInt(run.eventSequence)) return current
    const pending = this.pendingPrompts.get(record.requestId)
    if(record.resumeFromRunId && record.threadId && !binding.persistentMemory && TERMINAL.has(run.state)){
      const ephemeral=this.ephemeral.get(record.threadId)
      if(ephemeral){
        const continued=run.text ?? (await this.trace(id)).filter((event):event is Extract<import('../shared/agent-chat.ts').AgentRunEvent,{kind:'text'}>=>event.kind==='text').map(event=>event.delta).join('')
        if(continued){
          const message:ChatMessage={role:'assistant',parts:[{type:'text',text:continued}]}
          if(ephemeral.messages.at(-1)?.role==='assistant')ephemeral.messages[ephemeral.messages.length-1]=message
          else ephemeral.messages.push(message)
        }
        ephemeral.interrupted=run.state!=='completed'
      }
    }
    const ephemeral = pending && !binding.persistentMemory ? this.ephemeral.get(pending.threadId) : undefined
    if (run.state === 'completed' && run.text !== undefined && pending?.contextId === binding.contextId && !this.completedPrompts.has(record.requestId)) {
      if (ephemeral) {
        ephemeral.messages.push(pending.message, { role: 'assistant', parts: [{ type: 'text', text: run.text }] })
        ephemeral.interrupted = false
        // Retain a bounded, explicitly sent window only; it never enters the journal.
        while (ephemeral.messages.length > 24 || Buffer.byteLength(JSON.stringify(ephemeral.messages)) > 256 * 1024) ephemeral.messages.splice(0, 2)
      }
      if (binding.persistentMemory && this.deps.memory && !pending.skipMemoryReview && !this.deps.freezeMemoryForEvaluation) {
        // Memory upkeep runs beside the chat; its outcome shows in the memory panel only.
        void this.deps.memory.review(binding.scopeKey, binding.settingsRevision, { userText: pending.prompt, assistantText: run.text, at: this.deps.now() }).catch(() => undefined)
      }
      this.completedPrompts.add(record.requestId)
      this.pendingPrompts.delete(record.requestId)
    }
    if (TERMINAL.has(run.state) && run.state !== 'completed' && pending && ephemeral && !this.completedPrompts.has(record.requestId)) {
      // Settled once: the question, and the reply text streamed before the stop, stay in the window for the next message.
      ephemeral.messages.push(pending.message, ...(pending.partial ? [{ role: 'assistant' as const, parts: [{ type: 'text' as const, text: pending.partial }] }] : []))
      while (ephemeral.messages.length > 24 || Buffer.byteLength(JSON.stringify(ephemeral.messages)) > 256 * 1024) ephemeral.messages.splice(0, 2)
      ephemeral.interrupted = true
      this.completedPrompts.add(record.requestId)
    }
    if (!TERMINAL.has(run.state)) return run
    const naming = this.pendingThreadNames.get(run.runId)
    if (naming) {
      this.pendingThreadNames.delete(run.runId)
      if (run.state === 'completed') setImmediate(() => { void this.deps.threads.get(naming.binding.scopeKey, naming.threadId).then(thread => thread && this.nameThread(naming.binding, naming.threadId, naming.prompt)).catch(() => undefined) })
    }
    this.pendingPrompts.delete(record.requestId)
    await this.settleQuestion(binding, record, run)
    // A transient event read must not leave an already finished reply without
    // figures forever. Later reads retry the missing tally; cached ones are free.
    const cachedStats = this.finishedStats.get(id)
    const stats = cachedStats ?? await this.collectStats(binding,run).catch(() => undefined)
    await this.bound(binding.contextId)
    const taskStats=stats&&record.resumeFromRunId?await this.collectTaskStats(record,binding,run,stats):undefined
    await this.bound(binding.contextId)
    if(stats&&(!cachedStats||justEnded||streamed||taskStats))await this.keepReplyStats(record,binding,run,taskStats??stats,justEnded||streamed)
    await this.bound(binding.contextId)
    if (!this.deps.readOnlyHistory && this.deps.historyCache && record.threadId && binding.persistentMemory && !this.cachedFinished.has(id)) {
      this.cachedFinished.add(id)
      void this.history(binding.contextId, record.threadId).catch(() => this.cachedFinished.delete(id))
    }
    return stats ? { ...run, stats,...(taskStats?{taskStats}:{}) } : run
  }
  private tallyOf(runId: string): RunTally {
    let tally = this.tallies.get(runId)
    if (!tally) {
      // Known run identities are bounded by the journal. Keep every active run's
      // counters; evicting at 16 loses usage when more conversations stream together.
      tally = emptyRunTally(); this.tallies.set(runId, tally)
    }
    return tally
  }
  /** Counts whatever events were not watched, then keeps a saved reply's figures with its thread. */
  private collectStats(binding: AgentChatBinding, run: AgentChatRun): Promise<AgentReplyStats> {
    return this.serial(`stats:${run.runId}`,async()=>{
    await this.bound(binding.contextId)
    const cached=this.finishedStats.get(run.runId);if(cached)return cached
    const tally = this.tallyOf(run.runId)
    const last = BigInt(run.eventSequence)
    for (let round = 0; round < 64 && tally.cursor < last; round++) {
      const before = tally.cursor
      const chunk = await this.readEventStream(`/api/v1/runs/${run.runId}/events`, before.toString())
      tallyRunEvents(tally, chunk.text)
      this.keepDisplay(run.runId, before.toString(), parseRunEvents(chunk.text, before.toString(), chunk.ended, run.runId))
      await this.bound(binding.contextId)
      if (tally.cursor === before) break
    }
    if(tally.cursor<last)throw new AgentChatError('AGENT_CHAT_STATS_INCOMPLETE')
    this.tallies.delete(run.runId)
    const stats = replyStats(tally, run, binding.model, binding.modelProfile?.contextWindow)
    if (this.finishedStats.size >= 16) this.finishedStats.delete(this.finishedStats.keys().next().value!)
    this.finishedStats.set(run.runId, stats)
    return stats
    })
  }
  private async collectTaskStats(record:RequestRecord,binding:AgentChatBinding,run:AgentChatRun,raw:AgentReplyStats):Promise<AgentReplyStats>{
    const cached=this.taskFigures.get(run.runId);if(cached?.raw===raw&&cached.scopeKey===binding.scopeKey)return cached.stats
    const segments:TaskStatSegment[]=[{runId:run.runId,stats:raw}],visited=new Set([run.runId]);let next=record.resumeFromRunId,complete=true
    while(next&&segments.length<MAX_TASK_SEGMENTS){
      if(visited.has(next)){complete=false;break}visited.add(next)
      let ancestor:RequestRecord
      try{ancestor=this.knownRun(next,binding);if(ancestor.threadId!==record.threadId)throw new AgentChatError('AGENT_CHAT_RUN_NOT_OWNED')}
      catch{segments.push({runId:next});complete=false;break}
      let stats=this.finishedStats.get(next)
      if(!stats)try{
        await this.bound(binding.contextId)
        const response=await this.request(`/api/v1/runs/${next}/result`);requireStatus(response.status,[200,202])
        await this.bound(binding.contextId)
        const old=response.status===202?parseRun(response.value,next):parseResult(response.value,next)
        if(TERMINAL.has(old.state))stats=await this.collectStats(binding,old)
      }catch{await this.bound(binding.contextId);complete=false}
      segments.push({runId:next,...(stats?{stats}:{})});next=ancestor.resumeFromRunId
    }
    if(next&&segments.length>=MAX_TASK_SEGMENTS)complete=false
    const stats=aggregateTaskStats(segments.reverse(),complete)
    if(stats.taskScope?.complete){if(this.taskFigures.size>=16)this.taskFigures.delete(this.taskFigures.keys().next().value!);this.taskFigures.set(run.runId,{raw,scopeKey:binding.scopeKey,stats})}
    return stats
  }
  private async keepReplyStats(record:RequestRecord,binding:AgentChatBinding,run:AgentChatRun,stats:AgentReplyStats,justEnded:boolean):Promise<void>{
    if (run.state !== 'failed' && run.state !== 'canceled' && binding.persistentMemory && record.threadId) {
      const known=(await this.deps.threads.replies(binding.scopeKey,record.threadId)).find(reply=>reply.runId===run.runId)
      await this.bound(binding.contextId)
      if(known){await this.deps.threads.recordReply(binding.scopeKey,record.threadId,{...known,stats});return}
      // A retry may see a run that was already terminal. Match its explicit
      // identity; only the first settlement may attach a legacy untagged reply.
      const pair = (await this.readHistory(binding, threadScope(binding, record.threadId), 2)).messages
      const reply = pair.at(-1), user = pair.at(-2)
      await this.bound(binding.contextId)
      if (reply?.role === 'assistant' && (reply.runId === run.runId || justEnded && !reply.runId)) await this.deps.threads.recordReply(binding.scopeKey, record.threadId, { id: reply.id, runId: run.runId, stats, ...(user?.role === 'user' ? { userId: user.id } : {}) })
    }
  }
  /** A finished run saved its turn in the Engine, so the kept question retires; a failed or stopped one stays with its thread. */
  private async settleQuestion(binding: AgentChatBinding, record: RequestRecord, run: AgentChatRun): Promise<void> {
    if (!binding.persistentMemory || !record.threadId) return
    const unanswered = run.state === 'failed' || run.state === 'canceled'
    await this.deps.threads.resolveAsked(binding.scopeKey, record.threadId, record.requestId,
      unanswered ? { state: run.state === 'canceled' ? 'canceled' : 'failed', ...(run.errorCode ? { errorCode: run.errorCode } : {}) } : null).catch(() => undefined)
  }
  /** Reads back runs that ended while nothing was watching them, e.g. across a restart. Recovery is GET-only. */
  private async settleStaleQuestions(binding: AgentChatBinding, threadId: string): Promise<void> {
    for (const turn of await this.deps.threads.asked(binding.scopeKey, threadId)) {
      if (turn.state !== 'pending') continue
      await this.serial(`request:${turn.requestId}`, async () => {
        const record = this.journal.requests.find(row => row.requestId === turn.requestId && ownsAgentHistoryRange(binding, row.scopeKey))
        if (!record || record.rejectedCode) await this.deps.threads.resolveAsked(binding.scopeKey, threadId, turn.requestId, record ? null : { state: 'failed' })
        else if (record.run && TERMINAL.has(record.run.state)) await this.settleQuestion(binding, record, record.run)
        else if (record.run && this.deps.historyRun) {
          const run = await this.deps.historyRun(record.run.runId)
          await this.bound(binding.contextId, true)
          if (run.runId !== record.run.runId) throw new AgentChatError('AGENT_CHAT_TRACE_INVALID')
          const { text: _text, ...safeRun } = run
          await this.updateRequest(record.requestId, { run: safeRun })
          if (TERMINAL.has(run.state)) await this.settleQuestion(binding, record, run)
        } else if (record.run) await this.readRunNow(record, binding)
      }).catch(error => { if (this.deps.historyRun) throw error })
    }
  }
  private knownRequest(id: string, binding: AgentChatBinding): RequestRecord {
    const found = this.journal.requests.find(record => record.requestId === id && ownsAgentHistoryRange(binding, record.scopeKey))
    if (!found) throw new AgentChatError('AGENT_CHAT_REQUEST_NOT_OWNED')
    return found
  }
  private knownRun(id: string, binding: AgentChatBinding): RequestRecord {
    const found = this.journal.requests.find(record => record.run?.runId === id && ownsAgentHistoryRange(binding, record.scopeKey))
    if (!found) throw new AgentChatError('AGENT_CHAT_RUN_NOT_OWNED')
    return found
  }
  private async updateRequest(id: string, update: Partial<RequestRecord>): Promise<void> {
    await this.mutateJournal(journal => {
      const before = journal.requests.find(record => record.requestId === id)
      if (!before) throw new AgentChatError('AGENT_CHAT_REQUEST_NOT_OWNED')
      const next = { ...before, ...update }
      // Cancel/read responses can arrive out of order. Never regress a persisted run.
      if (before.run && next.run && (BigInt(before.run.eventSequence) > BigInt(next.run.eventSequence)
        || (TERMINAL.has(before.run.state) && before.run.state !== next.run.state)
        || (before.run.state === 'cancel_requested' && next.run.state !== 'cancel_requested' && !TERMINAL.has(next.run.state)))) next.run = before.run
      if (JSON.stringify(before) === JSON.stringify(next)) return journal
      return { ...journal, requests: journal.requests.map(record => record.requestId === id ? next : record) }
    })
  }
  private appendRequest(record: RequestRecord): Promise<void> {
    return this.mutateJournal(journal => {
      if (journal.requests.length >= MAX_RECORDS) throw new AgentChatError('AGENT_CHAT_JOURNAL_CAPACITY')
      return { ...journal, requests: [...journal.requests, record] }
    })
  }
  /** Thread admission is independent of every other thread. Unknown delivery remains read-only. */
  private async requireIdleThread(binding: AgentChatBinding, threadId: string): Promise<void> {
    const pending = this.journal.requests.filter(record => ownsAgentHistoryRange(binding, record.scopeKey) && record.threadId === threadId
      && !record.rejectedCode && (!record.run || !TERMINAL.has(record.run.state)))
    for (const record of pending) {
      const run = await this.serial(`request:${record.requestId}`, async () => {
        // Archived journals can retain the last running snapshot. Consult the
        // original owner's local status, never the current provider's Gateway.
        if (record.run && this.deps.historyRun) {
          const current = await this.deps.historyRun(record.run.runId)
          await this.bound(binding.contextId)
          if (current.runId !== record.run.runId) throw new AgentChatError('AGENT_CHAT_TRACE_INVALID')
          if (!this.deps.readOnlyHistory) {
            const { text: _text, ...safeRun } = current
            await this.updateRequest(record.requestId, { run: safeRun })
          }
          return current
        }
        if (this.deps.readOnlyHistory) throw new AgentChatError('AGENT_CHAT_THREAD_RUNNING')
        return (await this.readRequestNow(this.knownRequest(record.requestId, binding), binding)).run
      })
      if (!run || !TERMINAL.has(run.state)) throw new AgentChatError('AGENT_CHAT_THREAD_RUNNING')
    }
    await this.bound(binding.contextId)
  }
  private async bound(id: string, readOnly = false): Promise<AgentChatBinding> {
    const binding = await this.currentBinding(readOnly)
    if (binding.contextId !== id) throw new AgentChatError('AGENT_CHAT_CONTEXT_CHANGED')
    return binding
  }
  /**
   * Names a new thread after its first message, from the title a one-shot model run proposes (no tools, no
   * thread, no memory). The title threadTitleOf wrote stays until then, and a title the user has renamed is kept.
   */
  private async nameThread(binding: AgentChatBinding, threadId: string, prompt: string): Promise<void> {
    const question = prompt.replace(/@([^\[\]\r\n]+?)\[[^\]\r\n]+\]/g, '@$1').trim()
    const fallback = threadTitleOf(question)
    const { run } = await this.structured({ requestId: this.deps.randomId(), system: THREAD_TITLE_SYSTEM, prompt: `用户的第一条消息：\n${question.slice(0, 1200)}`,
      schemaId: THREAD_TITLE_SCHEMA_ID, schema: THREAD_TITLE_SCHEMA })
    for (let attempt = 0; attempt < THREAD_TITLE_POLLS; attempt += 1) {
      await new Promise(resolve => setTimeout(resolve, THREAD_TITLE_POLL_MS))
      let result: AgentChatRun
      try { result = await this.structuredResult(run.runId) } catch { continue }
      if (result.state === 'completed') {
        const title = generatedThreadTitle(result.text ?? '')
        const current = title ? await this.deps.threads.get(binding.scopeKey, threadId) : null
        if (title && current?.title === fallback) await this.deps.threads.update(binding.scopeKey, threadId, { title })
        return
      }
      if (THREAD_TITLE_FAILED_STATES.has(result.state)) return
    }
  }

  private ephemeralConversation(threadId: string): { messages: ChatMessage[]; interrupted: boolean } {
    const existing = this.ephemeral.get(threadId)
    if (existing) return existing
    if (this.ephemeral.size >= 64) {
      const idle = [...this.ephemeral.keys()].find(id => ![...this.pendingPrompts.values()].some(pending => pending.threadId === id))
      if (!idle) throw new AgentChatError('AGENT_CHAT_THREAD_LIMIT')
      this.ephemeral.delete(idle)
    }
    const value = { messages: [] as ChatMessage[], interrupted: false }
    this.ephemeral.set(threadId, value)
    return value
  }
  /** Private session-to-session handoff; stateless history remains in RAM. */
  async exportConversation(contextId:string,threadId:string){
    const binding=await this.bound(contextId)
    if(binding.persistentMemory||!validThreadId(threadId)||[...this.pendingPrompts.values()].some(row=>row.threadId===threadId))throw Error('AGENT_CHAT_THREAD_RUNNING')
    return structuredClone(this.ephemeralConversation(threadId))
  }
  async seedConversation(contextId:string,threadId:string,value:{messages:ChatMessage[];interrupted:boolean}){
    const binding=await this.bound(contextId)
    if(binding.persistentMemory||!validThreadId(threadId)||this.ephemeral.has(threadId)||!value||!Array.isArray(value.messages)||value.messages.length>512
      ||typeof value.interrupted!=='boolean'||JSON.stringify(value).length>2*1024*1024
      ||value.messages.some(row=>!row||!['user','assistant'].includes(row.role)||!Array.isArray(row.parts)||row.parts.some(part=>!part||!['text','data'].includes(part.type)
        ||part.type==='text'&&typeof part.text!=='string'||part.type==='data'&&(!['alpha.agent.image.v1','alpha.agent.file.v1','alpha.agent.response_options.v1'].includes(part.schema_id)||!part.data||typeof part.data!=='object'))))throw Error('AGENT_CHAT_REQUEST_INVALID')
    this.ephemeral.set(threadId,structuredClone(value))
  }
  private async currentBinding(readOnly = false): Promise<AgentChatBinding> {
    const binding = await (readOnly && this.deps.readBinding ? this.deps.readBinding() : this.deps.binding())
    if (binding.historyAccountIds) this.deps.threads.setHistoryRanges(binding.scopeKey, agentHistoryRanges(binding))
    if (binding.contextId !== this.contextId) {
      this.contextId = binding.contextId
      this.ephemeral.clear(); this.catalogCache = null
      this.pendingPrompts.clear(); this.completedPrompts.clear(); this.views.clear()
      this.pendingThreadNames.clear()
      this.sourceIndex.clear()
      this.shortSources.clear()
    }
    return binding
  }
  private mutateJournal(change: (journal: Journal) => Journal): Promise<void> {
    // Only short storage transactions share a queue; no network, image preparation or model work here.
    return this.serial('journal', async () => {
      const value = change(this.journal)
      if (value === this.journal) return
      try { await this.deps.store.save(value); this.journal = value }
      catch { throw new AgentChatError('AGENT_CHAT_JOURNAL_WRITE_FAILED') }
    })
  }
  private async load(): Promise<void> {
    if (!this.loading) this.loading = (async () => {
      try {
        const value = await this.deps.store.load()
        if (value === null) return
        const row = fields(value, ['version', 'requests', 'decisions'])
        if (row.version !== 1 || !Array.isArray(row.requests) || !Array.isArray(row.decisions) || row.requests.length > MAX_RECORDS || row.decisions.length > MAX_RECORDS) invalid()
        const requests = row.requests.map(value => {
          const v = fields(value, ['requestId', 'scopeKey', 'fingerprint'], ['threadId', 'run', 'cancelId', 'rejectedCode', 'resumeFromRunId'])
          const result: RequestRecord = { requestId: uuid(v.requestId), scopeKey: digest(v.scopeKey), fingerprint: digest(v.fingerprint) }
          if (v.threadId !== undefined) { if (!validThreadId(v.threadId)) invalid(); result.threadId = v.threadId }
          if (v.run !== undefined) result.run = storedRun(v.run)
          if (v.cancelId !== undefined) result.cancelId = uuid(v.cancelId)
          if (v.resumeFromRunId !== undefined) result.resumeFromRunId = uuid(v.resumeFromRunId)
          if (v.rejectedCode !== undefined) result.rejectedCode = text(v.rejectedCode, 128)
          return result
        })
        const decisions = row.decisions.map(value => {
          const v = fields(value, ['approvalId', 'runId', 'scopeKey', 'decisionId', 'approve', 'argumentsSha256', 'revision'], ['rejectedCode'])
          if (typeof v.approve !== 'boolean') invalid()
          return { approvalId: uuid(v.approvalId), runId: uuid(v.runId), scopeKey: digest(v.scopeKey), decisionId: uuid(v.decisionId), approve: v.approve,
            argumentsSha256: digest(v.argumentsSha256), revision: decimal(v.revision), ...(v.rejectedCode !== undefined ? { rejectedCode: text(v.rejectedCode, 128) } : {}) }
        })
        if (new Set(requests.map(v => v.requestId)).size !== requests.length || new Set(decisions.map(v => v.approvalId)).size !== decisions.length) invalid()
        this.journal = { version: 1, requests, decisions }
      } catch { throw new AgentChatError('AGENT_CHAT_JOURNAL_INVALID') }
    })()
    return this.loading
  }
  private serial<T>(key: string, action: () => Promise<T>): Promise<T> {
    const operation = (this.operations.get(key) ?? Promise.resolve()).catch(() => undefined).then(async () => { await this.load(); return action() })
    this.operations.set(key, operation)
    const release = () => { if (this.operations.get(key) === operation) this.operations.delete(key) }
    void operation.then(release, release)
    return operation
  }
  private async connect(binding?: AgentChatBinding, readOnly = false, gateway = this.gateway): Promise<{ origin: string; bearerToken: string }> {
    let connection: PersonaGatewayConnection
    try {
      const current = readOnly ? gateway.currentConnection?.() : null
      connection = current && binding && current.configurationRevision === binding.runtimeRevision && (current.selectedAccountId ?? null) === binding.selectedAccountId
        ? current : await gateway.getOrStart()
    } catch { throw new AgentChatError('AGENT_CHAT_GATEWAY_UNAVAILABLE') }
    if (binding && (connection.configurationRevision !== binding.runtimeRevision || (connection.selectedAccountId ?? null) !== binding.selectedAccountId)) throw new AgentChatError('AGENT_CHAT_GATEWAY_CONTEXT_CHANGED')
    let base: URL
    try { base = new URL(connection.baseUrl) } catch { throw new AgentChatError('AGENT_CHAT_GATEWAY_INVALID') }
    if (base.protocol !== 'http:' || base.hostname !== '127.0.0.1' || !base.port || base.username || base.password || base.pathname !== '/' || base.search || base.hash
      || !/^[\x21-\x7e]{32,256}$/.test(connection.bearerToken)) throw new AgentChatError('AGENT_CHAT_GATEWAY_INVALID')
    return { origin: base.origin, bearerToken: connection.bearerToken }
  }

  /**
   * Reads what the run's SSE journal holds now, then lets go: replayed events arrive at once and
   * live ones within a short quiet window. The renderer polls again with the returned cursor.
   * While text is flowing a read is handed over 240 ms after its first bytes, so the reply
   * reaches the page several times a second instead of in second-long batches.
   */
  private async readEventStream(path: string, after: string, binding?: AgentChatBinding, flushToolEvents = false): Promise<{ text: string; ended: boolean; observedAt?: number }> {
    const { origin, bearerToken } = await this.connect(binding)
    const controller = new AbortController()
    const chunks: Buffer[] = []
    let bytes = 0; let ended = false
    let observedAt: number | undefined
    let idle: ReturnType<typeof setTimeout> | undefined
    let flush: ReturnType<typeof setTimeout> | undefined
    const hard = setTimeout(() => controller.abort(), 900)
    const quiet = (ms: number) => { if (idle) clearTimeout(idle); idle = setTimeout(() => controller.abort(), ms) }
    try {
      quiet(800)
      const response = await this.deps.fetch(`${origin}${path}`, { method: 'GET', redirect: 'error', credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer', signal: controller.signal,
        headers: { authorization: `Bearer ${bearerToken}`, accept: 'text/event-stream', ...(after !== '0' ? { 'last-event-id': after } : {}) } })
      const serverTime = Date.parse(response.headers.get('date') ?? '')
      if (Number.isFinite(serverTime)) observedAt = serverTime
      if (response.status !== 200 || !response.body || !/^text\/event-stream/i.test(response.headers.get('content-type') ?? '')) {
        void response.body?.cancel().catch(() => undefined)
        throw new AgentChatError('AGENT_CHAT_HTTP_ERROR', response.status)
      }
      const reader = response.body.getReader()
      try {
        for (;;) {
          const part = await reader.read()
          if (part.done) { ended = true; break }
          bytes += part.value.byteLength; chunks.push(Buffer.from(part.value))
          if (bytes > RESPONSE_LIMIT) break
          if (flushToolEvents) {
            const received = Buffer.concat(chunks).toString('utf8').replace(/\r\n/g, '\n')
            const boundary = received.lastIndexOf('\n\n')
            if (boundary >= 0 && hasToolLifecycleFrame(received.slice(0, boundary + 2))) break
          }
          flush ??= setTimeout(() => controller.abort(), 240)
          quiet(120)
        }
      } catch (error) { if (!controller.signal.aborted) throw error } finally {
        // The committed journal frames are ready for the UI. Socket teardown
        // must not hold the next poll (or turn a finished Run into a stuck one).
        void reader.cancel().catch(() => undefined)
        reader.releaseLock()
      }
    } catch (error) {
      if (error instanceof AgentChatError) throw error
      if (!controller.signal.aborted) throw new AgentChatError('AGENT_CHAT_REQUEST_FAILED')
    } finally { clearTimeout(hard); if (idle) clearTimeout(idle); if (flush) clearTimeout(flush) }
    const raw = Buffer.concat(chunks).toString('utf8').replace(/\r\n/g, '\n')
    // Only whole SSE frames count; a frame cut by the window is read again next time.
    const complete = raw.slice(0, raw.lastIndexOf('\n\n') + 2)
    return { text: complete, ended: ended && complete.length === raw.length, ...(observedAt !== undefined ? { observedAt } : {}) }
  }

  private async request(path: string, options: { method?: string; idempotencyKey?: string; body?: unknown; binding?: AgentChatBinding; readOnly?: boolean; history?: boolean } = {}): Promise<{ status: number; value: unknown }> {
    const { origin, bearerToken } = await this.connect(options.binding, options.readOnly, options.history ? this.deps.historyGateway ?? this.gateway : this.gateway)
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), 15_000)
    let receivedStatus = 0
    try {
      const response = await this.deps.fetch(`${origin}${path}`, { method: options.method ?? 'GET', redirect: 'error', credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer', signal: controller.signal,
        headers: { authorization: `Bearer ${bearerToken}`, accept: 'application/json', ...(options.body ? { 'content-type': 'application/json' } : {}), ...(options.idempotencyKey ? { 'idempotency-key': options.idempotencyKey } : {}) },
        ...(options.body ? { body: JSON.stringify(options.body) } : {}) })
      receivedStatus = response.status
      if (!response.body || !/^application\/(?:json|problem\+json)(?:\s*;|$)/i.test(response.headers.get('content-type') ?? '') || Number(response.headers.get('content-length') ?? '0') > RESPONSE_LIMIT) {
        void response.body?.cancel().catch(() => undefined)
        invalid()
      }
      const reader = response.body.getReader(); const chunks: Buffer[] = []; let bytes = 0
      try {
        for (;;) { const part = await reader.read(); if (part.done) break; bytes += part.value.byteLength; if (bytes > RESPONSE_LIMIT) invalid(); chunks.push(Buffer.from(part.value)) }
      } catch (error) { void reader.cancel().catch(() => undefined); throw error } finally { reader.releaseLock() }
      let value: unknown
      try { value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks))) } catch { invalid() }
      return { status: response.status, value }
    } catch (error) {
      // Authentication and body-limit middleware reject before mutation even
      // when their error body is plain text, malformed or interrupted.
      if ([401, 403, 413].includes(receivedStatus)) return { status: receivedStatus, value: null }
      if (error instanceof AgentChatError) throw error
      throw new AgentChatError(controller.signal.aborted ? 'AGENT_CHAT_TIMEOUT' : 'AGENT_CHAT_REQUEST_FAILED')
    } finally { clearTimeout(timeout) }
  }
}

function requireStatus(status: number, accepted: number[]): void { if (!accepted.includes(status)) throw new AgentChatError('AGENT_CHAT_HTTP_ERROR', status) }
function parseSendInput(value: unknown) {
  try {
    const input = fields(value, ['contextId', 'requestId', 'threadId', 'text', 'reasoningEffort'], ['images', 'files', 'imageNames', 'correction', 'answerDepth'])
    if (input.answerDepth !== undefined && !(AGENT_ANSWER_DEPTHS as readonly unknown[]).includes(input.answerDepth)) invalid()
    const correction = parseAnswerCorrection(input.correction)
    const files = prepareAgentFiles(input.files)
    const contextId = digest(input.contextId); const requestId = uuid(input.requestId)
    const images = input.images === undefined ? [] : input.images
    if (!Array.isArray(images) || images.length > MAX_IMAGES
      || images.some(image => !(image instanceof Uint8Array) || image.byteLength === 0 || image.byteLength > MAX_IMAGE_SOURCE_BYTES)) invalid()
    if (images.length + files.length > MAX_IMAGES) invalid()
    const imageNames=input.imageNames as string[]|undefined
    if(imageNames!==undefined && (!Array.isArray(imageNames)||imageNames.length!==images.length||imageNames.some(n=>typeof n!=='string'||!n||n.length>255||/[\x00-\x1f/\\]/.test(n))))invalid()
    const suppliedPrompt = text(input.text, AGENT_CHAT_MAX_PROMPT_BYTES, Boolean(correction) || images.length + files.length > 0)
    const prompt = correction ? answerCorrectionMessage(correction) : suppliedPrompt
    const threadId = input.threadId
    if ((!prompt.trim() && !images.length && !files.length) || !validThreadId(threadId) || !(AGENT_REASONING_EFFORTS as readonly unknown[]).includes(input.reasoningEffort)) invalid()
    // Older clients may still send detailed; new chat tasks always adapt automatically.
    // Existing Run recovery retains its original provider metadata unchanged.
    return { contextId, requestId, threadId, prompt: prompt.trim() ? prompt : '', effort: input.reasoningEffort as AgentReasoningEffort, answerDepth: 'auto' as AgentAnswerDepth, images: images as Uint8Array[], imageNames, files, correction }
  } catch (error) { throw new AgentChatError(error instanceof Error && /^AGENT_CHAT_FILE/.test(error.message) ? error.message : 'AGENT_CHAT_REQUEST_INVALID') }
}
export type ThreadScope = AgentChatBinding['scope'] | { kind: 'conversation'; value: string }
/** One conversation scope per thread inside the range, which is what the Engine policy admits. */
function threadScope(binding: AgentChatBinding, threadId: string): ThreadScope {
  if (threadId === AGENT_LEGACY_THREAD) return binding.scope
  const range = binding.scope.kind === 'account' ? `account:${binding.scope.value}` : 'global'
  return { kind: 'conversation', value: `thread:${range}:${threadId}` }
}
function beforeSend(error: unknown): error is AgentChatError { return error instanceof AgentChatError && ['AGENT_CHAT_GATEWAY_UNAVAILABLE', 'AGENT_CHAT_GATEWAY_INVALID', 'AGENT_CHAT_GATEWAY_CONTEXT_CHANGED', 'AGENT_CHAT_TOOL_POLICY_FAILED'].includes(error.code) }
function hash(value: unknown): string { return createHash('sha256').update(JSON.stringify(value)).digest('hex') }
function projectRequest(value: RequestRecord): AgentChatRequest { return { requestId: value.requestId, ...(value.threadId ? { threadId: value.threadId } : {}), ...(value.resumeFromRunId ? {resumedFromRunId:value.resumeFromRunId} : {}), outcome: value.rejectedCode ? 'rejected' : value.run ? 'accepted' : 'unknown', ...(value.run ? { run: { ...value.run } } : {}), ...(value.rejectedCode ? { errorCode: value.rejectedCode } : {}) } }
function storedRun(value: unknown): AgentChatRun {
  const v = fields(value, ['runId', 'state', 'eventSequence', 'createdAt', 'updatedAt', 'finishedAt'], ['errorCode'])
  return parseRun({ run_id: v.runId, kind: 'agent', state: v.state, latest_event_seq: Number(decimal(v.eventSequence)), created_at: v.createdAt, updated_at: v.updatedAt, finished_at: v.finishedAt,
    ...(v.errorCode ? { error: { code: v.errorCode } } : {}) })
}
function decisionResult(decision: DecisionRecord, record: AgentToolApproval): AgentApprovalDecision {
  if (decision.rejectedCode) return { outcome: 'rejected', decisionId: decision.decisionId, errorCode: decision.rejectedCode, record }
  if (record.approvalId !== decision.approvalId || record.runId !== decision.runId || record.argumentsSha256 !== decision.argumentsSha256 || record.decisionId !== decision.decisionId
    || record.decisionApproved !== decision.approve || BigInt(record.revision) < BigInt(decision.revision)) return { outcome: 'unknown', decisionId: decision.decisionId, record }
  return { outcome: 'confirmed', decisionId: decision.decisionId, record }
}

function knownRejection(response: { status: number; value: unknown }, create: boolean): string | undefined {
  let code = ''
  if (response.value && typeof response.value === 'object' && !Array.isArray(response.value)) {
    const error = response.value as Record<string, unknown>
    if (typeof error.code === 'string' && /^[A-Za-z0-9_.-]{1,128}$/.test(error.code)) code = error.code
  }
  // These auth/body-limit outcomes occur before the mutation handler. Other
  // errors, especially storage errors and conflicts, remain readback-only.
  if ([401, 403, 413].includes(response.status) || (create && response.status === 400 && code.startsWith('request.'))) return code || 'AGENT_CHAT_REQUEST_REJECTED'
  if(create && response.status===409 && ['agent.resume_not_available','agent.resume_tool_unconfirmed','agent.resume_invalid'].includes(code))return code
  return undefined
}
