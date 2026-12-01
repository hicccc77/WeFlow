import type { ChatExportSchedulePlan, ChatExportScheduleOptions } from '../../../../../../shared/chat-export-schedule.ts'
import type { ExportPreferences } from '../../export-preferences.ts'
import type { ExportOptionChoices } from '../../export-options-model.ts'
import { EXPORT_CONFLICT_LABELS } from '../../export-options-model.ts'

/**
 * 定时导出 plans as the editor sees them (WeFlow's 自动化导出): several conversations, the
 * first run and the interval in days and hours, the range, where the files go and when
 * the plan stops. Pure helpers, so the editor stays small and the rules are tested.
 */

export const HOUR_SECONDS = 3600
export const DAY_SECONDS = 86400
/** The Engine's interval bounds: one hour (the editor's step) to 31 days. */
export const MAX_INTERVAL_SECONDS = 2678400

export type ScheduleRangeChoice = 'recent' | 'all' | 'since-last-success'
export type ScheduleStopChoice = 'never' | 'until' | 'runs'

/** The next whole hour after `now`. */
export function nextWholeHour(now: number): string {
  return String(Math.ceil((now + 1) / 3_600_000) * 3_600_000)
}

/** A new export-center plan from the remembered export defaults: a fixed folder, incremental, all history. */
export function newExportCenterPlan(accountId: string, conversationIds: readonly string[], preferences: ExportPreferences, now: number): ChatExportSchedulePlan {
  return {
    accountId, scheduleId: crypto.randomUUID(), conversationId: conversationIds[0] ?? '', conversationIds: [...conversationIds],
    formats: [preferences.format], includeMedia: preferences.mediaKinds.length > 0, intervalSeconds: DAY_SECONDS, lookbackSeconds: 0,
    nextRunUnixMs: nextWholeHour(now), enabled: false, createdAtUnixMs: '0', updatedAtUnixMs: '0',
    options: {
      outputDirectory: preferences.directory, outputLayout: 'fixed', conflictPolicy: 'incremental',
      displayNamePreference: preferences.displayNamePreference, xlsxColumns: preferences.xlsxColumns ?? [], avatars: preferences.avatars,
      messageTypes: [], mediaKinds: [...preferences.mediaKinds], voiceTranscripts: preferences.voiceTranscripts, rangeMode: 'lookback'
    },
    stopAtUnixMs: null, maxRuns: 0, successCount: 0, lastSuccessUnixMs: null
  }
}

/** A classic plan moved to the export center: its conversation, first format and media switch. */
export function convertClassicPlan(plan: ChatExportSchedulePlan, preferences: ExportPreferences): ChatExportSchedulePlan {
  const fresh = newExportCenterPlan(plan.accountId, plan.conversationIds, preferences, 0)
  return {
    ...plan, formats: [plan.formats[0] ?? preferences.format],
    options: { ...fresh.options!, mediaKinds: plan.includeMedia ? (preferences.mediaKinds.length ? [...preferences.mediaKinds] : ['image', 'voice', 'video', 'emoji', 'file']) : [] }
  }
}

/** Sets the conversations; the plan's own conversation is always the first. */
export function withConversations(plan: ChatExportSchedulePlan, ids: readonly string[]): ChatExportSchedulePlan {
  return { ...plan, conversationIds: [...ids], conversationId: ids[0] ?? '' }
}

export function withOptions(plan: ChatExportSchedulePlan, patch: Partial<ChatExportScheduleOptions>): ChatExportSchedulePlan {
  if (!plan.options) return plan
  const options = { ...plan.options, ...patch }
  // A fixed folder takes a conflict policy, a new folder none; each since-last-success run writes its own folder.
  if (options.rangeMode === 'since-last-success') options.outputLayout = 'job-folder'
  options.conflictPolicy = options.outputLayout === 'fixed' ? options.conflictPolicy || 'incremental' : ''
  return { ...plan, options, includeMedia: options.mediaKinds.length > 0 }
}

export function rangeChoice(plan: ChatExportSchedulePlan): ScheduleRangeChoice {
  if (plan.options?.rangeMode === 'since-last-success') return 'since-last-success'
  return plan.lookbackSeconds > 0 ? 'recent' : 'all'
}

export function withRange(plan: ChatExportSchedulePlan, choice: ScheduleRangeChoice): ChatExportSchedulePlan {
  const lookbackSeconds = choice === 'recent' ? (plan.lookbackSeconds || 7 * DAY_SECONDS) : 0
  return withOptions({ ...plan, lookbackSeconds }, { rangeMode: choice === 'since-last-success' ? 'since-last-success' : 'lookback' })
}

export function stopChoice(plan: Pick<ChatExportSchedulePlan, 'stopAtUnixMs' | 'maxRuns'>): ScheduleStopChoice {
  if (plan.stopAtUnixMs !== null) return 'until'
  return plan.maxRuns > 0 ? 'runs' : 'never'
}

