import { GEMINI_WEB_KIND, GEMINI_WEB_ORIGIN, reconcileGeminiWebModels } from '../shared/agent-gemini-web-protocol.ts'
import { createHash, randomUUID } from 'node:crypto'
import { dirname, join } from 'node:path'
import { AGENT_CHATGPT_BASE_URL, AGENT_CHATGPT_KIND, AGENT_MODEL_ID, AGENT_MAX_ENABLED_MODELS, AGENT_SETTINGS_DEFAULT, agentProviderName, parseAgentChatGptSignInRequest, migrateStoredAgentSettings, parseAgentModelListRequest, parseAgentModelSettingsUpdate, parseAgentProviderDraft, parseAgentSettingsUpdate, parseAgentToolApprovalUpdate, type AgentChatGptSignOutResult, type AgentModelOption, type AgentProviderAuth, type AgentProviderKind, type AgentSettingsMetadata, type AgentSettingsUpdate, type AgentToolApprovalUpdate } from '../shared/agent-settings.ts'
import { parseAgentModelSettings, resolveAgentModelProfile, type AgentModelProfile, type AgentModelSettings } from '../shared/agent-model-catalog.ts'
import { fetchAgentModels } from './agent-models.ts'
import { ChatGptAccounts, signInWithChatGpt, type ChatGptAccountRecord } from './agent-chatgpt-auth.ts'
import type { ChatGptAuthorization } from './agent-chatgpt-auth.ts'
import type { ChatGptAccountsPort } from './agent-chatgpt-accounts-port.ts'
import { SecureConfigStore } from './secure-config.ts'
import { allowsProviderAccess, callAgentSecurity, verifyWebAccount } from './agent-security-service.ts'
import { effectiveRuntimeRevision } from './runtime-settings-revision.ts'
import type { AccountHistoryIdentity } from './agent-account-history.ts'
import { fetchGoogleAccountModels, fetchGoogleAccountQuota, signInWithGoogle } from './agent-google-auth.ts'
import type { AgentQuotaSnapshot } from '../shared/agent-quota.ts'
import type { AgentGoogleSignOutResult } from '../shared/agent-settings.ts'
import { GOOGLE_ACCOUNT_BASE_URL, GOOGLE_ACCOUNT_KIND } from '../shared/agent-google-protocol.ts'
import { agentScopeKey } from './agent-history-scope.ts'
import { OnlineModelCatalog } from './agent-online-models.ts'
import { endpointModelCapabilities, googleModelFamily, modelCapabilities, type AgentModelCapabilities } from '../shared/agent-model-capabilities.ts'
import { AISTUDIO_KIND, AISTUDIO_ORIGIN } from '../shared/agent-aistudio-protocol.ts'

export interface AgentRuntimeConfiguration extends Omit<AgentSettingsUpdate, 'credential'> {
  revision: string
  credential: string
  /** A ChatGPT account: the file Main keeps its current access token in, read by the model host per request. */
  credentialFile?: string
  /** Original grant, supplied only by a coordinated credential owner. */
  credentialAuthorization?: ChatGptAuthorization
  selectedAccountId: string | null
  /** Stable AI memory namespace; never an execution account or Native admission identity. */
  memoryAccountId?: string
  /** Capabilities of the model in use, handed to the model host. */
  modelProfile?: AgentModelProfile | null
  // Internal-only software memory key for non-Windows Gateway storage.
  memoryKeyHex?: string
}

export type AgentRuntimeModelIdentity = Pick<AgentRuntimeConfiguration, 'model' | 'providerKind' | 'baseUrl' | 'credentialAuthorization'>

export interface AgentChatBinding {
  contextId: string; scopeKey: string; profileId: string; scopeLabel: string
  runtimeRevision: string; settingsRevision: string; selectedAccountId: string | null
  scope: { kind: 'global' } | { kind: 'account'; value: string }
  /** Earlier registration IDs of this same verified account, for history reads only. */
  historyAccountIds?: string[]
  mode: AgentSettingsUpdate['mode']; persistentMemory: boolean; ready: boolean
  /** Read at each send; changing it never changes the context or restarts AI. */
  toolPolicy?: AgentToolApprovalUpdate
  modelProfile?: AgentModelProfile | null
  /** Display only: the model name replies are attributed to. */
  model?: string
}

interface Dependencies {
  changed?(): void
  accounts?: ChatGptAccountsPort
  externalRevision?(): string | undefined | Promise<string | undefined>
  secretStorageAvailable(): boolean
  stopGateway(): Promise<void>
  selectedAccount(): Promise<string | null>
  accountHistory?(accountId: string): Promise<AccountHistoryIdentity>
  /** Hands a changed tool-approval rule to a running Gateway; best effort, sends re-apply it. */
  applyToolPolicy?(policy: AgentToolApprovalUpdate): Promise<void>
  fetch?: typeof fetch
  /** Opens Sign in with ChatGPT in the system browser. */
  openExternal?(url: string): Promise<void>
}

interface StoredProvider { id: string; name: string; providerKind: AgentProviderKind; baseUrl: string; model: string; models: string[]; modelSettings: Record<string, AgentModelSettings>; modelCapabilities?: Record<string, AgentModelCapabilities>; credential: string | null; auth: AgentProviderAuth }
type General = Pick<AgentSettingsUpdate, 'mode' | 'memoryScope' | 'toolApproval' | 'approvedTools'>
interface StoredSettings {
  version: 2
  revision: string
  general: General
  providers: StoredProvider[]
  activeProviderId: string | null
  /** Derived, never persisted: general preferences plus the active service. */
  config: AgentSettingsUpdate
}

const MAX_PROVIDERS = 32
/** Longest the selected account is trusted without asking the Engine again. */
const ACCOUNT_CACHE_MAX_AGE_MS = 2_000

function settingsOf(revision: string, general: General, providers: StoredProvider[], activeProviderId: string | null): StoredSettings {
  const active = providers.find(provider => provider.id === activeProviderId)
  const config: AgentSettingsUpdate = { ...general, approvedTools: [...general.approvedTools],
    providerKind: active?.providerKind ?? AGENT_SETTINGS_DEFAULT.providerKind, baseUrl: active?.baseUrl ?? AGENT_SETTINGS_DEFAULT.baseUrl,
    model: active?.model ?? '', credential: active?.credential ?? null }
  return { version: 2, revision, general, providers, activeProviderId: active ? active.id : null, config }
}

/** Settings kept only for models that are still enabled. */
function settingsFor(models: readonly string[], settings: Record<string, AgentModelSettings>): Record<string, AgentModelSettings> {
  return Object.fromEntries(Object.entries(settings).filter(([model]) => models.includes(model)))
}

/** `models` with `model` added (when set) so the default is always an enabled model. */
function withModel(models: readonly string[], model: string): string[] {
  return model && !models.includes(model) ? [...models, model] : [...models]
}

function generalOf(config: AgentSettingsUpdate): General {
  return { mode: config.mode, memoryScope: config.memoryScope, toolApproval: config.toolApproval, approvedTools: [...config.approvedTools] }
}

// Main owns persisted authority. Renderer preferences/IDs never supply identity,
// credentials never enter metadata, and changes stop old provider sessions first.
export class AgentSettingsService {
  private readonly deps: Dependencies
  private readonly store: SecureConfigStore
  /** Moves on every settings change; the Gateway keys its cached runtime configuration on it. */
  private version = 0
  /** The selected account, read from the Engine once per selection; a switch clears it at once. */
  private accountVersion = 0
  private accountCache: { version: number; at: number; value: string | null } | null = null
  private accountRead: { version: number; promise: Promise<string | null> } | null = null
  private state: StoredSettings = settingsOf('unconfigured', generalOf({ ...AGENT_SETTINGS_DEFAULT, approvedTools: [] }), [], null)
  private loading: Promise<void> | null = null
  private operation: Promise<unknown> = Promise.resolve()
  private transitioning = false
  private closed = false
  private errorCode: string | undefined
  private readonly chatgpt: ChatGptAccountsPort
  private readonly privateStores = new Map<string, SecureConfigStore>()
  private signIn: AbortController | null = null
  private readonly onlineModels = new OnlineModelCatalog()
  private catalogRefresh: Promise<AgentSettingsMetadata> | undefined
  private catalogKey = ''
  private catalogStatus = { updatedAt: 0, failures: 0 }
  private readonly quotaReads = new Map<string, { provider: StoredProvider; grant?: string; at: number; promise: Promise<AgentQuotaSnapshot> }>()

  constructor(root: string, deps: Dependencies) {
    this.deps = deps
    this.store = new SecureConfigStore('settings.v1')
    // Tokens live apart from the settings, so a refresh never races a settings edit.
    this.chatgpt = deps.accounts ?? new ChatGptAccounts(this.privateStateStore('agent-chatgpt-accounts.v1'),
      { fetch: (input, init) => (this.deps.fetch ?? fetch)(input, init), tokenFile: join(root, 'agent-settings', 'chatgpt-access-token') })
  }

