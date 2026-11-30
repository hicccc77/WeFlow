import { modelCapabilities, type AgentModelCapabilities } from '../shared/agent-model-capabilities.ts'

export const ONLINE_MODEL_CATALOG_URL = 'https://models.dev/api.json'
type Provider = { api?: string; models: Record<string, unknown> }
/** Public metadata is fetched without account headers; only fixed, bounded HTTPS input is accepted. */
export class OnlineModelCatalog {
  private providers: Record<string, Provider> = {}
  async refresh(fetchImpl: typeof fetch): Promise<void> {
    const response = await fetchImpl(ONLINE_MODEL_CATALOG_URL, { redirect: 'manual', headers: { accept: 'application/json' }, signal: AbortSignal.timeout(15_000) })
    if (!response.ok || !response.body) { void response.body?.cancel().catch(() => undefined); throw Error('AGENT_MODEL_CATALOG_UNAVAILABLE') }
    const reader = response.body.getReader(), chunks: Uint8Array[] = []; let bytes = 0
    try {
      for (;;) { const p = await reader.read(); if (p.done) break; bytes += p.value.length
        if (bytes > 32 * 1024 * 1024) throw Error('AGENT_MODEL_CATALOG_TOO_LARGE'); chunks.push(p.value) }
      const parsed: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)))
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || Object.keys(parsed).length > 2000) throw Error('AGENT_MODEL_CATALOG_INVALID')
      const providers: Record<string, Provider> = Object.create(null)
      for (const [id, row] of Object.entries(parsed)) {
        if (!row || typeof row !== 'object' || Array.isArray(row)) continue
        const p = row as Provider
        if (p.models && typeof p.models === 'object' && !Array.isArray(p.models)) providers[id] = p
      }
      if (!Object.keys(providers).length) throw Error('AGENT_MODEL_CATALOG_INVALID')
      this.providers = providers
    } catch { void reader.cancel().catch(() => undefined); throw Error('AGENT_MODEL_CATALOG_INVALID') }
    finally { reader.releaseLock() }
  }
  lookup(baseUrl: string, model: string, googleAccount = false): AgentModelCapabilities {
    const url = new URL(baseUrl), id = model.replace(/^models\//, '')
    const defaults: Record<string, string> = { 'api.openai.com': 'openai', 'api.anthropic.com': 'anthropic', 'generativelanguage.googleapis.com': 'google' }
    let provider: string | undefined = googleAccount ? 'google' : defaults[url.hostname]
    if (!provider) provider = Object.entries(this.providers).filter(([, p]) => {
      if (typeof p.api !== 'string') return false
      try { const api = new URL(p.api); return api.origin === url.origin && (url.pathname.startsWith(api.pathname.replace(/\/+$/, '')) || api.pathname.startsWith(url.pathname.replace(/\/+$/, ''))) } catch { return false }
    }).sort((a, b) => (b[1].api?.length ?? 0) - (a[1].api?.length ?? 0))[0]?.[0]
    // An unknown relay may serve a namespaced model; its own metadata still takes precedence.
    if (!provider) provider = id.includes('/') ? ({ 'z-ai': 'zai' }[id.split('/')[0]!] ?? id.split('/')[0]) : undefined
    if (!provider || !this.providers[provider]) provider = /^(?:gpt-|o[134](?:-|$))/.test(id) ? 'openai' : /^claude-/.test(id) ? 'anthropic'
      : /^gemini-/.test(id) ? 'google' : /^glm-/.test(id) ? 'zai' : /^deepseek-/.test(id) ? 'deepseek' : provider
    const models = provider ? this.providers[provider]?.models : undefined
    const row = models?.[id] ?? models?.[id.split('/').at(-1)!]
    const { reasoningModels: _routes, ...capabilities } = modelCapabilities(row)
    return capabilities
  }
}
