import { agentWire, OPENCODE_GO_ROOT } from './agent-opencode-go.ts'
import { parseAgentModelSettings, type AgentModelProfile, type AgentModelSettings } from './agent-model-catalog.ts'
import type { AgentModelCapabilities } from './agent-model-capabilities.ts'

export type AgentMode = 'off' | 'agent'
export type AgentMemoryPreference = 'none' | 'selected-account' | 'all-local'
/**
 * How tool calls ask (ChatGPT's 请求批准 / 帮我批准 / 完全访问权限):
 * always-ask: every call waits for the user; read-only: reading runs freely and
 * task-covered built-in file operations may receive a recorded approval;
 * other writes and external tools ask. Full-access: every call runs, writes leave a
 * recorded automatic approval. Tools in `approvedTools` never ask.
 */
export type AgentToolApproval = 'always-ask' | 'read-only' | 'full-access'
export const AGENT_TOOL_APPROVALS: readonly AgentToolApproval[] = ['always-ask', 'read-only', 'full-access']
export const AGENT_MAX_APPROVED_TOOLS = 256
const TOOL_NAME = /^[A-Za-z0-9_.:-]{1,128}$/
// The upstream wire format (cc-switch's "上游格式"), not a vendor. Vendors are UI
// presets that choose a format plus an endpoint.
// 'opencode-go' is OpenCode Go's subscription endpoint, which picks the format per model.
export type AgentProviderKind = 'openai-chat' | 'openai-responses' | 'anthropic' | 'gemini' | 'opencode-go' | 'google-antigravity' | 'google-aistudio' | 'google-gemini-web'
export const AGENT_PROVIDER_KINDS: readonly AgentProviderKind[] = ['openai-chat', 'openai-responses', 'anthropic', 'gemini', 'opencode-go', 'google-antigravity', 'google-aistudio', 'google-gemini-web']
/**
 * A saved API key, official ChatGPT token sharing, or Google's native unofficial
 * account transport. Account grants keep fixed endpoints and never become editable keys.
 */
export type AgentProviderAuth = 'api-key' | 'chatgpt' | 'google'
/** The only address and format a ChatGPT account is used with. */
export const AGENT_CHATGPT_BASE_URL = 'https://api.openai.com/v1'
export const AGENT_CHATGPT_KIND: AgentProviderKind = 'openai-responses'

/** A ChatGPT account's state; tokens never leave Main. */
export interface AgentChatGptAccountStatus {
  email: string | null
  /** Tokens are saved; false after sign-out or an expired grant. */
  signedIn: boolean
  /** The user allowed this app to use their ChatGPT plan (the chatgpt.tokens.use.direct grant). */
  planEnabled: boolean
}

/** Starts Sign in with ChatGPT; providerId signs that saved account in again. */
export interface AgentChatGptSignInRequest {
  providerId?: string
  /** Make the new account the service AI uses. */
  activate?: boolean
  /** Ask again for permission to use the ChatGPT plan, after it was declined. */
  consent?: boolean
}

export interface AgentChatGptSignOutResult {
  settings: AgentSettingsMetadata
  /** OpenAI confirmed the tokens are revoked; otherwise they were only cleared here. */
  revoked: boolean
}

/** Clears this app's material without revoking Google's shared installed-client grant. */
export interface AgentGoogleSignOutResult {
  settings: AgentSettingsMetadata
  revoked: false
  localOnly: true
}

export interface AgentSettingsUpdate {
  mode: AgentMode
  memoryScope: AgentMemoryPreference
  toolApproval: AgentToolApproval
  approvedTools: string[]
  providerKind: AgentProviderKind
  baseUrl: string
  model: string
  // Omitted retains the credential only for the same endpoint (any format).
  // null clears it. Neither get nor update ever returns credential bytes.
  credential?: string | null
}

