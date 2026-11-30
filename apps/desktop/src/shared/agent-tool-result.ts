/**
 * What a finished tool call leaves for the page: how many items came back, what the result reported as
 * totals, display names and bounded display facts. Ordinary message lists never
 * leave Main; only a selected anchor or the first page item carries a short plain preview.
 */
export interface AgentToolResultDigest {
  /** Opens the exact retained receipt on demand; no full source body in ordinary event polling. */
  source?: import('./agent-source.ts').AgentSourceRef
  /** Lengths of the lists the result returned, by field name (`items`, `messages` ...). */
  lists: Record<string, number>
  /** Totals the result reported, by field name (`count`, `totalMessages`, `sampledMessages` ...). */
  counts: Record<string, number>
  /** More of the result can be read with the same call. */
  hasMore?: boolean
  /** The tool failed; `error` is its short text when it gave one. */
  failed?: boolean
  error?: string
  /** The call named no usable chat session. */
  noSession?: boolean
  /** The result repeats one this turn already had. */
  reused?: boolean
  /** Display names for the session ids the result named, so the page can show names rather than ids. */
  names?: Record<string, string>
  facts?: {
    returned?: number
    total?: number
    hasMore?: boolean
    oldestAt?: number
    newestAt?: number
    before?: number
    after?: number
    hasBefore?: boolean
    hasAfter?: boolean
    contextKind?: 'search_time_window'
    message?: { id?: string; at?: number; preview?: string; kind?: string }
    images?: { id: string; kind: string }[]
    activeDays?: number
    messages?: number
    shownImages?: number
    unavailableImages?: number
    readBytes?: number
    sizeBytes?: number
    truncated?: boolean
    found?: boolean
    state?: string
    file?: { name: string; path?: string; location?: string; leaseId?: string; sizeBytes?: number; format?: string; sha256?: string }
    readback?: { mode: string; sourceTool?: string; conversationId?: string; from?: number; to?: number; matched?: number; total?: number }
  }
}

type JsonRecord = Record<string, unknown>

const MAX_NAMED_SESSIONS = 50
const MAX_WALK_DEPTH = 8
const MAX_WALK_NODES = 20_000
/** Numeric fields worth showing: totals, scanned and sampled counts, and days since a last message. */
const COUNT_FIELD = /count|total|scanned|sampled|since|analy[sz]ed|done|failed/i
/** Containers a result keeps its records in; anything else is skipped so message bodies are never read. */
const RECORD_CONTAINERS = ['input', 'output', 'data', 'result', 'target', 'items', 'requests', 'sessions', 'pages', 'contexts', 'conversations', 'results', 'records']
const NO_SESSION_IDS = ['global', 'all', 'local-wechat']

function record(value: unknown): JsonRecord | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as JsonRecord : null
}

function clean(value: unknown, maxLength: number): string {
  return typeof value === 'string'
    ? value.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, maxLength)
    : ''
}

/** A failure's short text: a string, or the message or code of an error object. */
function failureText(value: unknown): string {
  if (typeof value === 'string') return clean(value, 120)
  const object = record(value)
  return clean(object?.message ?? object?.code, 120)
}

/** Some results arrive as JSON text; read them as the object they hold. */
function parsedValue(value: unknown): unknown {
  if (typeof value !== 'string') return value
  const text = value.trim()
  if (!text.startsWith('{') || !text.endsWith('}')) return value
  try {
    return JSON.parse(text) as unknown
  } catch {
    return value
  }
}

function nonnegative(value: unknown): number | undefined {
  if (typeof value !== 'number' && !(typeof value === 'string' && /^(0|[1-9]\d*)$/.test(value))) return undefined
  const number = Number(value)
  return Number.isSafeInteger(number) && number >= 0 ? number : undefined
}

/** Only published message metadata is inspected; no XML, refs or media payloads. */
function selectedMessage(value: unknown): NonNullable<AgentToolResultDigest['facts']>['message'] {
  const message = record(value)
  if (!message) return undefined
  const at = nonnegative(message.sent_at_unix_ms)
  const id = clean(message.id, 512)
  const kind = clean(message.kind, 24)
  const text = clean(message.text, 121)
  const preview = text && !/<[a-z/!?]/i.test(text) ? `${text.slice(0, 120)}${text.length > 120 ? '…' : ''}` : ''
  if (at === undefined && !preview && !kind) return undefined
  return { ...(id ? { id } : {}), ...(at !== undefined ? { at } : {}), ...(preview ? { preview } : {}), ...(kind ? { kind } : {}) }
}

