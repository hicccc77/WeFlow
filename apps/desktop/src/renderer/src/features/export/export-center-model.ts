import type { BatchChatResult } from '../../batch-chat-export.ts'
import { CHAT_EXPORT_FORMATS } from '../../../../shared/chat-export-formats.ts'
import { batchChatExportPath, chatExportBaseName } from '../../../../shared/chat-export-files.ts'
import type { ChatExportMediaKind, ChatExportMediaKindProgress, ChatExportMessageType, ChatExportStats } from '../../../../shared/chat-export-v2.ts'
import type { CHAT_EXPORT_RUN_STATES } from '../../../../shared/chat-export-schedule.ts'
import type { CHAT_EXPORT_ATTEMPT_STATES } from '../../../../shared/chat-export-attempt.ts'
import type { MaterialOfficialExportStatus } from '../../../../shared/bridge.ts'
import { exportOutcomeUnknown, workspaceWorkflowError } from '../../workspace-export-ux.ts'
import type { StatusTone } from '../../components/ui/status-tone.ts'
import { EXPORT_MEDIA_WORK_WEIGHT, exportRowWork, exportTaskWorkProgress } from './export-eta.ts'

/** Pure state for the 导出中心 page; hooks and components stay thin around it. */

export type ExportConversationKind = 'direct' | 'group' | 'official'
export type ExportConversation = { id: string; name: string; kind: ExportConversationKind; preview?: string }
/** A row of the 会话导出 table: the conversation as the chat list holds it. */
export type ExportSessionRow = ExportConversation & { avatarUri?: string; lastActivityUnixMs?: string }
export type ExportKindFilter = 'all' | ExportConversationKind

export const EXPORT_KIND_FILTERS: readonly { id: ExportKindFilter; label: string }[] = [
  { id: 'all', label: '全部' },
  { id: 'direct', label: '私聊' },
  { id: 'group', label: '群聊' },
  { id: 'official', label: '公众号' }
]

export const EXPORT_KIND_LABELS: Record<ExportConversationKind, string> = { direct: '私聊', group: '群聊', official: '公众号' }

export function filterExportConversations<T extends ExportConversation>(items: readonly T[], kind: ExportKindFilter, query: string): T[] {
  const needle = query.trim().toLowerCase()
  return items.filter(item => (kind === 'all' || item.kind === kind)
    && (!needle || item.name.toLowerCase().includes(needle) || item.id.toLowerCase().includes(needle)))
}

export function exportKindCounts(items: readonly ExportConversation[]): Record<ExportKindFilter, number> {
  const counts: Record<ExportKindFilter, number> = { all: items.length, direct: 0, group: 0, official: 0 }
  for (const item of items) counts[item.kind] += 1
  return counts
}

/** A Shift click applies the target's new checked state to the current ordered range. */
export function toggleExportSelection(selected: readonly string[], id: string, range?: {
  anchorId: string | null
  rows: readonly { id: string }[]
}): string[] {
  if (range?.anchorId) {
    const start = range.rows.findIndex(row => row.id === range.anchorId)
    const end = range.rows.findIndex(row => row.id === id)
    if (start >= 0 && end >= 0) {
      const ids = range.rows.slice(Math.min(start, end), Math.max(start, end) + 1).map(row => row.id)
      const chosen = new Set(selected)
      if (chosen.has(id)) {
        for (const item of ids) chosen.delete(item)
      } else {
        for (const item of ids) chosen.add(item)
      }
      return [...chosen]
    }
  }
  return selected.includes(id) ? selected.filter(item => item !== id) : [...selected, id]
}

export function selectVisibleConversations(selected: readonly string[], visible: readonly { id: string }[]): string[] {
  const next = [...selected]
  for (const { id } of visible) if (id && !next.includes(id)) next.push(id)
  return next
}

export function deselectVisibleConversations(selected: readonly string[], visible: readonly { id: string }[]): string[] {
  const hidden = new Set(visible.map(item => item.id))
  return selected.filter(id => !hidden.has(id))
}

export function visibleSelectionState(selected: readonly string[], visible: readonly { id: string }[]): 'none' | 'some' | 'all' {
  if (!visible.length) return 'none'
  const chosen = new Set(selected)
  const count = visible.filter(item => chosen.has(item.id)).length
  return count === 0 ? 'none' : count === visible.length ? 'all' : 'some'
}

