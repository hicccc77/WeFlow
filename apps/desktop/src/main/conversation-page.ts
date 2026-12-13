import type { WeFlowLiteConversation } from '../shared/bridge'

export function conversationPageRequest(accountId: unknown, options: unknown = {}) {
  if (typeof accountId !== 'string' || !accountId.trim() || accountId.length > 256 || accountId.includes('\0')) throw new Error('CONVERSATION_PAGE_SCOPE_INVALID')
  if (!options || typeof options !== 'object' || Array.isArray(options)) throw new Error('CONVERSATION_PAGE_OPTIONS_INVALID')
  const input = options as Record<string, unknown>
  if (Object.keys(input).some((key) => !['pageSize', 'cursor'].includes(key))) throw new Error('CONVERSATION_PAGE_OPTIONS_INVALID')
  const pageSize = input.pageSize === undefined ? 100 : input.pageSize
  const cursor = input.cursor === undefined ? '' : input.cursor
  if (typeof pageSize !== 'number' || !Number.isInteger(pageSize) || pageSize < 1 || pageSize > 1000
    || typeof cursor !== 'string' || cursor.length > 1368) throw new Error('CONVERSATION_PAGE_OPTIONS_INVALID')
  const bytes = Buffer.from(cursor, 'base64')
  if (bytes.length > 1024 || bytes.toString('base64') !== cursor) throw new Error('CONVERSATION_PAGE_CURSOR_INVALID')
  return { accountId: accountId.trim(), page: { pageSize, cursor: new Uint8Array(bytes) } }
}

// Engine OfficialAccountKind enum values; 0 (unspecified) stays absent.
const OFFICIAL_ACCOUNT_KINDS = { 1: 'subscription', 2: 'service', 3: 'enterprise' } as const

export function conversationPageResponse(value: { items: Array<Omit<WeFlowLiteConversation, 'lastActivityUnixMs' | 'sortTimestamp' | 'officialAccountKind'> & { lastActivityUnixMs: bigint; sortTimestamp?: bigint; officialAccountKind?: number }>; nextCursor: Uint8Array } | undefined,
  accountId: string, requestedCursor: Uint8Array, pageSize: number): { items: WeFlowLiteConversation[]; nextCursor: string } {
  if (!value) throw new Error('CONVERSATION_PAGE_RESPONSE_MISSING')
  if (!(value.nextCursor instanceof Uint8Array) || value.nextCursor.length > 1024 || value.items.length > pageSize
    || value.items.some((item) => item.accountId !== accountId || !item.id)) throw new Error('CONVERSATION_PAGE_RESPONSE_INVALID')
  const nextCursor = Buffer.from(value.nextCursor).toString('base64')
  if (nextCursor && nextCursor === Buffer.from(requestedCursor).toString('base64')) throw new Error('CONVERSATION_PAGE_CURSOR_STALLED')
  return { nextCursor, items: value.items.map((item) => ({
    id: item.id, accountId: item.accountId, kind: item.kind, displayName: item.displayName,
    avatarUri: item.avatarUri, preview: item.preview, lastActivityUnixMs: item.lastActivityUnixMs.toString(),
    ...(item.sortTimestamp !== undefined ? { sortTimestamp: item.sortTimestamp.toString() } : {}),
    ...(item.isFolded !== undefined ? { isFolded: item.isFolded } : {}),
    ...(item.isPinned !== undefined ? { isPinned: item.isPinned } : {}),
    ...(typeof item.unreadCount === 'number' ? { unreadCount: item.unreadCount } : {}),
    ...(item.isMuted !== undefined ? { isMuted: item.isMuted } : {}),
    ...(item.officialAccountKind === 1 || item.officialAccountKind === 2 || item.officialAccountKind === 3
      ? { officialAccountKind: OFFICIAL_ACCOUNT_KINDS[item.officialAccountKind] } : {}),
    ...(item.remark ? { remark: item.remark } : {}),
    ...(item.nickname ? { nickname: item.nickname } : {})
  })) }
}
