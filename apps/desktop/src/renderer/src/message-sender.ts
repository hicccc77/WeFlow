import type { WeFlowLiteMessageDisplay } from '../../shared/message-display'

export function messageSender(message: { direction: number; senderId?: string }, names: ReadonlyMap<string, string> = new Map()): string {
  if (message.direction === 2) return '我'
  const id = message.senderId?.trim()
  return id ? names.get(id) || id : '未知发送者'
}

export function pageSenderIds(messages: readonly { direction: number; senderId?: string }[]): string[] {
  return [...new Set(messages.filter(message => message.direction !== 2).map(message => message.senderId?.trim() || '').filter(id => id && new TextEncoder().encode(id).length <= 512 && !id.includes('\0')))].sort().slice(0, 100)
}

/** Quoted senders may not have authored any row on the loaded page. Resolve their exact identities too. */
export function pageQuotedSenderIds(messages: readonly { display?: WeFlowLiteMessageDisplay }[]): string[] {
  const ids = new Set<string>()
  const visit = (display: WeFlowLiteMessageDisplay | undefined, depth: number) => {
    if (!display || depth > 2 || ids.size >= 100) return
    const id = display.quote?.senderId?.trim()
    if (id && !id.endsWith('@chatroom')) ids.add(id)
    visit(display.quote?.message?.display, depth + 1)
    for (const item of display.items ?? []) visit(item.message?.display, depth + 1)
    visit(display.cover?.display, depth + 1)
  }
  for (const message of messages) visit(message.display, 0)
  return [...ids].sort()
}

// System text names a member as `$username$` (e.g. 你领取了$wxid_x$的红包); WeChat
// shows the member's name there. 密语 resolves them the same way.
const SYSTEM_PLACEHOLDER = /\$([A-Za-z0-9_@.-]{1,128})\$/g
const isSystemText = (message: { direction: number; kind: string }) => message.direction === 3 || message.kind === 'system'

/** Members named by system-text placeholders join the page's exact contact lookups. */
export function pageSystemPlaceholderIds(messages: readonly { direction: number; kind: string; text: string }[]): string[] {
  const ids = new Set<string>()
  for (const message of messages) {
    if (!isSystemText(message)) continue
    for (const match of message.text.matchAll(SYSTEM_PLACEHOLDER)) if (ids.size < 100) ids.add(match[1])
  }
  return [...ids].sort()
}

/** Only known usernames change; an unknown `$…$` may be a literal nickname and stays as written. */
export function withSystemPlaceholderNames<T extends { direction: number; kind: string; text: string }>(message: T, names: ReadonlyMap<string, string>): T {
  if (!isSystemText(message) || !message.text.includes('$')) return message
  const text = message.text.replace(SYSTEM_PLACEHOLDER, (token, id: string) => names.has(id) ? names.get(id)?.trim() || id : token)
  return text === message.text ? message : { ...message, text }
}

/** Keep source identities and media capabilities intact; only project names for the current account's display. */
export function withQuotedSenderNames<T extends { display?: WeFlowLiteMessageDisplay }>(message: T, names: ReadonlyMap<string, string>, selfUsername = ''): T {
  const project = (display: WeFlowLiteMessageDisplay | undefined, depth: number): WeFlowLiteMessageDisplay | undefined => {
    if (!display || depth > 2) return display
    const quote = display.quote
    const id = quote?.senderId?.trim() || quote?.sender.trim() || ''
    const known = names.get(id)?.trim()
    const sender = known && known !== id ? known
      : id && id === selfUsername.trim() && (!quote?.sender.trim() || quote.sender.trim() === id) ? '我' : quote?.sender
    const child = <C extends { display?: WeFlowLiteMessageDisplay }>(value: C | undefined): C | undefined => value?.display
      ? { ...value, display: project(value.display, depth + 1) } : value
    return { ...display,
      ...(quote ? { quote: { ...quote, sender: sender ?? '', ...(quote.message ? { message: child(quote.message) } : {}) } } : {}),
      ...(display.items ? { items: display.items.map(item => ({ ...item, ...(item.message ? { message: child(item.message) } : {}) })) } : {}),
      ...(display.cover ? { cover: child(display.cover) } : {}) }
  }
  return message.display ? { ...message, display: project(message.display, 0) } : message
}

type SenderContact = { username: string; remark: string; nickname: string; displayName: string; avatarRef?: string }
type SenderProfile = { name: string; avatarUri: string }

export function missingSenderProfileIds(ids: readonly string[], sessions: ReadonlyMap<string, SenderProfile>, members: ReadonlyMap<string, SenderProfile>): string[] {
  return ids.filter(id => (!sessions.has(id) || sessions.get(id)?.name === id) && (!members.has(id) || members.get(id)?.name === id))
}

/** Sparse room rows must not replace a known contact name with its username. */
export function mergeSenderProfiles(sessions: ReadonlyMap<string, SenderProfile>, contacts: ReadonlyMap<string, SenderProfile>, members: ReadonlyMap<string, SenderProfile>): Map<string, SenderProfile> {
  const profiles = new Map([...sessions, ...contacts])
  for (const [id, member] of members) {
    const known = profiles.get(id)
    profiles.set(id, { name: member.name !== id ? member.name : known?.name || id, avatarUri: member.avatarUri || known?.avatarUri || '' })
  }
  return profiles
}

export async function resolveSenderProfiles(ids: readonly string[], lookup: (id: string) => Promise<readonly SenderContact[]>, signal?: AbortSignal): Promise<Map<string, { name: string; avatarUri: string }>> {
  const profiles = new Map<string, { name: string; avatarUri: string }>()
  for (const id of ids) {
    if (signal?.aborted) break
    try {
      const contacts = await lookup(id)
      if (signal?.aborted) break
      // Search may return partial matches: only the exact identity is usable.
      const contact = contacts.find(contact => contact.username === id)
      const name = contact && (contact.remark.trim() || contact.nickname.trim() || contact.displayName.trim())
      if (contact) profiles.set(id, { name: name || id, avatarUri: contact.avatarRef?.trim() || '' })
    } catch { /* Keep the original sender ID on lookup failure. */ }
  }
  return profiles
}

export async function resolveSenderNames(ids: readonly string[], lookup: (id: string) => Promise<readonly SenderContact[]>, signal?: AbortSignal): Promise<Map<string, string>> {
  return new Map([...(await resolveSenderProfiles(ids, lookup, signal))].map(([id, profile]) => [id, profile.name]))
}

type SenderMember = { username: string; groupNickname: string; remark: string; nickname: string; alias: string; avatarUri: string }

/** Group sender label as WCD/WeFlow render it: 群昵称 > remark > nickname > alias. */
export function groupSenderName(member: SenderMember): string {
  return member.groupNickname.trim() || member.remark.trim() || member.nickname.trim() || member.alias.trim() || member.username
}

/** One chatroom member read answers every sender of the room (WeFlow's per-room nickname map). */
export function memberSenderProfiles(members: readonly SenderMember[] | undefined): Map<string, { name: string; avatarUri: string }> {
  return new Map((members ?? []).map(member => [member.username, { name: groupSenderName(member), avatarUri: member.avatarUri.trim() }]))
}
