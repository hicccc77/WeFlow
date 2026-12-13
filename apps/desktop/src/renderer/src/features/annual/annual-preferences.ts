import { readProfilePreference } from '../../profile-preferences.ts'
import { useSyncExternalStore } from 'react'
import type { WeFlowLiteContact } from '../../../../shared/bridge'

export type ReportNamePreference = 'remark' | 'nickname' | 'id'

export const REPORT_NAME_OPTIONS: readonly { value: ReportNamePreference; label: string }[] = [
  { value: 'remark', label: '备注名' },
  { value: 'nickname', label: '微信昵称' },
  { value: 'id', label: '微信 ID' }
]

const STORAGE_KEY = 'weflow-lite.annual.name-preference.v1'
let current: ReportNamePreference | undefined
const listeners = new Set<() => void>()

/** Only the display choice is saved; contact names stay in the account's query cache. */
function namePreference(): ReportNamePreference {
  if (current === undefined) {
    try {
      const stored = readProfilePreference(window.localStorage, STORAGE_KEY)
      current = stored === 'nickname' || stored === 'id' ? stored : 'remark'
    } catch { current = 'remark' }
  }
  return current
}

export function updateReportNamePreference(value: ReportNamePreference): void {
  current = value
  try { window.localStorage.setItem(STORAGE_KEY, value) } catch { /* Keep the choice for this session when storage is unavailable. */ }
  for (const listener of listeners) listener()
}

const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } }

export function useReportNamePreference(): ReportNamePreference {
  return useSyncExternalStore(subscribe, namePreference, namePreference)
}

/** A raw wxid fallback must not shadow an enriched remark or nickname. */
export function resolvedPersonLabel(value: string | undefined, username: string): string {
  const trimmed = value?.trim() ?? ''
  return trimmed && trimmed !== username ? trimmed : ''
}

/** Format a conversation's display name according to the user's friend-name preference. */
export function conversationDisplayName(
  preference: ReportNamePreference,
  conversation: { id: string; name: string; kind: 'direct' | 'group' | 'official'; remark?: string; nickname?: string }
): string {
  if (conversation.kind !== 'direct') return conversation.name.trim() || conversation.id
  if (preference === 'id') return conversation.id
  if (preference === 'nickname') return conversation.nickname?.trim() || conversation.id
  return conversation.remark?.trim()
    || resolvedPersonLabel(conversation.name, conversation.id)
    || conversation.nickname?.trim()
    || conversation.id
}

/** A missing nickname must not reveal a remark when the user chose nicknames. */
export function reportPersonName(preference: ReportNamePreference, username: string, loadedName: string | undefined, reportedName: string,
  contact: Pick<WeFlowLiteContact, 'remark' | 'displayName' | 'nickname'> | undefined, loadedNickname?: string): string {
  if (preference === 'id') return username || '未知好友'
  if (preference === 'nickname') return loadedNickname?.trim() || contact?.nickname?.trim() || username || '未知好友'
  return resolvedPersonLabel(loadedName, username)
    || resolvedPersonLabel(reportedName, username)
    || contact?.remark?.trim()
    || resolvedPersonLabel(contact?.displayName, username)
    || contact?.nickname?.trim()
    || username
    || '未知好友'
}
