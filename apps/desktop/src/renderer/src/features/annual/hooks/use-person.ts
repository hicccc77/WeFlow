import { useQuery } from '@tanstack/react-query'
import type { WeFlowLiteContact } from '../../../../../shared/bridge'
import { useWorkspace } from '../../../app/workspace-context'
import { CONTACT_EXACT_PREFIX, senderContactQueryKey } from '../../../chat-avatar'
import { reportPersonName, useReportNamePreference } from '../annual-preferences'

/**
 * Name and avatar for someone a report mentions. Nicknames need the contact's
 * own nickname even when the chat list or report already supplied a remark.
 * Exact lookups share ChatAvatar's account- and epoch-bound cache entry.
 */
export function usePerson(accountId: string, username: string | null | undefined, reportedName = '', idle = true) {
  const preference = useReportNamePreference()
  const { remoteConversations, accountEpoch, hasRemoteAccount, activeAccountId } = useWorkspace()
  const id = username ?? ''
  const loaded = id ? remoteConversations.find(item => item.accountId === accountId && item.id === id) : undefined
  const contact = useQuery<WeFlowLiteContact[]>({
    networkMode: 'always',
    queryKey: senderContactQueryKey(accountId, accountEpoch, id),
    queryFn: () => window.weflowLite.data.contacts(accountId, `${CONTACT_EXACT_PREFIX}${id}`, 1, 0),
    enabled: idle && Boolean(id) && (preference === 'nickname' || (!loaded?.name && !reportedName.trim())) && hasRemoteAccount && accountId === activeAccountId,
    staleTime: 300_000,
    gcTime: 600_000,
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false
  })
  const found = contact.data?.find(item => item.username === id)
  const name = reportPersonName(preference, id, loaded?.name, reportedName, found)
  return { id, name, avatarUri: loaded?.avatarUri || found?.avatarRef || undefined }
}
