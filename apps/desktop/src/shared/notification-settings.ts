/**
 * New-message notification settings, shared by Main (which decides what pops up)
 * and Settings (which edits them). Like WeFlow: one switch, a screen position and a
 * conversation filter. Unlike WeFlow, the blacklist starts from the conversations the
 * user muted in WeChat (消息免打扰) and stays in step with them; the user can take a
 * muted chat back out or add any other chat.
 */
export const NOTIFICATION_POSITIONS = ['top-right', 'top-center', 'top-left', 'bottom-right', 'bottom-left'] as const
export type NotificationPosition = typeof NOTIFICATION_POSITIONS[number]

export const MESSAGE_NOTIFICATION_FILTER_MODES = ['blacklist', 'whitelist', 'all'] as const
export type MessageNotificationFilterMode = typeof MESSAGE_NOTIFICATION_FILTER_MODES[number]

/** Per-account conversation lists; ids are WeChat usernames of the account's conversations. */
export type MessageNotificationRules = {
  /** Blacklisted on top of the muted ones. */
  blocked: string[]
  /** Muted conversations the user took out of the blacklist. */
  allowed: string[]
  /** The only conversations that notify in whitelist mode. */
  whitelist: string[]
}

/** What Settings reads for one account. */
export type MessageNotificationSettings = {
  enabled: boolean
  position: NotificationPosition
  filterMode: MessageNotificationFilterMode
  /** Muted conversations are on the blacklist unless taken out. */
  followMuted: boolean
  rules: MessageNotificationRules
}

export type MessageNotificationSettingsUpdate = Partial<Omit<MessageNotificationSettings, 'rules'>> & {
  rules?: Partial<MessageNotificationRules>
}

export const MESSAGE_NOTIFICATION_MAX_RULE_IDS = 5000
const MAX_CONVERSATION_ID_LENGTH = 256

export const DEFAULT_MESSAGE_NOTIFICATION_SETTINGS: Omit<MessageNotificationSettings, 'rules'> = {
  enabled: true,
  position: 'top-right',
  filterMode: 'blacklist',
  followMuted: true
}

export const EMPTY_MESSAGE_NOTIFICATION_RULES: MessageNotificationRules = Object.freeze({ blocked: [], allowed: [], whitelist: [] }) as MessageNotificationRules

export function notificationPosition(value: unknown): NotificationPosition | undefined {
  return NOTIFICATION_POSITIONS.find(position => position === value)
}

export function messageNotificationFilterMode(value: unknown): MessageNotificationFilterMode | undefined {
  return MESSAGE_NOTIFICATION_FILTER_MODES.find(mode => mode === value)
}

/** A bounded, de-duplicated id list, or undefined when the value is not one. */
export function conversationIdList(value: unknown): string[] | undefined {
  if (!Array.isArray(value) || value.length > MESSAGE_NOTIFICATION_MAX_RULE_IDS) return undefined
  const ids = new Set<string>()
  for (const item of value) {
    if (typeof item !== 'string') return undefined
    const id = item.trim()
    if (!id || id.length > MAX_CONVERSATION_ID_LENGTH || /[\u0000-\u001f]/.test(id)) return undefined
    ids.add(id)
  }
  return [...ids]
}

/** Whether a conversation's new messages are kept quiet by the filter. */
export function messageNotificationBlocked(
  settings: Pick<MessageNotificationSettings, 'filterMode' | 'followMuted' | 'rules'>,
  conversation: { id: string; isMuted?: boolean }
): boolean {
  const { rules } = settings
  if (settings.filterMode === 'all') return false
  if (settings.filterMode === 'whitelist') return !rules.whitelist.includes(conversation.id)
  if (rules.blocked.includes(conversation.id)) return true
  return settings.followMuted && conversation.isMuted === true && !rules.allowed.includes(conversation.id)
}