  historyIdentityChanged(): void {
    this.version++; this.accountVersion++; this.accountCache = null
  }

  configurationVersion(): number {
    return this.version
  }

  initialize(): Promise<void> {
    if (!this.loading) this.loading = Promise.all([this.load(), this.chatgpt.ready()]).then(() => undefined)
    return this.loading
  }

  /** A saved API key, or a signed-in ChatGPT account whose plan may be used. */
  private async hasCredential(provider: StoredProvider | undefined): Promise<boolean> {
    if (!provider) return false
    return provider.auth !== 'api-key' ? this.chatgpt.usable(provider.id) : Boolean(provider.credential)
  }

  private activeOf(state: StoredSettings): StoredProvider | undefined {
    return state.providers.find(provider => provider.id === state.activeProviderId)
  }

  async get(localOnly = false): Promise<AgentSettingsMetadata> {
    if (typeof localOnly !== 'boolean') throw Error('AGENT_SETTINGS_INVALID')
    await this.initialize()
    let selected: string | null = this.accountCache?.value ?? null
    if (!localOnly) try { selected = await this.selectedAccount() } catch { selected = null }
    const state = this.state
    const { credential: _secret, ...config } = state.config
    const providers = await Promise.all(state.providers.map(async ({ credential: _key, ...provider }) => {
      const status = provider.auth !== 'api-key' && !localOnly ? await this.chatgpt.status(provider.id) : undefined
      return { ...provider, models: [...provider.models], modelSettings: { ...provider.modelSettings },
        credentialConfigured: status ? status.signedIn && status.planEnabled : Boolean(_key),
        ...(provider.auth !== 'api-key' && localOnly ? { credentialStatusUnknown: true } : {}), ...(status ? provider.auth === 'google' ? { google: status } : { chatgpt: status } : {}) }
    }))
    if (state !== this.state) return this.get(localOnly)
    const credentialConfigured = providers.find(provider => provider.id === state.activeProviderId)?.credentialConfigured ?? false
    const available = this.storageAvailable()
    const configured = Boolean(config.model && credentialConfigured)
    const accountReady = config.memoryScope !== 'selected-account' || Boolean(selected)
    return { ...config, approvedTools: [...config.approvedTools], revision: state.revision, credentialConfigured, providers,
      activeProviderId: state.activeProviderId, modelProfile: this.activeProfile(state), modelCatalog: { ...this.catalogStatus },
      configured, selectedAccountBound: Boolean(selected), secretStorageAvailable: available, verified: false,
      usable: !localOnly && configured && config.mode !== 'off' && accountReady && available && !this.errorCode && !this.transitioning && !this.closed,
      ...(this.errorCode ? { errorCode: this.errorCode } : !available ? { errorCode: 'AGENT_SETTINGS_SECRET_STORAGE_UNAVAILABLE' } : {}) }
  }

  async quota(value: unknown): Promise<AgentQuotaSnapshot> {
    if (typeof value !== 'string' || !/^[0-9a-f-]{36}$/.test(value)) throw Error('AGENT_SETTINGS_INVALID')
    await this.initialize()
    if (this.closed) throw Error('AGENT_SETTINGS_CLOSED')
    const provider = this.state.providers.find(p => p.id === value)
    if (!provider) throw Error('AGENT_SETTINGS_PROVIDER_NOT_FOUND')
    const antigravity = provider.auth === 'google' && provider.providerKind === GOOGLE_ACCOUNT_KIND
    const record = antigravity ? await this.chatgpt.record(provider.id) : undefined
    const grant = record?.accessToken && record.refreshToken ? record.authorizationId : undefined
    const cached = this.quotaReads.get(value)
    if (cached?.provider === provider && cached.grant === grant && Date.now() - cached.at < 60_000) return structuredClone(await cached.promise)
    const promise = (async (): Promise<AgentQuotaSnapshot> => {
      const source = antigravity ? 'antigravity' : provider.providerKind === AISTUDIO_KIND ? 'aistudio' : provider.providerKind === GEMINI_WEB_KIND ? 'gemini-web' : new URL(provider.baseUrl).hostname === 'generativelanguage.googleapis.com' ? 'gemini-api' : 'provider'
      let buckets: AgentQuotaSnapshot['buckets'] = [], status: AgentQuotaSnapshot['status'] = 'unavailable'
      if (antigravity) try {
        if (!record?.projectId || !record.accessToken || !record.refreshToken) throw Error('AGENT_GOOGLE_SIGNIN_REQUIRED')
        const token = await this.chatgpt.accessToken(provider.id)
        buckets = await fetchGoogleAccountQuota(this.deps.fetch ?? fetch, token, record.projectId)
        status = buckets.length ? 'available' : 'unavailable'
      } catch { status = 'error' }
      if (this.closed || this.state.providers.find(p => p.id === value) !== provider) throw Error('AGENT_SETTINGS_PROVIDER_CHANGED')
      if (antigravity) {
        const current = await this.chatgpt.record(provider.id)
        const currentGrant = current?.accessToken && current.refreshToken ? current.authorizationId : undefined
        if (currentGrant !== grant) throw Error('AGENT_SETTINGS_PROVIDER_CHANGED')
      }
      return { providerId: value, source, status, checkedAt: Date.now(), buckets }
    })()
    if (this.quotaReads.size >= MAX_PROVIDERS) this.quotaReads.delete(this.quotaReads.keys().next().value!)
    this.quotaReads.set(value, { provider, grant, at: Date.now(), promise })
    return structuredClone(await promise)
  }

  update(value: unknown): Promise<AgentSettingsMetadata> {
    const next = parseAgentSettingsUpdate(value)
    return this.serialize(async () => {
      await this.initialize()
      if (this.closed) throw new Error('AGENT_SETTINGS_CLOSED')
      // The key is bound to the endpoint; switching only the wire format still talks to the same server.
      const sameEndpoint = next.baseUrl === this.state.config.baseUrl
      // These fields edit the active service, or create the first one.
      const active = this.activeOf(this.state)
      if (next.providerKind === GOOGLE_ACCOUNT_KIND && active?.auth !== 'google') throw Error('AGENT_GOOGLE_SIGNIN_REQUIRED')
      if (next.providerKind === AISTUDIO_KIND && (active?.auth !== 'google' || active.providerKind !== AISTUDIO_KIND)) throw Error('AGENT_AISTUDIO_SIGNIN_REQUIRED')
      if (next.providerKind === GEMINI_WEB_KIND && (active?.auth !== 'google' || active.providerKind !== GEMINI_WEB_KIND)) throw Error('AGENT_GEMINI_WEB_SIGNIN_REQUIRED')
      // A ChatGPT account is bound to its address and format and has no key to replace.
      const chatgpt = active !== undefined && active.auth !== 'api-key'
      if (chatgpt && (next.credential !== undefined || !sameEndpoint || next.providerKind !== active.providerKind)) throw new Error('AGENT_SETTINGS_CHATGPT_FIXED')
      const credential = chatgpt ? null : next.credential === undefined ? (sameEndpoint ? this.state.config.credential : null) : next.credential
      if (next.mode !== 'off' && (!(chatgpt ? await this.chatgpt.usable(active.id) : credential) || !next.model)) throw new Error('AGENT_SETTINGS_CREDENTIAL_REQUIRED')
      const models = withModel(active?.models ?? [], next.model)
      const edited: StoredProvider = { id: active?.id ?? randomUUID(), name: active && sameEndpoint ? active.name : agentProviderName(next.baseUrl),
        providerKind: next.providerKind, baseUrl: next.baseUrl, model: next.model, credential: credential ?? null,
        ...(active?.modelCapabilities && sameEndpoint && next.providerKind === active.providerKind ? { modelCapabilities: active.modelCapabilities } : {}),
        models, modelSettings: settingsFor(models, active?.modelSettings ?? {}), auth: chatgpt ? active!.auth : 'api-key' }
      const providers = active ? this.state.providers.map(provider => provider.id === active.id ? edited : provider)
        : await this.hasCredential(edited) || edited.model ? [...this.state.providers, edited] : this.state.providers
      await this.commit(settingsOf(randomUUID(), generalOf(next), providers, providers.includes(edited) ? edited.id : null), true)
      return this.get()
    })
  }

