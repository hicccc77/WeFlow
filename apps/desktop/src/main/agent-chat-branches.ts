import { randomUUID } from 'node:crypto'
import type { AgentBranchDraft, AgentBranchOrigin, AgentBranchRequest } from '../shared/agent-branch.ts'
import type { AgentChatHistory, AgentChatHistoryMessage, AgentThread } from '../shared/agent-chat.ts'
import type { AgentChatBinding } from './agent-settings.ts'
import type { AgentChatClient } from './agent-chat-client.ts'
import { AgentAttachmentStore } from './agent-attachments.ts'
import { agentHistoryRanges } from './agent-history-scope.ts'
import { validThreadId } from './agent-threads.ts'

type Store = { load(): Promise<unknown | null>; save(value: unknown): Promise<void> }
interface BranchRecord { version: 1; scope: string; threadId: string; origin: AgentBranchOrigin; messages: AgentChatHistoryMessage[] }
type BranchIndex = { version: 1; entries: Array<AgentThread & { scope: string }> }
const invalid = (): never => { throw Error('AGENT_CHAT_BRANCH_INVALID') }
const payload = (id: string) => { if (!validThreadId(id)) return invalid(); return `agent-branch.${id}.v1` }

/** Branch transcripts use Alpha's existing encrypted state. Original history,
 * Run authority, user configuration and credentials are never retargeted. */
export class AgentBranchStore {
  readonly uploads: AgentAttachmentStore
  private mutation:Promise<unknown>=Promise.resolve()
  private serial<T>(work:()=>Promise<T>):Promise<T>{const next=this.mutation.catch(()=>undefined).then(work);this.mutation=next;return next}
  constructor(private state: (name: string) => Store) {
    this.uploads = new AgentAttachmentStore(state('agent-branch-uploads.v1'), state)
  }
  async read(binding: AgentChatBinding, threadId: string): Promise<BranchRecord | undefined> {
    const record = await this.state(payload(threadId)).load() as BranchRecord | null
    if (!record) return
    if (record.version !== 1 || record.threadId !== threadId || !agentHistoryRanges(binding).includes(record.scope)
      || !validThreadId(record.origin?.threadId) || typeof record.origin.messageId !== 'string'
      || !Array.isArray(record.messages) || record.messages.length > 1000
      || record.messages.some(row => !row || !['user', 'assistant'].includes(row.role) || typeof row.id !== 'string' || typeof row.content !== 'string')) return invalid()
    return record
  }
  save(record: BranchRecord): Promise<void> { return this.serial(async()=>{
    if (record.messages.length>1000||Buffer.byteLength(JSON.stringify(record)) > 3 * 1024 * 1024) throw Error('AGENT_CHAT_BRANCH_TOO_LARGE')
    if (await this.state(payload(record.threadId)).load()) throw Error('AGENT_CHAT_THREAD_CONFLICT')
    const index = await this.index()
    if(index.entries.length>=2000)throw Error('AGENT_CHAT_THREAD_LIMIT')
    await this.state(payload(record.threadId)).save(record)
    const at=Date.now(),title=[...(record.messages.find(row=>row.role==='user')?.content??'新对话')].slice(0,20).join('')+' · 分支'
    try{await this.state('agent-branches.v1').save({version:1,entries:[...index.entries,{id:record.threadId,scope:record.scope,branch:record.origin,title,pinned:false,createdAt:at,updatedAt:at}]})}
    catch(error){await this.state(payload(record.threadId)).save(null).catch(()=>undefined);throw error}
  }) }
  private async index():Promise<BranchIndex>{
    const raw=await this.state('agent-branches.v1').load() as BranchIndex|null
    if(!raw)return{version:1,entries:[]}
    if(raw.version!==1||!Array.isArray(raw.entries)||raw.entries.length>2000||raw.entries.some(row=>!row||!validThreadId(row.id)||typeof row.scope!=='string'||typeof row.title!=='string'||!validThreadId(row.branch?.threadId)||typeof row.branch?.messageId!=='string'))return invalid()
    return raw
  }
  async list(binding:AgentChatBinding):Promise<AgentThread[]>{const ranges=agentHistoryRanges(binding);return(await this.index()).entries.filter(row=>ranges.includes(row.scope)).map(({scope:_,...row})=>row)}
  remove(binding: AgentChatBinding, threadId: string): Promise<void> { return this.serial(async()=>{
    const record = await this.read(binding, threadId)
    const index=await this.index(),entry=index.entries.find(row=>row.id===threadId&&agentHistoryRanges(binding).includes(row.scope))
    if (!record&&!entry) return
    const scope=record?.scope??entry!.scope
    await this.uploads.remove(scope, threadId)
    await this.state(payload(threadId)).save(null)
    await this.state('agent-branches.v1').save({version:1,entries:index.entries.filter(row=>row.id!==threadId||row.scope!==scope)})
  }) }
  update(binding:AgentChatBinding,id:string,patch:{title?:string;pinned?:boolean}):Promise<AgentThread>{return this.serial(async()=>{
    const index=await this.index(),previous=index.entries.find(row=>row.id===id&&agentHistoryRanges(binding).includes(row.scope))
    if(!previous)throw Error('AGENT_CHAT_THREAD_NOT_FOUND')
    const title=patch.title?.replace(/[\u0000-\u001f\u007f]/g,'').replace(/\s+/g,' ').trim()
    if(patch.title!==undefined&&(!title||[...title].length>48))throw Error('AGENT_CHAT_THREAD_TITLE_INVALID')
    const next={...previous,...(title?{title}:{}),...(patch.pinned!==undefined?{pinned:patch.pinned}:{}),updatedAt:Date.now()}
    await this.state('agent-branches.v1').save({version:1,entries:index.entries.map(row=>row===previous?next:row)})
    const {scope:_,...thread}=next;return thread
  })}
  /** The first send seeds an empty destination exactly once. Later requests
   * use the Engine's normal persisted transcript, including model handoffs. */
  async seed(binding: AgentChatBinding, threadId: string, history: () => Promise<AgentChatHistory>) {
    const record = await this.read(binding, threadId)
    if (!record || (await history()).messages.length) return []
    return record.messages.filter(row => row.content).map(row => ({ role: row.role as 'user' | 'assistant', parts: [{ type: 'text' as const, text: row.content }] }))
  }
  async project(binding: AgentChatBinding, threadId: string, history: AgentChatHistory): Promise<AgentChatHistory> {
    const record = await this.read(binding, threadId)
    if (!record) return history
    const prefix = record.messages,wirePrefix=prefix.filter(row=>row.content)
    if (!history.messages.length) return { ...history, messages: structuredClone(prefix) }
    if (history.hasMore || history.messages.length < wirePrefix.length
      || wirePrefix.some((row, i) => row.role !== history.messages[i]?.role || row.content !== history.messages[i]?.content)) throw Error('AGENT_CHAT_BRANCH_HISTORY_INVALID')
    // Seeded rows receive new storage IDs. Keep the original bounded display
    // trace and figures, rather than assigning the new reply's Run to old turns.
    return { ...history, messages: [...structuredClone(prefix), ...history.messages.slice(wirePrefix.length)] }
  }
}