/** One saved model service. The active one is mirrored in the metadata's top-level fields. */
export interface AgentProviderProfile {
  id: string
  name: string
  providerKind: AgentProviderKind
  baseUrl: string
  /** The default model: the one used when switching to this service. Always one of `models`. */
  model: string
  /** The models the user enabled for this service; only these appear in the chat's model picker. */
  models: string[]
  /** Per-model capabilities the user pinned (模型配置); absent models use the recommended values. */
  modelSettings: Record<string, AgentModelSettings>
  /** Last successful, sanitized online model metadata; manual settings are kept separately. */
  modelCapabilities?: Record<string, AgentModelCapabilities>
  /** An API key is saved, or the ChatGPT account is signed in with its plan enabled. */
  credentialConfigured: boolean
  /** Display snapshot did not query the credential owner; execution always checks separately. */
  credentialStatusUnknown?: boolean
  auth: AgentProviderAuth
  /** Present for a ChatGPT account. */
  chatgpt?: AgentChatGptAccountStatus
  /** Google account metadata only; never credentials. */
  google?: AgentChatGptAccountStatus
}

export const AGENT_MAX_ENABLED_MODELS = 100

/** Add (no id) or edit a saved service. Credential: omitted keeps it for the same address, null clears it. */
export interface AgentProviderDraft {
  id?: string
  name: string
  providerKind: AgentProviderKind
  baseUrl: string
  /** Default model; must be one of `models`. */
  model: string
  models: string[]
  credential?: string | null
  /** Make it the service AI uses. */
  activate?: boolean
}

export interface AgentSettingsMetadata extends Omit<AgentSettingsUpdate, 'credential'> {
  modelCatalog?: { updatedAt: number; failures: number }
  revision: string
  providers: AgentProviderProfile[]
  activeProviderId: string | null
  credentialConfigured: boolean
  configured: boolean
  usable: boolean
  selectedAccountBound: boolean
  secretStorageAvailable: boolean
  verified: false
  /** Resolved capabilities of the model AI uses now, or null without one. */
  modelProfile: AgentModelProfile | null
  errorCode?: string
}

/** The tool-approval rule; applies to the next tool call without restarting AI. */
export interface AgentToolApprovalUpdate {
  toolApproval: AgentToolApproval
  approvedTools: string[]
}

/** One model's capabilities; null returns it to the recommended values. */
export interface AgentModelSettingsUpdate {
  providerId: string
  model: string
  settings: AgentModelSettings | null
}

export interface AgentSettingsBridge {
  onChanged?(listener: () => void): () => void
  /** localOnly displays saved configuration without querying credentials; it never marks execution usable. */
  get(localOnly?: boolean): Promise<AgentSettingsMetadata>
  /** General preferences plus the active service's fields (creating it when there is none). */
  update(config: AgentSettingsUpdate): Promise<AgentSettingsMetadata>
  saveProvider(draft: AgentProviderDraft): Promise<AgentSettingsMetadata>
  /** The active service cannot be removed while AI is on; switch to another first. */
  removeProvider(id: string): Promise<AgentSettingsMetadata>
  /** Switch AI to one saved service and model; ends the old model session. */
  useModel(selection: { providerId: string; model: string }): Promise<AgentSettingsMetadata>
  /** Change how tool calls ask; takes effect for running replies too. */
  setToolApproval(update: AgentToolApprovalUpdate, localOnly?: boolean): Promise<AgentSettingsMetadata>
  /** Save one model's capabilities; for the model in use this ends the old model session. */
  saveModelSettings(update: AgentModelSettingsUpdate): Promise<AgentSettingsMetadata>
  // Asks the provider which models it serves. Main supplies the saved key when
  // credential is omitted: that service's key for providerId, else the active one for its address.
  listModels(request: AgentModelListRequest): Promise<AgentModelOption[]>
  /** One coalesced refresh for the AI page, using provider metadata and the public catalog. */
  refreshModels(): Promise<AgentSettingsMetadata>
  quota(providerId: string): Promise<import('./agent-quota').AgentQuotaSnapshot>
  /**
   * Opens the system browser for Sign in with ChatGPT and resolves once OpenAI calls back
   * (rejects when declined, cancelled or after 5 minutes). A new account is saved as a service.
   */
  signInChatGpt(request: AgentChatGptSignInRequest): Promise<AgentSettingsMetadata>
  /** Stops a sign-in that is waiting for the browser. */
  cancelChatGptSignIn(): Promise<void>
  /** Revokes the account's tokens and keeps the service, so it can sign in again. */
  signOutChatGpt(providerId: string): Promise<AgentChatGptSignOutResult>
  signInGoogle(request: AgentChatGptSignInRequest): Promise<AgentSettingsMetadata>
  signInGoogleWeb(request: AgentChatGptSignInRequest & { backend: 'aistudio' | 'gemini-web' }): Promise<AgentSettingsMetadata>
  signInGeminiWeb(request: AgentChatGptSignInRequest): Promise<AgentSettingsMetadata>
  signInAiStudio(request: AgentChatGptSignInRequest): Promise<AgentSettingsMetadata>
  cancelGoogleSignIn(): Promise<void>
  signOutGoogle(providerId: string): Promise<AgentGoogleSignOutResult>
}

