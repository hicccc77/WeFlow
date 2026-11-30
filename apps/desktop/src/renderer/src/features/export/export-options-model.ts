import {
  CHAT_EXPORT_XLSX_COMPACT_COLUMNS, CHAT_EXPORT_XLSX_DEFAULT_COLUMNS,
  type ChatExportCapabilities, type ChatExportConflictPolicy, type ChatExportJobRequest, type ChatExportNamePreference,
  type ChatExportOutputLayout, type ChatExportXlsxColumn
} from '../../../../shared/chat-export-v2.ts'

/**
 * The export options beyond content and range (WeFlow's 导出设置): where files go and what
 * happens to an earlier export, which name people are shown by, the Excel columns and
 * avatars. Only options the Engine lists in its capabilities are offered or sent.
 */
export type ExportOptionChoices = {
  outputLayout: ChatExportOutputLayout
  conflictPolicy: ChatExportConflictPolicy
  displayNamePreference: ChatExportNamePreference
  /** null: the default sheet. */
  xlsxColumns: ChatExportXlsxColumn[] | null
  avatars: boolean
}

export const DEFAULT_EXPORT_OPTION_CHOICES: ExportOptionChoices = {
  outputLayout: 'job-folder', conflictPolicy: 'keep-copies', displayNamePreference: '', xlsxColumns: null, avatars: false
}

export const EXPORT_LAYOUT_LABELS: Record<ChatExportOutputLayout, string> = { 'job-folder': '每次新建文件夹', fixed: '写入固定文件夹' }
export const EXPORT_LAYOUT_HINTS: Record<ChatExportOutputLayout, string> = {
  'job-folder': '每次导出在这里新建一个带开始时间的文件夹，不会替换已有文件。',
  fixed: '每个会话在这里固定使用一个文件夹，再次导出时按下面的方式处理上次的文件；文件夹里的其他文件不会被删除。'
}
export const EXPORT_CONFLICT_LABELS: Record<ChatExportConflictPolicy, string> = { 'keep-copies': '保留副本', overwrite: '全量覆盖', incremental: '增量跳过' }
export const EXPORT_CONFLICT_HINTS: Record<ChatExportConflictPolicy, string> = {
  'keep-copies': '已有同名文档时另存一份，名字后加序号。',
  overwrite: '用这次导出替换上次的文档和同名附件。',
  incremental: '会话没有新消息就跳过；有变化才重新生成文档，已保存过的附件直接沿用。'
}
export const EXPORT_NAME_PREFERENCE_LABELS: Record<ChatExportNamePreference, string> = {
  '': '默认', remark: '备注优先', 'group-nickname': '群昵称优先', nickname: '昵称优先'
}
export const EXPORT_NAME_PREFERENCE_HINTS: Record<ChatExportNamePreference, string> = {
  '': '群聊用群昵称，私聊用会话列表里的名字',
  remark: '有备注用备注，否则用昵称',
  'group-nickname': '群聊里先用群昵称，其次备注、昵称',
  nickname: '先用对方自己的昵称，其次备注'
}
export const EXPORT_XLSX_COLUMN_LABELS: Record<ChatExportXlsxColumn, string> = {
  index: '序号', time: '时间', sender: '发送者', sender_id: '发送者ID', sender_nickname: '发送者昵称', sender_remark: '发送者备注',
  group_nickname: '群昵称', type: '消息类型', content: '内容', attachment: '附件'
}

export type ExportColumnMode = 'default' | 'compact' | 'custom'

const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((value, index) => value === b[index])

export function exportColumnMode(columns: readonly ChatExportXlsxColumn[] | null): ExportColumnMode {
  if (!columns || same(columns, CHAT_EXPORT_XLSX_DEFAULT_COLUMNS)) return 'default'
  return same(columns, CHAT_EXPORT_XLSX_COMPACT_COLUMNS) ? 'compact' : 'custom'
}

/** Ticks one column on or off; the result keeps the Engine's column order. */
export function toggleExportColumn(columns: readonly ChatExportXlsxColumn[] | null, column: ChatExportXlsxColumn, order: readonly ChatExportXlsxColumn[]): ChatExportXlsxColumn[] {
  const chosen = new Set(columns ?? CHAT_EXPORT_XLSX_DEFAULT_COLUMNS)
  if (chosen.has(column)) chosen.delete(column)
  else chosen.add(column)
  return order.filter(item => chosen.has(item))
}

/** The request fields the Engine can honour; an option it does not list is never sent. */
export function exportOptionRequest(choices: ExportOptionChoices, format: string, capabilities: ChatExportCapabilities | null): Pick<ChatExportJobRequest,
  'outputLayout' | 'conflictPolicy' | 'displayNamePreference' | 'xlsxColumns' | 'avatars'> {
  const offered = new Set(capabilities?.options ?? [])
  const fixed = offered.has('output-layout') && choices.outputLayout === 'fixed'
  const columns = format === 'xlsx' && offered.has('xlsx-columns') && choices.xlsxColumns && exportColumnMode(choices.xlsxColumns) !== 'default'
    ? choices.xlsxColumns.filter(column => capabilities!.xlsxColumns.includes(column)) : []
  return {
    ...(fixed ? { outputLayout: 'fixed' as const } : {}),
    ...(fixed && offered.has('conflict-policy') ? { conflictPolicy: choices.conflictPolicy } : {}),
    ...(offered.has('display-name') && choices.displayNamePreference ? { displayNamePreference: choices.displayNamePreference } : {}),
    ...(columns.length ? { xlsxColumns: columns } : {}),
    ...(offered.has('avatars') && choices.avatars ? { avatars: true } : {})
  }
}

/** A few words for the collapsed 更多选项 line: only what differs from the defaults. */
export function exportOptionSummary(choices: ExportOptionChoices, format: string, capabilities: ChatExportCapabilities | null): string {
  const offered = new Set(capabilities?.options ?? [])
  const parts: string[] = []
  if (offered.has('display-name') && choices.displayNamePreference) parts.push(EXPORT_NAME_PREFERENCE_LABELS[choices.displayNamePreference])
  if (format === 'xlsx' && offered.has('xlsx-columns')) {
    const mode = exportColumnMode(choices.xlsxColumns)
    if (mode === 'compact') parts.push('精简列')
    if (mode === 'custom') parts.push(`${choices.xlsxColumns!.length} 列`)
  }
  if (offered.has('avatars') && choices.avatars) parts.push('含头像')
  return parts.join(' · ')
}
