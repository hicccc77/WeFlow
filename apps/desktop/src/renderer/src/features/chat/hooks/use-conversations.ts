import { useEffect, useMemo, useRef, useState } from 'react'
import { useInfiniteQuery } from '@tanstack/react-query'
import type { WeFlowLiteConversationPage } from '../../../../../shared/bridge'
import { ConversationPageRecovery, conversationSourceChanged, conversationPageContinuation, mergeConversationPages } from '../../../conversation-pages'
import { conversationGroupPlaceholder, sortConversationList } from '../../../conversation-list'
import { toConversationFixture } from '../chat-items'

const CONVERSATION_PAGE_SIZE = 100
// Continue the directory after the selected chat has had a chance to load.
const CONVERSATION_BACKGROUND_PAGE_SIZE = 100

/** Paged conversations shared by message export and the report friend picker. */
export function useConversations({ activeAccountId, hasRemoteAccount }: {
  activeAccountId: string
  hasRemoteAccount: boolean
}) {
  const [conversationRevision, setConversationRevision] = useState(0)
  const recovery = useRef(new ConversationPageRecovery())
  const conversationKey = useMemo(() => ['conversation-pages', activeAccountId, hasRemoteAccount, conversationRevision] as const,
    [activeAccountId, hasRemoteAccount, conversationRevision])
  const conversationQuery = useInfiniteQuery({
    queryKey: conversationKey,
    queryFn: ({ pageParam }): Promise<WeFlowLiteConversationPage> => window.weflowLite.conversations.page(activeAccountId, {
      pageSize: pageParam ? CONVERSATION_BACKGROUND_PAGE_SIZE : CONVERSATION_PAGE_SIZE, cursor: pageParam
    }),
    initialPageParam: '',
    getNextPageParam: (_lastPage, pages, _lastPageParam, pageParams) => conversationPageContinuation(pages, pageParams).nextCursor,
    enabled: hasRemoteAccount,
    retry: (attempt, error) => attempt < 1 && conversationSourceChanged(error),
    retryDelay: 250,
    staleTime: Infinity,
    gcTime: 300_000,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false
  })
  const conversationContinuation = conversationPageContinuation(conversationQuery.data?.pages ?? [], conversationQuery.data?.pageParams ?? [])
  const { fetchNextPage, isFetching: fetchingConversations, isError: conversationsFailed } = conversationQuery
  useEffect(() => {
    if (fetchingConversations) return
    if (!conversationContinuation.nextCursor && conversationQuery.isSuccess) recovery.current.reset()
    if (conversationsFailed && recovery.current.restart(activeAccountId, conversationQuery.error, conversationContinuation.nextCursor))
      setConversationRevision(value => value + 1)
  }, [activeAccountId, conversationContinuation.nextCursor, conversationQuery.error, conversationQuery.isSuccess, conversationsFailed, fetchingConversations])
  useEffect(() => {
    // One page at a time; a failed or stalled continuation waits for 重试/刷新.
    if (!hasRemoteAccount || !conversationContinuation.nextCursor || conversationContinuation.error
      || fetchingConversations || conversationsFailed) return
    const timer = window.setTimeout(() => { void fetchNextPage({ cancelRefetch: false }).catch(() => undefined) }, 350)
    return () => window.clearTimeout(timer)
  }, [conversationContinuation.error, conversationContinuation.nextCursor, conversationsFailed, fetchNextPage, fetchingConversations, hasRemoteAccount])
  // Native joins identity metadata for this page; an unrelated first contact
  // page must not overwrite a valid session name or delay message loading.
  const orderedConversations = useMemo(() => sortConversationList(mergeConversationPages(conversationQuery.data?.pages ?? [])
    .map(toConversationFixture)), [conversationQuery.data])
  const remoteConversations = useMemo(() => orderedConversations.filter(item => !conversationGroupPlaceholder(item.id)), [orderedConversations])
  const conversationPresentationPage = !conversationContinuation.error && conversationQuery.isSuccess && !conversationQuery.isRefetching
    ? conversationQuery.data.pages[0] : undefined
  return { conversationQuery, conversationContinuation, remoteConversations, conversationPresentationPage }
}
