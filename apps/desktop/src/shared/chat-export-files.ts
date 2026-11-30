import { CHAT_EXPORT_FORMATS } from './chat-export-formats.ts'

export function chatExportBaseName(value: string): string {
  const name = Array.from(value.normalize('NFC').replace(/[<>:"/\\|?*\x00-\x1f\x7f]/g, '_').trim()).slice(0, 80).join('').replace(/[. ]+$/, '')
  return !name || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name) ? '聊天记录' : name
}

export function batchChatExportPath(directory: string, conversationId: string, displayName: string, format: string, index: number): string {
  const metadata = CHAT_EXPORT_FORMATS.find((item) => item.id === format)
  if (!metadata || !conversationId || !Number.isSafeInteger(index) || index < 0 || index > 100_000) throw new Error('EXPORT_BATCH_REQUEST_INVALID')
  if (!/^(?:[a-z]:[\\/]|\\\\[^\\]+\\[^\\]+(?:\\|$)|\/)/i.test(directory)
    || /[\x00-\x1f]/.test(directory)
    || directory.split(/[\\/]/).some((part) => part === '..')) throw new Error('EXPORT_BATCH_DIRECTORY_INVALID')
  const separator = directory.startsWith('/') ? '/' : directory.includes('\\') ? '\\' : '/'
  const root = directory.replace(/[\\/]+$/, '')
  return `${root}${separator}${String(index + 1).padStart(4, '0')}-${chatExportBaseName(displayName || conversationId)}.${metadata.extension}`
}