  /**
   * Adds or edits a saved service. Only a change that reaches the running configuration (the
   * active service, or activating one) gets a new revision and ends the old model session.
   */
  saveProvider(value: unknown): Promise<AgentSettingsMetadata> {
    let draft: ReturnType<typeof parseAgentProviderDraft>
    try { draft = parseAgentProviderDraft(value) } catch (error) { return Promise.reject(error) }
    return this.serialize(async () => {
      await this.initialize()
      if (this.closed) throw new Error('AGENT_SETTINGS_CLOSED')
      const existing = draft.id ? this.state.providers.find(provider => provider.id === draft.id) : undefined
      if (draft.providerKind === GOOGLE_ACCOUNT_KIND && existing?.auth !== 'google') throw Error('AGENT_GOOGLE_SIGNIN_REQUIRED')
      if (draft.providerKind === AISTUDIO_KIND && (existing?.auth !== 'google' || existing.providerKind !== AISTUDIO_KIND)) throw Error('AGENT_AISTUDIO_SIGNIN_REQUIRED')
      if (draft.providerKind === GEMINI_WEB_KIND && (existing?.auth !== 'google' || existing.providerKind !== GEMINI_WEB_KIND)) throw Error('AGENT_GEMINI_WEB_SIGNIN_REQUIRED')
      if (draft.id && !existing) throw new Error('AGENT_SETTINGS_PROVIDER_NOT_FOUND')
      if (!existing && this.state.providers.length >= MAX_PROVIDERS) throw new Error('AGENT_SETTINGS_PROVIDER_LIMIT')
      // A ChatGPT account keeps its address, format and sign-in; only its name and models change here.
      const chatgpt = existing !== undefined && existing.auth !== 'api-key'
      if (chatgpt && (draft.credential !== undefined || draft.baseUrl !== existing.baseUrl || draft.providerKind !== existing.providerKind)) throw new Error('AGENT_SETTINGS_CHATGPT_FIXED')
      const credential = chatgpt ? null : draft.credential === undefined ? (existing && existing.baseUrl === draft.baseUrl ? existing.credential : null) : draft.credential
      if (!chatgpt && !credential) throw new Error('AGENT_SETTINGS_CREDENTIAL_REQUIRED')
      const saved: StoredProvider = { id: existing?.id ?? randomUUID(), name: draft.name, providerKind: draft.providerKind, baseUrl: draft.baseUrl, model: draft.model, models: draft.models,
        ...(existing?.baseUrl === draft.baseUrl && existing.providerKind === draft.providerKind && existing.modelCapabilities ? { modelCapabilities: Object.fromEntries(Object.entries(existing.modelCapabilities).filter(([id]) => draft.models.includes(id))) } : {}),
        modelSettings: settingsFor(draft.models, existing?.modelSettings ?? {}), credential: credential ?? null, auth: chatgpt ? existing!.auth : 'api-key' }
      const activate = draft.activate || this.state.activeProviderId === saved.id || !this.state.activeProviderId
      if (activate && this.state.general.mode !== 'off' && !saved.model) throw new Error('AGENT_SETTINGS_MODEL_REQUIRED')
      const providers = existing ? this.state.providers.map(provider => provider.id === saved.id ? saved : provider) : [...this.state.providers, saved]
      const activeProviderId = activate ? saved.id : this.state.activeProviderId
      await this.commit(settingsOf(activate ? randomUUID() : this.state.revision, this.state.general, providers, activeProviderId), activate)
      return this.get()
    })
  }

  /**
   * The tool-approval rule (composer chip, approval card, settings). It is not part of the
   * runtime revision: the running Gateway takes it live and every send re-applies it.
   */
  setToolApproval(value: unknown, localOnly = false): Promise<AgentSettingsMetadata> {
    if (typeof localOnly !== 'boolean') return Promise.reject(Error('AGENT_SETTINGS_INVALID'))
    let next: AgentToolApprovalUpdate
    try { next = parseAgentToolApprovalUpdate(value) } catch (error) { return Promise.reject(error) }
    return this.serialize(async () => {
      await this.initialize()
      if (this.closed) throw new Error('AGENT_SETTINGS_CLOSED')
      const general = { ...this.state.general, toolApproval: next.toolApproval, approvedTools: [...next.approvedTools] }
      await this.commit(settingsOf(this.state.revision, general, this.state.providers, this.state.activeProviderId), false)
      await this.deps.applyToolPolicy?.(next).catch(() => undefined)
    }).then(() => this.get(localOnly))
  }

  /** Adds one tool to the ones that never ask (the approval card's 总是允许). */
  allowTool(name: string): Promise<AgentSettingsMetadata> {
    return this.serialize(async () => {
      await this.initialize()
      if (this.closed) throw new Error('AGENT_SETTINGS_CLOSED')
      const { toolApproval, approvedTools } = this.state.general
      const next = parseAgentToolApprovalUpdate({ toolApproval, approvedTools: [...approvedTools, name] })
      if (next.approvedTools.length !== approvedTools.length) {
        await this.commit(settingsOf(this.state.revision, { ...this.state.general, approvedTools: next.approvedTools }, this.state.providers, this.state.activeProviderId), false)
        await this.deps.applyToolPolicy?.(next).catch(() => undefined)
      }
      return this.get()
    })
  }

  /** One model's capabilities (模型配置). Only the model in use needs the model host restarted. */
  saveModelSettings(value: unknown): Promise<AgentSettingsMetadata> {
    let input: ReturnType<typeof parseAgentModelSettingsUpdate>
    try { input = parseAgentModelSettingsUpdate(value) } catch (error) { return Promise.reject(error) }
    return this.serialize(async () => {
      await this.initialize()
      if (this.closed) throw new Error('AGENT_SETTINGS_CLOSED')
      const target = this.state.providers.find(provider => provider.id === input.providerId)
      if (!target) throw new Error('AGENT_SETTINGS_PROVIDER_NOT_FOUND')
      if (!target.models.includes(input.model)) throw new Error('AGENT_SETTINGS_MODEL_NOT_ENABLED')
      const { [input.model]: _previous, ...rest } = target.modelSettings
      const modelSettings = input.settings ? { ...rest, [input.model]: input.settings } : rest
      const providers = this.state.providers.map(provider => provider.id === target.id ? { ...provider, modelSettings } : provider)
      const inUse = target.id === this.state.activeProviderId && target.model === input.model && this.state.general.mode !== 'off'
      await this.commit(settingsOf(inUse ? randomUUID() : this.state.revision, this.state.general, providers, this.state.activeProviderId), inUse)
      return this.get()
    })
  }

  private activeProfile(state: StoredSettings): AgentModelProfile | null {
    const active = state.providers.find(provider => provider.id === state.activeProviderId)
    if (!active?.model) return null
    const profile = endpointModelCapabilities(active.providerKind, active.baseUrl,
      resolveAgentModelProfile(active.model, active.modelSettings[active.model], active.modelCapabilities?.[active.model]))
    const publishedLevels = active.modelCapabilities?.[active.model]?.reasoningLevels !== undefined
      || active.modelSettings[active.model]?.reasoningLevels !== undefined
    // Family recommendations still size the context, but never invent a host's effort API.
    return { ...profile, reasoningLevels: publishedLevels ? profile.reasoningLevels ?? [] : [] }
  }

  /** Refresh once on page entry, coalescing concurrent reads. Failed sources retain their last successful metadata. */
  async refreshModels(): Promise<AgentSettingsMetadata> {
    await this.initialize()
    if (this.closed) throw Error('AGENT_SETTINGS_CLOSED')
    const keyOf = () => JSON.stringify(this.state.providers.map(p => [p.id, p.baseUrl, p.providerKind, p.models, p.credential]))
    const key = keyOf()
    if (this.catalogRefresh) return this.catalogRefresh
    if (key === this.catalogKey && Date.now() - this.catalogStatus.updatedAt < 300_000) return this.get(true)
    const captured = [...this.state.providers]
    const pending = (async () => {
      const publicResult = this.onlineModels.refresh(this.deps.fetch ?? fetch).then(() => true, () => false)
      const discovered = await Promise.all(captured.map(async p => {
        try {
          if (!await this.hasCredential(p)) return { provider: p, models: undefined }
          const models = await this.listModels({ providerId: p.id, providerKind: p.providerKind, baseUrl: p.baseUrl })
          if(p.providerKind===GEMINI_WEB_KIND&&!models.length)return{provider:p,models:undefined}
          return { provider: p, models }
        } catch { return { provider: p, models: undefined } }
      }))
      const publicOK = await publicResult
      return this.serialize(async () => {
        if (this.closed) throw Error('AGENT_SETTINGS_CLOSED')
        const providers = this.state.providers.map(p => {
          const result = discovered.find(row => row.provider === p)
          if (!result) return p // A concurrent edit/account replacement owns the newer value.
          const offered = result.models && new Map(result.models.map(row => [row.id, row]))
          const canonical = (id: string) => p.providerKind===GEMINI_WEB_KIND&&result.models
            ? result.models.find(row=>!row.unavailable&&(row.id===id||row.aliases?.includes(id)))?.id??id
            : p.providerKind === GOOGLE_ACCOUNT_KIND && offered?.has(googleModelFamily(id)) ? googleModelFamily(id) : id
          const {models,model}=p.providerKind===GEMINI_WEB_KIND&&result.models
            ?reconcileGeminiWebModels(p.models,p.model,result.models)
            :{models:[...new Set(p.models.map(canonical))],model:canonical(p.model)}
          const capabilities: Record<string, AgentModelCapabilities> = Object.create(null)
          const settings: Record<string, AgentModelSettings> = Object.create(null)
          for (const previous of p.models) {
            const id = canonical(previous)
            if(!models.includes(id))continue
            // A successful account catalog is authoritative about its available thinking routes.
            const old = p.modelCapabilities?.[previous] ?? p.modelCapabilities?.[id]
            const online = publicOK&&p.providerKind!==GEMINI_WEB_KIND ? this.onlineModels.lookup(p.baseUrl, id, p.auth === 'google') : {}
            const latest = offered?.get(id)?.capabilities
            const combined = endpointModelCapabilities(p.providerKind, p.baseUrl, { ...old, ...online, ...latest })
            if (p.auth === 'google' && offered && !offered.has(id)) { delete combined.reasoningModels; combined.reasoningLevels = [] }
            if (Object.keys(combined).length) capabilities[id] = combined
            if (p.modelSettings[previous] && !settings[id]) settings[id] = p.modelSettings[previous]!
          }
          return { ...p, models, model, modelSettings: settings, modelCapabilities: capabilities }
        })
        const before = this.activeProfile(this.state)
        let candidate = settingsOf(this.state.revision, this.state.general, providers, this.state.activeProviderId)
        if (JSON.stringify(before) !== JSON.stringify(this.activeProfile(candidate)) || candidate.config.model !== this.state.config.model) {
          candidate = settingsOf(randomUUID(), this.state.general, providers, this.state.activeProviderId)
        }
        if (JSON.stringify(providers) !== JSON.stringify(this.state.providers)) await this.commit(candidate, false)
        this.catalogKey = keyOf()
        this.catalogStatus = { updatedAt: Date.now(), failures: Number(!publicOK) + discovered.filter(row => !row.models).length }
        return this.get(true)
      })
    })()
    this.catalogRefresh = pending
    try { return await pending } finally { if (this.catalogRefresh === pending) this.catalogRefresh = undefined }
  }

