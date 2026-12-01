/** Public, versioned orchestration contract. No database handles, keys or filesystem paths. */
export const INTEGRATION_OPERATIONS = ['accounts.list', 'conversations.list', 'contacts.list', 'messages.list', 'messages.search', 'exports.start'] as const
export type IntegrationOperation = typeof INTEGRATION_OPERATIONS[number]
export type IntegrationGrant = {
  accountId: string
  /** null explicitly authorizes all conversations; [] never means all. */
  conversationIds: string[] | null
  operations: IntegrationOperation[]
  startTimeUnixMs?: number
  endTimeUnixMs?: number
  expiresAt: number
}
export type IntegrationApplication = IntegrationGrant & { id: string; name: string; createdAt: number; revokedAt?: number }
export type IntegrationApplicationDraft = IntegrationGrant & { name: string }
export type IntegrationTaskState = 'queued' | 'running' | 'completed' | 'partial' | 'failed' | 'canceled' | 'interrupted'
export type IntegrationTask = {
  id: string; applicationId: string; operation: IntegrationOperation; state: IntegrationTaskState
  createdAt: number; updatedAt: number; errorCode?: string
  progress?: { messages: number; mediaSaved: number; mediaFailed: number }
}
export type IntegrationCapability = { operation: IntegrationOperation; title: string; available: boolean; reason?: string; inputSchema: Record<string, unknown> }
export type IntegrationStatus = { enabled: boolean; port: number; baseUrl?: string; errorCode?: string; applications: IntegrationApplication[]; tasks: IntegrationTask[] }
export type IntegrationBridge = {
  status(): Promise<IntegrationStatus>
  configure(enabled: boolean, port: number): Promise<IntegrationStatus>
  create(draft: IntegrationApplicationDraft): Promise<{ application: IntegrationApplication; token: string }>
  revoke(id: string): Promise<void>
  capabilities(id: string): Promise<IntegrationCapability[]>
  cancelTask(id: string): Promise<void>
  deleteTask(id: string): Promise<void>
}

const string = { type: 'string', minLength: 1, maxLength: 1024 }
const paging = { limit: { type: 'integer', minimum: 1, maximum: 200, default: 50 }, cursor: { type: 'string', maxLength: 16384 } }
const time = { startTimeUnixMs: { type: 'integer', minimum: 1 }, endTimeUnixMs: { type: 'integer', minimum: 1 } }
const object = (properties: Record<string, unknown>, required: string[] = []) => ({ type: 'object', properties, required, additionalProperties: false })
export const INTEGRATION_CATALOG: ReadonlyArray<Omit<IntegrationCapability, 'available'>> = [
  { operation: 'accounts.list', title: '授权账号信息', inputSchema: object({}) },
  { operation: 'conversations.list', title: '会话列表（不含消息预览）', inputSchema: object(paging) },
  { operation: 'contacts.list', title: '账号联系人', inputSchema: object({ ...paging, query: { type: 'string', maxLength: 256 } }) },
  { operation: 'messages.list', title: '消息分页', inputSchema: object({ ...paging, ...time, conversationId: string }, ['conversationId']) },
  { operation: 'messages.search', title: '会话内消息搜索', inputSchema: object({ ...paging, ...time, conversationId: string, query: { type: 'string', minLength: 1, maxLength: 256 } }, ['conversationId', 'query']) },
  { operation: 'exports.start', title: '后台聊天导出', inputSchema: object({ ...time,
    conversationIds: { type: 'array', items: string, minItems: 1, maxItems: 100, uniqueItems: true },
    format: { type: 'string', enum: ['json', 'chatlab-json', 'chatlab-jsonl', 'html', 'markdown', 'txt', 'xlsx', 'sql', 'weclone'] },
    media: { type: 'array', items: { type: 'string', enum: ['image', 'video', 'voice', 'emoji', 'file'] }, uniqueItems: true },
    voiceTranscripts: { type: 'boolean', default: false }
  }, ['conversationIds', 'format', 'media']) }
]

export const INTEGRATION_CHANNELS = {
  status: 'weflow-lite:integration:status', configure: 'weflow-lite:integration:configure',
  create: 'weflow-lite:integration:create', revoke: 'weflow-lite:integration:revoke',
  capabilities: 'weflow-lite:integration:capabilities', cancelTask: 'weflow-lite:integration:cancel-task', deleteTask: 'weflow-lite:integration:delete-task'
} as const
