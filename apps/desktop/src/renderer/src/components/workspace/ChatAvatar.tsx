import { memo, useEffect, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useWorkspaceScope } from '../../app/workspace-context'
import { avatarIdentityKey, chatAvatarQueryKey, CONTACT_EXACT_PREFIX, localAvatarDataUri, needsAvatarContact, readAvatarSource, retryAvatarOnMount, selectAvatarSource, senderContactQueryKey } from '../../chat-avatar'

type AvatarProps = { uri?: string; name: string; className: string; accountId?: string; username?: string; profileKey?: string; onLoaded?(uri: string): void }

/** Avatar bytes stay behind Main's bounded CDN reader and the renderer CSP. */
export const ChatAvatar = memo(function ChatAvatar(props: AvatarProps) {
  const { activeAccountId, accountEpoch, hasRemoteAccount } = useWorkspaceScope()
  return <AvatarImage key={avatarIdentityKey(props.accountId, props.username, props.uri, accountEpoch)} {...props}
    accountEpoch={accountEpoch} accountScope={props.accountId ?? activeAccountId}
    contactEnabled={hasRemoteAccount && props.accountId === activeAccountId} />
})

function AvatarImage({ uri, name, className, accountId, username, profileKey, onLoaded, accountEpoch, accountScope, contactEnabled }: AvatarProps & {
  accountEpoch: number; accountScope: string; contactEnabled: boolean
}) {
  const client = useQueryClient()
  const element = useRef<HTMLSpanElement>(null)
  const [visible, setVisible] = useState(false)
  const [failedSources, setFailedSources] = useState<string[]>([])
  const fail = (value: string) => setFailedSources(current => current.includes(value) ? current : [...current, value])
  useEffect(() => {
    if (!element.current) return
    const Observer = element.current.ownerDocument.defaultView?.IntersectionObserver
    if (!Observer) { setVisible(true); return }
    const observer = new Observer(entries => {
      if (entries.some(entry => entry.isIntersecting)) { setVisible(true); observer.disconnect() }
    }, { rootMargin: '80px' })
    observer.observe(element.current)
    return () => observer.disconnect()
  }, [])
  const profile = useQuery({
    networkMode: 'always',
    queryKey: senderContactQueryKey(accountId, accountEpoch, username, profileKey),
    queryFn: () => window.weflowLite.data.contacts(accountId!, `${CONTACT_EXACT_PREFIX}${username}`, 1, 0),
    enabled: contactEnabled && visible && Boolean(accountId && username) && needsAvatarContact(uri, failedSources),
    staleTime: 300_000, gcTime: 600_000, retry: false,
    refetchOnWindowFocus: false, refetchOnReconnect: false
  })
  const candidate = selectAvatarSource(uri, profile.data?.find(contact => contact.username === username)?.avatarRef, failedSources)
  const remote = candidate?.kind === 'remote' ? candidate.value : undefined
  const remoteKey = chatAvatarQueryKey(accountScope, accountEpoch, remote)
  const avatar = useQuery({
    networkMode: 'always',
    queryKey: remoteKey,
    queryFn: () => readAvatarSource(remote, url => window.weflowLite.accounts.readAccountAvatar(url)),
    enabled: visible && Boolean(remote),
    staleTime: 30 * 60_000,
    gcTime: 2 * 60_000,
    retry: false,
    retryOnMount: retryAvatarOnMount(client.getQueryState(remoteKey)?.errorUpdatedAt),
    refetchOnWindowFocus: false,
    refetchOnReconnect: false
  })
  useEffect(() => { if (avatar.isError && remote) fail(remote) }, [avatar.isError, remote])
  // Keep a previously decoded local image while a newer contact source is loading.
  const remoteSrc = remote ? localAvatarDataUri(avatar.data) : undefined
  const cachedSrc = uri && !failedSources.includes(uri) ? localAvatarDataUri(uri) : undefined
  const src = candidate?.kind === 'data' ? candidate.value : remote ? remoteSrc ?? cachedSrc : undefined
  // A cached placeholder's decode error must not poison the pending remote source.
  const imageSource = candidate?.kind === 'data' || remoteSrc ? candidate?.value : cachedSrc
  return <span ref={element} className={className} aria-label={name}>
    {src
      ? <img key={imageSource} src={src} alt="" decoding="async" onLoad={() => onLoaded?.(src)} onError={() => { if (imageSource) fail(imageSource) }} />
      : [...name.trim()][0] || '?'}
  </span>
}