  removeProvider(value: unknown): Promise<AgentSettingsMetadata> {
    if (typeof value !== 'string' || !/^[0-9a-f-]{36}$/.test(value)) return Promise.reject(new Error('AGENT_SETTINGS_INVALID'))
    return this.serialize(async () => {
      await this.initialize()
      if (this.closed) throw new Error('AGENT_SETTINGS_CLOSED')
      const removed = this.state.providers.find(provider => provider.id === value)
      if (!removed) throw new Error('AGENT_SETTINGS_PROVIDER_NOT_FOUND')
      const active = this.state.activeProviderId === value
      const providers = this.state.providers.filter(provider => provider.id !== value)
      await this.commit(settingsOf(active ? randomUUID() : this.state.revision, this.state.general, providers, active ? null : this.state.activeProviderId), active)
      // Revoked best effort: the service is gone either way, and the user can disconnect the app in ChatGPT's settings.
      if (removed.auth !== 'api-key') await this.chatgpt.remove(removed.id).catch(() => false)
      return this.get()
    })
  }

  /**
   * Sign in with ChatGPT. The browser wait happens outside the settings queue; only saving the
   * result is serialized. A new account becomes a service with the models it may use.
   */
  async signInChatGpt(value: unknown): Promise<AgentSettingsMetadata> {
    const input = parseAgentChatGptSignInRequest(value)
    await this.initialize()
    if (this.closed) throw new Error('AGENT_SETTINGS_CLOSED')
    if (!this.storageAvailable()) throw new Error('AGENT_SETTINGS_SECRET_STORAGE_UNAVAILABLE')
    if (!this.deps.openExternal) throw new Error('AGENT_CHATGPT_BROWSER_FAILED')
    const existing = input.providerId ? this.state.providers.find(provider => provider.id === input.providerId) : undefined
    if (input.providerId && existing?.auth !== 'chatgpt') throw new Error('AGENT_SETTINGS_PROVIDER_NOT_FOUND')
    const saved = existing ? await this.chatgpt.record(existing.id) : undefined
    // A newer sign-in replaces one still waiting for the browser.
    this.signIn?.abort()
    const controller = new AbortController()
    this.signIn = controller
    let result: Awaited<ReturnType<typeof signInWithChatGpt>>
    try {
      result = await signInWithChatGpt({ fetch: (input, init) => (this.deps.fetch ?? fetch)(input, init), openExternal: this.deps.openExternal, hostId: await this.chatgpt.hostId(),
        ...(saved ? { clientId: saved.clientId, idTokenHint: saved.idToken, ...(saved.email ? { loginHint: saved.email } : {}) } : {}),
        ...(input.consent ? { consent: true } : {}), signal: controller.signal })
    } finally { if (this.signIn === controller) this.signIn = null }
    // Signing in again must not swap the saved account for another one.
    if (saved && result.subject !== saved.subject) throw new Error('AGENT_CHATGPT_ACCOUNT_MISMATCH')
    const record: ChatGptAccountRecord = { clientId: result.clientId, subject: result.subject, email: result.email, idToken: result.idToken,
      accessToken: result.accessToken, refreshToken: result.refreshToken, expiresAt: result.expiresAt, earliestRefreshAt: result.earliestRefreshAt, scopes: result.scopes }
    // The same account signed in from 添加服务 updates its service rather than adding a second one.
    const match = existing?.id ?? await this.chatgpt.findBySubject(result.clientId, result.subject)
    const known = match && this.state.providers.some(provider => provider.id === match && provider.auth === 'chatgpt') ? match : undefined
    // The models this account may use, in OpenAI's order; listed before saving so the service starts usable.
    const models = !known && await allowsProviderAccess(undefined, record.scopes)
      ? await fetchAgentModels(AGENT_CHATGPT_KIND, AGENT_CHATGPT_BASE_URL, result.accessToken, this.deps.fetch, undefined, 'server').catch(() => []) : []
    return this.serialize(async () => {
      if (this.closed) throw new Error('AGENT_SETTINGS_CLOSED')
      const target = known ? this.state.providers.find(provider => provider.id === known && provider.auth === 'chatgpt') : undefined
      if (target) {
        await this.chatgpt.put(target.id, record)
        return this.get()
      }
      if (this.state.providers.length >= MAX_PROVIDERS) throw new Error('AGENT_SETTINGS_PROVIDER_LIMIT')
      const enabled = models.slice(0, AGENT_MAX_ENABLED_MODELS).map(model => model.id)
      const others = this.state.providers.filter(provider => provider.auth === 'chatgpt').length
      const name = others && result.email ? `ChatGPT（${result.email.split('@')[0]}）`.slice(0, 32) : 'ChatGPT'
      const provider: StoredProvider = { id: randomUUID(), name, providerKind: AGENT_CHATGPT_KIND, baseUrl: AGENT_CHATGPT_BASE_URL, model: enabled[0] ?? '', models: enabled,
        modelSettings: {}, credential: null, auth: 'chatgpt' }
      await this.chatgpt.put(provider.id, record)
      // Only a service that can answer becomes the one AI uses.
      const activate = Boolean((input.activate || !this.state.activeProviderId) && provider.model && await this.chatgpt.usable(provider.id))
      try {
        await this.commit(settingsOf(activate ? randomUUID() : this.state.revision, this.state.general, [...this.state.providers, provider], activate ? provider.id : this.state.activeProviderId), activate)
      } catch (error) {
        await this.chatgpt.remove(provider.id).catch(() => false)
        throw error
      }
      return this.get()
    })
  }

  async cancelChatGptSignIn(): Promise<void> { this.signIn?.abort() }

