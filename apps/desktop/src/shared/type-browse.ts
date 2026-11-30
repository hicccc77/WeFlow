/**
 * Type browse (alpha-wcdb message-type-browse-v1): category ids only. Which
 * WeChat message types a category means is decided by the data owner.
 */
export const TYPE_BROWSE_CATEGORIES = ['media', 'file', 'link', 'music', 'mini-program', 'transaction'] as const
export type WeFlowLiteTypeBrowseCategory = typeof TYPE_BROWSE_CATEGORIES[number]

export const ACCOUNT_MEDIA_CATEGORIES = ['media', 'image', 'video'] as const
export type WeFlowLiteAccountMediaCategory = typeof ACCOUNT_MEDIA_CATEGORIES[number]
export type WeFlowLiteMediaConversationScope = 'all' | 'direct' | 'group'

/** Inclusive Unix-millisecond bounds as decimal strings; `cursor` is the previous page's `nextCursor`. */
export type WeFlowLiteTypeBrowseOptions = {
  category: WeFlowLiteTypeBrowseCategory
  senderId?: string
  fromUnixMs?: string
  toUnixMs?: string
  pageSize?: number
  cursor?: string
}

export type WeFlowLiteAccountMediaOptions = {
  category: WeFlowLiteAccountMediaCategory
  /** Omitted/all: every conversation; direct: friends; group: group chats. */
  conversationScope?: WeFlowLiteMediaConversationScope
  /** One conversation only; omitted for every conversation. */
  conversationId?: string
  fromUnixMs?: string
  toUnixMs?: string
  pageSize?: number
  cursor?: string
}

export const TYPE_BROWSE_DEFAULT_PAGE = 60
export const TYPE_BROWSE_MAX_PAGE = 120