export type ExportStatKey = 'total' | ChatExportMediaKind
/** WeFlow's count columns, shown once the export engine can count. */
export const EXPORT_STAT_COLUMNS: readonly { key: ExportStatKey; label: string }[] = [
  { key: 'total', label: '总消息数' }, { key: 'image', label: '图片' }, { key: 'voice', label: '语音' },
  { key: 'video', label: '视频' }, { key: 'emoji', label: '表情包' }, { key: 'file', label: '文件' }
]

export function exportStatValue(stats: ChatExportStats | undefined, key: ExportStatKey): number | undefined {
  if (!stats) return undefined
  return key === 'total' ? stats.total : stats.counts[key] ?? 0
}

export type ExportSortKey = 'recent' | 'name' | ExportStatKey
export type ExportSort = { key: ExportSortKey; descending: boolean }
export const DEFAULT_EXPORT_SORT: ExportSort = { key: 'recent', descending: true }

/** The sorted column flips; another starts in its natural order (names A→Z, counts and times high→low). */
export function nextExportSort(current: ExportSort, key: ExportSortKey): ExportSort {
  return current.key === key ? { key, descending: !current.descending } : { key, descending: key !== 'name' }
}

/** Rows without a value (counts not read yet, no message time) follow the others either way; ties keep the list order. */
export function sortExportRows<T extends ExportSessionRow>(rows: readonly T[], sort: ExportSort, stats: ReadonlyMap<string, ChatExportStats>): T[] {
  const value = (row: T): number | string | undefined => {
    if (sort.key === 'name') return row.name
    if (sort.key === 'recent') {
      const time = Number(row.lastActivityUnixMs ?? 0)
      return Number.isFinite(time) && time > 0 ? time : undefined
    }
    return exportStatValue(stats.get(row.id), sort.key)
  }
  return rows.map((row, index) => ({ row, index, value: value(row) })).sort((a, b) => {
    if (a.value === undefined || b.value === undefined) return a.value === b.value ? a.index - b.index : a.value === undefined ? 1 : -1
    const order = typeof a.value === 'string' ? a.value.localeCompare(String(b.value), 'zh-Hans-CN') : a.value - Number(b.value)
    return order ? (sort.descending ? -order : order) : a.index - b.index
  }).map(item => item.row)
}

/** Category counts summed over the conversations whose counts are known. */
export function scopeTypeCounts(stats: readonly (ChatExportStats | undefined)[]): Partial<Record<ChatExportMessageType, number>> {
  const total: Partial<Record<ChatExportMessageType, number>> = {}
  for (const item of stats) {
    if (!item) continue
    for (const [type, count] of Object.entries(item.counts) as [ChatExportMessageType, number][]) total[type] = (total[type] ?? 0) + count
  }
  return total
}

export type ExportRangePreset = 'all' | '7d' | '30d' | '365d' | 'custom'
export const EXPORT_RANGE_PRESETS: readonly { id: ExportRangePreset; label: string }[] = [
  { id: 'all', label: '全部时间' }, { id: '7d', label: '最近 7 天' }, { id: '30d', label: '最近 30 天' },
  { id: '365d', label: '最近一年' }, { id: 'custom', label: '自定义' }
]

const pad = (value: number) => String(value).padStart(2, '0')
const localDay = (date: Date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`

/** A preset starts at local midnight `days - 1` days before today and stays open to now; 全部时间 and 自定义 set no start. */
export function exportRangePresetStart(preset: ExportRangePreset, now: Date): string {
  const days = ({ '7d': 7, '30d': 30, '365d': 365 } as Partial<Record<ExportRangePreset, number>>)[preset]
  if (!days) return ''
  return `${localDay(new Date(now.getFullYear(), now.getMonth(), now.getDate() - (days - 1)))}T00:00:00`
}

/** Local `YYYYMMDD-HHmmss`, for folder names. */
export function exportStamp(now: Date): string {
  return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`
}

const separatorOf = (directory: string) => directory.startsWith('/') ? '/' : directory.includes('\\') ? '\\' : '/'

/** An absolute local directory without control characters or `..` segments. */
export function exportDirectoryValid(directory: string): boolean {
  const value = directory.trim()
  return value.length > 0 && value.length <= 1024 && /^(?:[a-z]:[\\/]|\\\\[^\\]+\\[^\\]+(?:\\|$)|\/)/i.test(value)
    && !/[\x00-\x1f]/.test(value) && !value.split(/[\\/]/).some(part => part === '..')
}

