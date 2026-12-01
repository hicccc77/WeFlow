import type { WeFlowLiteAccount } from '../../shared/bridge'
import { accountDirectoryUsername, type AccountDataSourceCandidate } from '../../shared/account-discovery.ts'
import { localAvatarDataUri } from './chat-avatar.ts'
import { conversationTime } from './features/chat/chat-time.ts'

/** One row of the setup account pickers. */
export type AccountChoice = {
  /** A detected folder's path, or a saved account's id. */
  value: string
  /** The nickname when WeChat recorded one, otherwise the folder name. */
  name: string
  /** The folder name, when `name` is a nickname. */
  folder?: string
  lastUsed?: string
  avatar?: string
}

const lastActive = (candidate: AccountDataSourceCandidate) => Number(candidate.lastActiveUnixMs) || 0

function lastUsed(candidate: AccountDataSourceCandidate, now: Date): string | undefined {
  const time = conversationTime(candidate.lastActiveUnixMs ?? '', now)
  if (!time) return undefined
  // A bare clock time reads as today in a chat list, not next to an account.
  return `最近使用 ${time.includes(':') ? `今天 ${time}` : time}`
}

/** Detected folders, most recently used first (WeFlow's order); ties keep discovery order. */
export function detectedAccountChoices(candidates: readonly AccountDataSourceCandidate[], now: Date = new Date()): AccountChoice[] {
  return [...candidates].sort((a, b) => lastActive(b) - lastActive(a)).map(candidate => ({
    value: candidate.path,
    name: candidate.nickname || candidate.accountDirectory,
    folder: candidate.nickname ? candidate.accountDirectory : undefined,
    lastUsed: lastUsed(candidate, now),
    avatar: localAvatarDataUri(candidate.avatarDataUrl)
  }))
}

/** A saved account borrows the avatar and nickname of the detected folder of the same WeChat account. */
export function savedAccountChoices(accounts: readonly WeFlowLiteAccount[], candidates: readonly AccountDataSourceCandidate[]): AccountChoice[] {
  return accounts.map(account => {
    const username = accountDirectoryUsername(account.subjectId)
    const detected = username ? candidates.find(candidate => (candidate.wxid ?? accountDirectoryUsername(candidate.accountDirectory)) === username) : undefined
    const saved = account.displayName || account.subjectId
    return {
      value: account.id,
      name: detected?.nickname || saved,
      folder: detected?.nickname ? saved : undefined,
      avatar: localAvatarDataUri(detected?.avatarDataUrl)
    }
  })
}