  /** Native Google OAuth; the browser returns to Main, never to Renderer or a proxy. */
  async signInGoogle(value: unknown): Promise<AgentSettingsMetadata> {
    const input = parseAgentChatGptSignInRequest(value)
    await this.initialize()
    if (this.closed) throw Error('AGENT_SETTINGS_CLOSED')
    if (!this.storageAvailable()) throw Error('AGENT_SETTINGS_SECRET_STORAGE_UNAVAILABLE')
    if (!this.deps.openExternal) throw Error('AGENT_GOOGLE_BROWSER_FAILED')
    const existing = input.providerId ? this.state.providers.find(row => row.id === input.providerId) : undefined
    if (input.providerId && existing?.auth !== 'google') throw Error('AGENT_SETTINGS_PROVIDER_NOT_FOUND')
    const prior = existing ? await this.chatgpt.record(existing.id) : undefined
    if (prior && prior.provider !== GOOGLE_ACCOUNT_KIND) throw Error('AGENT_GOOGLE_ACCOUNT_MISMATCH')
    this.signIn?.abort()
    const controller = new AbortController(); this.signIn = controller
    let record: ChatGptAccountRecord
    try {
      record = await signInWithGoogle({ fetch: this.deps.fetch ?? fetch, openExternal: this.deps.openExternal, signal: controller.signal,
        ...(prior?.email ? { loginHint: prior.email } : {}) })
      if (prior && record.subject !== prior.subject) throw Error('AGENT_GOOGLE_ACCOUNT_MISMATCH')
      const models = await fetchGoogleAccountModels(this.deps.fetch ?? fetch, record.accessToken!, record.projectId!, controller.signal)
      const grant = record
      return await this.serialize(async () => {
        if (this.closed || controller.signal.aborted) throw Error('AGENT_GOOGLE_SIGNIN_CANCELLED')
        const matched = existing?.id ?? await this.chatgpt.findBySubject(grant.clientId, grant.subject)
        const target = this.state.providers.find(row => row.id === matched && row.auth === 'google')
        if (existing && !target) throw Error('AGENT_SETTINGS_PROVIDER_NOT_FOUND')
        if (!target && this.state.providers.length >= MAX_PROVIDERS) throw Error('AGENT_SETTINGS_PROVIDER_LIMIT')
        const offered = models.slice(0, AGENT_MAX_ENABLED_MODELS).map(row => row.id)
        const enabled = target ? [...new Set(target.models.map(googleModelFamily))].filter(id => offered.includes(id)) : offered
        const provider: StoredProvider = target ? { ...target, models: enabled, model: enabled.includes(googleModelFamily(target.model)) ? googleModelFamily(target.model) : '',
          modelSettings: settingsFor(enabled, Object.fromEntries(Object.entries(target.modelSettings).map(([id, settings]) => [googleModelFamily(id), settings]))) }
          : { id: randomUUID(), name: 'Google', auth: 'google', providerKind: GOOGLE_ACCOUNT_KIND, baseUrl: GOOGLE_ACCOUNT_BASE_URL,
            models: enabled, model: enabled[0] ?? '', modelSettings: {}, credential: null }
        provider.modelCapabilities = Object.fromEntries(models.filter(row => enabled.includes(row.id) && row.capabilities).map(row => [row.id, row.capabilities!]))
        // Stop the old execution before replacing its grant, including a re-login.
        const active = target?.id === this.state.activeProviderId
        if (active && this.state.general.mode !== 'off') await this.deps.stopGateway()
        await this.chatgpt.put(provider.id, grant)
        const activate = Boolean(provider.model && (active || input.activate || !this.state.activeProviderId))
        const providers = target ? this.state.providers.map(row => row.id === provider.id ? provider : row) : [...this.state.providers, provider]
        const changed = Boolean(active || activate)
        try { await this.commit(settingsOf(changed ? randomUUID() : this.state.revision, this.state.general, providers,
          activate ? provider.id : this.state.activeProviderId), changed) }
        catch (error) { if (!target) await this.chatgpt.remove(provider.id).catch(() => false); throw error }
        return this.get()
      })
    } finally {
      if (this.signIn === controller) this.signIn = null
    }
  }

  async cancelGoogleSignIn(): Promise<void> { this.signIn?.abort() }

  /** AI Studio uses its own isolated web session, not the Antigravity OAuth grant. */
  signInAiStudio(value:unknown):Promise<AgentSettingsMetadata>{return this.signInWeb(value,false)}
  signInGoogleWeb(value:unknown):Promise<AgentSettingsMetadata>{
    if(!value||typeof value!=='object'||Array.isArray(value))return Promise.reject(Error('AGENT_SETTINGS_INVALID'))
    const {backend,...request}=value as Record<string,unknown>
    if(backend!=='aistudio'&&backend!=='gemini-web')return Promise.reject(Error('AGENT_SETTINGS_INVALID'))
    return this.signInWeb(request,backend==='gemini-web')
  }
  signInGeminiWeb(value:unknown):Promise<AgentSettingsMetadata>{return this.signInWeb(value,true)}
  private async signInWeb(value: unknown, web: boolean): Promise<AgentSettingsMetadata> {
    const kind=web?GEMINI_WEB_KIND:AISTUDIO_KIND, origin=web?GEMINI_WEB_ORIGIN:AISTUDIO_ORIGIN
    const begin=(web?this.chatgpt.geminiBeginLogin:this.chatgpt.studioBeginLogin)?.bind(this.chatgpt), poll=(web?this.chatgpt.geminiPollLogin:this.chatgpt.studioPollLogin)?.bind(this.chatgpt), cancel=(web?this.chatgpt.geminiCancelLogin:this.chatgpt.studioCancelLogin)?.bind(this.chatgpt)
    const fail=(suffix:string)=>Error((web?'AGENT_GEMINI_WEB_':'AGENT_AISTUDIO_')+suffix)
    const input = parseAgentChatGptSignInRequest(value)
    await this.initialize()
    if (this.closed) throw Error('AGENT_SETTINGS_CLOSED')
    if (!this.storageAvailable()) throw Error('AGENT_SETTINGS_SECRET_STORAGE_UNAVAILABLE')
    if (!begin || !poll || !cancel) throw fail('RUNTIME_UNAVAILABLE')
    const existing = input.providerId ? this.state.providers.find(row => row.id === input.providerId) : undefined
    if (input.providerId && (existing?.auth !== 'google' || existing.providerKind !== kind)) throw Error('AGENT_SETTINGS_PROVIDER_NOT_FOUND')
    const prior = existing ? await this.chatgpt.record(existing.id) : undefined
    if (prior && prior.provider !== kind) throw fail('ACCOUNT_MISMATCH')
    this.signIn?.abort(); const controller = new AbortController(); this.signIn = controller
    let job: string | undefined
    try {
      job = await begin(existing?.id)
      const deadline = Date.now() + 10 * 60_000
      let result: Awaited<ReturnType<NonNullable<ChatGptAccountsPort['studioPollLogin']>>>
      for (;;) {
        if (controller.signal.aborted || this.closed) throw fail('SIGNIN_CANCELLED')
        result = await poll(job)
        if (result.state === 'complete') break
        if (Date.now() >= deadline) throw fail('SIGNIN_TIMEOUT')
        await new Promise<void>(resolve => { const done = () => { clearTimeout(timer); controller.signal.removeEventListener('abort', done); resolve() }; const timer = setTimeout(done, 500); controller.signal.addEventListener('abort', done, { once: true }) })
      }
      const record = result.record
      if (!record || !await verifyWebAccount(record)) throw fail('RESPONSE_INVALID')
      if (prior && record.subject !== prior.subject) throw fail('ACCOUNT_MISMATCH')
      const models = result.models ?? []
      return await this.serialize(async () => {
        if (this.closed || controller.signal.aborted) throw fail('SIGNIN_CANCELLED')
        const match = existing?.id ?? await this.chatgpt.findBySubject(record.clientId, record.subject)
        const target = this.state.providers.find(row => row.id === match && row.auth === 'google' && row.providerKind === kind)
        if (existing && !target) throw Error('AGENT_SETTINGS_PROVIDER_NOT_FOUND')
        if(!target && !models.length)throw Error(result.modelsError ?? (web?'AGENT_GEMINI_WEB_MODEL_UNAVAILABLE':'AGENT_AISTUDIO_MODEL_UNAVAILABLE'))
        if (!target && this.state.providers.length >= MAX_PROVIDERS) throw Error('AGENT_SETTINGS_PROVIDER_LIMIT')
        const offered = models.filter(row=>!row.unavailable).slice(0, AGENT_MAX_ENABLED_MODELS).map(row => row.id)
        const enabled = target ? [...target.models] : offered
        const provider: StoredProvider = target ? { ...target, models: enabled, model: enabled.includes(target.model) ? target.model : enabled[0] ?? '', modelSettings: settingsFor(enabled, target.modelSettings) }
          : { id: randomUUID(), name: web?'Gemini 网页':'Google AI Studio', auth: 'google', providerKind: kind, baseUrl: origin, models: enabled, model: enabled[0]!, modelSettings: {}, credential: null }
        provider.modelCapabilities = {...target?.modelCapabilities,...Object.fromEntries(models.filter(row => enabled.includes(row.id) && row.capabilities).map(row => [row.id, row.capabilities!]))}
        const active = target?.id === this.state.activeProviderId
        if (active && this.state.general.mode !== 'off') await this.deps.stopGateway()
        await this.chatgpt.put(provider.id, record)
        const activate = Boolean(provider.model && (active || input.activate || !this.state.activeProviderId))
        const providers = target ? this.state.providers.map(row => row.id === provider.id ? provider : row) : [...this.state.providers, provider]
        const changed = active || activate
        try { await this.commit(settingsOf(changed ? randomUUID() : this.state.revision, this.state.general, providers, activate ? provider.id : this.state.activeProviderId), changed) }
        catch (error) { if (!target) await this.chatgpt.remove(provider.id).catch(() => false); throw error }
        return this.get()
      })
    } finally { if (job) await cancel?.(job).catch(() => undefined); if (this.signIn === controller) this.signIn = null }
  }