function displayFacts(root: JsonRecord, toolName: string): AgentToolResultDigest['facts'] {
  const facts: NonNullable<AgentToolResultDigest['facts']> = {}
  const rows = Array.isArray(root.items) ? root.items : Array.isArray(root.data) ? root.data : undefined
  if (rows) facts.returned = rows.length
  const total = nonnegative(root.total ?? root.total_count)
  if (total !== undefined) facts.total = total
  if (typeof root.hasMore === 'boolean') facts.hasMore = root.hasMore
  else if (typeof root.has_more === 'boolean') facts.hasMore = root.has_more
  else if (typeof root.nextCursor === 'string') facts.hasMore = root.nextCursor !== ''
  else if (typeof root.next_cursor === 'string') facts.hasMore = root.next_cursor !== ''
  if (toolName === 'read_result') {
    const indices = rows?.map(row => nonnegative(record(row)?.source_item_index)).filter((index): index is number => index !== undefined)
    facts.readback = { mode: root.mode === 'messages' ? 'messages' : Array.isArray(root.matches) ? 'matches' : 'text',
      sourceTool: clean(root.source_tool, 100) || undefined,
      conversationId: clean(root.conversation_id ?? record(root.context_scope)?.username, 512) || undefined,
      from: indices?.length ? Math.min(...indices) : nonnegative(root.offset),
      to: indices?.length ? Math.max(...indices) + 1 : nonnegative(root.offset) !== undefined && nonnegative(root.returned) !== undefined ? Number(root.offset) + Number(root.returned) : undefined,
      matched: nonnegative(root.matched_items) ?? (Array.isArray(root.matches) ? root.matches.length : undefined), total: nonnegative(root.total_items ?? root.total_chars) }
  }
  const messagePage = toolName === 'read_result' && root.mode === 'messages' || ['wechat.chat.get_messages', 'wechat.chat.get_message_around', 'wechat.biz.get_messages', 'alpha.messages.search_page'].includes(toolName)
  if (messagePage && rows) {
    const times = rows.slice(0, 1000).map(row => nonnegative(record(row)?.sent_at_unix_ms)).filter((time): time is number => time !== undefined && time < 8.64e15)
    if (times.length) { facts.oldestAt = Math.min(...times); facts.newestAt = Math.max(...times) }
    const firstId = record(rows[0])?.id
    if (toolName === 'wechat.chat.get_messages' && typeof firstId === 'string' && firstId.length > 0 && firstId.length <= 512) facts.message = selectedMessage(rows[0])
  }
  if (toolName === 'alpha.media.transcribe_voice' && rows?.length === 1) facts.message = selectedMessage(rows[0])
  if (['wechat.chat.get_message_around','alpha.messages.resolve_search_hit'].includes(toolName) && rows) {
    if (root.context_kind === 'search_time_window' && root.exact_anchor === false) facts.contextKind = 'search_time_window'
    const index = nonnegative(root.anchor_index)
    if (index !== undefined && index < rows.length && record(rows[index])?.id === root.anchor_id) {
      facts.before = index; facts.after = rows.length - index - 1
      facts.message = selectedMessage(rows[index])
    }
    if (typeof root.has_before === 'boolean') facts.hasBefore = root.has_before
    if (typeof root.has_after === 'boolean') facts.hasAfter = root.has_after
  }
  if (toolName === 'wechat.chat.get_message_anchor') facts.message = selectedMessage(root.anchor)
  if (toolName === 'alpha.messages.resolve_search_hit' && facts.contextKind !== 'search_time_window') facts.message = selectedMessage(root)
  if (toolName === 'wechat.chat.get_daily_message_counts' && rows) {
    const counts = rows.slice(0, 31).map(row => nonnegative(record(row)?.count))
    if (rows.length <= 31 && counts.every((count): count is number => count !== undefined)) {
      facts.activeDays = rows.length; facts.messages = counts.reduce((sum, count) => sum + count, 0)
    }
  }
  if (toolName === 'alpha.media.view_chat_images' && Array.isArray(root.images)) {
    facts.shownImages = root.images.filter(image => record(image)?.status === 'ok').length
    facts.unavailableImages = root.images.length - facts.shownImages
    facts.images = root.images.slice(0, 4).flatMap(value => {
      const image = record(value), id = clean(image?.message_id, 512), kind = clean(image?.kind, 24)
      return id && ['image', 'emoji', 'video_thumb'].includes(kind) ? [{ id, kind }] : []
    })
  }
  if (['alpha.workspace.read_file', 'alpha.workspace.read_text', 'alpha.media.read_chat_file'].includes(toolName)) {
    facts.readBytes = nonnegative(root.read_bytes); facts.sizeBytes = nonnegative(root.size_bytes)
    if (typeof root.truncated === 'boolean') facts.truncated = root.truncated
  }
  if ((toolName.startsWith('alpha.workspace.') && !['list_folders', 'request_folder', 'list_directory', 'make_directory', 'document_schema'].some(name => toolName === `alpha.workspace.${name}`)
    || ['alpha.media.copy_chat_attachment', 'alpha.media.read_chat_file'].includes(toolName)) && !root.error && !['unavailable', 'failed', 'error'].includes(String(root.status))) {
    const path = clean(toolName === 'alpha.workspace.move_file' ? root.destination ?? root.path : root.path, 1024), name = clean(root.file_name, 512) || path.split(/[\\/]/).at(-1) || ''
    if (name) facts.file = { name, ...(path ? { path } : {}), ...(typeof root.lease_id === 'string' ? { leaseId: clean(root.lease_id, 128) } : {}),
      ...(typeof root.saved_path === 'string' ? { location: clean(root.saved_path, 2048) } : {}),
      ...(nonnegative(root.size_bytes) !== undefined ? { sizeBytes: nonnegative(root.size_bytes) } : {}), ...(typeof root.format === 'string' ? { format: clean(root.format, 32) } : {}),
      ...(typeof root.sha256 === 'string' && /^[a-f0-9]{64}$/.test(root.sha256) ? { sha256: root.sha256 } : {}) }
  }
  if (toolName === 'wechat.contacts.get_contact_profile' && typeof root.found === 'boolean') facts.found = root.found
  if (['running', 'queued', 'pending', 'completed', 'partial', 'unavailable'].includes(String(root.status ?? root.state))) facts.state = String(root.status ?? root.state)
  if (toolName.startsWith('alpha.messages.') || toolName.startsWith('alpha.official.') || toolName.startsWith('alpha.media.') || toolName.startsWith('alpha.workspace.')) {
    const state = String(root.state ?? root.phase ?? root.status ?? '').replace(/^SEND_STATE_|^MATERIAL_OFFICIAL_EXPORT_PHASE_/, '').toLowerCase()
    if (/^[a-z_]{1,40}$/.test(state)) facts.state = state
    if (root.cancellation_requested === true) facts.state = 'cancel_requested'
  }
  if (toolName.startsWith('wechat.analytics.')) {
    const report = record(root.report)
    const overview = record(report?.overview)
    const totals = record(report?.totals)
    facts.messages = nonnegative(overview?.total_messages ?? totals?.messages ?? report?.total_messages)
  }
  // Undefined optional fields must not create a misleading "result retained" marker.
  return Object.values(facts).some(value => value !== undefined) ? facts : undefined
}

