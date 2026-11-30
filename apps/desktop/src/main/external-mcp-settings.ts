import { randomUUID } from 'node:crypto'
import type { PersonaGatewayConnection, PersonaGatewayStatus } from './persona-gateway.ts'
import {
  EXTERNAL_MCP_MAX_SERVERS, EXTERNAL_MCP_REVISION, EXTERNAL_MCP_RUNTIME_LIMIT,
  parseExternalMcpAction, parseExternalMcpSave, parseExternalMcpServer,
  type ExternalMcpConfiguration, type ExternalMcpConnection, type ExternalMcpMetadata, type ExternalMcpServerInput, type ExternalMcpTools,
} from '../shared/external-mcp-settings.ts'

export interface ExternalMcpRuntimeConfiguration { revision: string; payload: string }
interface StoredServer { enabled: boolean; server: ExternalMcpServerInput }
interface Stored { version: 1; revision: string; servers: StoredServer[] }
type Guard = () => Promise<void>
interface Dependencies {
  platform?: NodeJS.Platform
  store: { load(): Promise<unknown | null>; save(value: unknown): Promise<void> }
  secretStorageAvailable(): boolean
  stopGateway(): Promise<void>
  startGateway(): Promise<PersonaGatewayConnection>
  gatewayStatus(): PersonaGatewayStatus
  currentGateway(): PersonaGatewayConnection | null
  confirm(action: 'enable' | 'reconnect', summary: { id: string; transport: string; destination: string }): Promise<boolean>
  fetch?: typeof fetch
}

// Both configuration and secret values stay in Main and its encrypted store.
// Metadata contains saved flags separately from actual authenticated Gateway state.
export class ExternalMcpSettingsService {
  private readonly deps: Dependencies
  /** Moves on every change to the servers; the Gateway keys its cached runtime configuration on it. */
  private version = 0
  private state: Stored = { version: 1, revision: 'unconfigured', servers: [] }
  private loading: Promise<void> | null = null
  private operation: Promise<unknown> = Promise.resolve()
  private transitioning = false
  private closed = false
  private epoch = 0
  private storageError?: string
  private operationError?: string
  private stopUnconfirmed = false
  private pendingMutations = 0

  constructor(deps: Dependencies) { this.deps = deps }
  initialize(): Promise<void> { return this.loading ??= this.load() }
  invalidateRuntime(): void { this.epoch++ }
  configurationVersion(): number {
    return this.version
  }