export function withStop(plan: ChatExportSchedulePlan, choice: ScheduleStopChoice, now: number): ChatExportSchedulePlan {
  if (choice === 'never') return { ...plan, stopAtUnixMs: null, maxRuns: 0 }
  if (choice === 'runs') return { ...plan, stopAtUnixMs: null, maxRuns: plan.maxRuns || 10 }
  return { ...plan, maxRuns: 0, stopAtUnixMs: plan.stopAtUnixMs ?? String(Number(nextWholeHour(now)) + 30 * DAY_SECONDS * 1000) }
}

/** Days and hours of an interval (the editor's units). */
export function splitInterval(seconds: number): { days: number; hours: number } {
  const hours = Math.round(seconds / HOUR_SECONDS)
  return { days: Math.floor(hours / 24), hours: hours % 24 }
}

/** At least one hour, at most 31 days. */
export function joinInterval(days: number, hours: number): number {
  const total = (Math.max(0, Math.floor(days)) * 24 + Math.max(0, Math.min(23, Math.floor(hours)))) * HOUR_SECONDS
  return Math.min(MAX_INTERVAL_SECONDS, Math.max(HOUR_SECONDS, total))
}

export function intervalLabel(seconds: number): string {
  const { days, hours } = splitInterval(seconds)
  if (seconds % HOUR_SECONDS) return `${Math.max(1, Math.round(seconds / 60))} 分钟`
  return [days ? `${days} 天` : '', hours ? `${hours} 小时` : ''].filter(Boolean).join(' ')
}

/** The plan's options as the shared export-option rows edit them. */
export function scheduleOptionChoices(options: ChatExportScheduleOptions): ExportOptionChoices {
  return {
    outputLayout: options.outputLayout, conflictPolicy: options.conflictPolicy || 'incremental',
    displayNamePreference: options.displayNamePreference, xlsxColumns: options.xlsxColumns.length ? options.xlsxColumns : null, avatars: options.avatars
  }
}

export function scheduleOptionsPatch(patch: Partial<ExportOptionChoices>): Partial<ChatExportScheduleOptions> {
  const { xlsxColumns, ...rest } = patch
  return { ...rest, ...(xlsxColumns !== undefined ? { xlsxColumns: xlsxColumns ?? [] } : {}) }
}

/**
 * The conversations picked in the dialog, in plan order: the ones the plan already had keep
 * their place, new ones follow in list order. Ids the list has not loaded stay as they were.
 */
export function pickedConversations(previous: readonly string[], chosen: ReadonlySet<string>, listed: readonly string[]): string[] {
  const kept = previous.filter(id => chosen.has(id))
  const seen = new Set(kept)
  return [...kept, ...listed.filter(id => chosen.has(id) && !seen.has(id))]
}

/** Readable reasons a draft cannot be saved; empty when it can. */
export function schedulePlanProblems(plan: ChatExportSchedulePlan): string[] {
  const problems: string[] = []
  if (!plan.conversationIds.length) problems.push('请至少选择一个会话。')
  if (plan.options && !plan.options.outputDirectory.trim()) problems.push('请选择保存位置。')
  if (!plan.nextRunUnixMs) problems.push('请设置首次执行时间。')
  if (plan.stopAtUnixMs !== null && Number(plan.stopAtUnixMs) <= Number(plan.nextRunUnixMs)) problems.push('终止时间要晚于首次执行时间。')
  return problems
}

/** One line for the plan list. */
export function schedulePlanSummary(plan: ChatExportSchedulePlan): string {
  const range = rangeChoice(plan) === 'since-last-success' ? '自上次成功以来的新消息' : plan.lookbackSeconds ? `最近 ${intervalLabel(plan.lookbackSeconds)}` : '全部历史'
  const parts = [`每 ${intervalLabel(plan.intervalSeconds)}`, range]
  if (plan.options?.outputLayout === 'fixed') parts.push(`固定文件夹 · ${EXPORT_CONFLICT_LABELS[plan.options.conflictPolicy || 'incremental']}`)
  if (plan.maxRuns) parts.push(`成功 ${plan.successCount}/${plan.maxRuns} 次后停止`)
  if (plan.stopAtUnixMs !== null) parts.push(`${new Date(Number(plan.stopAtUnixMs)).toLocaleDateString('zh-CN')} 后停止`)
  return parts.join(' · ')
}

/** A plan that stopped by itself shows why. */
export function scheduleFinished(plan: ChatExportSchedulePlan, now: number): boolean {
  return (plan.maxRuns > 0 && plan.successCount >= plan.maxRuns) || (plan.stopAtUnixMs !== null && now >= Number(plan.stopAtUnixMs))
}