/** Display names of the sessions a result names, from records that carry both an id and a name. */
function sessionNames(value: unknown): Record<string, string> {
  const names: Record<string, string> = {}
  const visited = new WeakSet<object>()
  let inspected = 0
  const visit = (node: unknown, depth: number) => {
    const parsed = parsedValue(node)
    if (!parsed || typeof parsed !== 'object' || depth > MAX_WALK_DEPTH || inspected >= MAX_WALK_NODES) return
    if (visited.has(parsed)) return
    visited.add(parsed)
    inspected += 1
    if (Array.isArray(parsed)) {
      for (const item of parsed) visit(item, depth + 1)
      return
    }
    const object = parsed as JsonRecord
    const sessionId = clean(object.sessionId || object.conversation_id || object.username || object.primarySessionId, 512)
    const displayName = clean(object.conversation || object.displayName || object.display_name || object.sessionName || object.primaryDisplayName, 100)
    if (sessionId && displayName && displayName !== sessionId && Object.keys(names).length < MAX_NAMED_SESSIONS) names[sessionId] = displayName
    for (const key of RECORD_CONTAINERS) visit(object[key], depth + 1)
  }
  visit(value, 0)
  return names
}

/**
 * The digest of a completed call. `result` is the tool's output (a structured value is unwrapped by the
 * caller); `error` is the Engine's error, if the call failed.
 */
export function agentToolResultDigest(result: unknown, error?: unknown, toolName?: string): AgentToolResultDigest {
  const digest: AgentToolResultDigest = { lists: {}, counts: {} }
  if (error) {
    digest.failed = true
    const text = failureText(error)
    if (text) digest.error = text
  }
  const root = record(parsedValue(result))
  if (!root) return digest
  for (const [key, field] of Object.entries(root)) {
    if (Array.isArray(field)) digest.lists[key] = field.length
    else if (nonnegative(field) !== undefined && COUNT_FIELD.test(key)) digest.counts[key] = nonnegative(field)!
    else if (record(field)) {
      for (const [nestedKey, nested] of Object.entries(field as JsonRecord)) {
        if (nonnegative(nested) !== undefined && COUNT_FIELD.test(nestedKey)) digest.counts[nestedKey] = nonnegative(nested)!
      }
    }
  }
  if (root.hasMore === true || root.has_more === true || (typeof root.nextCursor === 'string' && root.nextCursor !== '') || (typeof root.next_cursor === 'string' && root.next_cursor !== '')) digest.hasMore = true
  if (root.success === false || root.error || root.status === 'failed' || root.status === 'error') {
    digest.failed = true
    const text = failureText(root.error)
    if (text && !digest.error) digest.error = text
  }
  if (NO_SESSION_IDS.includes(clean(root.sessionId, 64).toLowerCase())) digest.noSession = true
  if (root.reused === true) digest.reused = true
  const names = sessionNames(root)
  if (Object.keys(names).length) digest.names = names
  if (toolName) {
    const facts = displayFacts(root, toolName)
    if (facts) digest.facts = facts
  }
  return digest
}
