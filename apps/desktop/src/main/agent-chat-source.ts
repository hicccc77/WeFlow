import type { AgentSourceMessage, AgentSourceView } from '../shared/agent-source.ts'

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined
}
function label(value: unknown, max: number): string {
  return typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, max) : ''
}
const VOICE_TOOL = 'alpha.media.transcribe_voice'
const MESSAGE_LIST_TOOLS = new Set(['wechat.chat.get_messages', 'wechat.chat.get_message_around', 'alpha.messages.search_page', VOICE_TOOL])
function transcription(row: Record<string, unknown> | undefined): AgentSourceMessage['transcription'] {
  const value = record(row?.transcription)
  return value?.status === 'available' && (value.source === 'wechat' || value.source === 'local-model')
    ? { status: 'available', source: value.source } : undefined
}
function messageReceipt(toolName: string, value: unknown) {
  if (typeof value === 'string') { try { value = JSON.parse(value) } catch { return } }
  const root = record(value)
  if (!root || root.error || root.success === false || ['failed', 'error'].includes(String(root.status))) return
  const local = toolName === 'read_result'
  if (local) {
    if (root.mode !== 'messages' || !MESSAGE_LIST_TOOLS.has(String(root.source_tool)) && root.source_tool !== 'alpha.messages.resolve_search_hit') return
    toolName = String(root.source_tool)
  }
  if (toolName === 'alpha.messages.resolve_search_hit' && (local || root.context_kind === 'search_time_window' && root.exact_anchor === false)) toolName = 'wechat.chat.get_message_around'
  if (toolName === VOICE_TOOL) {
    const row = Array.isArray(root.items) && root.items.length === 1 ? record(root.items[0]) : undefined
    if (!row || !transcription(row) || typeof row.text !== 'string' || !row.text.trim()) return
  }
  return { root, toolName, local }
}
function conversationOf(row: Record<string, unknown> | undefined, root: Record<string, unknown>): string {
  return label(row?.conversation_id ?? root.conversation_id ?? record(row?.context_anchor)?.username ?? record(root.context_scope)?.username, 512)
}
/** Prefer the original continuous window over a later search hit or local excerpt. */
export function sourceContextRank(toolName: string, value: unknown): number {
  const receipt = messageReceipt(toolName, value)
  // A new transcript contains the content missing from an earlier chat window.
  if (receipt?.toolName === VOICE_TOOL) return 3
  return receipt && ['wechat.chat.get_messages', 'wechat.chat.get_message_around'].includes(receipt.toolName)
    && Array.isArray(receipt.root.items) && receipt.root.items.length > 1 ? receipt.local ? 1 : 2 : 0
}
/** Only public message DTOs, and only a validated explicit anchor. No XML/media/locator projection. */
export function agentSourceView(toolName: string, value: unknown, messageId?: string): AgentSourceView | undefined {
  const receipt = messageReceipt(toolName, value)
  if (!receipt) return
  const { root, local } = receipt
  toolName = receipt.toolName
  let rows: unknown[], index: number
  if (messageId && MESSAGE_LIST_TOOLS.has(toolName)) {
    if (!Array.isArray(root.items) || root.items.length > 1000) return
    rows = root.items
    const matches = rows.flatMap((row, index) => record(row)?.id === messageId ? [index] : [])
    if (matches.length !== 1) return
    index = matches[0]!
  } else if (toolName === 'wechat.chat.get_message_around') {
    if (!Array.isArray(root.items) || root.items.length > 1000 || !Number.isSafeInteger(root.anchor_index)) return
    rows = root.items; index = root.anchor_index as number
    if (index < 0 || index >= rows.length || typeof root.anchor_id !== 'string' || record(rows[index])?.id !== root.anchor_id) return
  } else if (toolName === 'wechat.chat.get_message_anchor') {
    rows = [root.anchor]; index = 0
  } else if (toolName === 'alpha.messages.resolve_search_hit') {
    rows = [root]; index = 0
  } else if (toolName === VOICE_TOOL) {
    rows = root.items as unknown[]; index = 0
  } else return
  const anchor = record(rows[index])
  if (messageId && anchor?.id !== messageId) return
  // A search result's neighbouring hits are not neighbouring messages.
  let contextKind = ['wechat.chat.get_messages', 'wechat.chat.get_message_around'].includes(toolName) ? 'window' as const : 'message' as const
  // A local read can return disjoint matched ranges. Only adjacent source indexes
  // may be shown as neighbours; a matching hit is not proof of adjacency.
  if (local && contextKind === 'window') {
    const sourceIndex = record(rows[index])?.source_item_index
    if (!Number.isSafeInteger(sourceIndex)) contextKind = 'message'
    else {
      let from = index, to = index + 1
      while (from > 0 && record(rows[from - 1])?.source_item_index === (sourceIndex as number) - (index - from) - 1) from--
      while (to < rows.length && record(rows[to])?.source_item_index === (sourceIndex as number) + to - index) to++
      rows = rows.slice(from, to); index -= from
    }
  }
  if (contextKind === 'message') { rows = [anchor]; index = 0 }
  const conversationId = conversationOf(anchor, root)
  if (!anchor || typeof anchor.id !== 'string' || !anchor.id || !conversationId
    || root.conversation_id !== undefined && root.conversation_id !== conversationId) return
  const from = Math.max(0, index - 4), to = Math.min(rows.length, index + 5)
  const messages: AgentSourceMessage[] = []
  for (const item of rows.slice(from, to)) {
    const row = record(item)
    if (!row || (row.conversation_id !== undefined && row.conversation_id !== conversationId)) return
    const body = typeof row.text === 'string' ? row.text : ''
    // Publication filter only: structured documents and embedded bytes are not
    // interpreted here. Their parsed presentation belongs to the data owner.
    const structured = /^\s*(?:<\?xml\b|<[a-z_][\w:.-]*(?:\s[^<>]*)?\s*\/?>|data:(?:image|audio|video|application)\/)/i.test(body)
    const rawTime = row.sent_at_unix_ms
    const at = typeof rawTime === 'number' || typeof rawTime === 'string' && /^\d{1,16}$/.test(rawTime) ? Number(rawTime) : NaN
    const transcript = toolName === VOICE_TOOL ? transcription(row) : undefined
    messages.push({
      ...(typeof row.id === 'string' ? { id: label(row.id, 512) } : {}),
      ...(typeof row.server_id === 'string' && /^-?\d{1,20}$/.test(row.server_id) ? { serverId: row.server_id } : {}),
      ...(Number.isSafeInteger(at) && at >= 0 && at < 8.64e15 ? { at } : {}),
      ...(typeof row.sender_id === 'string' ? { senderId: label(row.sender_id, 512) } : {}),
      ...(typeof row.sender === 'string' ? { senderName: label(row.sender, 120) } : {}),
      // Public Engine MessageDirection enum: inbound=1, outbound=2, system=3.
      senderRole: row.direction === 2 ? 'self' : row.direction === 1 ? 'other' : row.direction === 3 ? 'system'
        : row.from_me === true ? 'self' : row.from_me === false ? 'other' : 'unknown',
      kind: transcript ? 'voice' : typeof row.kind === 'number' ? String(row.kind) : label(row.kind, 40) || 'unknown',
      text: structured ? '' : body.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').slice(0, 2000),
      truncated: !structured && body.length > 2000,
      ...(transcript ? { transcription: transcript } : {}),
    })
  }
  return { contextKind, conversationId, messages, anchorIndex: index - from, omittedBefore: from, omittedAfter: rows.length - to }
}

/** Index identities only. Message bodies stay in the durable receipt until explicitly opened. */
export function sourceMessageIds(toolName: string, value: unknown): string[] {
  const receipt = messageReceipt(toolName, value)
  if (!receipt) return []
  const { root } = receipt
  toolName = receipt.toolName
  const rows = MESSAGE_LIST_TOOLS.has(toolName) ? root.items
    : toolName === 'wechat.chat.get_message_anchor' ? [root.anchor] : toolName === 'alpha.messages.resolve_search_hit' ? [root] : []
  if (!Array.isArray(rows) || rows.length > 1000) return []
  return rows.flatMap(value => {
    const row = record(value)
    return typeof row?.id === 'string' && row.id.length > 0 && row.id.length <= 512 && conversationOf(row, root)
      && (row.conversation_id === undefined || root.conversation_id === undefined || row.conversation_id === root.conversation_id) ? [row.id] : []
  })
}
