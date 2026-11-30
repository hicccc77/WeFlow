import { readProfilePreference } from './profile-preferences.ts'
import type { WeFlowLiteAccount } from '../../shared/bridge'
import { workspaceAccountId } from './workspace-account.ts'

export const ONBOARDING_STORAGE_KEY = 'weflow-lite.onboarding.v1'
const ONBOARDING_VERSION = 1

type OnboardingState = {
  version: number
  completed: boolean
  step: 'data-source' | 'readiness'
  privacyAccepted: boolean
  manualPath: string
  dataSourceMode: 'manual-path' | 'realtime-readonly'
  imageKeyEnabled: boolean
  lastProbeAtUnixMs: number | null
}

function browserStorage(): Storage | null {
  try { return typeof window === 'undefined' ? null : window.localStorage }
  catch { return null }
}

const DEFAULT_STATE: OnboardingState = {
  version: ONBOARDING_VERSION, completed: false, step: 'data-source', privacyAccepted: false,
  manualPath: '', dataSourceMode: 'realtime-readonly', imageKeyEnabled: false, lastProbeAtUnixMs: null
}

export function loadOnboardingState(storage = browserStorage()): OnboardingState {
  try {
    const state = JSON.parse((storage ? readProfilePreference(storage, ONBOARDING_STORAGE_KEY) : null) ?? 'null') as Partial<OnboardingState> | null
    if (state?.version !== ONBOARDING_VERSION) return { ...DEFAULT_STATE }
    return {
      version: ONBOARDING_VERSION,
      completed: state.completed === true,
      step: state.step === 'readiness' ? 'readiness' : 'data-source',
      privacyAccepted: state.privacyAccepted === true,
      manualPath: typeof state.manualPath === 'string' ? state.manualPath.slice(0, 1024) : '',
      dataSourceMode: state.dataSourceMode === 'manual-path' ? 'manual-path' : 'realtime-readonly',
      imageKeyEnabled: state.imageKeyEnabled === true,
      lastProbeAtUnixMs: Number.isFinite(state.lastProbeAtUnixMs) ? state.lastProbeAtUnixMs! : null
    }
  } catch { return { ...DEFAULT_STATE } }
}

export function saveOnboardingState(state: OnboardingState, storage = browserStorage()): void {
  if (!storage) return
  let previous: Record<string, unknown> = {}
  try {
    const saved: unknown = JSON.parse(readProfilePreference(storage, ONBOARDING_STORAGE_KEY) ?? 'null')
    if (saved && typeof saved === 'object' && !Array.isArray(saved)) {
      const record = saved as Record<string, unknown>
      if (record.version === ONBOARDING_VERSION) previous = record
    }
  } catch { /* The first writable connection can replace an unreadable record. */ }
  try { storage.setItem(ONBOARDING_STORAGE_KEY, JSON.stringify({ ...previous, ...state })) }
  catch { /* The wizard still works in this session. */ }
}

export function hasCompletedOnboarding(): boolean {
  return loadOnboardingState().completed
}

export type OnboardingProbe = {
  accounts: WeFlowLiteAccount[]
  selectedAccount?: WeFlowLiteAccount
  verification: { accountRead: boolean }
  errors: Partial<Record<'backend' | 'accounts' | 'account-open' | 'database-key', string>>
}

/** Native publishes an open handle only after verifying the database and reading its schema. */
export async function verifyOnboardingAccount(accountId: string): Promise<OnboardingProbe> {
  const api = window.weflowLite
  const backend = await api.system.getBackendStatus()
  if (backend.state !== 'ready') return { accounts: [], verification: { accountRead: false }, errors: { backend: backend.errorCode || 'ENGINE_NOT_STARTED' } }
  let accounts = await api.accounts.list()
  let selectedAccount = accounts.find(item => item.id === accountId && !item.removalPending)
  if (selectedAccount && selectedAccount.handleState !== 'open') {
    selectedAccount = await api.accounts.select(accountId)
    if (selectedAccount.id !== accountId) throw Error('ONBOARDING_ACCOUNT_RESPONSE_MISMATCH')
    accounts = await api.accounts.list()
    selectedAccount = accounts.find(item => item.id === accountId && !item.removalPending)
  }
  return { accounts, selectedAccount, verification: { accountRead: selectedAccount?.handleState === 'open' && selectedAccount.state === 'ready' }, errors: {} }
}

export function canCompleteOnboarding(probe: OnboardingProbe | null): boolean {
  return Boolean(probe?.selectedAccount && probe.verification.accountRead && workspaceAccountId(probe.accounts, '') === probe.selectedAccount.id)
}
