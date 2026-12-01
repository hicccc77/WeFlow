import type { WeFlowLiteContact, WeFlowLiteConversation, WeFlowLiteMessage } from '../../shared/bridge'

export type ChatProfile = { name: string; avatarUri: string }
export const CHAT_PAGE_SIZE = 50

export function contactProfile(contact: Pick<WeFlowLiteContact, 'username' | 'remark' | 'nickname' | 'displayName' | 'avatarRef'>): ChatProfile {
  return {
    name: contact.remark.trim() || contact.nickname.trim() || contact.displayName.trim() || contact.username,
    avatarUri: contact.avatarRef.trim()
  }
}

export function conversationProfile(conversation: Pick<WeFlowLiteConversation, 'id' | 'displayName' | 'avatarUri'>, contact?: ChatProfile): ChatProfile {
  return {
    name: contact?.name || conversation.displayName.trim() || conversation.id,
    avatarUri: contact?.avatarUri || conversation.avatarUri.trim()
  }
}

const MESSAGE_LABELS: Record<string, string> = {
  image: '图片', video: '视频', voice: '语音', audio: '音频', emoji: '表情', sticker: '表情',
  file: '文件', link: '链接', quote: '引用', reply: '引用', location: '位置', contact: '名片',
  contact_card: '名片', app: '应用消息', app_message: '应用消息', mini_program: '小程序',
  miniprogram: '小程序', transfer: '转账', red_packet: '红包', redpacket: '红包',
  channels: '视频号', finder: '视频号', miniapp: '小程序', music: '音乐', 'red-packet': '红包',
  'chat-record': '聊天记录', note: '笔记', announcement: '群公告', solitaire: '群接龙', gift: '礼物', card: '应用消息',
  forwarded: '聊天记录', chat_history: '聊天记录', call: '通话',
  system: '系统消息', recall: '撤回消息', unknown: '暂不支持的消息', raw: '暂不支持的消息', xml: '应用消息', media: '媒体消息'
}

export function messageExternalUrl(text: string): string | undefined {
  for (const line of text.split('\n')) {
    if (line.length > 4096) continue
    try {
      const url = new URL(line.trim())
      if (['http:', 'https:'].includes(url.protocol) && !url.username && !url.password) return url.href
    } catch { /* A title or description is not a URL. */ }
  }
  return undefined
}

export function messageKindLabel(kind: string): string {
  return Object.hasOwn(MESSAGE_LABELS, kind) ? MESSAGE_LABELS[kind] : '消息'
}

export function messageDisplayText(message: Pick<WeFlowLiteMessage, 'kind' | 'text'>): string {
  // Older engines may still return raw structured payloads. Plain text can
  // legitimately contain XML and must remain readable without transformation.
  if (message.kind !== 'text' && /^\s*(?:<\?xml\b|<(?:msg|appmsg|sysmsg|voipmsg|voip|videomsg|img|emoji|location|recordinfo|mmreader|bizmsgmenu|revokemsg)[\s>])/.test(message.text)) return `[${messageKindLabel(message.kind)}]`
  return message.text.trim() ? message.text : `[${messageKindLabel(message.kind)}]`
}

export function messageDay(value: string): string {
  const timestamp = Number(value)
  if (!Number.isFinite(timestamp) || timestamp <= 0) return ''
  const date = new Date(timestamp)
  return Number.isFinite(date.getTime())
    ? new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: 'long', day: 'numeric', weekday: 'short' }).format(date)
    : ''
}

export function mergeMessageWindow(olderNewestFirst: readonly WeFlowLiteMessage[], newestFirst: readonly WeFlowLiteMessage[]): WeFlowLiteMessage[] {
  const messages = new Map<string, WeFlowLiteMessage>()
  for (const message of [...olderNewestFirst].reverse().concat([...newestFirst].reverse())) messages.set(message.id, message)
  return [...messages.values()].sort((left, right) => Number(left.sentAtUnixMs) - Number(right.sentAtUnixMs))
}