export interface AgentModelListRequest {
  providerKind: AgentProviderKind
  baseUrl: string
  credential?: string
  providerId?: string
}

/** Vendor presets only fill the format and address (cc-switch style); everything stays editable. */
export const AGENT_PROVIDER_PRESETS: readonly { value: string; label: string; kind: AgentProviderKind; baseUrl: string }[] = [
  { value: 'openai', label: 'OpenAI', kind: 'openai-chat', baseUrl: 'https://api.openai.com/v1' },
  { value: 'deepseek', label: 'DeepSeek', kind: 'openai-chat', baseUrl: 'https://api.deepseek.com' },
  { value: 'anthropic', label: 'Anthropic', kind: 'anthropic', baseUrl: 'https://api.anthropic.com' },
  { value: 'gemini', label: 'Google AI Studio / Gemini API（密钥）', kind: 'gemini', baseUrl: 'https://generativelanguage.googleapis.com/v1beta' },
  { value: 'moonshot', label: '月之暗面 Kimi', kind: 'openai-chat', baseUrl: 'https://api.moonshot.cn/v1' },
  { value: 'zhipu', label: '智谱 GLM', kind: 'openai-chat', baseUrl: 'https://open.bigmodel.cn/api/paas/v4' },
  { value: 'dashscope', label: '阿里云百炼（通义千问）', kind: 'openai-chat', baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1' },
  { value: 'volcengine', label: '火山方舟（豆包）', kind: 'openai-chat', baseUrl: 'https://ark.cn-beijing.volces.com/api/v3' },
  { value: 'siliconflow', label: '硅基流动', kind: 'openai-chat', baseUrl: 'https://api.siliconflow.cn/v1' },
  { value: 'openrouter', label: 'OpenRouter', kind: 'openai-chat', baseUrl: 'https://openrouter.ai/api/v1' },
  { value: 'opencode-go', label: 'OpenCode Go', kind: 'opencode-go', baseUrl: OPENCODE_GO_ROOT },
  { value: 'ollama', label: '本机 Ollama', kind: 'openai-chat', baseUrl: 'http://127.0.0.1:11434/v1' },
  // CLIProxyAPI turns subscription logins (Gemini CLI, Codex, Claude Code, Qwen…) into one
  // OpenAI-compatible endpoint; its key is one of the api-keys in its config.yaml.
  { value: 'cliproxyapi', label: '本机 CLIProxyAPI', kind: 'openai-chat', baseUrl: 'http://127.0.0.1:8317/v1' }
]

export function parseAgentChatGptSignInRequest(value: unknown): AgentChatGptSignInRequest {
  if (value === undefined) return {}
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('AGENT_SETTINGS_INVALID')
  const v = value as Record<string, unknown>
  if (Object.keys(v).some(key => !['providerId', 'activate', 'consent'].includes(key))
    || (v.providerId !== undefined && (typeof v.providerId !== 'string' || !/^[0-9a-f-]{36}$/.test(v.providerId)))
    || (v.activate !== undefined && typeof v.activate !== 'boolean') || (v.consent !== undefined && typeof v.consent !== 'boolean')) throw new Error('AGENT_SETTINGS_INVALID')
  return { ...(v.providerId ? { providerId: v.providerId as string } : {}), ...(v.activate ? { activate: true } : {}), ...(v.consent ? { consent: true } : {}) }
}

/** A short default name for a service: its preset, else its host. */
export function agentProviderName(baseUrl: string): string {
  const trim = (value: string) => value.replace(/\/+$/, '')
  const preset = AGENT_PROVIDER_PRESETS.find(row => trim(row.baseUrl) === trim(baseUrl))
  if (preset) return preset.label.replace(/[（(].*$/, '').trim()
  try { return new URL(baseUrl).hostname } catch { return '自定义服务' }
}

export function parseAgentProviderDraft(value: unknown): AgentProviderDraft {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('AGENT_SETTINGS_INVALID')
  const v = value as Record<string, unknown>
  if (Object.keys(v).some(key => !['id', 'name', 'providerKind', 'baseUrl', 'model', 'models', 'credential', 'activate'].includes(key))
    || !Array.isArray(v.models) || v.models.length > AGENT_MAX_ENABLED_MODELS
    || v.models.some(model => typeof model !== 'string' || !AGENT_MODEL_ID.test(model)) || new Set(v.models).size !== v.models.length
    || (typeof v.model === 'string' && v.model !== '' && !v.models.includes(v.model)) || (v.models.length > 0 && v.model === '')
    || (v.id !== undefined && (typeof v.id !== 'string' || !/^[0-9a-f-]{36}$/.test(v.id)))
    || typeof v.name !== 'string' || !v.name.trim() || [...v.name.trim()].length > 32 || /[\u0000-\u001f]/.test(v.name)
    || typeof v.providerKind !== 'string' || !(AGENT_PROVIDER_KINDS as readonly string[]).includes(v.providerKind)
    || typeof v.baseUrl !== 'string' || v.baseUrl.length > 2048 || v.baseUrl.trim() !== v.baseUrl
    || typeof v.model !== 'string' || !/^[A-Za-z0-9_./:+-]{0,256}$/.test(v.model)
    || (v.activate !== undefined && typeof v.activate !== 'boolean')
    || (v.credential !== undefined && v.credential !== null && (typeof v.credential !== 'string' || !/^[\x21-\x7e]{1,8192}$/.test(v.credential)))) throw new Error('AGENT_SETTINGS_INVALID')
  return { ...(v.id ? { id: v.id as string } : {}), name: v.name.trim(), providerKind: v.providerKind as AgentProviderKind, baseUrl: parseAgentEndpoint(v.baseUrl), model: v.model, models: [...v.models as string[]],
    ...(v.credential !== undefined ? { credential: v.credential as string | null } : {}), ...(v.activate ? { activate: true } : {}) }
}

export interface AgentModelOption {
  id: string
  name?: string
  owner?: string
  /** Verified previous names for this same server route. */
  aliases?: string[]
  /** Listed by the website, but locked for the current account. */
  unavailable?: boolean
  capabilities?: AgentModelCapabilities
}

export const AGENT_MODEL_ID = /^[A-Za-z0-9_./:+-]{1,256}$/

export const AGENT_SETTINGS_DEFAULT: Omit<AgentSettingsUpdate, 'credential'> = {
  mode: 'off', memoryScope: 'selected-account', toolApproval: 'read-only', approvedTools: [],
  providerKind: 'openai-chat', baseUrl: 'https://api.openai.com/v1', model: '',
}

export function parseAgentSettingsUpdate(value: unknown): AgentSettingsUpdate {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('AGENT_SETTINGS_INVALID')
  const v = value as Record<string, unknown>
  if (Object.keys(v).some(key => !['mode', 'memoryScope', 'toolApproval', 'approvedTools', 'providerKind', 'baseUrl', 'model', 'credential'].includes(key))
    || typeof v.mode !== 'string' || !['off', 'agent'].includes(v.mode)
    || typeof v.memoryScope !== 'string' || !['none', 'selected-account', 'all-local'].includes(v.memoryScope)
    || typeof v.providerKind !== 'string' || !(AGENT_PROVIDER_KINDS as readonly string[]).includes(v.providerKind)
    || typeof v.baseUrl !== 'string' || v.baseUrl.length > 2048 || v.baseUrl.trim() !== v.baseUrl
    || typeof v.model !== 'string' || !/^[A-Za-z0-9_./:+-]{0,256}$/.test(v.model)
    || (v.credential !== undefined && v.credential !== null && (typeof v.credential !== 'string' || !/^[\x21-\x7e]{1,8192}$/.test(v.credential)))) throw new Error('AGENT_SETTINGS_INVALID')
  const approval = parseAgentToolApprovalUpdate({ toolApproval: v.toolApproval, approvedTools: v.approvedTools })
  const baseUrl = parseAgentEndpoint(v.baseUrl)
  return { mode: v.mode as AgentMode, memoryScope: v.memoryScope as AgentMemoryPreference,
    toolApproval: approval.toolApproval, approvedTools: approval.approvedTools,
    providerKind: v.providerKind as AgentProviderKind, baseUrl, model: v.model,
    ...(v.credential !== undefined ? { credential: v.credential as string | null } : {}) }
}

/** Accepts the earlier "approved-tools" mode as asking except for the listed tools. */
export function parseAgentToolApprovalUpdate(value: unknown): AgentToolApprovalUpdate {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('AGENT_SETTINGS_INVALID')
  const v = value as Record<string, unknown>
  const mode = v.toolApproval === 'approved-tools' ? 'always-ask' : v.toolApproval
  if (Object.keys(v).some(key => !['toolApproval', 'approvedTools'].includes(key))
    || typeof mode !== 'string' || !(AGENT_TOOL_APPROVALS as readonly string[]).includes(mode)
    || !Array.isArray(v.approvedTools) || v.approvedTools.length > AGENT_MAX_APPROVED_TOOLS
    || v.approvedTools.some(name => typeof name !== 'string' || !TOOL_NAME.test(name))) throw new Error('AGENT_SETTINGS_INVALID')
  return { toolApproval: mode as AgentToolApproval, approvedTools: [...new Set(v.approvedTools as string[])].sort() }
}

export function parseAgentModelSettingsUpdate(value: unknown): AgentModelSettingsUpdate {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('AGENT_SETTINGS_INVALID')
  const v = value as Record<string, unknown>
  if (Object.keys(v).sort().join(',') !== 'model,providerId,settings' || typeof v.providerId !== 'string' || !/^[0-9a-f-]{36}$/.test(v.providerId)
    || typeof v.model !== 'string' || !AGENT_MODEL_ID.test(v.model)) throw new Error('AGENT_SETTINGS_INVALID')
  return { providerId: v.providerId, model: v.model, settings: v.settings === null ? null : parseAgentModelSettings(v.settings) }
}

export const AGENT_ENDPOINT_HINT = '请输入 http:// 或 https:// 开头的地址，不要带用户名密码、? 参数或 # 片段。'
export const AGENT_ENDPOINT_PLAIN_HTTP_WARNING = '这是公网上的 http 地址：API 密钥和聊天内容会明文传输，途经的网络都能看到。服务商支持 https 时请改用 https。'

/**
 * This machine or the local network (CLIProxyAPI on a NAS, a LAN box, Tailscale), where plain
 * http needs no warning. `hostname` is `URL.hostname` (IPv6 in brackets).
 */
export function agentEndpointLocalNetwork(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, '')
  if (host.startsWith('[')) {
    const ip = host.slice(1, -1)
    return ip === '::1' || /^f[cd][0-9a-f]{0,2}:/.test(ip) || /^fe[89ab][0-9a-f]?:/.test(ip)
  }
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host)
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])]
    return a === 127 || a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)
      || (a === 169 && b === 254) || (a === 100 && b >= 64 && b <= 127)
  }
  return !host.includes('.') || /\.(localhost|local|lan|internal|home\.arpa)$/.test(host)
}

