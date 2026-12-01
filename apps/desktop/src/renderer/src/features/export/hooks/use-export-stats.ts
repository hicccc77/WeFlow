import { useCallback, useEffect, useRef, useState } from 'react'
import type { ChatExportStats } from '../../../../../shared/chat-export-v2'

const BATCH_SIZE = 100
const FIRST_BATCH_SIZE = 16
/** Counts per account outlive the page; 刷新统计 starts over. */
const cache = new Map<string, Map<string, ChatExportStats>>()
const failures = new Map<string, Set<string>>()
/** Only connection/admission/unknown failures stop a scope; ordinary bad batches do not. */
const errors = new Map<string, string>()
const refreshing = new Set<string>()
/** Ids some table or dialog is counting right now, so two views never ask twice. */
const pending = new Map<string, Set<string>>()
/** Every mounted view re-reads the shared counts when any batch lands. */
const views = new Set<() => void>()
let engineCounts = true

const accountMap = <T,>(store: Map<string, T>, accountId: string, create: () => T): T => {
  let value = store.get(accountId)
  if (!value) { value = create(); store.set(accountId, value) }
  return value
}

/** An Engine without the v2 export engine does not know the call; it reads an unknown request as a missing one. */
export const statsUnsupported = (error: unknown) => {
  const message=error instanceof Error ? error.message : String(error ?? '')
  return !/NATIVE_QUERY_SCHEMA_UNSUPPORTED/u.test(message) && /UNSUPPORTED|UNIMPLEMENTED|NOT_SUPPORTED|UNKNOWN_(?:METHOD|REQUEST)|METHOD_NOT_FOUND|ENGINE_REQUEST_MISSING/iu.test(message)
}

export const statsBatchRecoverable = (error: unknown) => /\b(?:CHAT_EXPORT_STATS_TIMEOUT|ENGINE_REQUEST_(?:QUEUE_)?TIMEOUT|NATIVE_QUERY_(?:BUDGET_EXCEEDED|SOURCE_UNAVAILABLE)|NATIVE_WCDB_MESSAGES_FAILED|NATIVE_READ_CHANNEL_TIMEOUT|NATIVE_DEADLINE)\b/u.test(error instanceof Error ? error.message : String(error ?? ''))

/** The next ids to count: the rows on screen first, then the rest; never one already counted or refused. */
export function nextStatsBatch(priority: readonly string[], all: readonly string[], known: ReadonlyMap<string, unknown>, failed: ReadonlySet<string>, size = BATCH_SIZE): string[] {
  const batch: string[] = []
  const seen = new Set<string>()
  for (const id of [...priority, ...all]) {
    if (batch.length >= size) break
    if (!id || seen.has(id) || known.has(id) || failed.has(id)) continue
    seen.add(id)
    batch.push(id)
  }
  return batch
}

/**
 * Publish the first visible rows promptly, then amortize IPC/native admission
 * with batches up to the contract's 100-id limit. A table and an export dialog
 * share a single in-flight batch per account. A failed batch waits for refresh.
 */
export function useExportStats(accountId: string, priority: readonly string[], all: readonly string[], accountEpoch = 0) {
  const scope = `${accountId}:${accountEpoch}`
  const supported = typeof window.weflowLite.conversations.exportStats === 'function' && engineCounts
  const [version, setVersion] = useState(0)
  const busy = useRef(false)
  const account = useRef(scope)
  account.current = scope
  const stats = accountMap(cache, scope, () => new Map<string, ChatExportStats>())
  const failed = accountMap(failures, scope, () => new Set<string>())
  const error = errors.get(scope) ?? ''
  useEffect(() => {
    const update = () => setVersion(value => value + 1)
    views.add(update)
    return () => { views.delete(update) }
  }, [])

  useEffect(() => {
    if (!supported || !accountId || busy.current || error) return
    // Keep admission serialized across a reconnect too: an old epoch's
    // response is discarded, but its request still owns the native lane.
    const asking = accountMap(pending, accountId, () => new Set<string>())
    if (asking.size) return
    const batch = nextStatsBatch(priority, all, stats, failed, stats.size || failed.size ? BATCH_SIZE : FIRST_BATCH_SIZE)
    if (!batch.length) return
    busy.current = true
    for (const id of batch) asking.add(id)
    for (const update of views) update()
    void window.weflowLite.conversations.exportStats!(accountId, batch, refreshing.has(scope) ? { refresh: true } : undefined).then(result => {
      if (account.current !== scope) return
      for (const item of result.items) if (batch.includes(item.conversationId)) stats.set(item.conversationId, item)
      for (const id of batch) if (!stats.has(id)) failed.add(id)
    }, reason => {
      if (account.current !== scope) return
      if (statsUnsupported(reason)) engineCounts = false
      else if (statsBatchRecoverable(reason)) { for (const id of batch) failed.add(id) }
      else errors.set(scope, '消息统计读取失败，可稍后刷新统计重试。')
    }).finally(() => {
      for (const id of batch) asking.delete(id)
      busy.current = false
      for (const update of views) update()
    })
  }, [accountId, all, error, failed, priority, scope, stats, supported, version])

  const refresh = useCallback(() => {
    if (busy.current || pending.get(accountId)?.size) return
    cache.delete(scope)
    failures.delete(scope)
    pending.delete(accountId)
    errors.delete(scope)
    refreshing.add(scope)
    for (const update of views) update()
  }, [accountId, scope])

  return { supported, stats: stats as ReadonlyMap<string, ChatExportStats>, loading: Boolean(pending.get(accountId)?.size),
    failedCount: all.filter(id => failed.has(id)).length, error, refresh, version }
}

export type ExportStatsState = ReturnType<typeof useExportStats>
