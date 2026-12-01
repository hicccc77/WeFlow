import { useQuery } from '@tanstack/react-query'
import type { WeFlowLiteContact } from '../../../../../shared/bridge'
import { useWorkspace } from '../../../app/workspace-context'
import { CONTACT_EXACT_PREFIX, senderContactQueryKey } from '../../../chat-avatar'
import { useDebouncedValue } from '../../../hooks/use-debounced-value'
import {
  collectDirectoryMatches, currentDirectoryMatches, directoryQueryText, FRIEND_SEARCH_DEBOUNCE_MS, friendDirectoryOptions, friendSearchNeedle, friendSearchStatus
} from '../friend-search'

/**
 * Search text for a friend list: local matching follows every keystroke; the
 * directory keyword search (微信号, remark, nickname…) runs once the text has
 * settled, one cached read per account session and query, never per row.
 * Without the directory, or when it fails, the list keeps local matches and
 * `status` says so.
 */
export function useFriendSearch({ accountId, accountEpoch, search }: { accountId: string; accountEpoch: number; search: string }) {
  const needle = friendSearchNeedle(search)
  const settledNeedle = friendSearchNeedle(useDebouncedValue(search, FRIEND_SEARCH_DEBOUNCE_MS))
  const text = directoryQueryText(settledNeedle)
  const supported = typeof window.weflowLite.data?.contactDirectory === 'function'
  const directory = useQuery({
    queryKey: ['friend-directory-search', accountId, accountEpoch, text],
    queryFn: ({ signal }) => collectDirectoryMatches(offset => window.weflowLite.data.contactDirectory(accountId, friendDirectoryOptions(text, offset)), { signal }),
    enabled: supported && Boolean(accountId) && Boolean(text),
    staleTime: 60_000, gcTime: 5 * 60_000, retry: false,
    refetchOnWindowFocus: false, refetchOnReconnect: false
  })
  const matches = currentDirectoryMatches(needle, settledNeedle, directory.data)
  const status = friendSearchStatus({ needle, settledNeedle, supported, failed: directory.isError, result: directory.data })
  return { needle, matches, status }
}

const contactAlias = (contacts: readonly WeFlowLiteContact[] | undefined, username: string) =>
  contacts?.find(contact => contact.username === username)?.alias ?? undefined

/**
 * The 微信号 source of one mounted row: the directory search when it found the
 * contact, else the exact contact ChatAvatar reads (same key and request, so
 * the two share one cache entry). Only virtualized rows mount, and `idle`
 * holds the read while the list is scrolling, so passing rows read nothing.
 * Undefined while unknown.
 */
export function useFriendAlias({ accountId, accountEpoch, username, directoryAlias, idle }: {
  accountId: string
  accountEpoch: number
  username: string
  directoryAlias: string | undefined
  idle: boolean
}): string | undefined {
  const { activeAccountId, hasRemoteAccount } = useWorkspace()
  const contact = useQuery({
    queryKey: senderContactQueryKey(accountId, accountEpoch, username),
    queryFn: () => window.weflowLite.data.contacts(accountId, `${CONTACT_EXACT_PREFIX}${username}`, 1, 0),
    enabled: directoryAlias === undefined && idle && hasRemoteAccount && accountId === activeAccountId && Boolean(accountId && username),
    staleTime: 300_000, gcTime: 600_000, retry: false,
    refetchOnWindowFocus: false, refetchOnReconnect: false
  })
  return directoryAlias ?? contactAlias(contact.data, username)
}
