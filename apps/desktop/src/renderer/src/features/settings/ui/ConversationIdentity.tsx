import type { ReactNode } from 'react'
import type { WeFlowLiteConversation } from '../../../../../shared/bridge'
import { ChatAvatar } from '../../../components/workspace/ChatAvatar'
import { TruncatedText } from '../../../components/ui/tooltip/TruncatedText'
import './settings-ui.css'

/** Blank-looking nicknames: whitespace, Hangul fillers, braille blanks and zero-width marks. */
const INVISIBLE = /[\s\u115f\u1160\u3164\uffa0\u2800\u200b-\u200f\u2060]/gu

/** The name a row shows; a nickname that renders as nothing falls back to the id. */
export function conversationName(row: Pick<WeFlowLiteConversation, 'id' | 'displayName'>): string {
  return row.displayName && row.displayName.replace(INVISIBLE, '') ? row.displayName : row.id
}

/** Avatar, name and one quiet line for a conversation row. */
export function ConversationIdentity({ accountId, conversation, detail }: {
  accountId: string
  conversation: Pick<WeFlowLiteConversation, 'id' | 'displayName' | 'avatarUri'>
  detail?: ReactNode
}) {
  const name = conversationName(conversation)
  return <span className="st-person">
    <ChatAvatar className="st-avatar" accountId={accountId} username={conversation.id} uri={conversation.avatarUri} name={name} />
    <span className="st-person-text">
      <TruncatedText as="strong" text={name} />
      {detail && <small>{detail}</small>}
    </span>
  </span>
}