/**
 * Every task writes into its own new folder of the chosen directory, named after the
 * conversation (one) or 「Alpha导出」 (several) and the start time, so nothing is replaced.
 */
export function exportTaskFolder(directory: string, conversations: readonly { id: string; name: string }[], now: Date, taken: ReadonlySet<string> = new Set()): string {
  if (!exportDirectoryValid(directory)) throw new Error('请选择保存位置（本机的绝对路径）。')
  const value = directory.trim()
  const label = conversations.length === 1 ? chatExportBaseName(conversations[0].name || conversations[0].id) : 'Alpha导出'
  const base = `${value.replace(/[\\/]+$/, '')}${separatorOf(value)}${label}-${exportStamp(now)}`
  let folder = base
  for (let suffix = 2; taken.has(folder); suffix++) folder = `${base}-${suffix}`
  return folder
}

/** One conversation keeps its own name; several are numbered so contacts sharing a name never collide. */
export function exportTaskFilePath(folder: string, conversation: { id: string; name: string }, format: string, index: number, total: number): string {
  if (total > 1) return batchChatExportPath(folder, conversation.id, conversation.name, format, index)
  const metadata = CHAT_EXPORT_FORMATS.find(item => item.id === format)
  if (!metadata) throw new Error('请选择支持的导出格式。')
  return `${folder}${separatorOf(folder)}${chatExportBaseName(conversation.name || conversation.id)}.${metadata.extension}`
}

export const EXPORT_MESSAGE_TYPE_LABELS: Record<ChatExportMessageType, string> = {
  text: '文本', image: '图片', voice: '语音', video: '视频', emoji: '表情', file: '文件', link: '链接', 'chat-record': '聊天记录',
  quote: '引用', transfer: '转账', 'red-packet': '红包', call: '通话', location: '位置', card: '名片', system: '系统消息', other: '其他'
}
export const EXPORT_MEDIA_KIND_LABELS: Record<ChatExportMediaKind, string> = { image: '图片', voice: '语音', video: '视频', emoji: '表情包', file: '文件' }
export const EXPORT_MEDIA_KIND_ORDER: readonly ChatExportMediaKind[] = ['image', 'voice', 'video', 'emoji', 'file']

export type ExportContentChoice = {
  /** The current engine: one switch for every attachment. */
  includeMedia: boolean
  /** The v2 engine's choices, when it runs the export. */
  engine?: { messageTypes?: readonly ChatExportMessageType[]; media: readonly ChatExportMediaKind[]; voiceTranscripts: boolean }
}

/** Only text messages: the dialog's 仅文本 choice. */
export const exportTextOnly = (types: readonly ChatExportMessageType[] | null | undefined) => types?.length === 1 && types[0] === 'text'

/**
 * The attachment kinds a choice of message types can still produce: each kind's own
 * messages, or the attachments inside forwarded chat records. null means every type.
 */
export function exportReachableMediaKinds(kinds: readonly ChatExportMediaKind[], types: readonly ChatExportMessageType[] | null): ChatExportMediaKind[] {
  if (!types || types.includes('chat-record')) return [...kinds]
  return kinds.filter(kind => types.includes(kind))
}

/** What an export contains, in one short phrase for summaries and task cards. */
export function exportContentLabel({ includeMedia, engine }: ExportContentChoice): string {
  if (!engine) return includeMedia ? '消息与附件' : '仅消息'
  const types = !engine.messageTypes ? '全部消息' : exportTextOnly(engine.messageTypes) ? '仅文本消息' : `${engine.messageTypes.length} 类消息`
  const media = engine.media.length ? `附件：${engine.media.map(kind => EXPORT_MEDIA_KIND_LABELS[kind]).join('、')}` : '不含附件'
  return [types, media, ...(engine.voiceTranscripts ? ['附带语音转写'] : [])].join(' · ')
}

export type ExportRequestLike = { accountId: string; conversationIds: readonly string[]; nonce: number }
export type ExportRequestResolution =
  | { kind: 'wait' }
  | { kind: 'discard'; nonce: number }
  | { kind: 'apply'; nonce: number; accountId: string; ids: string[] }

/**
 * "在导出中心打开" preselection. It waits until the account is confirmed, is
 * dropped when it belongs to another account, and is otherwise applied once;
 * every non-wait result must be consumed by its nonce.
 */
