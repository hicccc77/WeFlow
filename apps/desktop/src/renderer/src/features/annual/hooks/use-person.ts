import { useQuery } from '@tanstack/react-query'
import type { WeFlowLiteContact } from '../../../../../shared/bridge'
import { useWorkspace } from '../../../app/workspace-context'
import { CONTACT_EXACT_PREFIX, senderContactQueryKey } from '../../../chat-avatar'
import { reportPersonName, resolvedPersonLabel, useReportNamePreference } from '../annual-preferences'

/**
 * Name and avatar for someone a report mentions. Nicknames use the enriched
 * conversation nickname when available, falling back to an exact contact read.
 * Exact lookups share ChatAvatar's account- and epoch-bound cache entry.
 */
export function usePerson(accountId: string, username: string | null | undefined, reportedName = '', idle = true) {
  const preference = useReportNamePreference()
  const { remoteConversations, accountEpoch, hasRemoteAccount, activeAccountId } = useWorkspace()
  const id = username ?? ''
  const loaded = id ? remoteConversations.find(item => item.accountId === accountId && item.id === id) : undefined
  const loadedNickname = loaded?.nickname?.trim()
  const needsContact = (preference === 'nickname' && !loadedNickname)
    || (preference === 'remark' && !resolvedPersonLabel(loaded?.name, id) && !resolvedPersonLabel(reportedName, id))
  const contact = useQuery<WeFlowLiteContact[]>({
    networkMode: 'always',
    queryKey: senderContactQueryKey(accountId, accountEpoch, id),
    queryFn: () => window.weflowLite.data.contacts(accountId, `${CONTACT_EXACT_PREFIX}${id}`, 1, 0),
    enabled: idle && Boolean(id) && needsContact && hasRemoteAccount && accountId === activeAccountId,
    staleTime: 300_000,
    gcTime: 600_000,
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false
  })
  const found = contact.data?.find(item => item.username === id)
  const name = reportPersonName(preference, id, loaded?.name, reportedName, found, loadedNickname)
  return { id, name, avatarUri: loaded?.avatarUri || found?.avatarRef || undefined }
}
