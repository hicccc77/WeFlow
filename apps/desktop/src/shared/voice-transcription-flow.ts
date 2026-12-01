import type {
  WeFlowLiteTranscription,
  WeFlowLiteTranscriptionBatchItem,
  WeFlowLiteVoiceLocator,
  WeFlowLiteMessage
} from './bridge'
import type { WeFlowLiteVoiceModelRequestOptions as VoiceModelRequestOptions } from './bridge'

/** Local transcription is the only active speech-recognition port. */
export type VoiceTranscriptionPort = {
  transcribe(accountId: string, locator: WeFlowLiteVoiceLocator,
    options?: { backend?: string; modelId?: string; language?: string; device?: string; timeoutSeconds?: number }
  ): Promise<WeFlowLiteTranscription>
}

export type VoiceTranscriptionResult = {
  text: string
  source: 'packed-info' | 'weixin-native' | 'local-worker'
  fallbackFrom?: string
  execution?: { device: 'cpu' | 'cuda' | ''; modelId: string; backend: string; cached: boolean }
}

function localExecutionFields(value: WeFlowLiteTranscription): Pick<VoiceTranscriptionResult, 'execution'> {
  if (value.device === undefined && value.modelId === undefined && !value.cached) return {}
  return { execution: { device: value.device === 'cpu' || value.device === 'cuda' ? value.device : '',
    modelId: value.modelId ?? '', backend: value.backend, cached: value.cached } }
}

export function voiceExecutionSummary(value: VoiceTranscriptionResult | null | undefined): string {
  if (value?.source !== 'local-worker') return ''
  const execution = value.execution
  const device = execution?.device === 'cuda' ? 'CUDA' : execution?.device === 'cpu' ? 'CPU' : '设备未报告'
  return `${execution?.cached ? '缓存记录' : '执行结果'}：${device}${execution?.backend ? ` · ${execution.backend}` : ''}${execution?.modelId ? ` · 模型配置 ${execution.modelId}` : ''}`
}

export type VoiceTranscriptionOptions = {
  accountId: string
  locator: WeFlowLiteVoiceLocator
  existingTranscript?: string
  localModel?: VoiceModelRequestOptions
  timeoutSeconds?: number
  signal?: AbortSignal
}

export function voiceLocatorForMessage(message: WeFlowLiteMessage): WeFlowLiteVoiceLocator | null {
  if (
    message.kind !== 'voice'
    || !Number.isInteger(message.localId)
    || (message.localId ?? -1) < 0
    || !message.serverId
    || !/^[1-9][0-9]*$/u.test(message.serverId)
  ) return null
  let sentAt: bigint
  let serverId: bigint
  try {
    sentAt = BigInt(message.sentAtUnixMs)
    serverId = BigInt(message.serverId)
  } catch {
    return null
  }
  if (sentAt < 0n || serverId <= 0n || serverId > 9_223_372_036_854_775_807n) return null
  const createTime = sentAt >= 1_000_000_000_000n ? sentAt / 1_000n : sentAt
  const identityCandidates = [message.id, message.sourceId]
    .filter((value, index, values) => Boolean(value) && values.indexOf(value) === index)
  return {
    conversationId: message.conversationId,
    createTime: createTime.toString(),
    localId: message.localId as number,
    serverId: serverId.toString(),
    identityCandidates
  }
}

export type VoiceBatchPort = VoiceTranscriptionPort & {
  transcribeBatch(accountId: string, items: Array<{ itemId: string; locator: WeFlowLiteVoiceLocator }>,
    options?: VoiceModelRequestOptions & { language?: string; timeoutSeconds?: number; concurrency?: number }
  ): Promise<{ items: WeFlowLiteTranscriptionBatchItem[]; succeeded: number; failed: number; cached: number }>
}

export type VoiceBatchRow = {
  messageId: string
  state: 'pending' | 'running' | 'succeeded' | 'failed' | 'cancelled'
  result?: VoiceTranscriptionResult
  error?: string
  cached?: boolean
}

export type VoiceBatchOptions = {
  accountId: string
  conversationId: string
  messages: readonly WeFlowLiteMessage[]
  localModel: VoiceModelRequestOptions
  concurrency: number
}

const LOCAL_VOICE_CHUNK_SIZE = 8