export function resolveExportRequest(request: ExportRequestLike | null, activeAccountId: string, accountReady: boolean): ExportRequestResolution {
  if (!request) return { kind: 'wait' }
  if (!accountReady || !activeAccountId) return { kind: 'wait' }
  if (request.accountId !== activeAccountId) return { kind: 'discard', nonce: request.nonce }
  const ids = [...new Set(request.conversationIds.filter(id => typeof id === 'string' && id.length > 0))]
  return ids.length ? { kind: 'apply', nonce: request.nonce, accountId: activeAccountId, ids } : { kind: 'discard', nonce: request.nonce }
}

export type { StatusTone }
export type StatusChipModel = { label: string; tone: StatusTone }

type RunState = keyof typeof CHAT_EXPORT_RUN_STATES
type AttemptState = keyof typeof CHAT_EXPORT_ATTEMPT_STATES

export function runStateTone(state: RunState): StatusTone {
  if (state === 'completed') return 'success'
  if (state === 'failed') return 'danger'
  if (state === 'completed_with_errors' || state === 'cancel_requested' || state === 'retry_wait' || state.startsWith('waiting_')) return 'warning'
  if (state === 'canceled') return 'neutral'
  return 'info'
}

export function attemptStateTone(state: AttemptState): StatusTone {
  return ({ queued: 'info', preparing: 'info', submitted: 'success', failed: 'danger', skipped: 'neutral' } as const)[state]
}

export function officialExportTone(status: Pick<MaterialOfficialExportStatus, 'phase' | 'reasonCode' | 'job'>): StatusTone {
  if (status.reasonCode === 'cleanup_unconfirmed' || status.phase === 'cancel-requested') return 'warning'
  const job = status.job?.state
  if (status.phase === 'rendering' && job !== undefined && job >= 9 && job <= 12) {
    return job === 10 ? 'success' : job === 12 ? 'danger' : job === 11 ? 'warning' : 'neutral'
  }
  return ({ completed: 'success', 'completed-with-errors': 'warning', failed: 'danger', canceled: 'neutral', paused: 'warning' } as Partial<Record<string, StatusTone>>)[status.phase] ?? 'info'
}

const BATCH_LABELS = { pending: '等待中', running: '正在导出', completed: '已完成', failed: '失败', stopped: '未执行（队列已停止）' } as const

/** A transport failure is not a failure: the Engine may still be writing. */
export function batchRowStatus(row: Pick<BatchChatResult, 'state' | 'error'>): StatusChipModel {
  if (row.state === 'failed' && exportOutcomeUnknown(row.error)) return { label: '结果待核对', tone: 'warning' }
  const tone: StatusTone = ({ pending: 'neutral', running: 'info', completed: 'success', failed: 'danger', stopped: 'neutral' } as const)[row.state]
  return { label: BATCH_LABELS[row.state], tone }
}

export function batchProgress(rows: readonly Pick<BatchChatResult, 'state' | 'error'>[]) {
  const completed = rows.filter(row => row.state === 'completed').length
  const unknown = rows.filter(row => row.state === 'failed' && exportOutcomeUnknown(row.error)).length
  const failed = rows.filter(row => row.state === 'failed').length - unknown
  const stopped = rows.filter(row => row.state === 'stopped').length
  const settled = completed + unknown + failed + stopped
  return { total: rows.length, completed, failed, unknown, stopped, settled, percent: rows.length ? Math.round(settled / rows.length * 100) : 0 }
}

type TaskLike = {
  state: 'queued' | 'running' | 'stopping' | 'done'
  rows: readonly Pick<BatchChatResult, 'state' | 'error' | 'receipt'>[]
  unknownAcknowledged: boolean
  /** The v2 engine's final job state. */
  outcome?: string
}

