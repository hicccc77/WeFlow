import { AGENT_MODEL_ID, type AgentModelOption, type AgentProviderKind } from '../shared/agent-settings.ts'
import { OPENCODE_GO_USER_AGENT } from '../shared/agent-opencode-go.ts'
import { endpointModelCapabilities, modelCapabilities } from '../shared/agent-model-capabilities.ts'

const TIMEOUT_MS = 15_000
const MAX_BODY_BYTES = 4 * 1024 * 1024
const MAX_PAGES = 5
const MAX_MODELS = 5_000

type Json = Record<string, unknown>

/**
 * Model-list URLs to try, in order, for a format and its saved base URL (cc-switch tries
 * /v1/models and /models the same way). A full endpoint address is cut back to its base first.
 */
export function agentModelListUrls(kind: AgentProviderKind, baseUrl: string): string[] {
  const base = baseUrl.replace(/\/+$/, '')
  // OpenCode Go lists every model, whatever its format, at the root: /inference/go/v1/models.
  if (kind === 'opencode-go') return [`${base.replace(/\/(?:openai\/v1|anthropic|google\/v1beta)(?:\/.*)?$/i, '')}/v1/models`]
  if (kind === 'gemini') {
    const cut = base.indexOf('/models/')
    const root = cut >= 0 ? base.slice(0, cut) : base
    const versioned = /\/v1(?:alpha|beta)?$/i.test(root) ? root : `${root}/v1beta`
    return [`${versioned}/models?pageSize=1000`]
  }
  if (kind === 'anthropic') {
    const root = base.replace(/\/messages$/i, '').replace(/\/v1$/i, '')
    return [`${root}/v1/models?limit=1000`]
  }
  const root = base.replace(/\/(?:chat\/completions|responses)$/i, '')
  return /\/v\d+[a-z0-9]*$/i.test(root) ? [`${root}/models`] : [`${root}/models`, `${root}/v1/models`]
}

function headers(kind: AgentProviderKind, credential: string): Record<string, string> {
  if (kind === 'gemini') return { accept: 'application/json', 'x-goog-api-key': credential }
  if (kind === 'anthropic') return { accept: 'application/json', 'x-api-key': credential, 'anthropic-version': '2023-06-01' }
  if (kind === 'opencode-go') return { accept: 'application/json', authorization: `Bearer ${credential}`, 'user-agent': OPENCODE_GO_USER_AGENT }
  return { accept: 'application/json', authorization: `Bearer ${credential}` }
}

/**
 * Lists the models an endpoint serves. Redirects are refused so the key never follows a
 * Location header to another host. Errors are AGENT_MODELS_* codes, never response bodies.
 */
export async function fetchAgentModels(kind: AgentProviderKind, baseUrl: string, credential: string,
  fetchImpl: typeof fetch = fetch, timeoutMs = TIMEOUT_MS, order: 'sorted' | 'server' = 'sorted'): Promise<AgentModelOption[]> {
  const signal = AbortSignal.timeout(timeoutMs)
  for (const url of agentModelListUrls(kind, baseUrl)) {
    const models: AgentModelOption[] = []
    let answered = false
    let next: string | null = url
    for (let page = 0; next && page < MAX_PAGES; page++) {
      let response: Response
      try { response = await fetchImpl(next, { method: 'GET', headers: headers(kind, credential), redirect: 'manual', signal }) }
      catch (error) {
        // Electron's session.fetch rejects a manual redirect instead of returning the 3xx.
        throw new Error(signal.aborted ? 'AGENT_MODELS_TIMEOUT'
          : error instanceof Error && /redirect/i.test(error.message) ? 'AGENT_MODELS_REDIRECTED' : 'AGENT_MODELS_REQUEST_FAILED')
      }
      if (response.status === 404 || response.status === 405) { void response.body?.cancel().catch(() => undefined); break }
      if (response.type === 'opaqueredirect') throw new Error('AGENT_MODELS_REDIRECTED')
      if (!response.ok) {
        void response.body?.cancel().catch(() => undefined)
        throw new Error(response.status === 401 || response.status === 403 ? 'AGENT_MODELS_AUTH_FAILED'
          : response.status >= 300 && response.status < 400 ? 'AGENT_MODELS_REDIRECTED' : `AGENT_MODELS_HTTP_${response.status}`)
      }
      const body = await readJson(response, signal)
      models.push(...modelsOf(kind, baseUrl, body))
      answered = true
      next = nextPage(kind, url, body)
    }
    // Only 404/405 moves on to the next candidate URL.
    if (answered) return dedupe(models, order)
  }
  throw new Error('AGENT_MODELS_NOT_SUPPORTED')
}