export async function transcribeLoadedVoiceBatch(port: VoiceBatchPort, options: VoiceBatchOptions,
  signal: AbortSignal, onProgress: (rows: VoiceBatchRow[]) => void): Promise<VoiceBatchRow[]> {
  if (!options.accountId || !options.conversationId) throw new Error('VOICE_BATCH_SCOPE_REQUIRED')
  if (!Number.isInteger(options.concurrency) || options.concurrency < 1 || options.concurrency > 4) throw new Error('VOICE_BATCH_CONCURRENCY_INVALID')
  const messages = options.messages.filter((message) => message.kind === 'voice' && message.conversationId === options.conversationId)
  if (messages.length > 256) throw new Error('VOICE_BATCH_TOO_LARGE')
  if (messages.some((message) => !message.id || message.id.length > 128) || new Set(messages.map((message) => message.id)).size !== messages.length) {
    throw new Error('VOICE_BATCH_ID_INVALID')
  }
  let rows: VoiceBatchRow[] = messages.map((message) => ({ messageId: message.id, state: 'pending' }))
  const update = (id: string, patch: Partial<VoiceBatchRow>) => {
    rows = rows.map((row) => row.messageId === id ? { ...row, ...patch } : row)
    onProgress(rows)
  }
  throwIfAborted(signal)
  onProgress(rows)
  const local: Array<{ itemId: string; locator: WeFlowLiteVoiceLocator; fallbackFrom?: string }> = []
  // Reuse stored text before scheduling bounded local-model chunks.
  for (const message of messages) {
    throwIfAborted(signal)
    update(message.id, { state: 'running' })
    try {
      const existing = reuseExistingVoiceTranscript(message.voiceTranscript)
      if (existing) {
        update(message.id, { state: 'succeeded', result: existing })
        continue
      }
      const locator = voiceLocatorForMessage(message)
      if (!locator) throw new Error('VOICE_LOCATOR_REQUIRED')
      local.push({ itemId: message.id, locator })
      update(message.id, { state: 'pending' })
    } catch (error) {
      if (isAbort(error) || signal.aborted) throw new DOMException('voice batch cancelled', 'AbortError')
      update(message.id, { state: 'failed', error: voiceBatchError(error) })
    }
  }
  for (let offset = 0; offset < local.length; offset += LOCAL_VOICE_CHUNK_SIZE) {
    throwIfAborted(signal)
    const chunk = local.slice(offset, offset + LOCAL_VOICE_CHUNK_SIZE)
    chunk.forEach((item) => update(item.itemId, { state: 'running' }))
    try {
      const response = await port.transcribeBatch(options.accountId,
        chunk.map(({ itemId, locator }) => ({ itemId, locator })),
        { ...options.localModel, language: 'zh', timeoutSeconds: 600, concurrency: options.concurrency })
      throwIfAborted(signal)
      const expected = new Set(chunk.map((item) => item.itemId))
      if (!Array.isArray(response.items) || response.items.length !== chunk.length
          || new Set(response.items.map((item) => item.itemId)).size !== chunk.length
          || response.items.some((item) => !expected.has(item.itemId))) throw new Error('VOICE_BATCH_RESPONSE_INVALID')
      for (const item of response.items) {
        const origin = chunk.find((candidate) => candidate.itemId === item.itemId)!
        if (item.ok && typeof item.transcript?.text === 'string' && item.transcript.text.trim()) {
          const fallbackFrom = origin.fallbackFrom || item.transcript.fallbackFrom
          update(item.itemId, { state: 'succeeded', cached: item.transcript.cached,
            result: { text: item.transcript.text, source: 'local-worker', ...localExecutionFields(item.transcript), ...(fallbackFrom ? { fallbackFrom } : {}) } })
        } else update(item.itemId, { state: 'failed', error: voiceBatchError(new Error(item.errorCode || 'VOICE_TRANSCRIPTION_EMPTY')) })
      }
    } catch (error) {
      if (isAbort(error) || signal.aborted) throw new DOMException('voice batch cancelled', 'AbortError')
      chunk.forEach((item) => update(item.itemId, { state: 'failed', error: voiceBatchError(error) }))
    }
  }
  return rows
}

function voiceBatchError(error: unknown): string {
  if (!(error instanceof Error)) return 'VOICE_BATCH_FAILED'
  if (/^[A-Za-z0-9_.-]{1,128}$/u.test(error.message)) return error.message
  // Electron wraps IPC rejections: "Error invoking remote method '<channel>': Error: CODE".
  return error.message.match(/:\s([A-Z][A-Z0-9_]{2,95})$/u)?.[1] ?? 'VOICE_BATCH_FAILED'
}

