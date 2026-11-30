import type { AgentReplyStats, AgentThread } from '../shared/agent-chat.ts'
import { AGENT_LEGACY_THREAD } from '../shared/agent-chat.ts'
import { validReplyStats } from './agent-chat-wire.ts'

/** A question whose reply was not saved: still running, failed or stopped. */
export interface AgentAskedTurn { requestId: string; text: string; at: number; state: 'pending' | 'failed' | 'canceled'; errorCode?: string }
/** How a saved reply was produced, by the id of its transcript message. */
export interface AgentReplyRecord { id: string; stats: AgentReplyStats; runId?: string; userId?: string }
interface StoredThread extends AgentThread { range: string; asked?: AgentAskedTurn[]; replies?: AgentReplyRecord[] }
interface State { version: 1; threads: StoredThread[] }
export interface PrivateStore { load(): Promise<unknown | null>; save(value: unknown): Promise<void> }

const MAX_THREADS = 2000
const MAX_TITLE = 48
const MAX_ASKED = 8
const MAX_REPLIES = 100
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

export function validThreadId(value: unknown): value is string {
  return typeof value === 'string' && (value === AGENT_LEGACY_THREAD || (UUID.test(value) && !/^0{8}-/.test(value)))
}

/** First line of the opening question, with `@名称[会话ID]` mentions shown by name only. */
export function threadTitleOf(text: string): string {
  const line = text.replace(/@([^\[\]\r\n]+?)\[[^\]\r\n]+\]/g, '@$1').replace(/\s+/g, ' ').trim()
  const chars = [...line]
  return chars.length > 24 ? `${chars.slice(0, 24).join('')}…` : line || '新对话'
}

