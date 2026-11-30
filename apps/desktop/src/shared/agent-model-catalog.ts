import type { AgentReasoningEffort } from './agent-chat'
import type { AgentModelCapabilities } from './agent-model-capabilities.ts'

/**
 * Per-model capabilities (ZCode's 模型配置). "Smart" (推荐) values come from
 * the model id; the user may pin any field. The resolved profile sizes the
 * context budget, enables image input and limits the thinking levels offered.
 */
export interface AgentModelSettings {
  /** Use the recommended values for every field the user has not pinned. */
  smart: boolean
  contextWindow?: number
  maxOutputTokens?: number
  imageInput?: boolean
  /** Supported thinking levels, lowest first; [] = the model has no thinking knob. */
  reasoningLevels?: AgentReasoningEffort[]
}

export interface AgentModelProfile {
  contextWindow: number
  maxOutputTokens?: number
  imageInput: boolean
  /** Undefined = unknown: the composer uses the model default until metadata or manual settings supply levels. */
  reasoningLevels?: AgentReasoningEffort[]
  reasoningModels?: AgentModelCapabilities['reasoningModels']
  /** Whether the context window is a recommendation the user has not confirmed. */
  source: 'manual' | 'catalog' | 'default'
}

export const AGENT_MIN_CONTEXT_WINDOW = 4_096
export const AGENT_MAX_CONTEXT_WINDOW = 10_000_000
export const AGENT_DEFAULT_CONTEXT_WINDOW = 128_000
const LEVELS: readonly AgentReasoningEffort[] = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra']

type Recommendation = Omit<AgentModelProfile, 'source'>
const rule = (pattern: RegExp, value: Recommendation): [RegExp, Recommendation] => [pattern, value]

/**
 * Recommended values by model family, most specific first. They are starting
 * points for 智能配置, not guarantees; a wrong window only makes WeFlow-Lite trim
 * earlier or retry once after the provider reports an overflow.
 */
