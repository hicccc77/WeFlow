import { useCallback, useRef, useState } from 'react'
import type { ChatExportCapabilities, ChatExportMediaKind, ChatExportMediaKindProgress, ChatExportMessageType, ChatExportStats } from '../../../../../shared/chat-export-v2'
import { CHAT_EXPORT_OFFERED_FORMATS } from '../../../../../shared/chat-export-formats'
import { chatExportRange, chatExportRangeLabel } from '../../../chat-export-range'
import { workspaceWorkflowError } from '../../../workspace-export-ux'
import { EXPORT_MEDIA_KIND_ORDER, EXPORT_RANGE_PRESETS, exportContentLabel, exportDirectoryValid, exportRangePresetStart, exportReachableMediaKinds, type ExportContentChoice, type ExportRangePreset } from '../export-center-model'
import type { ExportDialogConversation } from '../export-dialog-store'
import { exportPreferences, updateExportPreferences } from '../export-preferences'
import { enqueueExportTask } from '../export-tasks'
import { exportOptionRequest, exportOptionSummary, type ExportOptionChoices } from '../export-options-model'

/**
 * The export dialog's choices, seeded from the remembered defaults. Starting hands one
 * task to the task center and remembers format, location and attachments for next time.
 */
export function useExportDraft({ accountId, scope: initialScope, accountScope, capabilities, capabilitiesReady }: {
  accountId: string; scope: readonly ExportDialogConversation[]; accountScope: string; capabilities: ChatExportCapabilities | null; capabilitiesReady: boolean
}) {
  const defaults = useRef(exportPreferences()).current
  const [scope, setScope] = useState(initialScope)
  const [format, setFormat] = useState(defaults.format)
  const [preset, setPresetState] = useState<ExportRangePreset>('all')
  const [startLocal, setStartLocalState] = useState('')
  const [endLocal, setEndLocalState] = useState('')
  const [includeMedia, setIncludeMedia] = useState(defaults.includeMedia)
  /** null: every category. */
  const [messageTypes, setMessageTypes] = useState<ChatExportMessageType[] | null>(null)
  const [mediaKinds, setMediaKinds] = useState<ChatExportMediaKind[]>(defaults.mediaKinds)
  const [voiceTranscripts, setVoiceTranscripts] = useState(defaults.voiceTranscripts)
  const [directory, setDirectory] = useState(defaults.directory)
  const [options, setOptions] = useState<ExportOptionChoices>({
    outputLayout: defaults.outputLayout, conflictPolicy: defaults.conflictPolicy, displayNamePreference: defaults.displayNamePreference,
    xlsxColumns: defaults.xlsxColumns, avatars: defaults.avatars
  })
  const updateOptions = (patch: Partial<ExportOptionChoices>) => setOptions(current => ({ ...current, ...patch }))
  const [choosing, setChoosing] = useState(false)
  const [error, setError] = useState('')
  const [taskId, setTaskId] = useState<string | null>(null)
  const lastSubmitMsRef = useRef(0)
  const resetTask = useCallback(() => {
    setTaskId(null)
    setError('')
    lastSubmitMsRef.current = 0
  }, [])
  const setPreset = (next: ExportRangePreset) => { setError(''); setPresetState(next) }
  const setStartLocal = (next: string) => { setError(''); setStartLocalState(next) }
  const setEndLocal = (next: string) => { setError(''); setEndLocalState(next) }

  const formatInfo = CHAT_EXPORT_OFFERED_FORMATS.find(item => item.id === format) ?? CHAT_EXPORT_OFFERED_FORMATS[0]
  // Kinds the chosen messages cannot carry stay remembered but are not sent.
  const content: ExportContentChoice = capabilities ? { includeMedia: false, engine: {
    ...(messageTypes ? { messageTypes } : {}),
    media: exportReachableMediaKinds(mediaKinds.filter(kind => capabilities.mediaKinds.includes(kind)), messageTypes),
    voiceTranscripts: capabilities.voiceTranscripts && voiceTranscripts && (!messageTypes || messageTypes.includes('voice'))
  } } : { includeMedia }
  const presetLabel = EXPORT_RANGE_PRESETS.find(item => item.id === preset)?.label ?? ''
  const rangeLabel = preset === 'custom' ? chatExportRangeLabel(startLocal, endLocal) : preset === 'all' ? '全部时间' : presetLabel
  const batchCount = capabilities ? Math.ceil(scope.length / capabilities.maxConversations) : 1
  const ready = capabilitiesReady && scope.length > 0 && exportDirectoryValid(directory) && !(messageTypes && !messageTypes.length)

  const chooseDirectory = async () => {
    if (choosing) return
    setChoosing(true); setError('')
    try {
      const path = await window.weflowLite.conversations.chooseExportDirectory()
      if (path) setDirectory(path)
    } catch (reason) { setError(workspaceWorkflowError(reason, 'export')) }
    finally { setChoosing(false) }
  }

  const start = (stats?: ReadonlyMap<string, ChatExportStats> | null, hasActiveTask = false) => {
    if (hasActiveTask || !capabilitiesReady) return
    const nowMs = Date.now()
    if (nowMs - lastSubmitMsRef.current < 300) return
    lastSubmitMsRef.current = nowMs
    setError('')
    try {
      if (!scope.length) throw new Error('请至少保留一个会话。')
      if (!exportDirectoryValid(directory)) throw new Error('请先选择保存位置。')
      if (messageTypes && !messageTypes.length) throw new Error('请至少选择一类消息。')
      const now = new Date()
      const start = preset === 'custom' ? startLocal : exportRangePresetStart(preset, now)
      const end = preset === 'custom' ? endLocal : ''
      let range: ReturnType<typeof chatExportRange>
      try { range = chatExportRange(start, end) }
      catch (reason) { throw new Error(reason instanceof Error && /[\u3400-\u9fff]/u.test(reason.message) ? reason.message : '时间范围无效，请检查开始与结束时间。') }
      let initialStats: Record<string, { messagesTotal?: number; mediaKinds?: ChatExportMediaKindProgress[] }> | undefined
      if (preset === 'all' && stats && capabilities) {
        const selectedTypes = messageTypes ? new Set(messageTypes) : null
        const selectedMedia = new Set(content.engine?.media ?? [])
        initialStats = {}
        for (const item of scope) {
          const entry = stats.get(item.id)
          if (!entry) continue
          const messagesTotal = selectedTypes
            ? [...selectedTypes].reduce((sum, type) => sum + (entry.counts[type] ?? 0), 0)
            : entry.total
          const mediaKinds: ChatExportMediaKindProgress[] = EXPORT_MEDIA_KIND_ORDER.map(kind => {
            const included = selectedMedia.has(kind) && (!selectedTypes || selectedTypes.has(kind) || selectedTypes.has('chat-record'))
            return {
              kind,
              expected: included ? (entry.counts[kind] ?? 0) : 0,
              found: 0,
              saved: 0,
              failed: 0
            }
          })
          initialStats[item.id] = { messagesTotal, mediaKinds }
        }
      }
      const task = enqueueExportTask({
        accountId, scope: accountScope, conversations: scope.map(({ id, name }) => ({ id, name })), format, directory,
        range, rangeLabel: preset === 'custom' || preset === 'all' ? rangeLabel : `${presetLabel}（${start.slice(0, 10)} 起）`, ...content,
        ...(initialStats ? { initialStats } : {}),
        ...(capabilities ? { maxConversationsPerJob: capabilities.maxConversations } : {}),
        ...(capabilities ? { options: exportOptionRequest(options, format, capabilities) } : {})
      }, now)
      updateExportPreferences({ directory, format, includeMedia, ...(capabilities ? { mediaKinds, voiceTranscripts, ...options } : {}) })
      setTaskId(task.id)
    } catch (reason) {
      lastSubmitMsRef.current = 0
      setError(reason instanceof Error ? reason.message : String(reason))
    }
  }

  return {
    scope, remove: (id: string) => setScope(current => current.length > 1 ? current.filter(item => item.id !== id) : current),
    format, formatInfo, setFormat, preset, setPreset, startLocal, setStartLocal, endLocal, setEndLocal, rangeLabel,
    includeMedia, setIncludeMedia, messageTypes, setMessageTypes, mediaKinds, setMediaKinds, voiceTranscripts, setVoiceTranscripts,
    directory, choosing, chooseDirectory, contentLabel: exportContentLabel(content), batchCount, ready, error, start, taskId, resetTask,
    options, updateOptions, optionSummary: exportOptionSummary(options, format, capabilities),
    offered: new Set(capabilities?.options ?? []), xlsxColumns: capabilities?.xlsxColumns ?? []
  }
}

export type ExportDraft = ReturnType<typeof useExportDraft>
