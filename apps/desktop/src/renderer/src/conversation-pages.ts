export type ConversationPage<T extends { id: string }> = { items: T[]; nextCursor: string; liveRefreshed?: boolean }

/** Source changes can invalidate an offset while WeChat commits new sessions. */
export function conversationSourceChanged(error: unknown): boolean {
  return /\bNATIVE_QUERY_SOURCE_UNAVAILABLE\b/u.test(error instanceof Error ? error.message : String(error ?? ''))
}

/** One automatic restart per walk; a stable completed walk enables the next. */
export class ConversationPageRecovery {
  private scope = ''
  private restarted = false
  restart(scope: string, error: unknown, cursor: string | undefined): boolean {
    if (scope !== this.scope) { this.scope = scope; this.restarted = false }
    if (!cursor || !conversationSourceChanged(error) || this.restarted) return false
    this.restarted = true
    return true
  }
  reset(): void { this.restarted = false }
}

/** Preserve first-seen order while using the latest payload for duplicate IDs. */
export function mergeConversationPages<T extends { id: string }>(pages: readonly ConversationPage<T>[]): T[] {
  const merged = new Map<string, T>()
  for (const page of pages) for (const item of page.items) {
    if (item.id) merged.set(item.id, item)
  }
  return [...merged.values()]
}

export function conversationPageContinuation(
  pages: readonly { nextCursor: string; items?: readonly { id: string }[]; liveRefreshed?: boolean }[], pageParams: readonly unknown[]
): { nextCursor?: string; error?: string } {
  if (!pages.length) return {}
  const nextCursor = pages[pages.length - 1].nextCursor
  if (!nextCursor) return {}
  if (pageParams.includes(nextCursor)) return { error: '会话分页游标重复，已停止继续读取；请刷新列表后重试。' }
  const lastItems = pages[pages.length - 1].items
  if (lastItems && !pages[pages.length - 1].liveRefreshed) {
    const previousIds = new Set(pages.slice(0, -1).flatMap(page => page.items?.map(item => item.id) ?? []))
    if (!lastItems.some(item => item.id && !previousIds.has(item.id))) return { error: '会话分页没有返回新会话，已停止继续读取；请刷新列表后重试。' }
  }
  return { nextCursor }
}

/**
 * Live refresh re-reads only the first page. Its fresh items lead; old
 * first-page items pushed down by newer chats stay until reloaded, and a
 * later page drops items that moved up, so no stale copy outranks a fresh one.
 */
export function replaceFirstConversationPage<T extends { id: string }>(
  pages: readonly ConversationPage<T>[], first: ConversationPage<T>
): ConversationPage<T>[] {
  if (!pages.length) return [first]
  const fresh = new Set(first.items.map(item => item.id))
  const later = pages.slice(1).map(page => {
    const items = page.items.filter(item => !fresh.has(item.id))
    return items.length === page.items.length ? page : { ...page, liveRefreshed: true, items }
  })
  const laterIds = new Set(later.flatMap(page => page.items.map(item => item.id)))
  const kept = pages[0].items.filter(item => !fresh.has(item.id) && !laterIds.has(item.id))
  // Loaded later pages continue from the original cursor; a lone page takes the fresh one.
  const nextCursor = pages.length === 1 ? first.nextCursor : pages[0].nextCursor
  return [{ ...pages[0], items: [...first.items, ...kept], nextCursor }, ...later]
}