const CATALOG: readonly [RegExp, Recommendation][] = [
  rule(/deepseek-(?:v4|v3\.[2-9]|flash|pro|chat|reasoner)/, { contextWindow: 1_000_000, maxOutputTokens: 384_000, imageInput: true, reasoningLevels: ['none', 'low', 'high', 'max'] }),
  // deepseek-chat / deepseek-reasoner are aliases of the V4 flash model now, so they share its 1M window.
  rule(/deepseek/, { contextWindow: 128_000, maxOutputTokens: 8_192, imageInput: false, reasoningLevels: [] }),
  // Opus/Sonnet 4.6+ and the 5 family have a 1M window; 4.5 and earlier keep 200K.
  rule(/claude-(?:(?:opus|sonnet|haiku)-)?(?:4[-.](?:[6-9]|\d\d)|[5-9])/, { contextWindow: 1_000_000, maxOutputTokens: 128_000, imageInput: true }),
  rule(/claude-(?:opus|sonnet|haiku)?-?[4-9]|claude-[4-9]/, { contextWindow: 200_000, maxOutputTokens: 64_000, imageInput: true }),
  rule(/claude/, { contextWindow: 200_000, maxOutputTokens: 8_192, imageInput: true }),
  rule(/^o[134](?:-|$)/, { contextWindow: 200_000, maxOutputTokens: 100_000, imageInput: true, reasoningLevels: ['low', 'medium', 'high'] }),
  rule(/gpt-(?:5\.(?:[4-9]|\d\d)|[6-9])(?!-(?:mini|nano))/, { contextWindow: 1_050_000, maxOutputTokens: 128_000, imageInput: true, reasoningLevels: ['none', 'low', 'medium', 'high', 'xhigh'] }),
  rule(/gpt-5/, { contextWindow: 400_000, maxOutputTokens: 128_000, imageInput: true, reasoningLevels: ['none', 'low', 'medium', 'high', 'xhigh'] }),
  rule(/gpt-4\.1/, { contextWindow: 1_000_000, maxOutputTokens: 32_768, imageInput: true, reasoningLevels: [] }),
  rule(/gpt-4o/, { contextWindow: 128_000, maxOutputTokens: 16_384, imageInput: true, reasoningLevels: [] }),
  rule(/gemini-4-hydrogen(?:-|$)/, { contextWindow: 1_048_576, maxOutputTokens: 65_536, imageInput: true, reasoningLevels: ['low', 'medium', 'high', 'xhigh'] }),
  rule(/gemini-4-(?:argon|carbon)(?:-|$)/, { contextWindow: 1_048_576, maxOutputTokens: 65_536, imageInput: true, reasoningLevels: ['low', 'medium', 'high'] }),
  rule(/gemini-[2-9]/, { contextWindow: 1_000_000, maxOutputTokens: 65_536, imageInput: true }),
  rule(/glm-[0-9.]+v|glm-.*-?vision/, { contextWindow: 128_000, maxOutputTokens: 32_768, imageInput: true }),
  // GLM-5.3 always thinks (low/high/max); 5.2 also turns it off and maps low to high; earlier 5.x only switch it.
  rule(/glm-5[.-]3-flash/, { contextWindow: 1_000_000, maxOutputTokens: 128_000, imageInput: true, reasoningLevels: ['low', 'high', 'max'] }),
  rule(/glm-5[.-]3/, { contextWindow: 1_000_000, maxOutputTokens: 128_000, imageInput: false, reasoningLevels: ['low', 'high', 'max'] }),
  rule(/glm-5[.-]2/, { contextWindow: 1_000_000, maxOutputTokens: 128_000, imageInput: false, reasoningLevels: ['none', 'high', 'max'] }),
  rule(/glm-[5-9]/, { contextWindow: 200_000, maxOutputTokens: 128_000, imageInput: false, reasoningLevels: ['none', 'high'] }),
  rule(/glm-4/, { contextWindow: 128_000, maxOutputTokens: 32_768, imageInput: false }),
  rule(/kimi-k[3-9]/, { contextWindow: 1_048_576, maxOutputTokens: 131_072, imageInput: false }),
  rule(/kimi-k2|kimi-latest|moonshot/, { contextWindow: 256_000, maxOutputTokens: 32_768, imageInput: false }),
  rule(/qwen3\.(?:[5-6]-(?:plus|flash)|[7-9])|qwen-(?:plus|flash|turbo)|qwen3-coder-(?:plus|flash)/, { contextWindow: 1_000_000, maxOutputTokens: 65_536, imageInput: false }),
  rule(/qwen.*(?:vl|omni)/, { contextWindow: 128_000, maxOutputTokens: 32_768, imageInput: true }),
  rule(/qwen3?-?(?:max|plus|turbo|coder)|qwen3/, { contextWindow: 256_000, maxOutputTokens: 32_768, imageInput: false }),
  rule(/qwen/, { contextWindow: 128_000, maxOutputTokens: 8_192, imageInput: false }),
  rule(/doubao-seed|doubao-1[.-]?[56]/, { contextWindow: 256_000, maxOutputTokens: 32_768, imageInput: true }),
  rule(/doubao/, { contextWindow: 128_000, maxOutputTokens: 16_384, imageInput: false }),
  rule(/minimax-m3/, { contextWindow: 1_000_000, maxOutputTokens: 128_000, imageInput: false }),
  rule(/minimax|abab/, { contextWindow: 200_000, maxOutputTokens: 32_768, imageInput: false }),
  rule(/grok-4\.(?:20|3)/, { contextWindow: 1_000_000, maxOutputTokens: 30_000, imageInput: true }),
  rule(/grok-4\.[5-9]|grok-[5-9]/, { contextWindow: 500_000, maxOutputTokens: 32_768, imageInput: true }),
  rule(/grok-[4-9]/, { contextWindow: 256_000, maxOutputTokens: 32_768, imageInput: true }),
  rule(/mimo-v2(?:\.[5-9]|-pro)/, { contextWindow: 1_000_000, maxOutputTokens: 131_072, imageInput: false }),
  rule(/mimo/, { contextWindow: 256_000, maxOutputTokens: 65_536, imageInput: false }),
  rule(/step-5/, { contextWindow: 1_000_000, maxOutputTokens: 65_536, imageInput: false }),
  rule(/step-3/, { contextWindow: 256_000, maxOutputTokens: 32_768, imageInput: false }),
  rule(/llama|mistral|mixtral/, { contextWindow: 128_000, maxOutputTokens: 8_192, imageInput: false })
]

