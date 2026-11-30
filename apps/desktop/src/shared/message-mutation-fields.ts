/** Input policy only: restoring a saved SQLite value does not use this parser. */
export const MESSAGE_MUTATION_FIELD_NAMES = [
  'message_content', 'content', 'text', 'source', 'origin_source',
  'create_time', 'timestamp', 'send_time',
  'local_type', 'message_type', 'msg_type', 'type',
  'sort_seq', 'server_id', 'real_sender_id',
  'is_send', 'is_sender', 'status'
] as const

const FIELD_NAMES = new Set<string>(MESSAGE_MUTATION_FIELD_NAMES)
const TEXT_FIELDS = new Set(['message_content', 'content', 'text', 'source'])
const MIN_INT64 = -9_223_372_036_854_775_808n
const MAX_INT64 = 9_223_372_036_854_775_807n
const MAX_TEXT_BYTES = 1024 * 1024

export class MessageMutationValidationError extends Error {
  readonly code: string

  constructor(code: string, message: string) {
    super(message)
    this.name = 'MessageMutationValidationError'
    this.code = code
  }
}

/** Decimal strings retain all 64 bits across JSON and Electron structured clone. */
export function normalizeMessageMutationFields(raw: unknown): Record<string, string | number> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new MessageMutationValidationError('MESSAGE_MUTATION_FIELDS_INVALID', '字段内容必须是 JSON 对象。')
  }
  const entries = Object.entries(raw)
  if (entries.length < 1 || entries.length > 16) {
    throw new MessageMutationValidationError('MESSAGE_MUTATION_FIELDS_INVALID', '一次需要提交 1 至 16 个字段。')
  }
  const fields: Record<string, string | number> = {}
  for (const [rawName, value] of entries) {
    const name = rawName.trim().toLowerCase()
    if (!FIELD_NAMES.has(name)) {
      throw new MessageMutationValidationError('MESSAGE_MUTATION_FIELD_INVALID', `字段 ${rawName || '(empty)'} 不在写入白名单中。`)
    }
    if (Object.hasOwn(fields, name)) {
      throw new MessageMutationValidationError('MESSAGE_MUTATION_FIELD_DUPLICATE', `字段 ${name} 重复。`)
    }
    if (TEXT_FIELDS.has(name)) {
      if (typeof value !== 'string' || value.includes('\0') || new TextEncoder().encode(value).byteLength > MAX_TEXT_BYTES) {
        throw new MessageMutationValidationError('MESSAGE_MUTATION_FIELD_VALUE_INVALID', `字段 ${name} 需要最多 1048576 字节且不含空字符的文本。`)
      }
      fields[name] = value
      continue
    }
    if (typeof value === 'number' && Number.isSafeInteger(value)) {
      fields[name] = value
      continue
    }
    if (typeof value === 'string' && /^(?:0|-?[1-9][0-9]{0,18})$/.test(value)) {
      const integer = BigInt(value)
      if (integer >= MIN_INT64 && integer <= MAX_INT64) {
        fields[name] = value
        continue
      }
    }
    throw new MessageMutationValidationError('MESSAGE_MUTATION_FIELD_VALUE_INVALID', `字段 ${name} 需要安全整数，或带引号的 64 位十进制整数字符串。`)
  }
  return fields
}

/** Revalidate at the Main boundary and select the protobuf arm by field schema. */
export function encodeMessageMutationFields(raw: unknown, insertion = false): Array<{ name: string; text?: string; integer?: bigint }> {
  if (raw === undefined) return []
  try {
    return Object.entries(insertion ? normalizeInsertTextFields(raw) : normalizeMessageMutationFields(raw)).map(([name, value]) => name === 'delivery_id' || TEXT_FIELDS.has(name)
      ? { name, text: value as string }
      : { name, integer: BigInt(value) })
  } catch (error) {
    // Electron preserves the message but not custom Error properties.
    if (error instanceof MessageMutationValidationError) throw new Error(error.code)
    throw error
  }
}

/** Insert has its own closed field set; aliases and arbitrary edited columns are not accepted. */
export function normalizeInsertTextFields(raw: unknown): Record<string, string | number> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new MessageMutationValidationError('MESSAGE_MUTATION_INSERT_FIELDS_INVALID', '添加文字字段无效。')
  const { delivery_id, ...columns } = raw as Record<string, unknown>
  const fields = normalizeMessageMutationFields(columns)
  if (delivery_id !== undefined) fields.delivery_id = delivery_id as string
  const names = Object.keys(fields)
  if (!names.includes('create_time') || !names.includes('is_sender')
    || names.some(name => !['create_time', 'is_sender', 'server_id', 'delivery_id'].includes(name))) {
    throw new MessageMutationValidationError('MESSAGE_MUTATION_INSERT_FIELDS_INVALID', '添加文字需要发送方和消息时间，只允许附带真实消息编号。')
  }
  if (fields.delivery_id !== undefined && (typeof fields.delivery_id !== 'string' || !/^[0-9a-f]{64}$/u.test(fields.delivery_id))) throw new MessageMutationValidationError('MESSAGE_MUTATION_INSERT_FIELDS_INVALID', '送达回执标识无效。')
  const timestamp = BigInt(fields.create_time)
  const sender = BigInt(fields.is_sender)
  if (timestamp < 946_684_800n || timestamp > 4_102_444_800n || (sender !== 0n && sender !== 1n)
    || (fields.server_id !== undefined && BigInt(fields.server_id) === 0n)) {
    throw new MessageMutationValidationError('MESSAGE_MUTATION_INSERT_FIELDS_INVALID', '发送方、消息时间或真实消息编号无效。')
  }
  return Object.fromEntries(names.sort().map(name => [name, fields[name]]))
}

export function validateInsertTextInput(text: unknown, fields: unknown): Record<string, string | number> {
  if (typeof text !== 'string' || text.includes('\0') || new TextEncoder().encode(text).byteLength < 1
    || new TextEncoder().encode(text).byteLength > MAX_TEXT_BYTES) {
    throw new MessageMutationValidationError('MESSAGE_MUTATION_TEXT_INVALID', '内容需要 1 至 1048576 字节且不得包含空字符。')
  }
  return normalizeInsertTextFields(fields)
}