/** True for a plain-http address off the local network: allowed, but the key travels in clear. */
export function agentEndpointPlainHttpPublic(baseUrl: string): boolean {
  try {
    const endpoint = new URL(baseUrl)
    return endpoint.protocol === 'http:' && !agentEndpointLocalNetwork(endpoint.hostname)
  } catch { return false }
}

/**
 * http or https; no userinfo, query or fragment. Public plain http is the user's call (the
 * dialog warns), as self-hosted relays such as CLIProxyAPI often run without TLS. Returns the normalized address.
 */
function parseAgentEndpoint(value: string): string {
  let endpoint: URL
  try { endpoint = new URL(value) } catch { throw new Error('AGENT_SETTINGS_ENDPOINT_INVALID') }
  if ((endpoint.protocol !== 'https:' && endpoint.protocol !== 'http:')
    || endpoint.username || endpoint.password || endpoint.search || endpoint.hash) throw new Error('AGENT_SETTINGS_ENDPOINT_INVALID')
  return endpoint.href.replace(/\/$/, '')
}

export function parseAgentModelListRequest(value: unknown): AgentModelListRequest {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('AGENT_SETTINGS_INVALID')
  const v = value as Record<string, unknown>
  if (Object.keys(v).some(key => !['providerKind', 'baseUrl', 'credential', 'providerId'].includes(key))
    || (v.providerId !== undefined && (typeof v.providerId !== 'string' || !/^[0-9a-f-]{36}$/.test(v.providerId)))
    || typeof v.providerKind !== 'string' || !(AGENT_PROVIDER_KINDS as readonly string[]).includes(v.providerKind)
    || typeof v.baseUrl !== 'string' || v.baseUrl.length > 2048 || v.baseUrl.trim() !== v.baseUrl
    || (v.credential !== undefined && (typeof v.credential !== 'string' || !/^[\x21-\x7e]{1,8192}$/.test(v.credential)))) throw new Error('AGENT_SETTINGS_INVALID')
  return { providerKind: v.providerKind as AgentProviderKind, baseUrl: parseAgentEndpoint(v.baseUrl),
    ...(v.credential !== undefined ? { credential: v.credential as string } : {}), ...(v.providerId !== undefined ? { providerId: v.providerId as string } : {}) }
}