/** One chip for a whole task; an unknown result outranks every other outcome until it is checked. */
export function exportTaskStatus(task: TaskLike, blocked = false): StatusChipModel {
  const progress = batchProgress(task.rows)
  if (task.state === 'queued') return blocked ? { label: '等待核对后开始', tone: 'warning' } : { label: '排队中', tone: 'neutral' }
  if (task.state === 'stopping') return { label: '正在停止', tone: 'warning' }
  if (task.state === 'running') return { label: progress.total > 1 ? `正在导出 ${Math.min(progress.settled + 1, progress.total)} / ${progress.total}` : '正在导出', tone: 'info' }
  if (progress.unknown) return { label: task.unknownAcknowledged ? '已核对' : '结果待核对', tone: 'warning' }
  if (task.outcome === 'canceled') return { label: '已取消', tone: 'neutral' }
  if (progress.total && progress.completed === progress.total) {
    // completed_with_errors: every conversation was written but some attachments were not saved.
    const mediaMissed = task.outcome === 'completed_with_errors' || task.rows.some(row => (row.receipt?.mediaFailed ?? 0) > 0)
    return mediaMissed ? { label: '已完成，部分附件未保存', tone: 'warning' } : { label: '已完成', tone: 'success' }
  }
  if (progress.completed) return { label: '部分完成', tone: 'warning' }
  return progress.failed ? { label: '失败', tone: 'danger' } : { label: '已停止', tone: 'neutral' }
}

const JOB_ERRORS: readonly [string, string][] = [
  ['APP_LOCK_LOCKED', '应用已锁定，导出已停止；已完成的会话会保留。'],
  ['ACCOUNT_SWITCHED', '已切换账号，导出已停止；已完成的会话会保留。'],
  ['ACCOUNT_REMOVED', '账号已移除，导出已停止；已完成的会话会保留。'],
  ['CHAT_EXPORT_ACCOUNT_CLOSED', '账号连接已关闭，导出已停止；已完成的会话会保留。'],
  ['CHAT_EXPORT_JOB_NOT_FOUND', '导出服务重新启动，任务已中断；已完成的会话会保留，未完成的可以重新导出。'],
  ['CHAT_EXPORT_DATA_RUNTIME_RESTARTED', '数据服务重新启动，导出已停止；已完成的会话会保留，未完成的可以重新导出。'],
  ['CHAT_EXPORT_DATA_RUNTIME_FAILED', '数据服务出错，导出已停止；已完成的会话会保留。'],
  ['CHAT_EXPORT_POLICY_DENIED', '数据组件不允许这次导出，请检查组件版本与授权后重试。'],
  ['CHAT_EXPORT_BUSY', '已有 4 个导出在进行，请等其中一个完成后再开始。'],
  ['NATIVE_OPERATION_UNSUPPORTED_UPGRADE_REQUIRED', '数据组件需要更新后才能导出，请先更新组件。'],
  ['CHAT_EXPORT_UNSUPPORTED', '当前数据组件不支持这种导出，请更新组件后重试。'],
  ['CHAT_EXPORT_REQUEST_INVALID', '导出设置无效，请检查时间范围、会话数量和保存位置。'],
  ['EXPORT_DESTINATION_INVALID', '保存位置不可用，请重新选择一个已存在的文件夹。'],
  ['UPDATE_OPERATION_GATE', '需要先完成更新，暂时不能开始新的导出。'],
  ['APP_SHUTTING_DOWN', '应用正在退出，没有开始导出。'],
  ['CHAT_EXPORT_READ_FAILED', '读取这个会话的消息失败，其余会话不受影响。'],
  ['CHAT_EXPORT_WRITE_FAILED', '写入文件失败，请检查磁盘空间和文件夹权限。'],
  ['CHAT_EXPORT_FOLDER_FAILED', '无法创建这个会话的文件夹，请检查文件夹权限。'],
  ['EXPORT_DIRECTORY_OPEN_FAILED', '无法打开导出文件夹，它可能已被移动、删除或没有访问权限。'],
  ['EXPORT_RECEIPT_REQUIRED', '这次导出的位置记录已失效（例如应用重启过），请到保存位置手动打开。']
]

/** The v2 engine's error codes in words; anything else goes through the shared export wording. */
export function exportJobError(code: string): string {
  return JOB_ERRORS.find(([name]) => code.includes(name))?.[1] ?? workspaceWorkflowError(code, 'export')
}

/** What the engine reports of a running item: its phase, items written and attachments handled. */
export type ExportRowProgress = {
  phase?: 'reading' | 'media' | 'writing'
  messagesDone?: number
  messagesTotal?: number
  mediaSaved?: number
  mediaFailed?: number
  /** Live counts of a newer data component: found so far and saved or failed so far. */
  mediaFound?: number
  mediaSettled?: number
  mediaIndexing?: boolean
  mediaKinds?: ChatExportMediaKindProgress[]
  selectedMediaKinds?: readonly ChatExportMediaKind[]
}

