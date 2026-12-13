import type { WeFlowLiteConversation, WeFlowLiteMessage } from '../../../../shared/bridge'
import { conversationProfile, messageDisplayText } from '../../chat-presentation'
import { messageSender, withQuotedSenderNames, withSystemPlaceholderNames } from '../../message-sender'
import type { ConversationListItem } from './components/ConversationList'
import { conversationTime, messageClock } from './chat-time'
import { messageSide } from './message-side'

export type DisplayedMessage = {
  source: WeFlowLiteMessage
  id: string
  side: 'in' | 'out'
  author: string
  time: string
  text: string
}

export function toConversationFixture(conversation: WeFlowLiteConversation): ConversationListItem {
  const profile = conversationProfile(conversation)
  const displayName = profile.name
  return {
    id: conversation.id,
    accountId: conversation.accountId,
    name: displayName,
    initials: displayName.slice(0, 1),
    avatarUri: profile.avatarUri,
    preview: conversation.preview,
    sortTimestamp: conversation.sortTimestamp,
    isFolded: conversation.isFolded,
    isPinned: conversation.isPinned,
    unread: conversation.unreadCount,
    muted: conversation.isMuted,
    officialAccountKind: conversation.officialAccountKind,
    time: conversationTime(conversation.lastActivityUnixMs),
    lastActivityUnixMs: conversation.lastActivityUnixMs,
    kind: conversation.kind === 2 ? 'group' : conversation.kind === 3 ? 'official' : 'direct',
    remark: conversation.remark,
    nickname: conversation.nickname
  }
}

export function toDisplayedMessage(message: WeFlowLiteMessage, names: ReadonlyMap<string, string> = new Map(), selfUsername = ''): DisplayedMessage {
  const named = withSystemPlaceholderNames(message, names)
  return {
    source: withQuotedSenderNames(named, names, selfUsername),
    id: message.id,
    side: messageSide(message, selfUsername),
    author: messageSender(message, names),
    time: messageClock(message.sentAtUnixMs),
    text: messageDisplayText(named)
  }
}