export function recommendedModelProfile(model: string): AgentModelProfile {
  const id = model.trim().toLowerCase().replace(/^models\//, '')
  const leaf = id.split('/').pop() ?? id
  const found = CATALOG.find(([pattern]) => pattern.test(leaf) || pattern.test(id))
  return found ? { ...found[1], ...(found[1].reasoningLevels ? { reasoningLevels: [...found[1].reasoningLevels] } : {}), source: 'catalog' }
    : { contextWindow: AGENT_DEFAULT_CONTEXT_WINDOW, imageInput: false, source: 'default' }
}

/** Pinned fields win; smart fills the rest from the catalog, otherwise from conservative defaults. */
export function resolveAgentModelProfile(model: string, settings?: AgentModelSettings, discovered?: AgentModelCapabilities): AgentModelProfile {
  const recommended = settings?.smart === false
    ? { contextWindow: AGENT_DEFAULT_CONTEXT_WINDOW, imageInput: false, source: 'default' as const }
    : { ...recommendedModelProfile(model), ...discovered }
  const pinnedWindow = settings?.contextWindow
  const maxOutputTokens = settings?.maxOutputTokens ?? ('maxOutputTokens' in recommended ? recommended.maxOutputTokens : undefined)
  const reasoningLevels = discovered?.reasoningLevels !== undefined
    ? settings?.reasoningLevels ? discovered.reasoningLevels.filter(level => settings.reasoningLevels!.includes(level)) : discovered.reasoningLevels
    : settings?.reasoningLevels ?? ('reasoningLevels' in recommended ? recommended.reasoningLevels : undefined)
  const contextWindow = pinnedWindow ?? recommended.contextWindow
  return {
    contextWindow,
    ...(maxOutputTokens ? { maxOutputTokens: Math.min(maxOutputTokens, contextWindow) } : {}),
    imageInput: settings?.imageInput ?? recommended.imageInput,
    ...(reasoningLevels ? { reasoningLevels: LEVELS.filter(level => reasoningLevels.includes(level)) } : {}),
    ...(discovered?.reasoningModels ? { reasoningModels: { ...discovered.reasoningModels } } : {}),
    source: pinnedWindow ? 'manual' : recommended.source
  }
}

/** Validates stored or submitted settings; throws AGENT_SETTINGS_MODEL_SETTINGS_INVALID. */
export function parseAgentModelSettings(value: unknown): AgentModelSettings {
  const fail = (): never => { throw new Error('AGENT_SETTINGS_MODEL_SETTINGS_INVALID') }
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail()
  const v = value as Record<string, unknown>
  if (Object.keys(v).some(key => !['smart', 'contextWindow', 'maxOutputTokens', 'imageInput', 'reasoningLevels'].includes(key)) || typeof v.smart !== 'boolean') fail()
  const integer = (field: unknown, min: number, max: number) => field === undefined ? undefined
    : typeof field === 'number' && Number.isSafeInteger(field) && field >= min && field <= max ? field : fail()
  const contextWindow = integer(v.contextWindow, AGENT_MIN_CONTEXT_WINDOW, AGENT_MAX_CONTEXT_WINDOW)
  const maxOutputTokens = integer(v.maxOutputTokens, 256, AGENT_MAX_CONTEXT_WINDOW)
  if (v.imageInput !== undefined && typeof v.imageInput !== 'boolean') fail()
  let reasoningLevels: AgentReasoningEffort[] | undefined
  if (v.reasoningLevels !== undefined) {
    if (!Array.isArray(v.reasoningLevels) || v.reasoningLevels.some(level => !(LEVELS as readonly unknown[]).includes(level))) fail()
    reasoningLevels = LEVELS.filter(level => (v.reasoningLevels as unknown[]).includes(level))
  }
  // Without smart values a model needs its window spelled out.
  if (v.smart === false && contextWindow === undefined) fail()
  return { smart: v.smart as boolean, ...(contextWindow !== undefined ? { contextWindow } : {}), ...(maxOutputTokens !== undefined ? { maxOutputTokens } : {}),
    ...(typeof v.imageInput === 'boolean' ? { imageInput: v.imageInput } : {}), ...(reasoningLevels ? { reasoningLevels } : {}) }
}

/** 128000 → "128K", 1000000 → "1M". */
export function formatContextWindow(value: number): string {
  if (value >= 1_000_000) { const m = value / 1_000_000; return `${Number.isInteger(m) ? m : m.toFixed(1)}M` }
  if (value >= 1_000) { const k = value / 1_000; return `${Number.isInteger(k) ? k : Math.round(k)}K` }
  return String(value)
}