export type ExportPhaseWords = { reading: string; media: string; writing: string; done: string; unit: string; files: string }

const CHAT_PHASE_WORDS: ExportPhaseWords = { reading: '正在读取消息', media: '正在保存附件', writing: '正在写入文档', done: '已写入', unit: '条', files: '附件' }

const count = (value: number) => value.toLocaleString('zh-CN')

/** Aggregated attachment totals of one row, preferring pre-scanned per-kind expectations when present. */
export function exportRowMedia(row: ExportRowProgress): {
  settled: number
  saved: number
  failed: number
  found?: number
  expected?: number
  total?: number
} {
  const kindSaved = row.mediaKinds?.length ? row.mediaKinds.reduce((sum, item) => sum + item.saved, 0) : 0
  const kindFailed = row.mediaKinds?.length ? row.mediaKinds.reduce((sum, item) => sum + item.failed, 0) : 0
  const kindFound = row.mediaKinds?.length ? row.mediaKinds.reduce((sum, item) => sum + item.found, 0) : undefined
  const hasExpected = Boolean(row.mediaKinds?.some(item => item.expected !== undefined))
  const expected = hasExpected
    ? row.mediaKinds!.reduce((sum, item) => sum + (item.expected ?? item.found), 0)
    : undefined
  const saved = Math.max(row.mediaSaved ?? 0, kindSaved)
  const failed = Math.max(row.mediaFailed ?? 0, kindFailed)
  const written = saved + failed
  const settled = Math.max(row.mediaSettled ?? written, written)
  const found = kindFound === undefined ? row.mediaFound : Math.max(kindFound, row.mediaFound ?? 0, settled)
  const total = expected === undefined ? found : Math.max(expected, found ?? 0, settled)
  return {
    settled,
    saved,
    failed,
    ...(found === undefined ? {} : { found }),
    ...(expected === undefined ? {} : { expected }),
    ...(total === undefined ? {} : { total })
  }
}

/**
 * What a running item is doing, with every count the engine reports:
 * 「正在保存附件 12 / 48 个 · 已写入 1,000 / 5,000 条」.
 */
export function exportPhaseActivity(row: ExportRowProgress, words: ExportPhaseWords): string {
  if (!row.phase) return ''
  const media = exportRowMedia(row)
  let head = words[row.phase]
  const displayMediaTotal = media.total ?? media.found
  if (row.phase === 'reading' && (row.messagesDone ?? 0) === 0 && row.messagesTotal === undefined) head = '正在统计消息范围…'
  else if (row.phase === 'media' && row.mediaIndexing) head = '正在扫描本机文件以定位附件'
  else if (row.phase === 'media' && displayMediaTotal) head += ` ${count(Math.min(media.settled, displayMediaTotal))} / ${count(displayMediaTotal)} 个`
  else if (row.phase === 'media' && media.settled) head += `，已处理 ${count(media.settled)} 个`
  const parts = [head]
  const done = row.messagesDone ?? 0
  if (done > 0 || row.messagesTotal) parts.push(`${words.done} ${count(done)}${row.messagesTotal ? ` / ${count(row.messagesTotal)}` : ''} ${words.unit}`)
  if (row.phase !== 'media' && media.settled > 0) parts.push(`${words.files}已处理 ${count(media.settled)} 个`)
  return parts.join(' · ')
}

/** What a running conversation is doing, when the engine reports it. */
export function exportRowActivity(row: ExportRowProgress): string {
  return exportPhaseActivity(row, CHAT_PHASE_WORDS)
}

/** The data component reads and writes a conversation 200 messages at a time. */
const EXPORT_BATCH_MESSAGES = 200

/** How far a running item is, 0..1, combining message and expected attachment work smoothly; reaches 1 only on completion. */
export function exportRowFraction(row: ExportRowProgress & { state?: string }): number | undefined {
  if (row.state !== 'running') return undefined
  const media = exportRowMedia(row)
  if (row.messagesTotal !== undefined && media.expected !== undefined) {
    return exportRowWork(row, media.settled, media.expected).fraction
  }
  const msgFrac = row.messagesTotal && row.messagesTotal > 0
    ? Math.min(Math.max(row.messagesDone ?? 0, 0) / row.messagesTotal, 1)
    : undefined
  if (msgFrac !== undefined) {
    const done = Math.min(row.messagesDone ?? 0, row.messagesTotal!)
    const written = (row.mediaSaved ?? 0) + (row.mediaFailed ?? 0)
    const batchFound = (row.mediaFound ?? 0) - written
    const batchShare = row.phase === 'media' && batchFound > 0
      ? Math.min(Math.max((row.mediaSettled ?? written) - written, 0) / batchFound, 1)
      : 0
    const batchMessages = Math.min(EXPORT_BATCH_MESSAGES, row.messagesTotal! - done)
    return Math.min((done + batchMessages * batchShare) / row.messagesTotal!, 0.99)
  }
  if (media.expected && media.expected > 0) {
    return Math.min(Math.max(media.settled, 0) / media.expected, 0.99)
  }
  return undefined
}

