import { readProfilePreference } from './profile-preferences.ts'
import type { WeFlowLiteAccount } from '../../shared/bridge'
import { localAvatarDataUri } from './chat-avatar.ts'

export type CachedAccountProfile = { nickname?: string; avatarUri?: string }
export const ACCOUNT_PROFILE_CACHE_KEY = 'weflow-lite.account-profiles.v1'

/** Presentation only: a re-registered or replaced data source must not inherit another profile. */
export function accountProfileKey(account: Pick<WeFlowLiteAccount, 'id' | 'subjectId' | 'sourceProfile' | 'dataSourcePath'>): string {
  return JSON.stringify([account.id, account.subjectId, account.sourceProfile, account.dataSourcePath ?? ''])
}

export function readAccountProfileCache(storage: Pick<Storage, 'getItem'>): Map<string, CachedAccountProfile> {
  const profiles = new Map<string, CachedAccountProfile>()
  try {
    const entries: unknown = JSON.parse(readProfilePreference(storage, ACCOUNT_PROFILE_CACHE_KEY) ?? '[]')
    if (!Array.isArray(entries)) return profiles
    for (const entry of entries) {
      if (!Array.isArray(entry) || entry.length !== 2 || typeof entry[0] !== 'string') continue
      const profile = entry[1] as CachedAccountProfile | null
      if (!profile || typeof profile !== 'object') continue
      const nickname = typeof profile.nickname === 'string' && profile.nickname ? profile.nickname : undefined
      const avatarUri = localAvatarDataUri(profile.avatarUri)
      if (nickname || avatarUri) profiles.set(entry[0], { nickname, avatarUri })
    }
  } catch { /* A missing, unavailable or damaged UI cache cannot block the workspace. */ }
  return profiles
}

export function writeAccountProfileCache(storage: Pick<Storage, 'setItem'>, profiles: ReadonlyMap<string, CachedAccountProfile>): void {
  try { storage.setItem(ACCOUNT_PROFILE_CACHE_KEY, JSON.stringify([...profiles])) }
  catch { /* Storage quota/availability does not discard the in-memory profiles. */ }
}