async function readJson(response: Response, signal: AbortSignal): Promise<Json> {
  const reader = response.body?.getReader()
  if (!reader) throw new Error('AGENT_MODELS_RESPONSE_INVALID')
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > MAX_BODY_BYTES) throw new Error('AGENT_MODELS_RESPONSE_INVALID')
      chunks.push(value)
    }
  } catch (error) {
    void reader.cancel().catch(() => undefined)
    if (error instanceof Error && error.message.startsWith('AGENT_MODELS_')) throw error
    throw new Error(signal.aborted ? 'AGENT_MODELS_TIMEOUT' : 'AGENT_MODELS_REQUEST_FAILED')
  }
  try {
    const value: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    if (value && typeof value === 'object' && !Array.isArray(value)) return value as Json
  } catch { /* fall through */ }
  throw new Error('AGENT_MODELS_RESPONSE_INVALID')
}

function modelsOf(kind: AgentProviderKind, baseUrl: string, body: Json): AgentModelOption[] {
  // OpenAI/Anthropic: { data: [{ id }] }; Gemini and some relays: { models: [...] }.
  const list = Array.isArray(body.data) ? body.data : Array.isArray(body.models) ? body.models : null
  if (!list) throw new Error('AGENT_MODELS_RESPONSE_INVALID')
  const models: AgentModelOption[] = []
  for (const item of list) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue
    const entry = item as Json
    // ChatGPT-plan lists mark the display-ready models with visibility "list".
    if (typeof entry.visibility === 'string' && entry.visibility !== 'list') continue
    if (kind === 'gemini' && Array.isArray(entry.supportedGenerationMethods)
      && !entry.supportedGenerationMethods.some(method => method === 'generateContent' || method === 'streamGenerateContent')) continue
    const raw = text(entry.id) || text(entry.slug) || text(entry.name)
    const id = kind === 'gemini' ? raw.replace(/^models\//, '') : raw
    if (!AGENT_MODEL_ID.test(id)) continue
    const name = text(entry.display_name) || text(entry.displayName)
    const owner = text(entry.owned_by)
    const capabilities = endpointModelCapabilities(kind, baseUrl, modelCapabilities(entry))
    models.push({ id, ...(name && name !== id ? { name: name.slice(0, 200) } : {}), ...(owner ? { owner: owner.slice(0, 100) } : {}),
      ...(Object.keys(capabilities).length ? { capabilities } : {}) })
  }
  return models
}

function nextPage(kind: AgentProviderKind, url: string, body: Json): string | null {
  const next = new URL(url)
  if (kind === 'gemini' && text(body.nextPageToken)) next.searchParams.set('pageToken', text(body.nextPageToken))
  else if (kind === 'anthropic' && body.has_more === true && text(body.last_id)) next.searchParams.set('after_id', text(body.last_id))
  else return null
  return next.href
}

/** `server` keeps the provider's order (ChatGPT lists its recommended model first). */
function dedupe(models: AgentModelOption[], order: 'sorted' | 'server'): AgentModelOption[] {
  const seen = new Map<string, AgentModelOption>()
  for (const model of models) if (!seen.has(model.id)) seen.set(model.id, model)
  const unique = [...seen.values()]
  return (order === 'sorted' ? unique.sort((a, b) => a.id.localeCompare(b.id)) : unique).slice(0, MAX_MODELS)
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}