export function createVoiceBatchController(port?: VoiceBatchPort) {
  type State = { phase: 'idle' | 'running' | 'cancelling' | 'complete' | 'cancelled' | 'failed'; rows: VoiceBatchRow[]; error: string;
    plan: { modelId: string; device: string; concurrency: number } | null }
  let state: State = { phase: 'idle', rows: [], error: '', plan: null }
  let generation = 0
  let controller: AbortController | null = null
  const listeners = new Set<() => void>()
  const publish = (patch: Partial<State>) => { state = { ...state, ...patch }; listeners.forEach((listener) => listener()) }
  return {
    getSnapshot: () => state,
    subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } },
    run: async (options: VoiceBatchOptions) => {
      if (controller) return
      if (!port) { publish({ phase: 'failed', error: 'VOICE_BRIDGE_UNAVAILABLE' }); return }
      const active = new AbortController()
      controller = active
      const ticket = ++generation
      const captured = { ...options, localModel: { ...options.localModel }, messages: options.messages.map((message) => ({ ...message })) }
      publish({ phase: 'running', rows: [], error: '', plan: {
        modelId: captured.localModel.modelId || '现有配置', device: captured.localModel.device || 'cpu', concurrency: captured.concurrency } })
      try {
        const rows = await transcribeLoadedVoiceBatch(port, captured, active.signal,
          (next) => { if (ticket === generation) publish({ rows: next }) })
        if (ticket === generation) publish({ phase: 'complete', rows })
      } catch (error) {
        if (ticket === generation) publish({ phase: active.signal.aborted ? 'cancelled' : 'failed',
          rows: active.signal.aborted ? state.rows.map((row) => row.state === 'pending' || row.state === 'running' ? { ...row, state: 'cancelled' } : row) : state.rows,
          error: active.signal.aborted ? '' : voiceBatchError(error) })
      } finally { if (controller === active) controller = null }
    },
    cancel: () => { if (controller) { controller.abort(); publish({ phase: 'cancelling' }) } },
    invalidate: () => { ++generation; controller?.abort(); controller = null; publish({ phase: 'idle', rows: [], error: '', plan: null }) }
  }
}

export async function transcribeVoice(
  port: VoiceTranscriptionPort,
  options: VoiceTranscriptionOptions
): Promise<VoiceTranscriptionResult> {
  throwIfAborted(options.signal)
  const existing = reuseExistingVoiceTranscript(options.existingTranscript)
  if (existing) return existing
  return runLocalFallback(port, options, boundedTimeout(options.timeoutSeconds))
}

function reuseExistingVoiceTranscript(value?: string): VoiceTranscriptionResult | null {
  const text = value?.replace(/\r\n?/gu, '\n').trim()
  if (!text) return null
  if (text.includes('\0') || new TextEncoder().encode(text).byteLength > 64 * 1024) throw new Error('VOICE_STORED_TRANSCRIPT_INVALID')
  return { text, source: 'packed-info' }
}

async function runLocalFallback(
  port: VoiceTranscriptionPort,
  options: VoiceTranscriptionOptions,
  timeoutSeconds: number
): Promise<VoiceTranscriptionResult> {
  throwIfAborted(options.signal)
  const result = await port.transcribe(options.accountId, options.locator, {
    ...(options.localModel ?? { backend: 'auto' }),
    language: 'zh',
    device: options.localModel?.device ?? 'cpu',
    timeoutSeconds: Math.min(3_600, Math.max(60, timeoutSeconds))
  })
  throwIfAborted(options.signal)
  if (!result.text.trim()) throw new Error('VOICE_TRANSCRIPTION_EMPTY')
  return { text: result.text, source: 'local-worker', ...localExecutionFields(result), ...(result.fallbackFrom ? { fallbackFrom: result.fallbackFrom } : {}) }
}

function boundedTimeout(value?: number): number {
  if (value === undefined) return 100
  if (!Number.isInteger(value) || value < 1 || value > 600) throw new Error('VOICE_TIMEOUT_INVALID')
  return value
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw new DOMException('voice transcription cancelled', 'AbortError')
}

function isAbort(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'AbortError'
}
