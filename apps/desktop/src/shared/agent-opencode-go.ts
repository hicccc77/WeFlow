import type { AgentProviderKind } from './agent-settings.ts'

/*
 * OpenCode Go (https://opencode.ai/docs/go/): one subscription key in front of models that each speak
 * their own format. The service asks clients to name themselves in User-Agent and to send a stable
 * per-conversation id in x-opencode-session. Keep the routing identical to
 * workers/agent/src/provider/opencode-go.ts, which serves the chat runs.
 */
export type AgentWireKind = Exclude<AgentProviderKind, 'opencode-go' | 'google-antigravity' | 'google-aistudio' | 'google-gemini-web'>

export const OPENCODE_GO_ROOT = 'https://opencode.ai/inference/go'
export const OPENCODE_GO_USER_AGENT = 'WeFlow-Lite-Agent/1.0'
export const OPENCODE_GO_SESSION_HEADER = 'x-opencode-session'

/** The wire format OpenCode Go serves a model in. */
export function opencodeGoWire(model: string): AgentWireKind {
  const id = model.trim().toLowerCase()
  if (/^gemini-/.test(id)) return 'gemini'
  if (/^(?:claude-|minimax-|qwen)/.test(id)) return 'anthropic'
  if (/^(?:gpt-|grok-|muse-|o\d)/.test(id)) return 'openai-responses'
  return 'openai-chat'
}

/** The format's base under the Go root. */
export function opencodeGoBase(root: string, wire: AgentWireKind): string {
  const base = root.trim().replace(/\/+$/, '')
  if (wire === 'anthropic') return `${base}/anthropic`
  if (wire === 'gemini') return `${base}/google/v1beta`
  return `${base}/openai/v1`
}

/** The format and base one request to `model` uses; services with a fixed format pass through. */
export function agentWire(kind: AgentProviderKind, baseUrl: string, model: string): { kind: AgentWireKind; baseUrl: string } {
  if (kind === 'google-antigravity' || (kind === 'google-aistudio' || kind === 'google-gemini-web')) return { kind: 'gemini', baseUrl }
  if (kind !== 'opencode-go') return { kind, baseUrl }
  const wire = opencodeGoWire(model)
  return { kind: wire, baseUrl: opencodeGoBase(baseUrl, wire) }
}