  signOutGoogle(value: unknown): Promise<AgentGoogleSignOutResult> {
    if (typeof value !== 'string' || !/^[0-9a-f-]{36}$/.test(value)) return Promise.reject(Error('AGENT_SETTINGS_INVALID'))
    return this.serialize(async () => {
      await this.initialize()
      if (this.closed) throw Error('AGENT_SETTINGS_CLOSED')
      const target = this.state.providers.find(row => row.id === value)
      if (target?.auth !== 'google') throw Error('AGENT_SETTINGS_PROVIDER_NOT_FOUND')
      if (target.id === this.state.activeProviderId && this.state.general.mode !== 'off') await this.deps.stopGateway()
      await this.chatgpt.signOut(target.id)
      return { settings: await this.get(), revoked: false, localOnly: true }
    })
  }

  /** Revokes and clears the account's tokens; the service stays so it can sign in again. */
  signOutChatGpt(value: unknown): Promise<AgentChatGptSignOutResult> {
    if (typeof value !== 'string' || !/^[0-9a-f-]{36}$/.test(value)) return Promise.reject(new Error('AGENT_SETTINGS_INVALID'))
    return this.serialize(async () => {
      await this.initialize()
      if (this.closed) throw new Error('AGENT_SETTINGS_CLOSED')
      const target = this.state.providers.find(provider => provider.id === value)
      if (target?.auth !== 'chatgpt') throw new Error('AGENT_SETTINGS_PROVIDER_NOT_FOUND')
      // The model host must not keep using tokens that are being revoked.
      const inUse = target.id === this.state.activeProviderId && this.state.general.mode !== 'off'
      if (inUse) await this.deps.stopGateway()
      const revoked = await this.chatgpt.signOut(target.id)
      return { settings: await this.get(), revoked }
    })
  }

  /** The composer's model picker: one saved service and model become what AI uses. */
  useModel(value: unknown): Promise<AgentSettingsMetadata> {
    const input = value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
    if (Object.keys(input).sort().join(',') !== 'model,providerId' || typeof input.providerId !== 'string' || typeof input.model !== 'string' || !AGENT_MODEL_ID.test(input.model)) {
      return Promise.reject(new Error('AGENT_SETTINGS_INVALID'))
    }
    const { providerId, model } = input as { providerId: string; model: string }
    return this.serialize(async () => {
      await this.initialize()
      if (this.closed) throw new Error('AGENT_SETTINGS_CLOSED')
      const target = this.state.providers.find(provider => provider.id === providerId)
      if (!target) throw new Error('AGENT_SETTINGS_PROVIDER_NOT_FOUND')
      if (!await this.hasCredential(target)) throw new Error('AGENT_SETTINGS_CREDENTIAL_REQUIRED')
      // The chat's picker offers only the models enabled in settings.
      if (!target.models.includes(model)) throw new Error('AGENT_SETTINGS_MODEL_NOT_ENABLED')
      if (target.id === this.state.activeProviderId && target.model === model) return this.get()
      const providers = this.state.providers.map(provider => provider.id === providerId ? { ...provider, model } : provider)
      await this.commit(settingsOf(randomUUID(), this.state.general, providers, providerId), true)
      return this.get()
    })
  }

  private async commit(candidate: StoredSettings, runtimeChanged: boolean): Promise<void> {
    this.transitioning = runtimeChanged
    try {
      if (runtimeChanged) {
        await this.deps.stopGateway()
        if (candidate.config.mode === 'off') await this.chatgpt.disarm()
      }
      const { config: _derived, ...persisted } = candidate
      // Key services are written as before, so a file without ChatGPT accounts still opens in older versions.
      await this.store.save({ ...persisted, providers: persisted.providers.map(({ auth, ...provider }) => auth !== 'api-key' ? { ...provider, auth } : provider) })
      this.state = candidate
      this.version += 1
      try { this.deps.changed?.() } catch { /* A view cannot undo saved settings. */ }
      this.errorCode = undefined
    } catch (error) {
      const code = typedError(error, 'AGENT_SETTINGS_SAVE_FAILED')
      if (runtimeChanged) this.errorCode = code
      throw new Error(code)
    } finally { this.transitioning = false }
  }

  /**
   * Lists the provider's models for the settings form. A key typed in the form is used as given;
   * otherwise the saved key, and only for the saved address, the same rule update() applies.
   */
  async listModels(value: unknown): Promise<AgentModelOption[]> {
    const request = parseAgentModelListRequest(value)
    await this.initialize()
    if (this.closed) throw new Error('AGENT_SETTINGS_CLOSED')
    if (this.errorCode && request.credential === undefined) throw new Error(this.errorCode)
    const saved = request.providerId ? this.state.providers.find(provider => provider.id === request.providerId) : this.state.providers.find(provider => provider.id === this.state.activeProviderId)
    if (saved?.auth === 'google' && saved.providerKind === GEMINI_WEB_KIND) {
      if (request.credential !== undefined || request.baseUrl !== GEMINI_WEB_ORIGIN || request.providerKind !== GEMINI_WEB_KIND) throw Error('AGENT_MODELS_CREDENTIAL_REQUIRED')
      if (!this.chatgpt.geminiModels) throw Error('AGENT_GEMINI_WEB_RUNTIME_UNAVAILABLE')
      return this.chatgpt.geminiModels(saved.id)
    }
    if (saved?.auth === 'google' && saved.providerKind === AISTUDIO_KIND) {
      if (request.credential !== undefined || request.baseUrl !== AISTUDIO_ORIGIN || request.providerKind !== AISTUDIO_KIND) throw Error('AGENT_MODELS_CREDENTIAL_REQUIRED')
      if (!this.chatgpt.studioModels) throw Error('AGENT_AISTUDIO_RUNTIME_UNAVAILABLE')
      return this.chatgpt.studioModels(saved.id)
    }
    if (request.providerKind === GEMINI_WEB_KIND) throw Error('AGENT_GEMINI_WEB_SIGNIN_REQUIRED')
    if (request.providerKind === AISTUDIO_KIND) throw Error('AGENT_AISTUDIO_SIGNIN_REQUIRED')
    if (saved?.auth === 'google') {
      if (request.credential !== undefined || request.baseUrl !== GOOGLE_ACCOUNT_BASE_URL || request.providerKind !== GOOGLE_ACCOUNT_KIND) throw Error('AGENT_MODELS_CREDENTIAL_REQUIRED')
      const record = await this.chatgpt.record(saved.id)
      if (!record || record.provider !== GOOGLE_ACCOUNT_KIND) throw Error('AGENT_GOOGLE_SIGNIN_REQUIRED')
      let token: string
      try { token = await this.chatgpt.accessToken(saved.id) }
      catch (error) { if (error instanceof Error && /AGENT_CHATGPT_.*(?:SIGNIN_REQUIRED|PLAN_NOT_ENABLED)/.test(error.message)) throw Error('AGENT_GOOGLE_SIGNIN_REQUIRED'); throw error }
      return fetchGoogleAccountModels(this.deps.fetch ?? fetch, token, record.projectId!)
    }
    if (request.providerKind === GOOGLE_ACCOUNT_KIND) throw Error('AGENT_GOOGLE_SIGNIN_REQUIRED')
    if (saved?.auth === 'chatgpt' && request.credential === undefined) {
      if (request.baseUrl !== saved.baseUrl || request.providerKind !== saved.providerKind) throw new Error('AGENT_MODELS_CREDENTIAL_REQUIRED')
      let token: string
      try { token = await this.chatgpt.accessToken(saved.id) } catch (error) { throw new Error(chatGptModelsError(error)) }
      return fetchAgentModels(saved.providerKind, saved.baseUrl, token, this.deps.fetch, undefined, 'server')
    }
    const credential = request.credential ?? (saved && request.baseUrl === saved.baseUrl ? saved.credential : null)
    if (!credential) throw new Error('AGENT_MODELS_CREDENTIAL_REQUIRED')
    return fetchAgentModels(request.providerKind, request.baseUrl, credential, this.deps.fetch)
  }

  /**
   * Checks that the configuration is still the one the caller's chat binding was made from.
   * Memory upkeep runs through the Gateway as a memory-extract run, so Main keeps no direct model call.
   */
  async assertRevision(revision: string): Promise<void> {
    await this.initialize()
    const captured = this.state
    if (this.closed || this.transitioning || this.errorCode || captured.revision !== revision) throw new Error('AGENT_SETTINGS_TRANSITIONING')
    const active = this.activeOf(captured)
    if (captured.config.mode === 'off' || !await this.hasCredential(active) || !captured.config.model || !this.storageAvailable()) throw new Error('AGENT_SETTINGS_NOT_CONFIGURED')
    if (captured !== this.state || this.closed || this.transitioning) throw new Error('AGENT_SETTINGS_TRANSITIONING')
  }

  /** The saved model endpoint, for resolving which proxy applies to it. */
  async endpoint(): Promise<string> {
    await this.initialize()
    return this.state.config.baseUrl
  }