  async runtimeRevision(): Promise<string> {
    await this.initialize()
    this.requireRuntime()
    return this.state.revision
  }
  async runtimeConfiguration(): Promise<ExternalMcpRuntimeConfiguration> {
    await this.initialize()
    this.requireRuntime()
    return { revision: this.state.revision, payload: runtimePayload(this.state) }
  }
  get(): Promise<ExternalMcpMetadata> { return this.metadata() }
  async configuration(value: unknown): Promise<ExternalMcpConfiguration> {
    const request = parseExternalMcpAction(value)
    await this.initialize()
    this.requireRuntime()
    if (this.pendingMutations) throw new Error('EXTERNAL_MCP_TRANSITIONING')
    if (request.expectedRevision !== this.state.revision) throw new Error('EXTERNAL_MCP_REVISION_CONFLICT')
    const { server } = requireServer(this.state, request.id)
    // Explicit allowlist: no credential value (or private variable names) crosses
    // this editing endpoint. Arrays/maps are copied so callers cannot alter state.
    return { revision: this.state.revision,
      credentialConfigured: Boolean(server.bearerToken || Object.keys(server.secretEnvironment ?? {}).length),
      server: { id: server.id, transport: server.transport, timeoutMs: server.timeoutMs,
        ...(server.transport === 'streamable_http'
          ? { url: server.url, allowLoopbackHttp: server.allowLoopbackHttp }
          : { executable: server.executable, args: [...server.args ?? []], environment: { ...server.environment } }) } }
  }
  private async metadata(insideMutation = false): Promise<ExternalMcpMetadata> {
    await this.initialize()
    const snapshot = this.state, epoch = this.epoch
    const available = this.storageAvailable()
    const result: ExternalMcpMetadata = {
      revision: snapshot.revision, secretStorageAvailable: available,
      saved: snapshot.servers.map(({ enabled, server }) => ({ id: server.id, transport: server.transport, enabled,
        credentialConfigured: Boolean(server.bearerToken || Object.keys(server.secretEnvironment ?? {}).length) })),
      gatewayPhase: this.deps.gatewayStatus().state, connections: [],
      ...(this.storageError || this.operationError ? { errorCode: this.storageError ?? this.operationError } : !available ? { errorCode: 'EXTERNAL_MCP_SECRET_STORAGE_UNAVAILABLE' } : {}),
    }
    if (this.transitioning || (!insideMutation && this.pendingMutations)) { result.errorCode = 'EXTERNAL_MCP_TRANSITIONING'; return result }
    const connection = this.deps.currentGateway()
    if (!connection || this.storageError || !available || this.stopUnconfirmed) return result
    try {
      const value = object(await this.request(connection, '/api/v1/private/external-mcp/connections'))
      this.current(snapshot, epoch)
      if (!insideMutation && this.pendingMutations) throw new Error('EXTERNAL_MCP_RESPONSE_STALE')
      if (Object.keys(value).sort().join(',') !== 'connections,revision' || value.revision !== snapshot.revision || !Array.isArray(value.connections)
        || value.connections.length !== snapshot.servers.length) throw new Error('EXTERNAL_MCP_RESPONSE_INVALID')
      const seen = new Set<string>()
      result.connections = value.connections.map(item => {
        const state = parseConnection(item)
        const saved = snapshot.servers.find(entry => entry.server.id === state.id)
        if (!saved || saved.server.transport !== state.transport || seen.has(state.id)) throw new Error('EXTERNAL_MCP_RESPONSE_INVALID')
        seen.add(state.id)
        return state
      })
    } catch (error) { result.errorCode = code(error, 'EXTERNAL_MCP_STATUS_UNAVAILABLE'); result.connections = [] }
    return result
  }
  save(value: unknown, guard: Guard): Promise<ExternalMcpMetadata> {
    const request = parseExternalMcpSave(value, this.deps.platform ?? process.platform)
    return this.mutate(request.expectedRevision, guard, async current => {
      const previous = current.servers.find(entry => entry.server.id === request.server.id)
      if (!previous && current.servers.length >= EXTERNAL_MCP_MAX_SERVERS) throw new Error('EXTERNAL_MCP_CAPACITY')
      const same = previous && sameDestination(previous.server, request.server)
      const server = { ...request.server }
      if (server.transport === 'streamable_http') server.bearerToken = server.bearerToken === undefined ? (same ? previous!.server.bearerToken ?? null : null) : server.bearerToken
      else server.secretEnvironment = server.secretEnvironment === undefined ? (same ? previous!.server.secretEnvironment ?? null : null) : server.secretEnvironment
      // A new or replaced definition is saved paused. Enabling is a separate,
      // native-confirmed action, never a caller-controlled bit on save.
      return current.servers.filter(entry => entry.server.id !== server.id).concat({ enabled: false, server })
    })
  }
  setEnabled(value: unknown, guard: Guard): Promise<ExternalMcpMetadata> {
    const request = parseExternalMcpAction(value, true)
    return this.mutate(request.expectedRevision, guard, async current => {
      const selected = requireServer(current, request.id)
      if (selected.enabled === request.enabled) return current.servers
      if (request.enabled && !selected.enabled) {
        if (!await this.deps.confirm('enable', confirmation(selected.server))) throw new Error('EXTERNAL_MCP_USER_CANCELED')
        await guard()
      }
      return current.servers.map(entry => entry === selected ? { ...entry, enabled: request.enabled! } : entry)
    })
  }
  reconnect(value: unknown, guard: Guard): Promise<ExternalMcpMetadata> {
    const request = parseExternalMcpAction(value)
    return this.mutate(request.expectedRevision, guard, async current => {
      const selected = requireServer(current, request.id)
      if (!selected.enabled) throw new Error('EXTERNAL_MCP_DISABLED')
      if (!await this.deps.confirm('reconnect', confirmation(selected.server))) throw new Error('EXTERNAL_MCP_USER_CANCELED')
      await guard()
      return [...current.servers]
    })
  }
  remove(value: unknown, guard: Guard): Promise<ExternalMcpMetadata> {
    const request = parseExternalMcpAction(value)
    return this.mutate(request.expectedRevision, guard, async current => {
      requireServer(current, request.id)
      return current.servers.filter(entry => entry.server.id !== request.id)
    })
  }
  async tools(value: unknown): Promise<ExternalMcpTools> {
    const request = parseExternalMcpAction(value)
    await this.initialize()
    this.requireRuntime()
    if (this.pendingMutations) throw new Error('EXTERNAL_MCP_TRANSITIONING')
    const snapshot = this.state, epoch = this.epoch
    if (request.expectedRevision !== snapshot.revision) throw new Error('EXTERNAL_MCP_REVISION_CONFLICT')
    requireServer(snapshot, request.id)
    const connection = this.deps.currentGateway()
    if (!connection) throw new Error('EXTERNAL_MCP_NOT_CONNECTED')
    const response = object(await this.request(connection, `/api/v1/private/external-mcp/connections/${request.id}/tools`))
    this.current(snapshot, epoch)
    if (Object.keys(response).sort().join(',') !== 'generation,id,revision,tools' || response.revision !== snapshot.revision || response.id !== request.id
      || typeof response.generation !== 'string' || !uuid(response.generation) || !Array.isArray(response.tools) || response.tools.length > 64) throw new Error('EXTERNAL_MCP_RESPONSE_INVALID')
    const names = new Set<string>()
    const tools = response.tools.map(item => {
      const tool = object(item)
      if (Object.keys(tool).sort().join(',') !== 'approval_required,description,id,untrusted' || typeof tool.id !== 'string'
        || !new RegExp(`^mcp\\.${request.id}\\.[0-9a-f]{32}$`).test(tool.id) || names.has(tool.id)
        || typeof tool.description !== 'string' || tool.description.length > 4096 || this.containsSecret(tool.description) || tool.untrusted !== true || tool.approval_required !== true) throw new Error('EXTERNAL_MCP_RESPONSE_INVALID')
      names.add(tool.id)
      return { id: tool.id, description: tool.description, untrusted: true as const, approvalRequired: true as const }
    })
    return { revision: snapshot.revision, id: request.id, generation: response.generation, tools }
  }
  async shutdown(): Promise<void> {
    this.closed = true; this.invalidateRuntime()
    await this.operation.catch(() => undefined)
    await this.deps.stopGateway()
    this.state = { version: 1, revision: this.state.revision, servers: [] }
    this.version += 1
  }
  private mutate(expectedRevision: string, guard: Guard, change: (current: Stored) => Promise<StoredServer[]>): Promise<ExternalMcpMetadata> {
    this.pendingMutations++
    const operation = this.operation.catch(() => undefined).then(async () => {
      await this.initialize(); await guard()
      if (this.closed || this.storageError) throw new Error(this.storageError ?? 'EXTERNAL_MCP_CLOSED')
      if (!this.storageAvailable()) throw new Error('EXTERNAL_MCP_SECRET_STORAGE_UNAVAILABLE')
      if (expectedRevision !== this.state.revision) throw new Error('EXTERNAL_MCP_REVISION_CONFLICT')
      const current = this.state
      const servers = await change(current)
      await guard()
      if (servers === current.servers) return this.metadata(true)
      const candidate: Stored = { version: 1, revision: randomUUID(), servers }
      runtimePayload(candidate) // Enforce private environment bound before side effects.
      const restart = this.deps.gatewayStatus().state !== 'stopped' || servers.some(entry => entry.enabled)
      this.transitioning = true; this.invalidateRuntime()
      try {
        try { await this.deps.stopGateway(); this.stopUnconfirmed = false }
        catch { this.stopUnconfirmed = true; throw new Error('EXTERNAL_MCP_GATEWAY_STOP_UNCONFIRMED') }
        await guard()
        await this.deps.store.save(candidate)
        this.state = candidate; this.version += 1; this.operationError = undefined
      } catch (error) { this.operationError = code(error, 'EXTERNAL_MCP_SAVE_FAILED'); throw new Error(this.operationError) }
      finally { this.transitioning = false }
      if (restart) {
        try { await guard(); await this.deps.startGateway(); await guard() }
        catch (error) { this.operationError = code(error, 'EXTERNAL_MCP_GATEWAY_START_FAILED') }
      }
      return this.metadata(true)
    }).finally(() => { this.pendingMutations-- })
    this.operation = operation
    return operation
  }
  private requireRuntime(): void {
    if (this.closed || this.transitioning || this.storageError || this.stopUnconfirmed) throw new Error(this.storageError ?? (this.stopUnconfirmed ? 'EXTERNAL_MCP_GATEWAY_STOP_UNCONFIRMED' : 'EXTERNAL_MCP_TRANSITIONING'))
    if (this.state.servers.length && !this.storageAvailable()) throw new Error('EXTERNAL_MCP_SECRET_STORAGE_UNAVAILABLE')
  }
  private storageAvailable(): boolean { try { return this.deps.secretStorageAvailable() } catch { return false } }
  private containsSecret(value: string): boolean {
    return this.state.servers.some(({ server }) => [server.bearerToken, ...Object.values(server.secretEnvironment ?? {})]
      .some(secret => typeof secret === 'string' && secret.length > 0 && value.includes(secret)))
  }
  private current(snapshot: Stored, epoch: number): void {
    if (this.state !== snapshot || this.epoch !== epoch || this.closed || this.transitioning) throw new Error('EXTERNAL_MCP_RESPONSE_STALE')
  }
  private async load(): Promise<void> {
    try {
      const raw = await this.deps.store.load()
      if (raw === null) return
      const value = object(raw)
      if (Object.keys(value).sort().join(',') !== 'revision,servers,version' || value.version !== 1 || typeof value.revision !== 'string' || !EXTERNAL_MCP_REVISION.test(value.revision)
        || !Array.isArray(value.servers) || value.servers.length > EXTERNAL_MCP_MAX_SERVERS) throw new Error('EXTERNAL_MCP_STORE_INVALID')
      const ids = new Set<string>()
      const servers = value.servers.map(item => {
        const stored = object(item)
        if (Object.keys(stored).sort().join(',') !== 'enabled,server' || typeof stored.enabled !== 'boolean') throw new Error('EXTERNAL_MCP_STORE_INVALID')
        const server = parseExternalMcpServer(stored.server, this.deps.platform ?? process.platform)
        if (ids.has(server.id)) throw new Error('EXTERNAL_MCP_STORE_INVALID')
        ids.add(server.id)
        return { enabled: stored.enabled, server }
      })
      const state: Stored = { version: 1, revision: value.revision, servers }
      if (state.revision === 'unconfigured' ? servers.length > 0 : !uuid(state.revision)) throw new Error('EXTERNAL_MCP_STORE_INVALID')
      runtimePayload(state)
      this.state = state
      this.version += 1
    } catch { this.storageError = 'EXTERNAL_MCP_STORE_UNAVAILABLE' }
  }
  private async request(connection: PersonaGatewayConnection, path: string): Promise<unknown> {
    const url = new URL(connection.baseUrl)
    if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || !url.port || url.username || url.password || url.search || url.hash) throw new Error('EXTERNAL_MCP_GATEWAY_INVALID')
    const response = await (this.deps.fetch ?? fetch)(new URL(path, url), { headers: { Authorization: `Bearer ${connection.bearerToken}` }, redirect: 'error', signal: AbortSignal.timeout(5000) })
    if (!response.ok || !response.headers.get('content-type')?.startsWith('application/json') || Number(response.headers.get('content-length') ?? '0') > 512 * 1024) throw new Error('EXTERNAL_MCP_STATUS_UNAVAILABLE')
    const reader = response.body?.getReader()
    if (!reader) throw new Error('EXTERNAL_MCP_RESPONSE_INVALID')
    const chunks: Uint8Array[] = []; let size = 0
    try { for (;;) { const part = await reader.read(); if (part.done) break; size += part.value.byteLength; if (size > 512 * 1024) throw new Error('EXTERNAL_MCP_RESPONSE_INVALID'); chunks.push(part.value) } }
    finally { await reader.cancel().catch(() => undefined) }
    try { return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown } catch { throw new Error('EXTERNAL_MCP_RESPONSE_INVALID') }
  }
}

