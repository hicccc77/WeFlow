import { CHAT_EXPORT_FORMATS } from '../../shared/chat-export-formats.ts'
export { CHAT_EXPORT_FORMATS } from '../../shared/chat-export-formats.ts'

export function chatExportRequest(accountId: string, conversationId: string, format: string, path: string) {
  const metadata = CHAT_EXPORT_FORMATS.find((item) => item.id === format)
  if (!accountId || !conversationId) throw new Error('请先选择账号和会话。')
  if (!metadata) throw new Error('请选择支持的导出格式。')
  const destinationPath = path.trim()
  if (!/^(?:[a-z]:[\\/]|\\\\[^\\]+\\[^\\]+\\|\/)/i.test(destinationPath)
      || /[\\/]$/.test(destinationPath) || /[\x00-\x1f]/.test(destinationPath)
      || destinationPath.split(/[\\/]/).some((part) => part === '..')) {
    throw new Error('请输入含文件名的绝对路径，例如 E:\\导出\\聊天记录.xlsx。')
  }
  if (!destinationPath.toLowerCase().endsWith(`.${metadata.extension}`)) {
    throw new Error(`所选格式的文件名应以 .${metadata.extension} 结尾。`)
  }
  return { accountId, conversationId, format: metadata.id, destinationPath }
}

export function chatExportError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error)
  if (message.includes('EXPORT_RANGE_INVALID')) return '导出日期范围无效，请检查开始、结束时间。'
  if (message.includes('EXPORT_MESSAGE_LIMIT_EXCEEDED')) return '所选范围超过消息数量上限，请缩小日期范围后重试；本次未生成半份导出。'
  if (/exists|already_exists/i.test(message)) return '目标文件或媒体目录已存在，请使用新的文件名。'
  if (/timeout|timed out/i.test(message)) return '导出等待超时，后台可能仍在处理。请先检查目标文件，再决定是否重试。'
  return message || '导出失败，请检查账号状态、目标路径和目录权限。'
}
