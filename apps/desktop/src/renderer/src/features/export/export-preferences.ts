import { readProfilePreference } from '../../profile-preferences.ts'
import { useSyncExternalStore } from 'react'
import { CHAT_EXPORT_OFFERED_FORMATS } from '../../../../shared/chat-export-formats.ts'
import {
  CHAT_EXPORT_CONFLICT_POLICIES, CHAT_EXPORT_MEDIA_KINDS, CHAT_EXPORT_NAME_PREFERENCES, CHAT_EXPORT_OUTPUT_LAYOUTS, CHAT_EXPORT_XLSX_COLUMNS,
  type ChatExportMediaKind, type ChatExportXlsxColumn
} from '../../../../shared/chat-export-v2.ts'
import { exportDirectoryValid } from './export-center-model.ts'
import { DEFAULT_EXPORT_OPTION_CHOICES, type ExportOptionChoices } from './export-options-model.ts'

/**
 * Export defaults kept between exports and restarts (WeFlow's 导出路径 and 全局配置):
 * where documents go and how, the format, which attachments, names, Excel columns and
 * avatars. Nothing here is account-bound.
 */
export type ExportPreferences = ExportOptionChoices & {
  directory: string
  format: string
  /** The current engine's single attachment switch. */
  includeMedia: boolean
  /** The v2 engine's attachment kinds. */
  mediaKinds: ChatExportMediaKind[]
  voiceTranscripts: boolean
}

export const EXPORT_PREFERENCES_STORAGE_KEY = 'weflow-lite.export.preferences.v1'
export const DEFAULT_EXPORT_PREFERENCES: ExportPreferences = {
  directory: '', format: 'xlsx', includeMedia: false, mediaKinds: [], voiceTranscripts: false, ...DEFAULT_EXPORT_OPTION_CHOICES
}

const oneOf = <T extends string>(value: unknown, known: readonly T[], fallback: T): T => known.includes(value as T) ? value as T : fallback

/** Known columns once each in the Engine's order; anything else is the default sheet. */
function columnsOf(value: unknown): ChatExportXlsxColumn[] | null {
  if (!Array.isArray(value)) return null
  const columns = CHAT_EXPORT_XLSX_COLUMNS.filter(column => value.includes(column))
  return columns.length ? columns : null
}

/** Anything unreadable falls back field by field to the defaults. */
export function parseExportPreferences(raw: string | null): ExportPreferences {
  let value: Record<string, unknown> = {}
  try {
    const parsed: unknown = raw ? JSON.parse(raw) : {}
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) value = parsed as Record<string, unknown>
  } catch { /* defaults */ }
  const kinds = Array.isArray(value.mediaKinds) ? value.mediaKinds : []
  return {
    directory: typeof value.directory === 'string' && exportDirectoryValid(value.directory) ? value.directory.trim() : '',
    // A retired format is not offered, so it is no longer a default either.
    format: CHAT_EXPORT_OFFERED_FORMATS.some(item => item.id === value.format) ? value.format as string : DEFAULT_EXPORT_PREFERENCES.format,
    includeMedia: value.includeMedia === true,
    mediaKinds: CHAT_EXPORT_MEDIA_KINDS.filter(kind => kinds.includes(kind)),
    voiceTranscripts: value.voiceTranscripts === true,
    outputLayout: oneOf(value.outputLayout, CHAT_EXPORT_OUTPUT_LAYOUTS, DEFAULT_EXPORT_OPTION_CHOICES.outputLayout),
    conflictPolicy: oneOf(value.conflictPolicy, CHAT_EXPORT_CONFLICT_POLICIES, DEFAULT_EXPORT_OPTION_CHOICES.conflictPolicy),
    displayNamePreference: oneOf(value.displayNamePreference, CHAT_EXPORT_NAME_PREFERENCES, DEFAULT_EXPORT_OPTION_CHOICES.displayNamePreference),
    xlsxColumns: columnsOf(value.xlsxColumns),
    avatars: value.avatars === true
  }
}

const storage = () => typeof window === 'undefined' ? null : window.localStorage
let current: ExportPreferences | null = null
const listeners = new Set<() => void>()

export function exportPreferences(): ExportPreferences {
  if (!current) {
    try {
      const local = storage()
      current = parseExportPreferences((local ? readProfilePreference(local, EXPORT_PREFERENCES_STORAGE_KEY) : null) ?? null) }
    catch { current = DEFAULT_EXPORT_PREFERENCES }
  }
  return current
}

export function updateExportPreferences(patch: Partial<ExportPreferences>): void {
  const next = parseExportPreferences(JSON.stringify({ ...exportPreferences(), ...patch }))
  current = next
  try { storage()?.setItem(EXPORT_PREFERENCES_STORAGE_KEY, JSON.stringify(next)) } catch { /* Exporting works without storage. */ }
  for (const listener of listeners) listener()
}

const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } }

export function useExportPreferences(): ExportPreferences {
  return useSyncExternalStore(subscribe, exportPreferences, exportPreferences)
}