function object(value: unknown): Record<string, unknown> { if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('EXTERNAL_MCP_RESPONSE_INVALID'); return value as Record<string, unknown> }
function uuid(value: string): boolean { return value !== '00000000-0000-0000-0000-000000000000' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value) }
function code(error: unknown, fallback: string): string { return error instanceof Error && /^EXTERNAL_MCP_[A-Z_]+$/.test(error.message) ? error.message : fallback }
function requireServer(value: Stored, id: string): StoredServer { const selected = value.servers.find(entry => entry.server.id === id); if (!selected) throw new Error('EXTERNAL_MCP_NOT_FOUND'); return selected }
function sameDestination(a: ExternalMcpServerInput, b: ExternalMcpServerInput): boolean { const { bearerToken: _a, secretEnvironment: _b, ...left } = a; const { bearerToken: _c, secretEnvironment: _d, ...right } = b; return JSON.stringify(left) === JSON.stringify(right) }
function confirmation(server: ExternalMcpServerInput) { return { id: server.id, transport: server.transport, destination: server.transport === 'streamable_http' ? server.url! : `${server.executable!}\n参数：${JSON.stringify(server.args ?? [])}` } }
function runtimePayload(state: Stored): string {
  const payload = JSON.stringify({ schema_version: 1, revision: state.revision, servers: state.servers.map(({ enabled, server }) => {
    const config = { id: server.id, enabled, timeout_ms: server.timeoutMs, transport: server.transport === 'streamable_http'
      ? { kind: 'streamable_http', url: server.url, allow_loopback_http: server.allowLoopbackHttp, ...(server.bearerToken ? { bearer_env: 'MCP_DESKTOP_BEARER' } : {}) }
      : { kind: 'stdio', executable: server.executable, args: server.args, environment: server.environment,
        secret_environment: Object.fromEntries(Object.keys(server.secretEnvironment ?? {}).map((name, index) => [name, `MCP_DESKTOP_SECRET_${index}`])) } }
    return { config, credentials: { bearer_token: enabled ? server.bearerToken ?? null : null, secret_environment: enabled ? server.secretEnvironment ?? {} : {} } }
  }) })
  if (Buffer.byteLength(payload, 'utf8') > EXTERNAL_MCP_RUNTIME_LIMIT) throw new Error('EXTERNAL_MCP_RUNTIME_TOO_LARGE')
  return payload
}
function parseConnection(value: unknown): ExternalMcpConnection {
  const v = object(value)
  if (Object.keys(v).sort().join(',') !== 'error_code,generation,server_id,state,tool_count,transport' || typeof v.server_id !== 'string' || !/^[a-z0-9_]{1,32}$/.test(v.server_id)
    || !['stdio', 'streamable_http'].includes(String(v.transport)) || !['disabled', 'disconnected', 'connecting', 'connected', 'failed'].includes(String(v.state))
    || typeof v.generation !== 'string' || !uuid(v.generation) || !Number.isSafeInteger(v.tool_count) || Number(v.tool_count) < 0 || Number(v.tool_count) > 64
    || (v.error_code !== null && (typeof v.error_code !== 'string' || !/^external_mcp\.[a-z_]+$/.test(v.error_code)))) throw new Error('EXTERNAL_MCP_RESPONSE_INVALID')
  return { id: v.server_id, transport: v.transport as ExternalMcpConnection['transport'], phase: v.state as ExternalMcpConnection['phase'], generation: v.generation, toolCount: Number(v.tool_count), ...(v.error_code ? { errorCode: String(v.error_code) } : {}) }
}
