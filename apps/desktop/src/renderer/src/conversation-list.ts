export type ConversationListMetadata = {
  id: string
  sortTimestamp?: string
  isFolded?: boolean
  isPinned?: boolean
  kind?: string
  officialAccountKind?: 'subscription' | 'service' | 'enterprise'
}

/** WeChat's own list entries: folded chats, 公众号 and 服务号. */
export type ConversationGroup = 'folded' | 'official' | 'service'

export type ConversationListEntry<T> =
  | { kind: 'conversation'; conversation: T }
  | { kind: 'group'; group: ConversationGroup; placeholder?: T; conversations: T[] }

/** WeChat uses a synthetic session row for its folded-group entry. */
export function isFoldedConversationPlaceholder(id: string): boolean {
  return id.toLowerCase().includes('placeholder_foldgroup')
}

/** Synthetic SessionTable rows standing in for a list group, never a chat. */
export function conversationGroupPlaceholder(id: string): ConversationGroup | undefined {
  const normalized = id.toLowerCase().replace(/^@/, '')
  if (isFoldedConversationPlaceholder(normalized)) return 'folded'
  if (normalized === 'brandsessionholder') return 'official'
  if (normalized === 'brandservicesessionholder') return 'service'
  return undefined
}

/** 服务通知 (`notifymessage`) only receives template cards from service accounts; there is nobody to write to. */
export function isServiceNotificationConversation(id: string | undefined): boolean {
  return id?.toLowerCase().replace(/^@/, '') === 'notifymessage'
}

/** WeChat's own accounts stay in the main list: 微信支付 and 微信收款助手,
 * the two ids WeFlow and wcd also keep out of the official buckets. */
const STANDALONE_OFFICIAL_ACCOUNTS = new Set(['gh_3dfda90e39d6', 'gh_f0a92aa7146c'])

/** Service accounts get their own entry; subscription, enterprise and
 * accounts missing from biz_info stay under 公众号, as WeChat shows them. */
export function conversationGroup(item: ConversationListMetadata): ConversationGroup | undefined {
  const placeholder = conversationGroupPlaceholder(item.id)
  if (placeholder) return placeholder
  if (item.kind === 'official' && !STANDALONE_OFFICIAL_ACCOUNTS.has(item.id)) {
    return item.officialAccountKind === 'service' ? 'service' : 'official'
  }
  return item.isFolded === true ? 'folded' : undefined
}

/** Keep the native order when a source does not expose its sorting metadata. */
export function sortConversationList<T extends ConversationListMetadata>(items: readonly T[]): T[] {
  const timestamp = (value?: string) => value && /^-?\d+$/.test(value) ? BigInt(value) : undefined
  const known = items.flatMap(item => {
    const order = timestamp(item.sortTimestamp)
    return order === undefined ? [] : [{ item, order }]
  }).sort((left, right) => left.order > right.order ? -1 : left.order < right.order ? 1 : 0)
  let index = 0
  // Missing/invalid keys keep their original slots, rather than being assigned
  // a made-up zero or replacing WeChat's key with the last message timestamp.
  const ordered = items.map(item => timestamp(item.sortTimestamp) === undefined ? item : known[index++].item)
  // A positive explicit flag is reliable even for older sources without keys;
  // a large sort key alone never invents an "is pinned" marker.
  return [...ordered.filter(item => item.isPinned === true), ...ordered.filter(item => item.isPinned !== true)]
}

/** Chat content is searched by Native FTS, never by the latest cached preview. */
export function conversationMatchesName(item: { id: string; name: string }, search: string): boolean {
  const query = search.trim().toLowerCase()
  return !query || [item.name, item.id].some(value => value.toLowerCase().includes(query))
}

export function conversationListEntries<T extends ConversationListMetadata & { name: string; preview: string }>(
  items: readonly T[], search: string
): ConversationListEntry<T>[] {
  const query = search.trim().toLowerCase()
  if (query) return items.filter(item => !conversationGroupPlaceholder(item.id)
    && conversationMatchesName(item, query))
    .map(conversation => ({ kind: 'conversation', conversation }))

  const placeholders = new Map<ConversationGroup, T>()
  const members = new Map<ConversationGroup, T[]>()
  for (const item of items) {
    const placeholder = conversationGroupPlaceholder(item.id)
    if (placeholder) { if (!placeholders.has(placeholder)) placeholders.set(placeholder, item); continue }
    const group = conversationGroup(item)
    if (group) members.set(group, [...members.get(group) ?? [], item])
  }
  // A group sits where WeChat puts its placeholder row; without one it takes
  // the slot of its first (most recent) member.
  const result: ConversationListEntry<T>[] = []
  const added = new Set<ConversationGroup>()
  for (const item of items) {
    const group = conversationGroup(item)
    if (!group) { result.push({ kind: 'conversation', conversation: item }); continue }
    const placeholder = placeholders.get(group)
    if (added.has(group) || (placeholder && placeholder !== item)) continue
    result.push({ kind: 'group', group, placeholder, conversations: members.get(group) ?? [] })
    added.add(group)
  }
  return result
}
