import type { ConversationListActivation } from '../features/export/hooks/conversation-presentation.ts'

export type PageId = 'export' | 'annual' | 'integration'

export const NAVIGATION_ITEMS: readonly { id: PageId; label: string }[] = [
  { id: 'export', label: '导出消息' },
  { id: 'annual', label: '年度报告' },
  { id: 'integration', label: '数据集成' }
]
export const KEEP_ALIVE_PAGES: readonly PageId[] = ['export']

export type ExportRequest = { accountId: string; conversationIds: readonly string[]; nonce: number }

export type NavigationState = {
  page: PageId
  visited: readonly PageId[]
  exportRequest: ExportRequest | null
  exportConversationActivation?: ConversationListActivation
}

export function createNavigationStore(initial: PageId = 'export') {
  let state: NavigationState = { page: initial, visited: [initial], exportRequest: null }
  let nonce = 0
  const listeners = new Set<() => void>()
  const publish = (next: NavigationState) => {
    state = next
    for (const listener of listeners) listener()
  }
  return {
    getSnapshot: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    navigate(page: PageId, options?: { exportRequest?: Omit<ExportRequest, 'nonce'>; exportConversationActivation?: ConversationListActivation }) {
      const request = options?.exportRequest
      if (page === state.page && !request) return
      const activation = page === 'export' ? options?.exportConversationActivation : undefined
      publish({
        page,
        visited: state.visited.includes(page) ? state.visited : [...state.visited, page],
        exportRequest: request ? { ...request, nonce: ++nonce } : state.exportRequest,
        ...(activation ? { exportConversationActivation: activation } : {})
      })
    },
    setExportConversationActivation(activation: ConversationListActivation | undefined) {
      if (state.page !== 'export' || state.exportConversationActivation === activation) return
      const { exportConversationActivation: _previous, ...current } = state
      publish(activation ? { ...current, exportConversationActivation: activation } : current)
    },
    consumeExportRequest(value: number) {
      if (state.exportRequest?.nonce === value) publish({ ...state, exportRequest: null })
    }
  }
}

export type NavigationStore = ReturnType<typeof createNavigationStore>

/** Whether a page's component tree is mounted for the given navigation state. */
export function pageMounted(state: Pick<NavigationState, 'page' | 'visited'>, page: PageId): boolean {
  return state.page === page || (KEEP_ALIVE_PAGES.includes(page) && state.visited.includes(page))
}

export const SIDEBAR_COLLAPSED_STORAGE_KEY = 'weflow-lite.sidebar-collapsed.v1'

export function parseSidebarCollapsed(value: string | null): boolean {
  return value === '1'
}
