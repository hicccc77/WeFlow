import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { WeFlowLiteAccount } from '../../../shared/bridge'
import { accountContactUsername, CONTACT_EXACT_PREFIX, localAvatarDataUri, senderContactQueryKey } from '../chat-avatar'
import { accountProfileKey, readAccountProfileCache, writeAccountProfileCache, type CachedAccountProfile } from '../account-profile-cache'
import { createWorkspaceAccountSelection, workspaceAccountId } from '../workspace-account'

export type AccountFixture = {
  id: string
  name: string
  initials: string
  state: 'ready' | 'locked' | 'degraded'
  unread: number
  username?: string
  profileKey?: string
  avatarUri?: string
}

export const emptyAccount: AccountFixture = {
  id: '',
  name: '未连接账号',
  initials: '-',
  state: 'degraded',
  unread: 0
}

/**
 * Account registry, the confirmed active account and the switch flow. A switch
 * is published only after Main confirms it; an unconfirmed outcome blocks
 * further switches until the user explicitly re-reads the account state.
 */
export function useAccountSelection() {
  const queryClient = useQueryClient()
  const [switchingAccount, setSwitchingAccount] = useState(false)
  const [accountSelectionUnconfirmed, setAccountSelectionUnconfirmed] = useState(false)
  const [accountSwitchNotice, setAccountSwitchNotice] = useState('')
  const accountSwitchInProgress = useRef(false)
  const workspaceMounted = useRef(true)
  const accountSelection = useMemo(() => createWorkspaceAccountSelection({
    select: id => window.weflowLite.accounts.select(id),
    list: () => window.weflowLite.accounts.list()
  }), [])
  useEffect(() => {
    workspaceMounted.current = true
    return () => { workspaceMounted.current = false; accountSelection.discard() }
  }, [accountSelection])
  const accountQuery = useQuery({
    queryKey: ['accounts'],
    queryFn: async (): Promise<WeFlowLiteAccount[]> => window.weflowLite?.accounts?.list?.() ?? [],
    retry: false,
    enabled: !switchingAccount && !accountSelectionUnconfirmed,
    staleTime: 30_000,
    refetchInterval: 30_000,
    refetchOnWindowFocus: false
  })
  // The workspace must never present synthetic conversations as if they came
  // from a user's database. An empty registry is a real state until onboarding
  // discovers and registers a source.
  const [activeAccountId, setActiveAccountId] = useState('')
  const [accountEpoch, setAccountEpoch] = useState(0)
  const hasRemoteAccount = !switchingAccount && !accountSelectionUnconfirmed && Boolean(activeAccountId)
    && workspaceAccountId(accountQuery.data ?? [], activeAccountId) === activeAccountId
  // subjectId is the account folder name; profile lookups need the contact username.
  const selfAccount = accountQuery.data?.find(account => account.id === activeAccountId)
  const selfUsername = accountContactUsername(selfAccount?.subjectId ?? '')
  const selfProfileKey = selfAccount && accountProfileKey(selfAccount)
  // The account's own contact row carries its nickname. Same key as the avatar lookup, so both share one read.
  const selfContact = useQuery({
    queryKey: senderContactQueryKey(activeAccountId, accountEpoch, selfUsername, selfProfileKey),
    queryFn: () => window.weflowLite.data.contacts(activeAccountId, `${CONTACT_EXACT_PREFIX}${selfUsername}`, 1, 0),
    enabled: hasRemoteAccount && Boolean(selfUsername),
    staleTime: 300_000, gcTime: 600_000, retry: false,
    refetchOnWindowFocus: false, refetchOnReconnect: false
  })
  const selfName = selfContact.data?.find(contact => contact.username === selfUsername)?.nickname ?? ''
  const [profiles, setProfiles] = useState(() => {
    try { return readAccountProfileCache(localStorage) }
    catch { return new Map<string, CachedAccountProfile>() }
  })
  const registry = useRef(accountQuery.data)
  registry.current = accountQuery.data
  useEffect(() => {
    if (!accountQuery.data) return
    const keys = new Set(accountQuery.data.map(accountProfileKey))
    const current = accountQuery.data.find(account => account.id === activeAccountId)
    setProfiles(previous => {
      const next = new Map([...previous].filter(([key]) => keys.has(key)))
      const key = current && accountProfileKey(current)
      const changedName = key && selfName && next.get(key)?.nickname !== selfName
      if (changedName) next.set(key, { ...next.get(key), nickname: selfName })
      return next.size !== previous.size || changedName ? next : previous
    })
  }, [accountQuery.data, activeAccountId, selfName])
  useEffect(() => {
    try { writeAccountProfileCache(localStorage, profiles) } catch { /* Keep the in-memory cache. */ }
  }, [profiles])
  const cacheAccountAvatar = useCallback((key: string | undefined, value: string) => {
    const avatarUri = localAvatarDataUri(value)
    if (!key || !avatarUri || !registry.current?.some(account => accountProfileKey(account) === key)) return
    setProfiles(previous => previous.get(key)?.avatarUri === avatarUri ? previous
      : new Map(previous).set(key, { ...previous.get(key), avatarUri }))
  }, [])
  const accounts = accountQuery.data?.map(account => {
    const key = accountProfileKey(account)
    const profile = profiles.get(key)
    return {
      ...toAccountFixture(account, (account.id === activeAccountId ? selfName : '') || profile?.nickname),
      username: accountContactUsername(account.subjectId), profileKey: key, avatarUri: profile?.avatarUri
    }
  }) ?? []
  const activeAccount = accounts.find((account) => account.id === activeAccountId) ?? emptyAccount

  useEffect(() => {
    if (switchingAccount || accountSelectionUnconfirmed || accountSelection.pending) return
    const confirmedId = workspaceAccountId(accountQuery.data ?? [], activeAccountId)
    if (confirmedId !== activeAccountId) {
      setActiveAccountId(confirmedId)
    }
  }, [activeAccountId, accountQuery.data, switchingAccount, accountSelectionUnconfirmed, accountSelection])

  const selectAccount = async (account?: AccountFixture) => {
    if (accountSwitchInProgress.current || accountSelection.pending || (account?.id === activeAccountId && hasRemoteAccount)) return
    accountSwitchInProgress.current = true
    // The controller synchronously takes the request slot before any await.
    const pending = account ? accountSelection.select(account.id) : accountSelection.refresh()
    setSwitchingAccount(true)
    setAccountSwitchNotice('')
    try {
      const outcome = await pending
      if (!workspaceMounted.current || outcome.kind === 'discarded' || outcome.kind === 'busy') return
      // Cancel stale registry reads before publishing the confirmed response.
      await queryClient.cancelQueries({ queryKey: ['accounts'], exact: true })
      if (!workspaceMounted.current) return
      if (outcome.kind === 'selected' || outcome.kind === 'reconciled') {
        const confirmed = outcome.account
        queryClient.setQueryData<WeFlowLiteAccount[]>(['accounts'], current => {
          if (outcome.kind === 'reconciled') return outcome.accounts
          const rows = (current ?? []).map(item => item.id === confirmed.id ? confirmed : { ...item, selected: false })
          return rows.some(item => item.id === confirmed.id) ? rows : [...rows, confirmed]
        })
        setActiveAccountId(confirmed.id)
        setAccountEpoch(value => value + 1)
        setAccountSelectionUnconfirmed(false)
        if (outcome.kind === 'reconciled' && outcome.cause) setAccountSwitchNotice(
          account && confirmed.id !== account.id
            ? `未切换到目标账号，当前为 ${confirmed.displayName || confirmed.subjectId}。请重新连接目标账号。`
            : '已通过读取账号状态确认当前连接。')
      } else {
        setAccountSelectionUnconfirmed(true)
        setAccountSwitchNotice('切换结果待确认。请先刷新账号状态；页面不会自动重发切换请求。')
      }
    } catch {
      if (workspaceMounted.current) {
        setAccountSelectionUnconfirmed(true)
        setAccountSwitchNotice('切换结果待确认。请先刷新账号状态；页面不会自动重发切换请求。')
      }
    } finally {
      accountSwitchInProgress.current = false
      if (workspaceMounted.current) setSwitchingAccount(false)
    }
  }

  return {
    accountQuery, accounts, activeAccount, activeAccountId, accountEpoch, hasRemoteAccount, selfUsername,
    switchingAccount, accountSelectionUnconfirmed, accountSwitchNotice, selectAccount, cacheAccountAvatar,
    dismissAccountSwitchNotice: () => setAccountSwitchNotice('')
  }
}

function toAccountFixture(account: WeFlowLiteAccount, nickname = ''): AccountFixture {
  // The registry's displayName is the account folder name, so the contact nickname wins.
  // A whitespace-only nickname is intentional (as in WeFlow X), not missing.
  const name = nickname.trim() || nickname || account.displayName || account.subjectId
  return {
    id: account.id,
    name,
    initials: (name || '?').slice(0, 1),
    state: account.state === 'ready' ? 'ready' : account.state === 'locked' ? 'locked' : account.state === 'degraded' ? 'degraded' : 'locked',
    unread: 0
  }
}