/**
 * Stored settings from earlier versions. Vendor kinds became formats; both were Chat Completions.
 * The tool-less "insights" mode is gone: it loads as on with every tool call asking first, so
 * chat data is still not read without the user's say.
 */
export function migrateStoredAgentSettings(value: unknown): unknown {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return value
  const v = value as Record<string, unknown>
  return { ...v, ...(v.providerKind === 'openai-compatible' || v.providerKind === 'deepseek' ? { providerKind: 'openai-chat' } : {}),
    ...(v.mode === 'insights' ? { mode: 'agent', toolApproval: 'always-ask' } : {}) }
}

/**
 * The URL the agent worker will POST to; mirrors endpointURL in
 * workers/agent/src/provider/http-provider.ts so settings can show it. A base
 * that already names the endpoint is used as-is, and versions are not doubled.
 */
export function agentRequestUrl(service: AgentProviderKind, serviceUrl: string, model: string): string {
  const { kind, baseUrl } = agentWire(service, serviceUrl.trim().replace(/\/+$/, ''), model)
  const base = baseUrl.trim().replace(/\/+$/, '')
  if (kind === 'gemini') {
    const full = base.replace(/:generateContent$/i, ':streamGenerateContent')
    if (/:streamGenerateContent$/i.test(full)) return `${full}?alt=sse`
    const versioned = /\/v1(?:alpha|beta)?$/i.test(base) ? base : `${base}/v1beta`
    return `${versioned}/models/${model ? encodeURIComponent(model) : '{model}'}:streamGenerateContent?alt=sse`
  }
  if (kind === 'anthropic') {
    if (/\/messages$/i.test(base)) return base
    return /\/v1$/i.test(base) ? `${base}/messages` : `${base}/v1/messages`
  }
  const path = kind === 'openai-responses' ? '/responses' : '/chat/completions'
  return base.toLowerCase().endsWith(path) ? base : `${base}${path}`
}