  /** Identifies the configured model and its original grant without preparing a
   * credential file or starting the provider runtime. Execution still resolves
   * and checks that grant at the session boundary. */
  async runtimeModelIdentity(binding: AgentChatBinding): Promise<AgentRuntimeModelIdentity> {
    await this.initialize()
    const captured = this.state
    if (this.closed || this.transitioning || this.errorCode || captured.revision !== binding.settingsRevision) throw Error(this.errorCode ?? 'AGENT_SETTINGS_TRANSITIONING')
    const { model, providerKind, baseUrl, mode } = captured.config
    const active = this.activeOf(captured)
    const credentialAuthorization = mode !== 'off' && active && active.auth !== 'api-key' && this.chatgpt.prepareRuntimeCredential
      ? await this.chatgpt.authorization(active.id)
      : undefined
    if (captured !== this.state || this.transitioning || this.closed) throw Error('AGENT_SETTINGS_TRANSITIONING')
    return { model, providerKind, baseUrl, ...(credentialAuthorization ? { credentialAuthorization } : {}) }
  }

  async runtimeConfiguration(): Promise<AgentRuntimeConfiguration> {
    await this.initialize()
    if (this.closed || this.transitioning || this.errorCode) throw new Error(this.errorCode ?? 'AGENT_SETTINGS_TRANSITIONING')
    const captured = this.state
    const selectedAccountId = captured.config.mode === 'off' ? null : await this.selectedAccount()
    const history = selectedAccountId && captured.config.memoryScope === 'selected-account' ? await this.historyIdentity(selectedAccountId) : undefined
    if (captured !== this.state || this.transitioning || this.closed) throw new Error('AGENT_SETTINGS_TRANSITIONING')
    const { credential, ...config } = captured.config
    const active = this.activeOf(captured)
    if (config.mode !== 'off' && (!this.storageAvailable() || !await this.hasCredential(active) || !config.model)) throw new Error('AGENT_SETTINGS_NOT_CONFIGURED')
    if (config.mode !== 'off' && config.memoryScope === 'selected-account' && !selectedAccountId) throw new Error('AGENT_SETTINGS_ACCOUNT_REQUIRED')
    let memoryKeyHex: string | undefined
    if (config.mode !== 'off' && config.memoryScope !== 'none') {
      memoryKeyHex = await this.memoryKey()
    }
    // A ChatGPT account's token lasts an hour: the model host reads it from a file Main keeps renewed.
    const chatgpt = config.mode !== 'off' && active !== undefined && active.auth !== 'api-key'
    let credentialFile: string | undefined
    let credentialAuthorization: ChatGptAuthorization | undefined
    if (chatgpt) {
      if (this.chatgpt.prepareRuntimeCredential) {
        const material = await this.chatgpt.prepareRuntimeCredential(active.id, active.providerKind)
        credentialFile = material.credentialFile; credentialAuthorization = material.authorization
      } else credentialFile = await this.chatgpt.prepareTokenFile(active.id)
    }
    else if (config.mode === 'off') await this.chatgpt.disarm()
    if (captured !== this.state || this.transitioning || this.closed) throw new Error('AGENT_SETTINGS_TRANSITIONING')
    const profile = this.activeProfile(captured)
    return { ...config, approvedTools: [...config.approvedTools], revision: captured.revision,
      // Plan-backed requests reject max_output_tokens; the model's own limit applies.
      modelProfile: active?.auth === 'chatgpt' && profile ? withoutOutputLimit(profile) : profile,
      credential: config.mode === 'off' || chatgpt ? '' : credential ?? '', ...(credentialFile ? { credentialFile } : {}), ...(credentialAuthorization ? { credentialAuthorization } : {}), selectedAccountId, ...(history ? { memoryAccountId: history.memoryAccountId } : {}), ...(memoryKeyHex ? { memoryKeyHex } : {}) }
  }

  /** Native-protected history reader: no model host, credentials, external tools or execution. */
  async historyConfiguration(): Promise<AgentRuntimeConfiguration> {
    const binding = await this.chatBinding(true)
    const memoryKeyHex = await this.memoryKey()
    const current = await this.chatBinding(true)
    if (current.runtimeRevision !== binding.runtimeRevision || current.scopeKey !== binding.scopeKey) throw Error('AGENT_CHAT_CONTEXT_CHANGED')
    return { ...AGENT_SETTINGS_DEFAULT, mode: 'off', memoryScope: 'all-local', approvedTools: [],
      model: '', credential: '', memoryKeyHex, revision: binding.runtimeRevision, selectedAccountId: binding.selectedAccountId }
  }

  private memoryKey(): Promise<string> {
    return callAgentSecurity({ op: 'memory-key' })
  }

  // Wrap actual Main-side selection/removal, closing the stop -> switch gap.
  accountSelectionChange<T>(change: () => Promise<T>): Promise<T> {
    return this.serialize(async () => {
      this.transitioning = true
      try { await this.deps.stopGateway(); return await change() }
      finally { this.invalidateSelectedAccount(); this.transitioning = false }
    })
  }

  memoryOperation<T>(requested: unknown, operation: (scope: { kind: 'global' } | { kind: 'account'; value: string }) => Promise<T>): Promise<T> {
    return this.serialize(async () => {
      const config = await this.runtimeConfiguration()
      if (config.mode === 'off' || config.memoryScope === 'none') throw new Error('AGENT_SETTINGS_MEMORY_DISABLED')
      const expected = config.memoryScope === 'all-local' ? { kind: 'global' as const } : { kind: 'account' as const, value: config.memoryAccountId ?? config.selectedAccountId! }
      if (!requested || typeof requested !== 'object' || Array.isArray(requested)) throw new Error('AGENT_SETTINGS_MEMORY_SCOPE_INVALID')
      const scope = requested as Record<string, unknown>
      const matchesValue = scope.value === ('value' in expected ? expected.value : undefined)
        || expected.kind === 'account' && scope.value === config.selectedAccountId
      if (scope.kind !== expected.kind || !matchesValue
        || Object.keys(scope).some(key => !['kind', 'value'].includes(key))) throw new Error('AGENT_SETTINGS_MEMORY_SCOPE_INVALID')
      return operation(expected)
    })
  }

  async chatBinding(readOnly = false): Promise<AgentChatBinding> {
    await this.initialize()
    if (this.closed || this.transitioning || this.errorCode) throw new Error(this.errorCode ?? 'AGENT_SETTINGS_TRANSITIONING')
    const captured = this.state
    const readExternal = async () => {
      try { return await this.deps.externalRevision?.() }
      catch { throw Error('AGENT_SETTINGS_EXTERNAL_UNAVAILABLE') }
    }
    const readAccount = async () => {
      const selected = await this.selectedAccount()
      const history = selected && captured.config.memoryScope === 'selected-account' ? await this.historyIdentity(selected) : undefined
      return { selected, history }
    }
    // Display-only history does not open the model credential owner. For
    // execution, its committed status and the history-scope read can overlap.
    const [external, { selected, history }, credentialConfigured] = await Promise.all([
      readExternal(), readAccount(), !readOnly && this.hasCredential(this.activeOf(captured))
    ])
    if (external !== undefined && (typeof external !== 'string' || !/^[A-Za-z0-9_.-]{1,128}$/.test(external))) throw new Error('AGENT_SETTINGS_EXTERNAL_UNAVAILABLE')
    const runtimeRevision = effectiveRuntimeRevision(captured.revision, external)
    if (captured !== this.state || this.closed || this.transitioning) throw new Error('AGENT_SETTINGS_TRANSITIONING')
    const config = captured.config
    const scope = config.memoryScope === 'all-local' || !selected ? { kind: 'global' as const } : { kind: 'account' as const, value: history?.memoryAccountId ?? selected }
    const profileId = 'alpha.agent.default'
    const scopeKey = agentScopeKey(profileId, scope)
    const contextId = createHash('sha256').update(JSON.stringify({ revision: runtimeRevision, selected, scopeKey, ...(history ? { historyAccounts: history.accountIds } : {}) })).digest('hex')
    return { contextId, scopeKey, profileId, scope, ...(history ? { historyAccountIds: history.accountIds } : {}), mode: config.mode, runtimeRevision, settingsRevision: captured.revision, selectedAccountId: selected,
      toolPolicy: { toolApproval: config.toolApproval, approvedTools: [...config.approvedTools] }, modelProfile: this.activeProfile(captured),
      ...(config.model ? { model: config.model } : {}),
      scopeLabel: config.memoryScope === 'none' ? '本次会话（不使用长期记忆）' : scope.kind === 'global' ? '全部本地账号' : '当前已选账号',
      persistentMemory: config.mode !== 'off' && config.memoryScope !== 'none',
      ready: config.mode !== 'off' && credentialConfigured && Boolean(config.model) && this.storageAvailable() && (config.memoryScope !== 'selected-account' || Boolean(selected)) }
  }

