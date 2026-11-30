import type { WeFlowLiteAccount, WeFlowLiteBridge } from '../../shared/bridge'

export type OnboardingConnectionPhase = 'discovering' | 'importing-key' | 'acquiring-key' | 'opening'
export function onboardingConnectionPhaseText(phase: OnboardingConnectionPhase): string {
  return { discovering: '正在确认所选账号的数据目录…', 'importing-key': '正在验证手动输入的密钥…', 'acquiring-key': '正在获取数据库密钥…', opening: '正在打开并验证数据库…' }[phase]
}

export type OnboardingConnectionRequest = {
  sourceLocationId: string
  accountId?: string
  mode: 'auto' | 'manual'
  databaseKeyHex?: string
  /** Wait budget for automatic acquisition; macOS needs longer for its login step. */
  acquireTimeoutSeconds?: number
  /** A separate explicit action; ordinary reconnects reuse the account's saved binding. */
  forceAcquire?: boolean
  onPhase?(phase: OnboardingConnectionPhase): void
  /** Shows the acquisition's steps while it runs; the returned function stops it. */
  acquisitionProgress?: (accountId: string) => () => void
}

export type OnboardingAccountsBridge = Pick<
  WeFlowLiteBridge['accounts'],
  'discover' | 'list' | 'acquireDatabaseKey' | 'importDatabaseKey' | 'select'
>

/** An explicit connection attempt, bound to this request's source and account. */
export async function connectOnboardingAccount(
  request: OnboardingConnectionRequest,
  accounts: OnboardingAccountsBridge
): Promise<WeFlowLiteAccount> {
  // Capture inputs before the first await: editing the form while an attempt
  // runs must not switch the account or key halfway through that attempt.
  const sourceLocationId = request.sourceLocationId.trim()
  const requestedAccountId = request.accountId?.trim() ?? ''
  const mode = request.mode
  const databaseKeyHex = mode === 'manual' ? request.databaseKeyHex?.trim() ?? '' : ''
  const acquireTimeoutSeconds = request.acquireTimeoutSeconds ?? 120
  const forceAcquire = request.forceAcquire === true
  if (mode !== 'auto' && mode !== 'manual') throw new Error('ONBOARDING_CONNECTION_MODE_INVALID')
  if (request.forceAcquire !== undefined && typeof request.forceAcquire !== 'boolean') throw new Error('ONBOARDING_CONNECTION_MODE_INVALID')
  if (!Number.isSafeInteger(acquireTimeoutSeconds) || acquireTimeoutSeconds < 1 || acquireTimeoutSeconds > 900) {
    throw new Error('ONBOARDING_CONNECTION_TIMEOUT_INVALID')
  }
  if (mode === 'manual' && !/^[0-9a-fA-F]{64}$/.test(databaseKeyHex)) {
    throw new Error('DATABASE_KEY_HEX_INVALID')
  }
  if (!sourceLocationId && !requestedAccountId) throw new Error('ONBOARDING_ACCOUNT_SELECTION_REQUIRED')

  // discover returns only candidates for the submitted path. It also registers
  // them, which makes automatic acquisition work with an initially empty store.
  request.onPhase?.('discovering')
  const candidates = sourceLocationId
    ? await accounts.discover(sourceLocationId)
    : await accounts.list()
  if (!Array.isArray(candidates) || candidates.some(candidate => !candidate || typeof candidate.id !== 'string' || !candidate.id.trim())) {
    throw new Error('ONBOARDING_ACCOUNT_RESPONSE_INVALID')
  }
  const uniqueCandidates = new Map(candidates.map(candidate => [candidate.id, candidate]))
  if (uniqueCandidates.size !== candidates.length) throw new Error('ONBOARDING_ACCOUNT_RESPONSE_INVALID')
  if (candidates.length === 0) throw new Error('ONBOARDING_ACCOUNT_NOT_FOUND')

  const account = requestedAccountId
    ? uniqueCandidates.get(requestedAccountId)
    : candidates.length === 1 ? candidates[0] : undefined
  if (!account) {
    throw new Error(requestedAccountId
      ? sourceLocationId ? 'ONBOARDING_SOURCE_ACCOUNT_MISMATCH' : 'ONBOARDING_ACCOUNT_NOT_FOUND'
      : 'ONBOARDING_ACCOUNT_SELECTION_REQUIRED')
  }
  const accountId = account.id
  if (account.removalPending) throw new Error('ACCOUNT_REMOVAL_IN_PROGRESS')

  if (mode === 'manual') {
    request.onPhase?.('importing-key')
    const imported = await accounts.importDatabaseKey(accountId, databaseKeyHex)
    assertSameAccount(imported, accountId)
  } else if (forceAcquire || account.handleState !== 'open' && account.usable !== true) {
    // `usable` is the owner's source-bound saved-key readiness. A closed or
    // inactive handle does not mean the key is missing. select() opens and
    // validates that binding; a failure must surface, never start a scan silently.
    request.onPhase?.('acquiring-key')
    const stopProgress = request.acquisitionProgress?.(accountId)
    const acquired = await accounts.acquireDatabaseKey(accountId, 0, 'auto', acquireTimeoutSeconds)
      .finally(() => stopProgress?.())
    assertSameAccount(acquired?.account, accountId)
    if (acquired.evidence?.databaseProbeSucceeded !== true) throw new Error('ONBOARDING_DATABASE_KEY_NOT_VERIFIED')
  }

  // Always select the resolved account, even for an already open handle. An
  // unrelated previously selected account must never become the result.
  request.onPhase?.('opening')
  const opened = await accounts.select(accountId)
  assertSameAccount(opened, accountId)
  if (opened.handleState !== 'open') throw new Error('ONBOARDING_ACCOUNT_NOT_OPEN')
  if (opened.selected !== true || opened.state !== 'ready') throw new Error('ONBOARDING_ACCOUNT_SELECTION_UNCONFIRMED')
  return opened
}

function assertSameAccount(account: WeFlowLiteAccount | undefined, expectedId: string): asserts account is WeFlowLiteAccount {
  if (!account || account.id !== expectedId) throw new Error('ONBOARDING_ACCOUNT_RESPONSE_MISMATCH')
}
