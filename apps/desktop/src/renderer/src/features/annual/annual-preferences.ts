import { readProfilePreference } from '../../profile-preferences.ts'
import { useSyncExternalStore } from 'react'
import type { WeFlowLiteContact } from '../../../../shared/bridge'

export type ReportNamePreference = 'remark' | 'nickname'

const STORAGE_KEY = 'weflow-lite.annual.name-preference.v1'
let current: ReportNamePreference | undefined
const listeners = new Set<() => void>()

/** Only the display choice is saved; contact names stay in the account's query cache. */
function namePreference(): ReportNamePreference {
  if (current === undefined) {
    try { current = readProfilePreference(window.localStorage, STORAGE_KEY) === 'nickname' ? 'nickname' : 'remark' }
    catch { current = 'remark' }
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

/** A missing nickname must not reveal a remark when the user chose nicknames. */
export function reportPersonName(preference: ReportNamePreference, username: string, loadedName: string | undefined, reportedName: string,
  contact: Pick<WeFlowLiteContact, 'remark' | 'displayName' | 'nickname'> | undefined): string {
  if (preference === 'nickname') return contact?.nickname.trim() || username || '未知好友'
  return loadedName || reportedName.trim() || contact?.remark || contact?.displayName || contact?.nickname || username || '未知好友'
}
