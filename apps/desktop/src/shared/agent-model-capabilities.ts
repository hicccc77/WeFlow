import { AGENT_REASONING_EFFORTS, type AgentReasoningEffort } from './agent-chat.ts'

/** Sanitized model facts only; no upstream request bodies, credentials or account data. */
export interface AgentModelCapabilities {
  contextWindow?: number
  maxOutputTokens?: number
  imageInput?: boolean
  reasoningLevels?: AgentReasoningEffort[]
  /** Google account IDs encode the thinking level. Only discovered, enabled routes are kept. */
  reasoningModels?: Partial<Record<AgentReasoningEffort, string>>
}
const object = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v)
const size = (v: unknown) => typeof v === 'number' && Number.isSafeInteger(v) && v >= 256 && v <= 10_000_000 ? v : undefined
export function googleModelFamily(id: string): string { return id.replace(/^(gemini-.+)-(?:low|medium|high|xhigh|tiered)$/, '$1') }
export function googleModelEffort(id: string): AgentReasoningEffort | undefined {
  return id.match(/^gemini-.+-(low|medium|high|xhigh)$/)?.[1] as AgentReasoningEffort | undefined
}
export function modelCapabilities(value: unknown): AgentModelCapabilities {
  if (!object(value)) return {}
  const contextWindow = size(value.contextWindow ?? value.context_length ?? value.context_window ?? value.inputTokenLimit ?? value.maxTokens ?? value.limit?.context)
  const maxOutputTokens = size(value.maxOutputTokens ?? value.outputTokenLimit ?? value.top_provider?.max_completion_tokens ?? value.max_completion_tokens ?? value.limit?.output)
  const image = value.imageInput ?? value.supportsImages
  const modalities = value.modalities?.input ?? value.input_modalities ?? value.architecture?.input_modalities
  const imageInput = typeof image === 'boolean' ? image : Array.isArray(modalities) ? modalities.some(v => typeof v === 'string' && /^image(?:\/|$)/.test(v)) : undefined
  const options = Array.isArray(value.reasoning_options) ? value.reasoning_options : []
  const controls = object(value.capabilities?.reasoning) ? value.capabilities.reasoning : undefined
  const raw = value.reasoningLevels ?? value.supported_reasoning_efforts ?? value.supported_reasoning_levels ?? value.reasoning?.supported_efforts ?? controls?.effort
    ?? options.find(v => object(v) && v.type === 'effort')?.values
  const levels = Array.isArray(raw) ? raw.slice(0, 32).map(v => object(v) ? v.effort : v) : undefined
  // A separate on/off switch or token budget is not a named effort level.
  // Do not invent effort values that the host's effort parameter does not accept.
  const reasoningLevels = levels ? AGENT_REASONING_EFFORTS.filter(v => levels.includes(v))
    : value.reasoning === false || controls?.supported === false ? [] : undefined
  const reasoningModels: AgentModelCapabilities['reasoningModels'] = {}
  if (object(value.reasoningModels)) for (const level of AGENT_REASONING_EFFORTS) {
    const id = value.reasoningModels[level]
    if (typeof id === 'string' && /^gemini-[A-Za-z0-9._:+-]{1,240}$/.test(id) && googleModelEffort(id) === level) reasoningModels[level] = id
  }
  return { ...(contextWindow ? { contextWindow } : {}), ...(maxOutputTokens ? { maxOutputTokens } : {}),
    ...(imageInput !== undefined ? { imageInput } : {}), ...(reasoningLevels ? { reasoningLevels } : {}),
    ...(Object.keys(reasoningModels).length ? { reasoningModels } : {}) }
}
/** A model directory can advertise client orchestration modes that are not wire effort values. */
export function endpointModelCapabilities<T extends AgentModelCapabilities>(kind: string, baseUrl: string, capabilities: T): T {
  // The official Responses endpoint rejects ultra even when /models advertises it.
  // It describes automatic delegation by the client, not another reasoning.effort value.
  let officialResponses = false
  try { officialResponses = kind === 'openai-responses' && new URL(baseUrl).origin === 'https://api.openai.com' } catch { /* validated by the caller */ }
  return officialResponses && capabilities.reasoningLevels?.includes('ultra')
    ? { ...capabilities, reasoningLevels: capabilities.reasoningLevels.filter(level => level !== 'ultra') } : capabilities
}
export function adaptReasoningEffort(current: AgentReasoningEffort, levels: readonly AgentReasoningEffort[] | undefined): AgentReasoningEffort {
  if (!levels?.length) return 'none'
  if (levels.includes(current)) return current
  const rank = AGENT_REASONING_EFFORTS.indexOf(current)
  return levels.filter(v => AGENT_REASONING_EFFORTS.indexOf(v) < rank).at(-1) ?? levels[0]!
}
