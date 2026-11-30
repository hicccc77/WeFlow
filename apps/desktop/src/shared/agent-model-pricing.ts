/**
 * Public list prices, used only to put a rough dollar figure on a reply's token
 * use (the 本次回答的用量 panel). Numbers are USD per million tokens from
 * models.dev (checked 2026-10-18); a model without a row gets no figure rather
 * than a guess, and relays or discounts make the real bill differ.
 */
export interface AgentModelPrice {
  /** Fresh (uncached) input. */
  input: number
  /** Input served from the provider's cache; defaults to `input`. */
  cacheRead?: number
  /** Input written to the cache; defaults to `input`. */
  cacheWrite?: number
  output: number
}

const price = (input: number, cacheRead: number | undefined, cacheWrite: number | undefined, output: number): AgentModelPrice =>
  ({ input, ...(cacheRead !== undefined ? { cacheRead } : {}), ...(cacheWrite !== undefined ? { cacheWrite } : {}), output })

/** Most specific first; matched against the lower-cased model id and its last path segment. */
const PRICES: ReadonlyArray<readonly [RegExp, AgentModelPrice]> = [
  [/deepseek-v4-pro/, price(0.66, 0.022, undefined, 1.98)],
  [/deepseek-(?:v4|flash|chat|reasoner|v3)/, price(0.15, 0.003, undefined, 0.6)],
  [/claude-fable-5-1/, price(10, 0.25, 12.5, 50)],
  [/claude-fable-5/, price(10, 1, 12.5, 50)],
  [/claude-opus-5-5/, price(4, 0.2, 5, 20)],
  [/claude-opus-(?:5|4-[5-9])/, price(5, 0.5, 6.25, 25)],
  [/claude-sonnet-5-5/, price(2, 0.1, 2.5, 10)],
  [/claude-sonnet-5/, price(2, 0.2, 2.5, 10)],
  [/claude-sonnet-4/, price(3, 0.3, 3.75, 15)],
  [/claude-haiku-5-5/, price(0.1, 0.01, 0.125, 0.5)],
  [/claude-haiku-4-5/, price(1, 0.1, 1.25, 5)],
  [/gpt-5\.6/, price(4, 0.4, 5, 20)],
  [/gpt-5\.5/, price(5, 0.5, undefined, 30)],
  [/gpt-5\.4-mini/, price(0.75, 0.075, undefined, 4.5)],
  [/gpt-5\.4-nano/, price(0.2, 0.02, undefined, 1.25)],
  [/gpt-5\.4/, price(2.5, 0.25, undefined, 15)],
  [/gpt-5-mini/, price(0.25, 0.025, undefined, 2)],
  [/gpt-5-nano/, price(0.05, 0.005, undefined, 0.4)],
  [/gpt-5\.[23]/, price(1.75, 0.175, undefined, 14)],
  [/gpt-5(?:\.1)?(?:$|-(?!pro))/, price(1.25, 0.125, undefined, 10)],
  [/gpt-4\.1-mini/, price(0.4, 0.1, undefined, 1.6)],
  [/gpt-4\.1-nano/, price(0.1, 0.025, undefined, 0.4)],
  [/gpt-4\.1/, price(2, 0.5, undefined, 8)],
  [/gpt-4o-mini/, price(0.15, 0.075, undefined, 0.6)],
  [/gpt-4o/, price(2.5, 1.25, undefined, 10)],
  [/gemini-3\.1-pro/, price(2, 0.2, undefined, 12)],
  [/gemini-3(?:\.\d)?-flash-lite/, price(0.25, 0.025, undefined, 1.5)],
  [/gemini-3\.5-flash/, price(1.5, 0.15, undefined, 9)],
  [/gemini-3\.[6-9]-flash/, price(0.75, 0.075, undefined, 3.75)],
  [/gemini-3-flash/, price(0.5, 0.05, undefined, 3)],
  [/gemini-2\.5-pro/, price(1.25, 0.125, undefined, 10)],
  [/gemini-2\.5-flash-lite/, price(0.1, 0.01, undefined, 0.4)],
  [/gemini-2\.5-flash/, price(0.3, 0.03, undefined, 2.5)],
  [/glm-5\.3-flashx/, price(0.37, 0.075, undefined, 1.25)],
  [/glm-5\.3-flash/, price(0.15, 0.03, undefined, 0.5)],
  [/glm-5\.[123]/, price(1.4, 0.26, undefined, 4.4)],
  [/glm-5(?:$|-)/, price(1, 0.2, undefined, 3.2)],
  [/glm-4\.[567](?:$|-)/, price(0.6, 0.11, undefined, 2.2)],
  [/kimi-k3/, price(3, 0.3, 3, 15)],
  [/kimi-k2\.6/, price(0.95, 0.16, undefined, 4)],
  [/kimi-k2\.[7-9]/, price(0.95, 0.19, undefined, 4)],
  [/qwen3\.8-max/, price(2, 0.25, 2.5, 6)],
  [/qwen3\.7-max/, price(2.5, 0.5, 3.125, 7.5)],
  [/qwen3\.[78]-flash/, price(0.15, 0.016, 0.2, 0.47)],
  [/qwen3\.7-plus/, price(0.4, 0.04, 0.5, 1.6)],
  [/minimax-m3/, price(0.3, 0.06, undefined, 1.2)],
  [/minimax-m2\.[57]/, price(0.3, 0.03, 0.375, 1.2)],
  [/grok-4\.[67]/, price(2, 0.5, undefined, 6)],
  [/grok-4\.5/, price(2, 0.3, undefined, 6)],
  [/grok-4\.(?:3|20)/, price(1.25, 0.2, undefined, 2.5)]
]

export function agentModelPrice(model: string | undefined): AgentModelPrice | undefined {
  const id = (model ?? '').trim().toLowerCase().replace(/^models\//, '')
  if (!id) return undefined
  const leaf = id.split('/').pop() ?? id
  return PRICES.find(([pattern]) => pattern.test(leaf) || pattern.test(id))?.[1]
}

export interface AgentTokenFigures {
  /** Every prompt token, cached ones included. */
  inputTokens: number
  /** Every generated token, thinking included. */
  outputTokens: number
  cacheReadTokens?: number
  cacheWriteTokens?: number
}

/** Dollars for these tokens, or undefined when the model's price is unknown. */
export function estimateCostUsd(model: string | undefined, use: AgentTokenFigures): number | undefined {
  const rate = agentModelPrice(model)
  if (!rate) return undefined
  const read = Math.min(use.cacheReadTokens ?? 0, use.inputTokens)
  const write = Math.min(use.cacheWriteTokens ?? 0, Math.max(0, use.inputTokens - read))
  const fresh = Math.max(0, use.inputTokens - read - write)
  return (fresh * rate.input + read * (rate.cacheRead ?? rate.input) + write * (rate.cacheWrite ?? rate.input) + use.outputTokens * rate.output) / 1_000_000
}