/** The title a one-shot model run named for a thread, from its `{"title": ...}` reply; null when it is unusable. */
export function generatedThreadTitle(reply: string): string | null {
  let parsed: unknown
  try { parsed = JSON.parse(reply) as unknown } catch { return null }
  const raw = parsed && typeof parsed === 'object' && 'title' in parsed ? (parsed as { title: unknown }).title : undefined
  if (typeof raw !== 'string') return null
  const title = raw.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim()
    .replace(/^[“”"'《》【】「」]+|[“”"'《》【】「」。！？!?.]+$/g, '').trim()
  const length = [...title].length
  return length >= 2 && length <= 24 ? title : null
}

function cleanTitle(value: string): string {
  const title = value.replace(/[\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim()
  if (!title || [...title].length > MAX_TITLE) throw new Error('AGENT_CHAT_THREAD_TITLE_INVALID')
  return title
}

/**
 * Thread titles and order, kept in Main's encrypted private state. Transcripts
 * stay in the Engine's memory store under one conversation scope per thread; it
 * saves a turn only once answered, so a question without a saved reply is kept here.
 */
export class AgentThreadStore {
  private state: State = { version: 1, threads: [] }
  private loading: Promise<void> | null = null
  private operation: Promise<unknown> = Promise.resolve()
  private readonly store: PrivateStore
  private readonly now: () => number
  private readonly historyRanges = new Map<string, readonly string[]>()
  constructor(store: PrivateStore, now: () => number = Date.now) { this.store = store; this.now = now }

  /** Main supplies only aliases resolved from the same registered identity. */
  setHistoryRanges(range: string, ranges: readonly string[]): void {
    if (!/^[a-f0-9]{64}$/.test(range) || ranges.length > 128 || ranges.some(value => !/^[a-f0-9]{64}$/.test(value))) throw Error('AGENT_ACCOUNT_HISTORY_INVALID')
    this.historyRanges.set(range, [...new Set([range, ...ranges])])
  }
  private matchesRange(stored: string, requested: string): boolean {
    return stored === requested || Boolean(this.historyRanges.get(requested)?.includes(stored))
  }

  private findThread(range: string, id: string): StoredThread | undefined {
    const found = this.state.threads.filter(thread => this.matchesRange(thread.range, range) && thread.id === id)
    if (found.length > 1) throw Error('AGENT_HISTORY_THREAD_AMBIGUOUS')
    return found[0]
  }

  async list(range: string): Promise<AgentThread[]> {
    await this.load()
    const rows = this.state.threads.filter(thread => this.matchesRange(thread.range, range))
    if (new Set(rows.map(row => row.id)).size !== rows.length) throw Error('AGENT_HISTORY_THREAD_AMBIGUOUS')
    return rows.map(project)
      .sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt - a.updatedAt)
  }

  async get(range: string, id: string): Promise<AgentThread | null> {
    await this.load()
    const found = this.findThread(range, id)
    return found ? project(found) : null
  }

  /**
   * Creates the thread on its first message, otherwise moves it to the top. `question` is kept
   * with the thread until its reply is saved, so a turn that fails can still be reopened.
   */
  touch(range: string, id: string, title: string, at = this.now(), question?: { requestId: string; text: string }): Promise<AgentThread> {
    return this.serial(async () => {
      const existing = this.findThread(range, id)
      const asked = question ? { asked: [...(existing?.asked ?? []), { ...question, at, state: 'pending' as const }].slice(-MAX_ASKED) } : {}
      if (existing) return project(await this.replace({ ...existing, ...asked, updatedAt: Math.max(existing.updatedAt, at) }))
      if (this.state.threads.length >= MAX_THREADS) throw new Error('AGENT_CHAT_THREAD_LIMIT')
      const created: StoredThread = { range, id, title: cleanTitle(title), pinned: false, createdAt: at, updatedAt: at, ...asked }
      await this.save({ version: 1, threads: [...this.state.threads, created] })
      return project(created)
    })
  }

  /** The thread's questions that have no saved reply, oldest first. */
  async asked(range: string, id: string): Promise<AgentAskedTurn[]> {
    await this.load()
    return (this.findThread(range, id)?.asked ?? []).map(turn => ({ ...turn }))
  }

  /** Ends a kept question: `null` drops it (its reply was saved, or it was never sent), otherwise it stays as failed or stopped. */
  resolveAsked(range: string, id: string, requestId: string, outcome: { state: 'failed' | 'canceled'; errorCode?: string } | null): Promise<void> {
    return this.serial(async () => {
      const existing = this.findThread(range, id)
      const turn = existing?.asked?.find(item => item.requestId === requestId)
      if (!existing || !turn || turn.state !== 'pending') return
      const { asked: _asked, ...thread } = existing
      const rest = outcome ? existing.asked!.map(item => item === turn ? { requestId, text: turn.text, at: turn.at, ...outcome } : item) : existing.asked!.filter(item => item !== turn)
      await this.replace({ ...thread, ...(rest.length ? { asked: rest } : {}) })
    })
  }

  /** The figures of the thread's most recent saved replies. */
  async replies(range: string, id: string): Promise<AgentReplyRecord[]> {
    await this.load()
    return [...(this.findThread(range, id)?.replies ?? [])]
  }
  /** Copy only this thread's validated display metadata during a model handoff.
   * Runtime grants, journals, keys and execution receipts are never retargeted. */
  async inheritThread(source:AgentThreadStore,range:string,id:string):Promise<void>{
    await source.load()
    const row=source.findThread(range,id)
    if(!row)return
    await this.serial(async()=>{
      if(this.findThread(range,id))throw Error('AGENT_CHAT_THREAD_CONFLICT')
      if(this.state.threads.length>=MAX_THREADS)throw Error('AGENT_CHAT_THREAD_LIMIT')
      await this.save({version:1,threads:[...this.state.threads,structuredClone(row)]})
    })
  }

  /** Keeps a finished reply's figures with its thread; a thread that is gone keeps nothing. */
  recordReply(range: string, id: string, reply: AgentReplyRecord): Promise<void> {
    return this.serial(async () => {
      const existing = this.findThread(range, id)
      if (!existing) return
      const known = existing.replies?.find(item => item.id === reply.id)
      if(known?.runId&&reply.runId&&known.runId!==reply.runId)return
      const upgrade=Boolean(known&&reply.stats.taskScope&&validReplyStats(reply.stats)&&(!known.stats.taskScope||reply.stats.taskScope.knownSegments>=known.stats.taskScope.knownSegments&&(!known.stats.taskScope.complete||reply.stats.taskScope.complete)))
      if (known && (known.runId || !reply.runId) && (known.userId || !reply.userId) && (!upgrade||JSON.stringify(known.stats)===JSON.stringify(reply.stats))) return
      const replies = known ? existing.replies!.map(item => item.id === reply.id ? { ...item, ...(upgrade?{stats:reply.stats}:{}), runId: item.runId ?? reply.runId, userId: item.userId ?? reply.userId } : item) : [...(existing.replies ?? []), reply]
      await this.replace({ ...existing, replies: replies.slice(-MAX_REPLIES) })
    })
  }

  update(range: string, id: string, patch: { title?: string; pinned?: boolean }): Promise<AgentThread> {
    return this.serial(async () => {
      const existing = this.findThread(range, id)
      if (!existing) throw new Error('AGENT_CHAT_THREAD_NOT_FOUND')
      return project(await this.replace({ ...existing, ...(patch.title !== undefined ? { title: cleanTitle(patch.title) } : {}), ...(patch.pinned !== undefined ? { pinned: patch.pinned } : {}) }))
    })
  }

  remove(range: string, ids: readonly string[]): Promise<void> {
    return this.serial(async () => {
      const drop = new Set(ids)
      const threads = this.state.threads.filter(thread => !this.matchesRange(thread.range, range) || !drop.has(thread.id))
      if (threads.length !== this.state.threads.length) await this.save({ version: 1, threads })
    })
  }

  private async replace(next: StoredThread): Promise<StoredThread> {
    await this.save({ version: 1, threads: this.state.threads.map(thread => thread.range === next.range && thread.id === next.id ? next : thread) })
    return next
  }
  private async save(value: State): Promise<void> {
    try { await this.store.save(value) } catch { throw new Error('AGENT_CHAT_THREAD_WRITE_FAILED') }
    this.state = value
  }
  private load(): Promise<void> {
    if (!this.loading) this.loading = (async () => {
      let raw: unknown
      try { raw = await this.store.load() } catch { throw new Error('AGENT_CHAT_THREAD_STORE_INVALID') }
      if (raw === null) return
      const value = raw as Partial<State>
      if (!value || value.version !== 1 || !Array.isArray(value.threads)) throw new Error('AGENT_CHAT_THREAD_STORE_INVALID')
      this.state = { version: 1, threads: value.threads.filter(thread => thread && typeof thread.range === 'string' && validThreadId(thread.id)
        && typeof thread.title === 'string' && typeof thread.pinned === 'boolean' && Number.isFinite(thread.createdAt) && Number.isFinite(thread.updatedAt)
        && (thread.asked === undefined || (Array.isArray(thread.asked) && thread.asked.every(validAsked)))
        && (thread.replies === undefined || (Array.isArray(thread.replies) && thread.replies.every(reply => reply && UUID.test(reply.id) && validReplyStats(reply.stats) && (reply.runId === undefined || UUID.test(reply.runId)) && (reply.userId === undefined || UUID.test(reply.userId)))))) }
    })()
    return this.loading.catch(error => { this.loading = null; throw error })
  }
  private serial<T>(action: () => Promise<T>): Promise<T> {
    const next = this.operation.catch(() => undefined).then(async () => { await this.load(); return action() })
    this.operation = next
    return next
  }
}

function project({ id, title, pinned, createdAt, updatedAt }: StoredThread): AgentThread { return { id, title, pinned, createdAt, updatedAt } }
function validAsked(turn: AgentAskedTurn): boolean {
  return Boolean(turn) && UUID.test(turn.requestId) && typeof turn.text === 'string' && Number.isFinite(turn.at) && ['pending', 'failed', 'canceled'].includes(turn.state)
    && (turn.errorCode === undefined || (typeof turn.errorCode === 'string' && /^[A-Za-z0-9_.-]{1,128}$/.test(turn.errorCode)))
}
