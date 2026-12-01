import type { WeFlowLiteAccount, WeFlowLiteBridge } from '../../shared/bridge'

type AccountSelection = Pick<WeFlowLiteAccount, 'id' | 'selected' | 'state' | 'handleState' | 'removalPending'>

/** Settings can repair a selected account even when it has no usable data handle. */
export function accountSettingsAccount(accounts: WeFlowLiteAccount[], currentId: string): WeFlowLiteAccount | undefined {
  const current = accounts.find(account => account.id === currentId)
  if (current) return current
  const selected = accounts.filter(account => account.selected)
  return selected.length === 1 ? selected[0] : undefined
}

// Historical Ready is not an open Native handle. Only the unique Engine
// selection is authoritative; do not silently fall back to another account.
export function workspaceAccountId(accounts: AccountSelection[], _currentId: string): string {
  const selected = accounts.filter(account => account.selected === true)
  if (selected.length !== 1 || accounts.filter(account => account.id === selected[0].id).length !== 1) return ''
  const account = selected[0]
  return !account.removalPending && account.state === 'ready' && account.handleState === 'open' ? account.id : ''
}

type SelectionFailure = 'ACCOUNT_SELECTION_FAILED' | 'ACCOUNT_SELECTION_RESPONSE_INVALID' | 'ACCOUNT_SELECTION_NOT_OPEN'
export type WorkspaceSelectionOutcome =
  | { kind: 'selected'; account: WeFlowLiteAccount }
  | { kind: 'reconciled'; account: WeFlowLiteAccount; accounts: WeFlowLiteAccount[]; cause: SelectionFailure | null }
  | { kind: 'unconfirmed'; cause: SelectionFailure }
  | { kind: 'busy' | 'discarded' }

/** One select at a time. After uncertainty, read state; never repeat or roll back the select. */
export function createWorkspaceAccountSelection(bridge: Pick<WeFlowLiteBridge['accounts'], 'select' | 'list'>) {
  let pending: symbol | null = null
  const run = async (requestedId?: string): Promise<WorkspaceSelectionOutcome> => {
    if (pending) return { kind: 'busy' }
    const token = Symbol('account-selection')
    pending = token
    let cause: SelectionFailure | null = null
    try {
      if (requestedId !== undefined) {
        try {
          const account = await bridge.select(requestedId)
          if (pending !== token) return { kind: 'discarded' }
          if (!account || account.id !== requestedId || account.selected !== true) cause = 'ACCOUNT_SELECTION_RESPONSE_INVALID'
          else if (account.state !== 'ready' || account.handleState !== 'open') cause = 'ACCOUNT_SELECTION_NOT_OPEN'
          else return { kind: 'selected', account }
        } catch { cause = 'ACCOUNT_SELECTION_FAILED' }
      }
      if (pending !== token) return { kind: 'discarded' }
      // Engine processes this read after the earlier selection. A select RPC
      // timeout alone is not evidence that its Native operation was cancelled.
      try {
        const accounts = await bridge.list()
        if (pending !== token) return { kind: 'discarded' }
        if (!Array.isArray(accounts) || accounts.some(account => !account || typeof account.id !== 'string')) {
          return { kind: 'unconfirmed', cause: 'ACCOUNT_SELECTION_RESPONSE_INVALID' }
        }
        const id = workspaceAccountId(accounts, '')
        const account = accounts.find(candidate => candidate.id === id)
        if (id && account) return { kind: 'reconciled', account, accounts, cause }
      } catch { /* Keep the result unknown; no guessed account and no write retry. */ }
      return { kind: 'unconfirmed', cause: cause ?? 'ACCOUNT_SELECTION_FAILED' }
    } finally {
      if (pending === token) pending = null
    }
  }
  return {
    select: (id: string) => run(id),
    refresh: () => run(),
    get pending() { return pending !== null },
    discard: () => { pending = null }
  }
}
