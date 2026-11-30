import type { WeFlowLiteSearchResult } from '../../shared/bridge'

export function normalizeMessageSearch(query: string): string {
  const value = query.trim()
  if (!value) throw new Error('请输入要搜索的消息关键词。')
  return value
}

export function searchResultIdentity(item: Pick<WeFlowLiteSearchResult, 'id' | 'accountId' | 'conversationId' | 'sourceType'>): string {
  return JSON.stringify([item.accountId, item.conversationId, item.sourceType, item.id])
}

export function mergeSearchResults(pages: readonly { items: WeFlowLiteSearchResult[] }[]): WeFlowLiteSearchResult[] {
  const results = new Map<string, WeFlowLiteSearchResult>()
  for (const page of pages) for (const item of page.items) results.set(searchResultIdentity(item), item)
  return [...results.values()]
}

export function searchContinuation(pages: readonly { nextCursor: string }[], params: readonly unknown[]): { nextCursor?: string; error?: string } {
  const cursor = pages.at(-1)?.nextCursor
  if (!cursor) return {}
  if (params.includes(cursor)) return { error: '搜索分页游标重复，后续读取已停止，请重新搜索。' }
  return { nextCursor: cursor }
}

const searchTimeFormatter = new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })

export function searchResultTime(timestamp: string): string {
  const value = Number(timestamp)
  if (!Number.isFinite(value) || value <= 0 || value > 8.64e15) return '时间未知'
  return searchTimeFormatter.format(new Date(value))
}
