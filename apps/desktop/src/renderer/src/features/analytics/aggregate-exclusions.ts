import { MAX_ANALYTICS_EXCLUDED_CONVERSATIONS } from '../../../../shared/aggregate-analysis.ts'
import { analyticsUnavailableReason, type AnalyticsCandidate } from './analytics-report.ts'
import { mergeFriendMatches, type DirectoryMatches } from './friend-search.ts'

/** One row in 排除好友. `known` is false for an excluded id no loaded list names. */
export type ExclusionCandidate = { id: string; name: string; avatarUri?: string; known: boolean }

type LoadedConversation = Pick<AnalyticsCandidate, 'id' | 'name' | 'kind'> & { avatarUri?: string }

/**
 * Candidates for 排除好友: the loaded private chats that can take part, then
 * the last report's ranking (it may name chats not loaded yet), then any
 * already-excluded id that neither source knows, so it can still be removed.
 * Which chats finally take part is decided by the data component, not here.
 */
export function exclusionCandidates({ conversations, ranked = [], excludedIds }: {
  conversations: readonly LoadedConversation[]
  ranked?: readonly { conversationId: string; displayName: string }[]
  excludedIds: readonly string[]
}): ExclusionCandidate[] {
  const byId = new Map<string, ExclusionCandidate>()
  for (const item of conversations) {
    if (item.kind !== 'direct' || analyticsUnavailableReason(item) || byId.has(item.id)) continue
    byId.set(item.id, { id: item.id, name: item.name || item.id, avatarUri: item.avatarUri, known: true })
  }
  for (const item of ranked) {
    if (!item.conversationId || byId.has(item.conversationId)) continue
    byId.set(item.conversationId, { id: item.conversationId, name: item.displayName || item.conversationId, known: true })
  }
  for (const id of excludedIds) if (id && !byId.has(id)) byId.set(id, { id, name: id, known: false })
  return [...byId.values()]
}

/** Selected rows first (as of opening the dialog), each group in its original order. */
export function orderExclusionCandidates(candidates: readonly ExclusionCandidate[], selectedAtOpen: ReadonlySet<string>): ExclusionCandidate[] {
  return [...candidates.filter(item => selectedAtOpen.has(item.id)), ...candidates.filter(item => !selectedAtOpen.has(item.id))]
}

/** Name or wxid, plus the directory's matches (微信号, remark, nickname) for the same text, in candidate order. */
export function filterExclusionCandidates(candidates: readonly ExclusionCandidate[], query: string, directory?: Pick<DirectoryMatches, 'aliases'>): ExclusionCandidate[] {
  return mergeFriendMatches(candidates, query, item => item, directory)
}

/** Trimmed, de-duplicated and sorted, so equal sets compare and hash equal. */
export function normalizeExclusions(ids: Iterable<string>): string[] {
  return [...new Set([...ids].map(id => id.trim()).filter(Boolean))].sort()
}

export const exclusionsOverLimit = (ids: readonly string[]) => ids.length > MAX_ANALYTICS_EXCLUDED_CONVERSATIONS

export function sameExclusions(a: readonly string[], b: readonly string[]): boolean {
  const left = normalizeExclusions(a), right = normalizeExclusions(b)
  return left.length === right.length && left.every((id, index) => id === right[index])
}

/**
 * Short stable query-key part for an exclusion set: the count plus two FNV-1a
 * hashes of the sorted ids, so up to 5000 ids never land in the key itself.
 */
export function exclusionsKey(ids: readonly string[]): string {
  const sorted = normalizeExclusions(ids)
  if (!sorted.length) return '0'
  const text = sorted.join('\n')
  let a = 0x811c9dc5, b = 0x2f8a6c1d
  for (let index = 0; index < text.length; index++) {
    const code = text.charCodeAt(index)
    a = Math.imul(a ^ code, 0x01000193) >>> 0
    b = Math.imul(b ^ code, 0x01000193) >>> 0
  }
  return `${sorted.length}:${a.toString(36)}${b.toString(36)}`
}

export type ExclusionSaveFailure = { kind: 'conflict' | 'error'; message: string; code: string }

/** Copy for a failed save; a stale revision is reloaded and the selection kept. */
export function exclusionSaveFailure(code: string): ExclusionSaveFailure {
  if (code === 'ANALYTICS_PREFERENCES_CONFLICT') {
    return { kind: 'conflict', code, message: '排除名单已在别处修改，已重新读取最新版本。你的勾选仍然保留，请确认后再次保存。' }
  }
  return { kind: 'error', code, message: '保存排除名单失败，请稍后重试。' }
}