  private async historyIdentity(accountId: string): Promise<AccountHistoryIdentity | undefined> {
    if (!this.deps.accountHistory) return undefined
    const history = await this.deps.accountHistory(accountId)
    if (!history || !Array.isArray(history.accountIds) || history.accountIds.length > 128 || !history.accountIds.includes(accountId)
      || !history.accountIds.includes(history.memoryAccountId) || new Set(history.accountIds).size !== history.accountIds.length
      || history.accountIds.some(id => typeof id !== 'string' || !id || id.length > 256 || id.includes('\0'))) throw Error('AGENT_ACCOUNT_HISTORY_INVALID')
    return { memoryAccountId: history.memoryAccountId, accountIds: [...history.accountIds] }
  }

  privateStateStore(name: string): { load(): Promise<unknown | null>; save(value: unknown): Promise<void> } {
    if (name.length < 2 || name.length > 64 || !/^[a-z][a-z0-9]*(?:[.-][a-z0-9]+)*$/.test(name)
      || ['settings.v1', 'unlock-key.os.v1', 'unlock-key.native.v2'].includes(name) || /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/.test(name)) throw new Error('AGENT_SETTINGS_STATE_NAME_INVALID')
    let store = this.privateStores.get(name)
    if (!store) {
      store = new SecureConfigStore(name, true)
      this.privateStores.set(name, store)
      if (this.privateStores.size > 64) this.privateStores.delete(this.privateStores.keys().next().value!)
    }
    return store
  }

  async shutdown(): Promise<void> {
    this.closed = true
    this.quotaReads.clear()
    this.signIn?.abort()
    await this.operation.catch(() => undefined)
    await this.deps.stopGateway()
    await this.chatgpt.close()
    this.privateStores.clear()
  }

  private serialize<T>(action: () => Promise<T>): Promise<T> {
    const operation = this.operation.catch(() => undefined).then(action)
    this.operation = operation
    return operation
  }

  private async load(): Promise<void> {
    try {
      const raw = await this.store.load()
      if (raw === null) return
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('AGENT_SETTINGS_INVALID')
      const value = raw as Record<string, unknown>
      if (typeof value.revision !== 'string' || !/^[0-9a-f-]{36}$/.test(value.revision)) throw new Error('AGENT_SETTINGS_INVALID')
      if (value.version === 1) {
        // One saved service before the provider list: it becomes the first, active entry.
        if (Object.keys(value).sort().join(',') !== 'config,revision,version') throw new Error('AGENT_SETTINGS_INVALID')
        const config = parseAgentSettingsUpdate(migrateStoredAgentSettings(value.config))
        if (config.credential === undefined) throw new Error('AGENT_SETTINGS_INVALID')
        const provider: StoredProvider = { id: randomUUID(), name: agentProviderName(config.baseUrl), providerKind: config.providerKind, baseUrl: config.baseUrl, model: config.model,
          models: withModel([], config.model), modelSettings: {}, credential: config.credential, auth: 'api-key' }
        const kept = provider.credential || provider.model ? [provider] : []
        this.state = settingsOf(value.revision, generalOf(config), kept, kept[0]?.id ?? null)
        this.version += 1
        return
      }
      if (Object.keys(value).sort().join(',') !== 'activeProviderId,general,providers,revision,version' || value.version !== 2 || !Array.isArray(value.providers) || value.providers.length > MAX_PROVIDERS) throw new Error('AGENT_SETTINGS_INVALID')
      const general = generalOf(parseAgentSettingsUpdate({ ...(migrateStoredAgentSettings(value.general) as object), providerKind: 'openai-chat', baseUrl: AGENT_SETTINGS_DEFAULT.baseUrl, model: '' }))
      const providers = value.providers.map(row => {
        const { id, credential, modelSettings, modelCapabilities: cachedCapabilities, auth, ...rest } = (row ?? {}) as Record<string, unknown>
        if (typeof id !== 'string' || !/^[0-9a-f-]{36}$/.test(id) || (credential !== null && typeof credential !== 'string')) throw new Error('AGENT_SETTINGS_INVALID')
        // Services without `auth` are key services; a ChatGPT account has no key and a fixed address.
        if (auth !== undefined && (credential !== null || (auth === 'chatgpt' ? rest.baseUrl !== AGENT_CHATGPT_BASE_URL || rest.providerKind !== AGENT_CHATGPT_KIND
          : auth === 'google' ? !((rest.baseUrl === GOOGLE_ACCOUNT_BASE_URL && rest.providerKind === GOOGLE_ACCOUNT_KIND) || (rest.baseUrl === AISTUDIO_ORIGIN && rest.providerKind === AISTUDIO_KIND) || (rest.baseUrl === GEMINI_WEB_ORIGIN && rest.providerKind === GEMINI_WEB_KIND)) : true))) throw new Error('AGENT_SETTINGS_INVALID')
        if ((rest.providerKind === AISTUDIO_KIND || rest.providerKind === GEMINI_WEB_KIND) && auth !== 'google') throw Error('AGENT_SETTINGS_INVALID')
        // Services saved before enabled-model lists start with their one model enabled.
        const models = Array.isArray(rest.models) ? rest.models : withModel([], typeof rest.model === 'string' ? rest.model : '')
        const parsed = parseAgentProviderDraft({ ...rest, models, ...(credential ? { credential } : {}) })
        // Services saved before model settings have none: every model uses the recommended values.
        if (modelSettings !== undefined && (!modelSettings || typeof modelSettings !== 'object' || Array.isArray(modelSettings))) throw new Error('AGENT_SETTINGS_INVALID')
        const settings = Object.fromEntries(Object.entries((modelSettings ?? {}) as Record<string, unknown>)
          .filter(([model]) => parsed.models.includes(model)).map(([model, value]) => [model, parseAgentModelSettings(value)]))
        return { id, name: parsed.name, providerKind: parsed.providerKind, baseUrl: parsed.baseUrl, model: parsed.model, models: parsed.models, modelSettings: settings,
          ...(cachedCapabilities && typeof cachedCapabilities === 'object' && !Array.isArray(cachedCapabilities) ? { modelCapabilities: Object.fromEntries(Object.entries(cachedCapabilities)
            .filter(([model]) => parsed.models.includes(model)).map(([model, value]) => [model, endpointModelCapabilities(parsed.providerKind, parsed.baseUrl, modelCapabilities(value))])) } : {}),
          credential: parsed.credential ?? null, auth: auth === 'chatgpt' ? 'chatgpt' as const : auth === 'google' ? 'google' as const : 'api-key' as const }
      })
      if (new Set(providers.map(provider => provider.id)).size !== providers.length || (value.activeProviderId !== null && typeof value.activeProviderId !== 'string')) throw new Error('AGENT_SETTINGS_INVALID')
      this.state = settingsOf(value.revision, general, providers, value.activeProviderId as string | null)
      this.version += 1
    } catch (error) { this.errorCode = typedError(error, 'AGENT_SETTINGS_LOAD_FAILED') }
  }

  private async selectedAccount(): Promise<string | null> {
    const cached = this.accountCache
    if (cached && cached.version === this.accountVersion && Date.now() - cached.at < ACCOUNT_CACHE_MAX_AGE_MS) return cached.value
    const version = this.accountVersion
    if (this.accountRead?.version === version) return this.accountRead.promise
    const promise = this.deps.selectedAccount().then(value => {
      if (value !== null && (typeof value !== 'string' || !/^[A-Za-z0-9_.:-]{1,256}$/.test(value))) throw new Error('AGENT_SETTINGS_ACCOUNT_INVALID')
      if (version !== this.accountVersion) throw new Error('AGENT_SETTINGS_TRANSITIONING')
      this.accountCache = { version, at: Date.now(), value }
      return value
    }).finally(() => { if (this.accountRead?.promise === promise) this.accountRead = null })
    this.accountRead = { version, promise }
    return promise
  }

  /** Called after any change to which account is selected or removed, so the next read asks the Engine again. */
  invalidateSelectedAccount(): void {
    this.accountVersion += 1
    this.accountCache = null
  }

  private storageAvailable(): boolean { try { return this.deps.secretStorageAvailable() } catch { return false } }

}

function withoutOutputLimit(profile: AgentModelProfile): AgentModelProfile {
  const { maxOutputTokens: _limit, ...rest } = profile
  return rest
}

/** Sign-in states as the model-list codes the settings form shows. */
function chatGptModelsError(error: unknown): string {
  const code = error instanceof Error ? error.message : ''
  return /SIGNIN_REQUIRED|PLAN_NOT_ENABLED/.test(code) ? 'AGENT_MODELS_SIGNIN_REQUIRED' : /NETWORK/.test(code) ? 'AGENT_MODELS_REQUEST_FAILED' : 'AGENT_MODELS_AUTH_FAILED'
}

function typedError(error: unknown, fallback: string): string {
  return error instanceof Error && /^AGENT_SETTINGS_[A-Z_]+$/.test(error.message) ? error.message : fallback
}
