// Directory metadata is a candidate, not a decrypted account or a ready source.
export type AccountDataSourceCandidate = {
  path: string
  accountDirectory: string
  origin: 'default' | 'wechat-config' | 'user-selection'
  layout: 'wechat-v4-session'
  lastActiveUnixMs?: string
  /** WeChat username the folder is named after. Display only. */
  wxid?: string
  /** Set when WeChat's own config names this account as the latest login. */
  nickname?: string
  /** The login-screen avatar WeChat keeps on disk, as a bounded data: URL. */
  avatarDataUrl?: string
  detected: true
  usable: false
  enabled: false
  verified: false
}

export type AccountDataSourceDetection = {
  candidates: AccountDataSourceCandidate[]
  currentAccount?: { wxid: string; nickname: string; avatarUrl: string }
  checkedRoots: number
  visitedEntries: number
  truncated: boolean
  diagnostics: string[]
}

export type AccountDirectorySelection = {
  canceled: boolean
  path?: string
  detection?: AccountDataSourceDetection
}

/** WeChat 4 names account folders `<username>_<4 chars>` (same rule as WeFlow). */
export function accountDirectoryUsername(directory: string): string {
  const value = directory.trim()
  if (/^wxid_/i.test(value)) return value.match(/^wxid_[^_]+/i)?.[0] ?? value
  return value.match(/^(.+)_[a-zA-Z0-9]{4}$/)?.[1] ?? value
}