export function exportTaskWorkSummary(rows: readonly (Pick<BatchChatResult, 'state' | 'error'> & ExportRowProgress)[]): { fraction: number; known: boolean } {
  return exportTaskWorkProgress(rows.map(row => {
    const media = exportRowMedia(row)
    const work = exportRowWork(row, media.settled, media.expected)
    return {
      ...row,
      workFraction: exportRowFraction(row),
      workTotal: work.workTotal
    }
  }))
}

export { EXPORT_MEDIA_WORK_WEIGHT }

export function formatExportDuration(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000))
  const hours = Math.floor(totalSeconds / 3600)
  const minutes = Math.floor((totalSeconds % 3600) / 60)
  const seconds = totalSeconds % 60
  const pad = (n: number) => String(n).padStart(2, '0')
  return hours > 0 ? `${hours}:${pad(minutes)}:${pad(seconds)}` : `${pad(minutes)}:${pad(seconds)}`
}

/** The task's bar: settled items, plus the known part of the running ones. */
export function exportTaskPercent(rows: readonly (Pick<BatchChatResult, 'state' | 'error'> & ExportRowProgress)[]): number {
  if (!rows.length) return 0
  const { settled } = batchProgress(rows)
  const running = rows.reduce((sum, row) => sum + (exportRowFraction(row) ?? 0), 0)
  return Math.min(Math.round((settled + running) / rows.length * 100), 100)
}

export type ExportKindOverview = {
  kind: ChatExportMediaKind
  label: string
  selected: boolean
  expected?: number
  found: number
  saved: number
  failed: number
  total?: number
  done: number
  fraction: number
}

export type ExportTaskOverview = {
  messagesDone: number
  messagesTotal?: number
  mediaSaved: number
  mediaFailed: number
  mediaSettled: number
  mediaTotal?: number
  kinds: ExportKindOverview[]
  hasKindBreakdown: boolean
}

