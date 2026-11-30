import type { AgentChatHistoryMessage } from '../shared/agent-chat.ts'
import { deflateRaw, inflateRaw } from 'node:zlib'
import { promisify } from 'node:util'
const compress = promisify(deflateRaw), decompress = promisify(inflateRaw)

/**
 * A complete conversation display, including its settled execution projection.
 * This is display state only; it grants no execution or access permission.
 */
export interface CachedHistoryPage {
  messages: AgentChatHistoryMessage[]
  hasMore: boolean
  nextCursor: string | null
}

interface Entry extends CachedHistoryPage { contextId: string; threadId: string; savedAt: number }
interface State { version: 1; entries: Entry[] }
export interface HistoryCacheStore { load(): Promise<unknown | null>; save(value: unknown): Promise<void> }

/** Conversations kept, most recently read first. */
const MAX_ENTRIES = 30
const MAX_MESSAGES = 16_384
// Stay inside SecureConfigStore's existing 4 MiB envelope. Evict whole older conversations.
const MAX_BYTES = 3_900_000
const MAX_EXPANDED_BYTES = 64 * 1024 * 1024

/** A stored copy that is not exactly what this version writes is dropped: the cache can always be read again. */
function validEntry(value: unknown): value is Entry {
  if (!value || typeof value !== 'object') return false
  const entry = value as Partial<Entry>
  return typeof entry.contextId === 'string' && typeof entry.threadId === 'string' && Number.isFinite(entry.savedAt)
    && typeof entry.hasMore === 'boolean' && (entry.nextCursor === null || typeof entry.nextCursor === 'string')
    && Array.isArray(entry.messages) && entry.messages.length <= MAX_MESSAGES
    && entry.messages.every(message => message && typeof message.id === 'string' && typeof message.role === 'string'
      && typeof message.content === 'string' && typeof message.createdAt === 'string'
      && (message.parts === undefined || Array.isArray(message.parts) && message.parts.every(part => part && (
        part.kind === 'text' || part.kind === 'reasoning' ? typeof part.text === 'string'
          : part.kind === 'compaction' ? typeof part.trigger === 'string'
            && [part.clearedResults, part.summarizedMessages].every(value => Number.isSafeInteger(value) && value >= 0)
            && [part.tokensBefore, part.tokensAfter].every(value => value === undefined || Number.isSafeInteger(value) && value >= 0)
          : part.kind === 'tools' && Array.isArray(part.tools) && part.tools.length <= 4096 && part.tools.every(tool => tool && typeof tool.id === 'string' && typeof tool.name === 'string' && ['called','completed','failed'].includes(tool.phase))
      ))))
}

export class AgentHistoryCache {
  private state: State = { version: 1, entries: [] }
  private loading: Promise<void> | null = null
  private operation: Promise<unknown> = Promise.resolve()
  private readonly store: HistoryCacheStore
  private readonly now: () => number

  constructor(store: HistoryCacheStore, now: () => number = Date.now) {
    this.store = store
    this.now = now
  }

  /** Reads after every write queued before it, so a page just kept is the one read back. */
  get(contextId: string, threadId: string): Promise<CachedHistoryPage | null> {
    return this.serial(async () => {
      const entry = this.state.entries.find(item => item.contextId === contextId && item.threadId === threadId)
      return entry ? { messages: entry.messages, hasMore: entry.hasMore, nextCursor: entry.nextCursor } : null
    })
  }

  put(contextId: string, threadId: string, page: CachedHistoryPage): Promise<void> {
    return this.serial(async () => {
      if (page.messages.length > MAX_MESSAGES) return
      const entry: Entry = { contextId, threadId, messages: page.messages, hasMore: page.hasMore, nextCursor: page.nextCursor, savedAt: this.now() }
      const others = this.state.entries.filter(item => item.contextId !== contextId || item.threadId !== threadId)
      const entries = [entry, ...others].slice(0, MAX_ENTRIES)
      await this.save({ version: 1, entries })
    })
  }

  remove(contextId: string, threadId: string): Promise<void> {
    return this.serial(async () => {
      const entries = this.state.entries.filter(item => item.contextId !== contextId || item.threadId !== threadId)
      if (entries.length !== this.state.entries.length) await this.save({ version: 1, entries })
    })
  }

  /** Drops every kept copy, for when the memory that the copies came from is cleared. */
  clear(): Promise<void> {
    return this.serial(async () => {
      if (this.state.entries.length) await this.save({ version: 1, entries: [] })
    })
  }

  private async save(value: State): Promise<void> {
    let packed: unknown = value
    // Long reasoning and repeated display strings compress well. Keep the existing
    // encrypted envelope and do compression off Main's event loop, before encryption.
    for (;;) {
      const json = JSON.stringify(value), size = Buffer.byteLength(json)
      if (size <= 512 * 1024) { packed = value; break }
      if (size <= MAX_EXPANDED_BYTES) {
        const data = (await compress(Buffer.from(json))).toString('base64')
        if (data.length < MAX_BYTES) { packed = { version: 2, codec: 'deflate-raw', data }; break }
      }
      value = { version: 1, entries: value.entries.slice(0, -1) }
    }
    await this.store.save(packed)
    this.state = value
  }

  private load(): Promise<void> {
    if (!this.loading) this.loading = (async () => {
      let raw: unknown
      try { raw = await this.store.load() } catch { raw = null }
      try {
        const packed = raw as { version?: number; codec?: string; data?: string } | null
        if (packed?.version === 2 && packed.codec === 'deflate-raw' && typeof packed.data === 'string' && packed.data.length < MAX_BYTES) {
          raw = JSON.parse((await decompress(Buffer.from(packed.data, 'base64'), { maxOutputLength: MAX_EXPANDED_BYTES })).toString('utf8'))
        }
      } catch { return }
      const value = raw as Partial<State> | null
      if (!value || value.version !== 1 || !Array.isArray(value.entries)) return
      this.state = { version: 1, entries: value.entries.filter(validEntry).slice(0, MAX_ENTRIES) }
    })()
    return this.loading
  }

  private serial<T>(action: () => Promise<T>): Promise<T> {
    const next = this.operation.catch(() => undefined).then(async () => { await this.load(); return action() })
    this.operation = next
    return next
  }
}
