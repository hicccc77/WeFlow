/** Spreadsheet (Excel), plain CSV, JSON and a self-contained HTML page; the data owner lays each out. */
export const GROUP_MEMBER_EXPORT_FORMATS = ['xlsx', 'csv', 'json', 'html'] as const
export type GroupMemberExportFormat = typeof GROUP_MEMBER_EXPORT_FORMATS[number]

export type GroupMemberExportOptions = {
  chatroomId: string
  format: GroupMemberExportFormat
  /** Absolute target file path returned by chooseGroupMemberExportPath. */
  destinationPath: string
}

export type GroupMemberExportResult = {
  destinationPath: string
  format: GroupMemberExportFormat
  memberCount: number
}

export function isGroupMemberExportFormat(value: unknown): value is GroupMemberExportFormat {
  return GROUP_MEMBER_EXPORT_FORMATS.some(format => format === value)
}

/** The same "<id>@chatroom" bound as the member list. */
export function isChatroomId(value: unknown): value is string {
  return typeof value === 'string' && value === value.trim() && value.length > '@chatroom'.length && value.length <= 256
    && value.endsWith('@chatroom') && !/[\u0000-\u001f\u007f]/.test(value)
}

export function groupMemberExportOptions(value: unknown): GroupMemberExportOptions {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('GROUP_MEMBER_EXPORT_REQUEST_INVALID')
  const input = value as Record<string, unknown>
  if (!isChatroomId(input.chatroomId) || !isGroupMemberExportFormat(input.format)
    || typeof input.destinationPath !== 'string' || !input.destinationPath.trim() || input.destinationPath.includes('\0')
    || input.destinationPath.length > 4096) throw new Error('GROUP_MEMBER_EXPORT_REQUEST_INVALID')
  return { chatroomId: input.chatroomId, format: input.format, destinationPath: input.destinationPath }
}