/** Main owns branch creation and reads the source through the same routed,
 * caller-bound history/attachment interfaces used by the chat. */
export function withAgentBranches(client: AgentChatClient, store: AgentBranchStore, binding: () => Promise<AgentChatBinding>) {
  let pending: Promise<unknown> = Promise.resolve()
  const readAttachment=async(contextId:string,id:string)=>{
    const current=await binding();if(contextId!==current.contextId)throw Error('AGENT_CHAT_CONTEXT_CHANGED')
    try{return await store.uploads.read(agentHistoryRanges(current),id)}
    catch(error){if(!(error instanceof Error)||error.message!=='AGENT_CHAT_ATTACHMENT_UNAVAILABLE')throw error;return client.attachment(contextId,id)}
  }
  const fork = (input: AgentBranchRequest): Promise<AgentBranchDraft> => {
    const work = pending.catch(() => undefined).then(async () => {
      if (!input || Object.keys(input).sort().join() !== 'contextId,messageId,threadId'
        || !validThreadId(input.threadId) || typeof input.messageId !== 'string' || input.messageId.length > 256) return invalid()
      const current = await binding()
      if (input.contextId !== current.contextId) throw Error('AGENT_CHAT_CONTEXT_CHANGED')
      if (!current.persistentMemory) throw Error('AGENT_CHAT_BRANCH_HISTORY_REQUIRED')
      const session = await client.session(false, input.threadId)
      if (session.requests.some(row => row.threadId === input.threadId && row.outcome !== 'rejected'
        && (!row.run || !['completed', 'completed_with_errors', 'failed', 'canceled'].includes(row.run.state)))) throw Error('AGENT_CHAT_THREAD_RUNNING')
      const page = await client.history(input.contextId, input.threadId)
      if (page.hasMore) throw Error('AGENT_CHAT_HISTORY_INCOMPLETE')
      const matches = page.messages.filter(row => row.role === 'user' && (row.id === input.messageId || row.runId && `${row.runId}:user` === input.messageId))
      if (matches.length !== 1) return invalid()
      const selected = matches[0]!, index = page.messages.indexOf(selected), threadId = randomUUID()
      const check = async () => { const latest = await binding(); if (latest.contextId !== current.contextId || latest.scopeKey !== current.scopeKey) throw Error('AGENT_CHAT_CONTEXT_CHANGED') }
      const attachments = await Promise.all((selected.attachments ?? []).map(meta => readAttachment(input.contextId, meta.id)))
      const messages = structuredClone(page.messages.slice(0, index).filter(row => ['user', 'assistant'].includes(row.role)))
      try {
        for (const row of messages) if (row.attachments?.length) {
          const files = await Promise.all(row.attachments.map(meta => readAttachment(input.contextId, meta.id)))
          row.attachments = await store.uploads.put(current.scopeKey, threadId, row.id, files.map(file => ({ ...file.meta, bytes: file.bytes })), true)
          await check()
        }
        await check()
        const origin = { threadId: input.threadId, messageId: selected.id }
        await store.save({ version: 1, scope: current.scopeKey, threadId, origin, messages })
        const text = stripAttachmentMarkers(selected.content, selected.attachments ?? [])
        return { threadId, origin, text, attachments, history: { scopeId: null, messages, hasMore: false, nextCursor: null } }
      } catch (error) { await store.uploads.remove(current.scopeKey, threadId).catch(() => undefined); throw error }
    })
    pending = work
    return work
  }
  return new Proxy(client, { get(target, key) {
    if (key === 'branchThread') return fork
    if (key === 'attachment') return readAttachment
    if(key==='threads')return async(contextId:string,localOnly?:boolean)=>{
      const current=await binding();if(contextId!==current.contextId)throw Error('AGENT_CHAT_CONTEXT_CHANGED')
      return mergeThreads(await target.threads(contextId,localOnly),await store.list(current))
    }
    if(key==='session')return async(metadataOnly?:boolean,threadId?:string)=>{
      const result=await target.session(metadataOnly,threadId),current=await binding()
      if(result.contextId!==current.contextId)throw Error('AGENT_CHAT_CONTEXT_CHANGED')
      return{...result,threads:mergeThreads(result.threads??[],await store.list(current))}
    }
    if(key==='updateThread')return async(input:{contextId:string;threadId:string;title?:string;pinned?:boolean})=>{
      const current=await binding()
      if(!input||Object.keys(input).some(key=>!['contextId','threadId','title','pinned'].includes(key))||!validThreadId(input.threadId)||input.title!==undefined&&typeof input.title!=='string'||input.pinned!==undefined&&typeof input.pinned!=='boolean')throw Error('AGENT_CHAT_REQUEST_INVALID')
      if(input.contextId!==current.contextId)throw Error('AGENT_CHAT_CONTEXT_CHANGED')
      if(!await store.read(current,input.threadId))return target.updateThread(input)
      try{await target.updateThread(input)}catch(error){if(!(error instanceof Error)||!error.message.includes('AGENT_CHAT_THREAD_NOT_FOUND'))throw error}
      return store.update(current,input.threadId,input)
    }
    if (key === 'deleteThread') return async (contextId: string, threadId: string) => {
      const current = await binding(); if (contextId !== current.contextId) throw Error('AGENT_CHAT_CONTEXT_CHANGED')
      await target.deleteThread(contextId, threadId); await store.remove(current, threadId)
    }
    if(key==='clearThreads')return async(contextId:string)=>{
      const current=await binding();if(contextId!==current.contextId)throw Error('AGENT_CHAT_CONTEXT_CHANGED')
      const branches=await store.list(current),previous=await target.threads(contextId,true),count=await target.clearThreads(contextId)
      for(const branch of branches)await store.remove(current,branch.id)
      return Math.max(count,new Set([...previous,...branches].map(row=>row.id)).size)
    }
    const value = Reflect.get(target, key)
    return typeof value === 'function' ? value.bind(target) : value
  } }) as AgentChatClient & { branchThread(input: AgentBranchRequest): Promise<AgentBranchDraft> }
}
function mergeThreads(threads:AgentThread[],branches:AgentThread[]):AgentThread[]{const result=new Map(threads.map(row=>[row.id,row]));for(const branch of branches){const existing=result.get(branch.id);result.set(branch.id,existing?{...existing,...(branch.updatedAt>existing.updatedAt?{title:branch.title,pinned:branch.pinned,updatedAt:branch.updatedAt}:{}),branch:branch.branch}:branch)}return[...result.values()].sort((a,b)=>Number(b.pinned)-Number(a.pinned)||b.updatedAt-a.updatedAt)}

export function stripAttachmentMarkers(text: string, attachments: readonly { name: string; mediaType: string }[]): string {
  // Only trailing markers emitted by Alpha for these exact attachments are
  // removed; literal occurrences in the user's own text remain editable.
  let value = text
  for (const file of [...attachments].reverse()) {
    const marker = file.mediaType.startsWith('image/') ? '[图片]' : `[附件：${file.name}]`
    if (value.endsWith('\n' + marker)) value = value.slice(0, -marker.length - 1)
    else if (value === marker) value = ''
  }
  return value
}