export function exportTaskOverview(rows: readonly (ExportRowProgress & { state?: string; receipt?: { itemCount?: number; mediaIncluded?: number; mediaFailed?: number } })[]): ExportTaskOverview {
  let messagesDone = 0
  let messagesTotalSum = 0
  let hasAllMsgTotals = rows.length > 0
  let mediaSaved = 0
  let mediaFailed = 0
  let mediaSettled = 0
  let mediaTotalSum = 0
  let hasMediaTotals = false
  let hasKindBreakdown = false
  const selectedSet = new Set<ChatExportMediaKind>()
  let hasExplicitSelection = false
  const kindTotals = new Map<ChatExportMediaKind, { expectedSum: number; hasExpected: boolean; found: number; saved: number; failed: number }>()
  for (const kind of EXPORT_MEDIA_KIND_ORDER) {
    kindTotals.set(kind, { expectedSum: 0, hasExpected: false, found: 0, saved: 0, failed: 0 })
  }
  for (const row of rows) {
    const done = row.messagesDone ?? row.receipt?.itemCount ?? 0
    messagesDone += done
    const msgTotal = row.messagesTotal ?? (row.state === 'completed' ? done : undefined)
    if (msgTotal === undefined) hasAllMsgTotals = false
    else messagesTotalSum += msgTotal
    const media = exportRowMedia(row)
    const rowSaved = Math.max(media.saved, row.receipt?.mediaIncluded ?? 0)
    const rowFailed = Math.max(media.failed, row.receipt?.mediaFailed ?? 0)
    const rowSettled = Math.max(media.settled, rowSaved + rowFailed)
    mediaSaved += rowSaved
    mediaFailed += rowFailed
    mediaSettled += rowSettled
    const rowTotal = media.total ?? (row.state === 'completed' ? rowSettled : undefined)
    if (rowTotal !== undefined) {
      hasMediaTotals = true
      mediaTotalSum += rowTotal
    }
    if (row.selectedMediaKinds) {
      hasExplicitSelection = true
      for (const k of row.selectedMediaKinds) selectedSet.add(k)
    }
    if (row.mediaKinds?.length) {
      hasKindBreakdown = true
      for (const entry of row.mediaKinds) {
        const acc = kindTotals.get(entry.kind)
        if (!acc) continue
        acc.found += entry.found
        acc.saved += entry.saved
        acc.failed += entry.failed
        if (entry.expected !== undefined) {
          acc.hasExpected = true
          acc.expectedSum += entry.expected
        } else if (row.state === 'completed') {
          acc.hasExpected = true
          acc.expectedSum += entry.saved + entry.failed
        }
      }
    }
  }
  const kinds: ExportKindOverview[] = EXPORT_MEDIA_KIND_ORDER.map(kind => {
    const acc = kindTotals.get(kind)!
    const done = acc.saved + acc.failed
    const expected = acc.hasExpected ? Math.max(acc.expectedSum, acc.found, done) : undefined
    const total = expected !== undefined ? expected : acc.found > 0 ? Math.max(acc.found, done) : undefined
    const selected = hasExplicitSelection ? selectedSet.has(kind) : (expected === undefined ? acc.found > 0 : expected > 0 || done > 0)
    const fraction = total && total > 0 ? Math.min(done / total, 1) : 0
    return {
      kind,
      label: EXPORT_MEDIA_KIND_LABELS[kind],
      selected,
      ...(expected === undefined ? {} : { expected }),
      found: Math.max(acc.found, done),
      saved: acc.saved,
      failed: acc.failed,
      ...(total === undefined ? {} : { total }),
      done,
      fraction
    }
  })
  return {
    messagesDone,
    ...(hasAllMsgTotals ? { messagesTotal: Math.max(messagesTotalSum, messagesDone) } : {}),
    mediaSaved,
    mediaFailed,
    mediaSettled,
    ...(hasMediaTotals ? { mediaTotal: Math.max(mediaTotalSum, mediaSettled) } : {}),
    kinds,
    hasKindBreakdown
  }
}

/** "Run now" only asks the scheduler; none of the outcomes means the export ran. */
export function scheduleRunOutcomeNotice(outcome: 'requested' | 'already_pending' | 'already_due' | 'disabled'): string {
  return ({ requested: '已请求立即执行，等待自动调度。', already_pending: '已有立即执行请求待处理。', already_due: '计划已到期，等待 Engine 调度。', disabled: '计划仍暂停；请先保存为启用状态。' })[outcome]
}

export function scheduleStatus(plan: { enabled: boolean }): StatusChipModel {
  return plan.enabled ? { label: '已启用', tone: 'success' } : { label: '暂停', tone: 'neutral' }
}

/** Records of this account only, newest first, one row per operation. */
export function officialExportRecords(list: readonly MaterialOfficialExportStatus[], accountId: string): MaterialOfficialExportStatus[] {
  const latest = new Map<string, MaterialOfficialExportStatus>()
  const revision = (item: MaterialOfficialExportStatus) => /^\d+$/.test(item.revision) ? BigInt(item.revision) : 0n
  for (const item of list) {
    if (item.accountId !== accountId || !item.operationId) continue
    const previous = latest.get(item.operationId)
    if (!previous || revision(item) >= revision(previous)) latest.set(item.operationId, item)
  }
  const time = (item: MaterialOfficialExportStatus) => /^\d+$/.test(item.updatedAtUnixMs) ? BigInt(item.updatedAtUnixMs) : 0n
  return [...latest.values()].sort((a, b) => time(a) === time(b) ? a.operationId.localeCompare(b.operationId) : time(a) > time(b) ? -1 : 1)
}

/** Only an operation that reached rendering has an output folder to show. */
export function officialExportRevealable(status: Pick<MaterialOfficialExportStatus, 'job'>): boolean {
  return Boolean(status.job)
}

/** The receipt of the first finished item is where "打开所在目录" points. */
export function batchRevealTarget(rows: readonly Pick<BatchChatResult, 'state' | 'receipt'>[]): string {
  return rows.find(row => row.state === 'completed' && row.receipt)?.receipt?.destinationPath ?? ''
}
