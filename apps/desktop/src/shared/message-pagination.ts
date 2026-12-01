import type { WeFlowLiteMessagePage, WeFlowLiteMessagePageOptions } from './bridge'

export type MessagePagePort = {
  page(accountId: string, conversationId: string, options?: WeFlowLiteMessagePageOptions): Promise<WeFlowLiteMessagePage>
}
export type MessageWalkProgress = {
  pagesRead: number
  pagesConsumed: number
  messagesRead: number
  nextCursor: string
  exhausted: boolean
  stoppedBy: 'complete' | 'cancelled' | 'page-limit' | 'error'
  errorCode?: string
}

/** Processes one page at a time. The consumer must retain/process its results
 * before resolving; the checkpoint advances only after that acknowledgement. */
export async function consumeMessageHistory(port: MessagePagePort, options: {
  accountId: string; conversationId: string; cursor?: string; pageSize?: number; maxPages?: number
}, consume: (page: WeFlowLiteMessagePage) => Promise<void>, signal?: AbortSignal): Promise<MessageWalkProgress> {
  const { accountId, conversationId, cursor = '', pageSize = 100, maxPages = 10000 } = options
  if (!accountId || !conversationId || !Number.isInteger(pageSize) || pageSize < 1 || pageSize > 1000
    || !Number.isInteger(maxPages) || maxPages < 1 || maxPages > 10000) throw new Error('MESSAGE_HISTORY_OPTIONS_INVALID')
  const progress: MessageWalkProgress = { pagesRead: 0, pagesConsumed: 0, messagesRead: 0,
    nextCursor: cursor, exhausted: false, stoppedBy: 'page-limit' }
  const visited = new Set<string>([cursor])
  while (progress.pagesRead < maxPages) {
    if (signal?.aborted) return { ...progress, stoppedBy: 'cancelled' }
    try {
      const page = await port.page(accountId, conversationId, { cursor: progress.nextCursor, pageSize, ascending: true })
      if (!page || !Array.isArray(page.items) || page.items.length > pageSize || typeof page.nextCursor !== 'string'
        || page.nextCursor.length > 1368 || page.items.some((message) => message.conversationId !== conversationId)) throw new Error('MESSAGE_PAGE_RESPONSE_INVALID')
      if (page.nextCursor && visited.has(page.nextCursor)) throw new Error('MESSAGE_PAGE_CURSOR_STALLED')
      progress.pagesRead++
      progress.messagesRead += page.items.length
      if (signal?.aborted) return { ...progress, stoppedBy: 'cancelled' }
      const nextCursor = page.nextCursor
      await consume(page)
      progress.pagesConsumed++
      progress.nextCursor = nextCursor
      if (!nextCursor) return { ...progress, exhausted: true, stoppedBy: 'complete' }
      visited.add(nextCursor)
    } catch (error) {
      return { ...progress, stoppedBy: signal?.aborted ? 'cancelled' : 'error',
        errorCode: error instanceof Error && /^[A-Za-z0-9_.-]{1,128}$/u.test(error.message) ? error.message : 'MESSAGE_HISTORY_FAILED' }
    }
  }
  return progress
}
