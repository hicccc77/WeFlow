export type ExternalMcpTransport = 'stdio' | 'streamable_http'
export type ExternalMcpPhase = 'disabled' | 'disconnected' | 'connecting' | 'connected' | 'failed'
export interface ExternalMcpServerInput {
  id: string
  transport: ExternalMcpTransport
  timeoutMs: number
  url?: string
  allowLoopbackHttp?: boolean
  bearerToken?: string | null
  executable?: string
  args?: string[]
  environment?: Record<string, string>
  secretEnvironment?: Record<string, string> | null
}
export interface ExternalMcpSaveRequest { expectedRevision: string; server: ExternalMcpServerInput }
export interface ExternalMcpAction { id: string; expectedRevision: string }
export interface ExternalMcpEnabledAction extends ExternalMcpAction { enabled: boolean }
export interface ExternalMcpSavedServer { id: string; transport: ExternalMcpTransport; enabled: boolean; credentialConfigured: boolean }
export type ExternalMcpServerDefinition = Omit<ExternalMcpServerInput, 'bearerToken' | 'secretEnvironment'>
export interface ExternalMcpConfiguration {
  revision: string; server: ExternalMcpServerDefinition; credentialConfigured: boolean
}
export interface ExternalMcpConnection {
  id: string; transport: ExternalMcpTransport; phase: ExternalMcpPhase
  generation: string; toolCount: number; errorCode?: string
}
export interface ExternalMcpMetadata {
  revision: string; secretStorageAvailable: boolean; saved: ExternalMcpSavedServer[]
  gatewayPhase: 'stopped' | 'starting' | 'ready' | 'stopping'; connections: ExternalMcpConnection[]; errorCode?: string
}
export interface ExternalMcpTool {
  id: string; description: string; untrusted: true; approvalRequired: true
}
export interface ExternalMcpTools { revision: string; id: string; generation: string; tools: ExternalMcpTool[] }
export interface ExternalMcpSettingsBridge {
  get(): Promise<ExternalMcpMetadata>
  configuration(request: ExternalMcpAction): Promise<ExternalMcpConfiguration>
  save(request: ExternalMcpSaveRequest): Promise<ExternalMcpMetadata>
  setEnabled(request: ExternalMcpEnabledAction): Promise<ExternalMcpMetadata>
  reconnect(request: ExternalMcpAction): Promise<ExternalMcpMetadata>
  remove(request: ExternalMcpAction): Promise<ExternalMcpMetadata>
  tools(request: ExternalMcpAction): Promise<ExternalMcpTools>
}

