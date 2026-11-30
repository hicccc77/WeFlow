import { textSendTargetKind } from './text-send-target.ts'

export type MessageSendDraft = {
  accountId: string
  conversationId: string
  text: string
  draftId: string
  /** Display only; recipient routing always uses conversationId. */
  conversationName?: string
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function messageSendDraft(accountId: string, conversationId: string, text: string, draftId: string = crypto.randomUUID()): MessageSendDraft {
  if (!UUID.test(accountId)) throw new Error('请先选择已连接的账号。')
  if (!conversationId || new TextEncoder().encode(conversationId).length > 512 || /[\s\x00-\x1f\x7f]/u.test(conversationId)) throw new Error('当前会话标识无效。')
  if (!textSendTargetKind(conversationId)) throw new Error('当前会话尚未适配文字发送，请在材料准备页选择支持的接收者。')
  if (!text.trim() || text.includes('\0') || new TextEncoder().encode(text).length > 10_000) throw new Error('请输入非空文字，正文最多 10000 UTF-8 字节且不含空字符。')
  if (!UUID.test(draftId)) throw new Error('草稿标识无效，请重新准备。')
  return { accountId, conversationId, text, draftId }
}

export function materialTextDraft(draft: MessageSendDraft | null | undefined, accountId: string): { targetKind: 'file-helper' | 'wxid' | 'room'; target: string; text: string } | null {
  if (!draft || draft.accountId !== accountId) return null
  try {
    messageSendDraft(draft.accountId, draft.conversationId, draft.text, draft.draftId)
    const target = draft.conversationId
    return {
      targetKind: target.toLowerCase() === 'filehelper' ? 'file-helper' : target.toLowerCase().endsWith('@chatroom') ? 'room' : 'wxid',
      target: target.toLowerCase() === 'filehelper' ? 'filehelper' : target,
      text: draft.text
    }
  } catch { return null }
}
