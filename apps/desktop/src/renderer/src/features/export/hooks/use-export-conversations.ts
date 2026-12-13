import { useMemo } from 'react'
import type { ChatExportStats } from '../../../../../shared/chat-export-v2'
import { useWorkspace } from '../../../app/workspace-context'
import { conversationDisplayName, useReportNamePreference } from '../../annual/annual-preferences'
import { sortExportRows, type ExportSessionRow, type ExportSort } from '../export-center-model'

const EMPTY_STATS: ReadonlyMap<string, ChatExportStats> = new Map()

export function useSortedExportRows(rows: readonly ExportSessionRow[], sort: ExportSort,
  stats: ReadonlyMap<string, ChatExportStats>, statsVersion: number) {
  const usesStats = sort.key !== 'recent' && sort.key !== 'name'
  const sortStats = usesStats ? stats : EMPTY_STATS
  // Stats are updated in place. Their version only invalidates count-based sorts.
  const sortStatsVersion = usesStats ? statsVersion : 0
  return useMemo(() => sortExportRows(rows, sort, sortStats), [rows, sort, sortStats, sortStatsVersion])
}

/**
 * Shows conversations as each page arrives.
 */
export function useExportConversations() {
  const { activeAccountId, accountEpoch, remoteConversations, conversationQuery, conversationContinuation, conversationPresentationPage } = useWorkspace()
  const namePreference = useReportNamePreference()
  const conversations = useMemo<ExportSessionRow[]>(() => remoteConversations
    .filter(item => item.accountId === activeAccountId)
    .map(item => ({
      id: item.id,
      name: conversationDisplayName(namePreference, item),
      kind: item.kind,
      preview: item.preview,
      avatarUri: item.avatarUri,
      lastActivityUnixMs: item.lastActivityUnixMs,
      remark: item.remark,
      nickname: item.nickname
    })), [activeAccountId, namePreference, remoteConversations])
  const error = conversationContinuation.error ?? (conversationQuery.isError ? '会话读取失败，请重新读取。' : '')
  return {
    accountEpoch,
    conversations,
    presentationPage: conversationPresentationPage,
    loading: conversationQuery.isLoading,
    /** More pages are still on their way. */
    loadingMore: Boolean(conversationContinuation.nextCursor) && !error,
    retrying: conversationQuery.isFetching,
    retry: () => { void conversationQuery.refetch() },
    error
  }
}

export type ExportConversationSource = ReturnType<typeof useExportConversations>