export const EXTERNAL_MCP_MAX_SERVERS = 16
export const EXTERNAL_MCP_RUNTIME_LIMIT = 16 * 1024
export const EXTERNAL_MCP_REVISION = /^(?:unconfigured|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/
const ID = /^[a-z0-9_]{1,32}$/
const VARIABLE = /^[A-Z0-9_]{1,128}$/
const RESERVED = /^(?:ALPHA_|CODEX_)|^(?:PATH|PATHEXT|SYSTEMROOT|WINDIR|LD_PRELOAD|LD_LIBRARY_PATH|DYLD_INSERT_LIBRARIES|NODE_OPTIONS|PYTHONPATH|PYTHONHOME)$/
function fail(): never { throw new Error('EXTERNAL_MCP_ARGUMENTS_INVALID') }
function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return fail()
  return value as Record<string, unknown>
}
function exact(value: Record<string, unknown>, keys: string[]): void {
  if (Object.keys(value).some(key => !keys.includes(key))) fail()
}
function bytes(value: string): number { return new TextEncoder().encode(value).length }
function variables(value: unknown, secret: boolean): Record<string, string> {
  const entries = record(value)
  if (Object.keys(entries).length > 32) fail()
  const result: Record<string, string> = {}
  for (const [name, item] of Object.entries(entries)) {
    if (!VARIABLE.test(name) || RESERVED.test(name) || typeof item !== 'string' || item.includes('\0')
      || bytes(item) > (secret ? 8192 : 4096) || (secret && (!item || /[\x00-\x1f\x7f-\x9f]/.test(item)))) fail()
    result[name] = item
  }
  return result
}
export function parseExternalMcpServer(value: unknown, platform: string): ExternalMcpServerInput {
  const v = record(value)
  if (typeof v.id !== 'string' || !ID.test(v.id) || !Number.isSafeInteger(v.timeoutMs) || Number(v.timeoutMs) < 100 || Number(v.timeoutMs) > 120_000) fail()
  if (v.transport === 'streamable_http') {
    exact(v, ['id', 'transport', 'timeoutMs', 'url', 'allowLoopbackHttp', 'bearerToken'])
    if (typeof v.url !== 'string' || v.url.length > 4096 || v.url.trim() !== v.url || typeof v.allowLoopbackHttp !== 'boolean') fail()
    let url: URL
    try { url = new URL(v.url) } catch { return fail() }
    const loopback = /^127(?:\.[0-9]{1,3}){3}$/.test(url.hostname) || url.hostname === '[::1]'
    if (url.href.length > 4096 || url.username || url.password || url.search || url.hash || (url.protocol !== 'https:' && !(url.protocol === 'http:' && v.allowLoopbackHttp && loopback))) fail()
    if (v.bearerToken !== undefined && v.bearerToken !== null && (typeof v.bearerToken !== 'string' || !/^[\x21-\x7e]{1,8192}$/.test(v.bearerToken))) fail()
    return { id: v.id, transport: v.transport, timeoutMs: Number(v.timeoutMs), url: url.href,
      allowLoopbackHttp: v.allowLoopbackHttp, ...(v.bearerToken !== undefined ? { bearerToken: v.bearerToken as string | null } : {}) }
  }
  if (v.transport !== 'stdio') fail()
  exact(v, ['id', 'transport', 'timeoutMs', 'executable', 'args', 'environment', 'secretEnvironment'])
  if (typeof v.executable !== 'string' || bytes(v.executable) > 4096 || v.executable.includes('\0')
    || !(platform === 'win32' ? /^[A-Za-z]:[\\/].+\.exe$/i : /^\//).test(v.executable)
    || /(?:^|[\\/])(?:cmd|powershell|pwsh|sh|bash|zsh|fish|dash|ash|ksh)(?:\.exe)?$/i.test(v.executable)) fail()
  if (!Array.isArray(v.args) || v.args.length > 64 || v.args.some(arg => typeof arg !== 'string' || bytes(arg) > 4096 || arg.includes('\0'))) fail()
  const environment = variables(v.environment, false)
  const secretEnvironment = v.secretEnvironment === undefined ? undefined : v.secretEnvironment === null ? null : variables(v.secretEnvironment, true)
  if (Object.keys(environment).length + Object.keys(secretEnvironment ?? {}).length > 32 || Object.keys(secretEnvironment ?? {}).some(key => Object.hasOwn(environment, key))) fail()
  return { id: v.id, transport: v.transport, timeoutMs: Number(v.timeoutMs), executable: v.executable,
    args: [...v.args] as string[], environment, ...(secretEnvironment !== undefined ? { secretEnvironment } : {}) }
}
export function parseExternalMcpAction(value: unknown, enabled = false): ExternalMcpAction & { enabled?: boolean } {
  const v = record(value)
  exact(v, enabled ? ['id', 'expectedRevision', 'enabled'] : ['id', 'expectedRevision'])
  if (typeof v.id !== 'string' || !ID.test(v.id) || typeof v.expectedRevision !== 'string' || !EXTERNAL_MCP_REVISION.test(v.expectedRevision)
    || (enabled && typeof v.enabled !== 'boolean')) fail()
  return { id: v.id, expectedRevision: v.expectedRevision, ...(enabled ? { enabled: v.enabled as boolean } : {}) }
}
export function parseExternalMcpSave(value: unknown, platform: string): ExternalMcpSaveRequest {
  const v = record(value)
  exact(v, ['expectedRevision', 'server'])
  if (typeof v.expectedRevision !== 'string' || !EXTERNAL_MCP_REVISION.test(v.expectedRevision)) fail()
  return { expectedRevision: v.expectedRevision, server: parseExternalMcpServer(v.server, platform) }
}
