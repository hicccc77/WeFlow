export type TextSendTargetKind = 'file-helper' | 'wxid' | 'room'

// Friend IDs that do not start with wxid_: user-chosen WeChat IDs and the internal
// usernames of older accounts. The server routes them as typed (no client resolve).
const CUSTOM_WECHAT_ID = /^[A-Za-z][A-Za-z0-9_-]{3,39}$/

// System and service sessions, never reachable through the friend-text path.
const RESERVED = new Set([
  'filehelper', 'fmessage', 'newsapp', 'floatbottle', 'medianote', 'qqmail', 'weixin', 'tmessage', 'qmessage', 'qqsync',
  'notifymessage', 'brandsessionholder', 'brandservicesessionholder', 'officialaccounts', 'opencustomerservicemsg', 'notification_messages'
])

export function isCustomWeChatId(id: string): boolean {
  const lower = id.toLowerCase()
  return CUSTOM_WECHAT_ID.test(id) && !RESERVED.has(lower) && !lower.startsWith('gh_')
}

/** The text-send target kind of a chat or contact username; null when text cannot be sent to it. */
export function textSendTargetKind(id: string): TextSendTargetKind | null {
  const lower = id.toLowerCase()
  if (lower === 'filehelper') return 'file-helper'
  if (lower.endsWith('@chatroom') && lower.length > '@chatroom'.length) return 'room'
  if (lower.startsWith('wxid_') || isCustomWeChatId(id)) return 'wxid'
  return null
}
