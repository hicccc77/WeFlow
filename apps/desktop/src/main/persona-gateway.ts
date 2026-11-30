import { spawn, type ChildProcess } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import { lstat, mkdir, readFile, rename, rm } from 'node:fs/promises'
import { basename, isAbsolute, join, relative, resolve } from 'node:path'
import type { AgentRuntimeConfiguration } from './agent-settings.ts'
import type { ExternalMcpRuntimeConfiguration } from './external-mcp-settings.ts'
import { effectiveRuntimeRevision } from './runtime-settings-revision.ts'
import { diagnosticEvent, diagnosticLine, DIAGNOSTIC_SCHEMA } from './diagnostic-event.ts'

const READY_SCHEMA = 'alpha.gateway.ready.v1'
/** A ready Gateway re-checks its configuration at most this often, even when nothing has moved, so a lock is still noticed promptly. */
const CONFIGURATION_MAX_AGE_MS = 2_000
const READY_FILE_LIMIT = 1024
const DEFAULT_STARTUP_TIMEOUT_MS = 8_000
const DEFAULT_SHUTDOWN_TIMEOUT_MS = 2_000
const POLL_INTERVAL_MS = 25

export type PersonaGatewayState = 'stopped' | 'starting' | 'ready' | 'stopping'

export interface PersonaGatewayConnection {
  baseUrl: string
  bearerToken: string
  // Main-only binding. Renderer gets neither these fields nor this connection.
  configurationRevision?: string
  selectedAccountId?: string | null
}

export interface PersonaGatewayStatus {
  state: PersonaGatewayState
  baseUrl?: string
}

export interface PersonaGatewayOptions {
  /** Independently check the frozen session owner's gates before Run recovery. */
  desktopBootstrapBarrier?: boolean
  /** A separate SNS-only listener: no Agent settings, model host, memory or MCP. */
  mediaOnly?: boolean
  /** Dedicated native-protected history listener; the server rejects every other route. */
  readOnlyHistory?: boolean
  userDataPath: string
  /** One queue owner per isolated session; conversation memory stays in userData. */
  executionRoot?: string
  /** A pinned image's Worker, never a watched build-output path. */
  agentHostPath?: string
  resourcesPath?: string
  workspaceRoot?: string
  /** Explicit development bundle; packaged apps always use their bundled server. */
  developmentServerPath?: string
  startupTimeoutMs?: number
  shutdownTimeoutMs?: number
  platform?: NodeJS.Platform
  /** The downloaded local transcription runtime, when this build has one. */
  transcriptionWorker?: () => string | null
  mediaCacheRoot?: () => string
  desktopEngineBridge?: () => Promise<{ address: string; token: string }>
  messagePushEnabled?: () => boolean
  /** Origin that outside callers use for media links (the public HTTP API port), if any. */
  mediaPublicBaseUrl?: () => string | undefined
  agentConfiguration?: () => Promise<AgentRuntimeConfiguration>
  /** Moves whenever what agentConfiguration and externalMcpRuntimeConfiguration return could change; cheap to read. */
  configurationVersion?: () => string
  externalMcpRuntimeConfiguration?: () => Promise<ExternalMcpRuntimeConfiguration>
  /** Applies the AI proxy setting for requests to the model endpoint `baseUrl`. */
  agentProxyEnvironment?: (baseUrl: string, environment: NodeJS.ProcessEnv) => Promise<NodeJS.ProcessEnv>
}

export type PersonaGatewayErrorCode =
  | 'persona_gateway.configuration_invalid'
  | 'persona_gateway.execution_root_invalid'
  | 'persona_gateway.binary_not_found'
  | 'persona_gateway.agent_host_not_found'
  | 'persona_gateway.spawn_failed'
  | 'persona_gateway.ready_timeout'
  | 'persona_gateway.ready_invalid'
  | 'persona_gateway.exited_before_ready'
  | 'persona_gateway.agent_configuration_unavailable'
  | 'persona_gateway.configuration_changed'
  | 'persona_gateway.shutdown_timeout'

export class PersonaGatewayError extends Error {
  readonly code: PersonaGatewayErrorCode

  constructor(code: PersonaGatewayErrorCode, message: string) {
    super(message)
    this.name = 'PersonaGatewayError'
    this.code = code
  }
}

interface ReadySnapshot {
  bytes: Buffer
  modifiedAtMs: number
}

interface GatewayChild {
  readonly pid?: number
  readonly stderr: NodeJS.ReadableStream | null
  once(event: 'exit', listener: (code: number | null, signal: NodeJS.Signals | null) => void): this
  once(event: 'error', listener: (error: Error) => void): this
  kill(signal?: NodeJS.Signals | number): boolean
}

interface GatewayDependencies {
  exists(path: string): boolean
  mkdir(path: string): Promise<void>
  remove(path: string): Promise<void>
  rename(from: string, to: string): Promise<void>
  readReady(path: string): Promise<ReadySnapshot | null>
  spawn(executable: string, cwd: string, environment: NodeJS.ProcessEnv): GatewayChild
  randomBearer(): string
  environment(): NodeJS.ProcessEnv
  executablePath(): string
  now(): number
  sleep(milliseconds: number): Promise<void>
  diagnostic(code: string, summary: string): void
}

interface ManagedGateway {
  child: GatewayChild
  readyPath: string
  exit: Promise<void>
  exited: boolean
  termination?: Promise<void>
}

interface RuntimeSnapshot { agent?: AgentRuntimeConfiguration; external?: ExternalMcpRuntimeConfiguration }
function configurationKey(snapshot: RuntimeSnapshot): string {
  return `${effectiveRuntimeRevision(snapshot.agent?.revision ?? '', snapshot.external?.revision)}\0${snapshot.agent?.selectedAccountId ?? ''}\0${snapshot.agent?.memoryAccountId ?? ''}`
}

interface ResolvedPaths {
  userData: string
  gatewayRoot: string
  readyFile: string
  runDatabase: string
  agentMemoryRoot: string
  agentMemoryDatabase: string
  legacyHelloEnvelope: string
  server: string
  agentHost: string
}

export class PersonaGatewayService {
  private readonly options: PersonaGatewayOptions
  private readonly dependencies: GatewayDependencies
  private starting: Promise<PersonaGatewayConnection> | null = null
  private managed: ManagedGateway | null = null
  private connection: PersonaGatewayConnection | null = null
  /** The configuration version the last full check ran at, and when it ran. */
  private snapshotVersion: string | null = null
  private snapshotAt = 0
  private stopping: Promise<void> | null = null
  private lifecycleEpoch = 0
  private stopRequested = false
  private agentRevision = ''
  private configurationOperation: Promise<unknown> = Promise.resolve()
  private pendingConfiguration: { epoch: number; promise: Promise<PersonaGatewayConnection> } | null = null

  constructor(options: PersonaGatewayOptions, dependencies: Partial<GatewayDependencies> = {}) {
    if (options.mediaOnly && (options.readOnlyHistory || options.agentConfiguration || options.externalMcpRuntimeConfiguration
      || options.configurationVersion || options.agentProxyEnvironment || options.desktopEngineBridge || options.desktopBootstrapBarrier)) {
      throw new PersonaGatewayError('persona_gateway.configuration_invalid', 'Media listener cannot depend on Agent configuration')
    }
    this.options = { ...options }
    this.dependencies = { ...defaultDependencies, ...dependencies }
    boundedTimeout(options.startupTimeoutMs, DEFAULT_STARTUP_TIMEOUT_MS, 500, 30_000)
    boundedTimeout(options.shutdownTimeoutMs, DEFAULT_SHUTDOWN_TIMEOUT_MS, 250, 10_000)
  }

  status(): PersonaGatewayStatus {
    if (this.connection) return { state: 'ready', baseUrl: this.connection.baseUrl }
    if (this.stopping || (this.stopRequested && this.managed && !this.managed.exited)) return { state: 'stopping' }
    if (this.starting) return { state: 'starting' }
    return { state: 'stopped' }
  }

  currentConnection(): PersonaGatewayConnection | null { return this.connection ? { ...this.connection } : null }

  /** HTTP data routes check access at every request/bridge boundary themselves.
   * Re-reading Agent settings on a timer here adds unrelated account queries to
   * each data read. Version changes and process/stop invalidation still apply;
   * Agent execution continues to use getOrStart's full configuration checks.
   */
  getOrStartForData(): Promise<PersonaGatewayConnection> {
    const version = this.options.configurationVersion?.()
    if (this.connection && version !== undefined && version === this.snapshotVersion) return Promise.resolve({ ...this.connection })
    return this.getOrStart()
  }

  async getOrStart(): Promise<PersonaGatewayConnection> {
    const epoch = this.lifecycleEpoch
    if (!this.options.agentConfiguration && !this.options.externalMcpRuntimeConfiguration) return this.startConfigured({}, epoch)
    const version = this.options.configurationVersion?.()
    if (version !== undefined && this.connection && version === this.snapshotVersion && this.dependencies.now() - this.snapshotAt < CONFIGURATION_MAX_AGE_MS) {
      return { ...this.connection }
    }
    // Callers that arrive while a configuration check is running share its result instead of queueing another.
    const pending = this.pendingConfiguration
    if (pending?.epoch === epoch) return pending.promise
    const operation = this.configurationOperation.catch(() => undefined).then(async () => {
      this.requireEpoch(epoch)
      let snapshot: RuntimeSnapshot
      try { snapshot = await this.runtimeSnapshot() }
      catch {
        await this.halt()
        throw new PersonaGatewayError('persona_gateway.agent_configuration_unavailable', 'Agent configuration is unavailable')
      }
      this.requireEpoch(epoch)
      const revision = configurationKey(snapshot)
      if (revision !== this.agentRevision) {
        await this.halt()
        this.requireEpoch(epoch)
        this.agentRevision = revision
      }
      const connection = await this.startConfigured(snapshot, epoch)
      this.snapshotVersion = version ?? null
      this.snapshotAt = this.dependencies.now()
      return connection
    })
    this.configurationOperation = operation
    const promise = operation.finally(() => {
      if (this.pendingConfiguration?.promise === promise) this.pendingConfiguration = null
    })
    this.pendingConfiguration = { epoch, promise }
    return promise
  }

  private async startConfigured(snapshot: RuntimeSnapshot, epoch: number): Promise<PersonaGatewayConnection> {
    this.requireEpoch(epoch)
    if (this.stopping) await this.stopping
    this.requireEpoch(epoch)
    if (this.connection) return { ...this.connection }
    if (this.starting) return this.starting
    if (this.managed && !this.managed.exited) await this.halt()
    this.requireEpoch(epoch)
    this.stopRequested = false
    const start = this.startOnce(snapshot, epoch)
    this.starting = start
    try {
      return await start
    } catch (error) {
      if (error instanceof PersonaGatewayError) this.dependencies.diagnostic(error.code, 'Assistant service did not start')
      else {
        const code = error instanceof Error && /^[A-Z_]{3,80}$/.test(error.message)
          ? error.message : 'AGENT_SERVICE_START_FAILED'
        this.dependencies.diagnostic('persona_gateway.start_rejected', code)
      }
      throw error
    } finally {
      if (this.starting === start) this.starting = null
    }
  }

  stop(): Promise<void> {
    this.lifecycleEpoch++
    return this.halt()
  }

  private halt(): Promise<void> {
    this.stopRequested = true
    this.connection = null
    if (this.stopping) return this.stopping
    const operation = this.stopOnce().finally(() => { if (this.stopping === operation) this.stopping = null })
    this.stopping = operation
    return operation
  }

  private async stopOnce(): Promise<void> {
    let managed = this.managed
    if (managed) await this.terminate(managed)
    if (this.starting) await this.starting.catch(() => undefined)
    managed = this.managed
    this.connection = null
    if (managed && !managed.exited) await this.terminate(managed)
    // A timeout must retain ownership. Otherwise the next call could start a
    // second Gateway while the old process still owns external MCP children.
    if (this.managed === managed && managed?.exited) this.managed = null
    if (managed) await ignoreMissing(() => this.dependencies.remove(managed.readyPath))
  }

  private async runtimeSnapshot(): Promise<RuntimeSnapshot> {
    const [agent, external] = await Promise.all([this.options.agentConfiguration?.(), this.options.externalMcpRuntimeConfiguration?.()])
    return { agent, external }
  }

  /**
   * Windows builds before 2026-10-07 sealed Agent memory with a Windows Hello
   * key, which asked for verification on every start. That store cannot be
   * read with the software key, so it is set aside (not deleted) once.
   */
  private async retireHelloSealedMemory(paths: ResolvedPaths): Promise<void> {
    if (!this.dependencies.exists(paths.legacyHelloEnvelope)) return
    const target = resolve(paths.agentMemoryRoot, `windows-hello-legacy-${this.dependencies.now()}`)
    await this.dependencies.mkdir(target)
    for (const suffix of ['', '-wal', '-shm']) {
      const source = `${paths.agentMemoryDatabase}${suffix}`
      if (this.dependencies.exists(source)) await this.dependencies.rename(source, resolve(target, basename(source)))
    }
    await this.dependencies.rename(paths.legacyHelloEnvelope, resolve(target, basename(paths.legacyHelloEnvelope)))
  }

  private requireEpoch(epoch: number): void {
    if (this.lifecycleEpoch !== epoch) throw new PersonaGatewayError('persona_gateway.configuration_changed', 'Gateway configuration changed before startup')
  }

  private async startOnce(snapshot: RuntimeSnapshot, epoch: number): Promise<PersonaGatewayConnection> {
    const { agent: config, external } = snapshot
    const paths = resolvePaths(this.options, this.dependencies.exists)
    await this.dependencies.mkdir(paths.gatewayRoot)
    if (config && config.mode !== 'off' && config.memoryScope !== 'none') {
      await this.dependencies.mkdir(paths.agentMemoryRoot)
      await this.retireHelloSealedMemory(paths)
    }
    await ignoreMissing(() => this.dependencies.remove(paths.readyFile))
    const bearerToken = this.dependencies.randomBearer()
    if (!isVisibleAscii(bearerToken) || bearerToken.length < 32 || bearerToken.length > 256) {
      throw new PersonaGatewayError(
        'persona_gateway.configuration_invalid',
        'generated bearer token is outside its bound',
      )
    }
    const inherited: NodeJS.ProcessEnv = { ...this.dependencies.environment() }
    // The agent worker inherits this environment; its fetch follows the AI proxy setting.
    const environment = config && config.mode !== 'off' && this.options.agentProxyEnvironment
      ? await this.options.agentProxyEnvironment(config.baseUrl, inherited) : inherited
    // Desktop does not adopt CLI connection files or inherited MCP credentials.
    for (const key of Object.keys(environment)) {
      const normalized = key.toUpperCase()
      if (normalized.startsWith('MCP_') || normalized.startsWith('ALPHA_EXTERNAL_MCP_')
        || (this.options.mediaOnly && normalized.startsWith('ALPHA_AGENT_'))) delete environment[key]
    }
    // Mode is owned by this launcher; inherited flags cannot change its surface.
    delete environment.ALPHA_GATEWAY_MEDIA_ONLY
    if (this.options.mediaOnly) environment.ALPHA_GATEWAY_MEDIA_ONLY = '1'
    if (external) environment.ALPHA_EXTERNAL_MCP_RUNTIME_CONFIG = external.payload
    if (config) {
      const captureFile = environment.ALPHA_AGENT_NATIVE_REQUEST_CAPTURE_FILE
      // Explicit desktop settings replace inherited provider/policy inputs.
      for (const key of Object.keys(environment)) if (key.startsWith('ALPHA_AGENT_')) delete environment[key]
      // The explicit Run-scoped local recorder is a launch diagnostic, not
      // inherited provider credentials, model settings or tool policy.
      if (captureFile && isAbsolute(captureFile)) environment.ALPHA_AGENT_NATIVE_REQUEST_CAPTURE_FILE = captureFile
      environment.ALPHA_AGENT_MODE = config.mode
      environment.ALPHA_AGENT_SETTINGS_REVISION = effectiveRuntimeRevision(config.revision, external?.revision)
      environment.ALPHA_AGENT_MEMORY_SCOPE = config.memoryScope
      environment.ALPHA_AGENT_TOOL_APPROVAL = config.toolApproval
      environment.ALPHA_AGENT_APPROVED_TOOLS = JSON.stringify(config.approvedTools)
      if (config.selectedAccountId) environment.ALPHA_AGENT_SELECTED_ACCOUNT_ID = config.selectedAccountId
      if (config.memoryAccountId) environment.ALPHA_AGENT_MEMORY_ACCOUNT_ID = config.memoryAccountId
      if (config.mode !== 'off') {
        environment.ALPHA_AGENT_PROVIDER_KIND = config.providerKind
        environment.ALPHA_AGENT_MODEL_ID = config.model
        // Sizes the context budget, enables image input and limits thinking levels.
        if (config.modelProfile) {
          const { source: _source, ...profile } = config.modelProfile
          environment.ALPHA_AGENT_MODEL_PROFILE = JSON.stringify(profile)
        }
        // A ChatGPT account's token expires hourly: the host reads the file Main keeps renewed.
        if (config.credentialFile) environment.ALPHA_AGENT_API_KEY_FILE = config.credentialFile
        else environment.ALPHA_AGENT_API_KEY = config.credential
        environment.ALPHA_AGENT_BASE_URL = config.baseUrl
        // Keep the observer enabled to preserve provider wire behavior, while
        // normal diagnostics skip full-body fingerprints and use the collector.
        environment.ALPHA_FUNCTION_DIAGNOSTICS = '1'
        environment.ALPHA_AGENT_CACHE_DIAGNOSTICS_MODE = 'functional'
        environment.ALPHA_AGENT_CACHE_DIAGNOSTICS_FILE = join(paths.gatewayRoot, 'agent-cache-diagnostics.ndjson')
        if (config.baseUrl.startsWith('http:')) environment.ALPHA_AGENT_ALLOW_INSECURE_HTTP = '1'
      }
    }
    const agentHostNode = this.options.mediaOnly ? undefined : requireAbsolute(this.dependencies.executablePath())
    for (const key of [
      'ALPHA_ENGINE_PATH',
      'ALPHA_MEDIA_PUBLIC_BASE_URL',
      'ALPHA_MEDIA_CACHE_ROOT',
      'ALPHA_DELIVERY_TICKET_STORE',
      'ALPHA_DELIVERY_TICKET_KEY_FILE',
      'ALPHA_DELIVERY_TICKET_KEY_HEX',
      'ALPHA_DELIVERY_TICKET_KEY_PROVIDER',
      'ALPHA_DELIVERY_TICKET_WINDOWS_HELLO_ENVELOPE',
      'ALPHA_DELIVERY_TICKET_WINDOWS_HELLO_KEY_NAME',
      'ALPHA_DELIVERY_TICKET_WINDOWS_HELLO_PROMPT',
      'ALPHA_AGENT_MEMORY_DB',
      'ALPHA_AGENT_MEMORY_KEY_FILE',
      'ALPHA_AGENT_MEMORY_KEY_HEX',
      'ALPHA_AGENT_MEMORY_KEY_PROVIDER',
      'ALPHA_AGENT_MEMORY_CONTEXT_LIMIT',
      'ALPHA_AGENT_MEMORY_WINDOWS_HELLO_ENVELOPE',
      'ALPHA_AGENT_MEMORY_WINDOWS_HELLO_KEY_NAME',
      'ALPHA_AGENT_MEMORY_WINDOWS_HELLO_PROMPT',
      'ALPHA_AGENT_MEMORY_WINDOWS_HELLO_OWNER_WINDOW',
    ]) delete environment[key]
    delete environment.ALPHA_DESKTOP_ENGINE_BRIDGE_ADDR
    delete environment.ALPHA_DESKTOP_ENGINE_BRIDGE_TOKEN
    delete environment.ALPHA_DESKTOP_ENGINE_BRIDGE_BOOTSTRAP_REQUIRED
    if (this.options.desktopEngineBridge) {
      const bridge = await this.options.desktopEngineBridge()
      environment.ALPHA_DESKTOP_ENGINE_BRIDGE_ADDR = bridge.address
      environment.ALPHA_DESKTOP_ENGINE_BRIDGE_TOKEN = bridge.token
      if(this.options.desktopBootstrapBarrier)environment.ALPHA_DESKTOP_ENGINE_BRIDGE_BOOTSTRAP_REQUIRED='1'
    }
    if(this.options.desktopBootstrapBarrier && !this.options.desktopEngineBridge)throw new PersonaGatewayError('persona_gateway.configuration_invalid','Session bootstrap requires its guarded bridge')
    environment.ALPHA_MESSAGE_PUSH_ENABLED = this.options.messagePushEnabled?.() ? '1' : '0'
    // MCP media tools return absolute links; without this they would name the
    // private Gateway port, which outside clients can neither reach nor authorize.
    const mediaPublicBaseUrl = this.options.mediaPublicBaseUrl?.()
    if (mediaPublicBaseUrl) environment.ALPHA_MEDIA_PUBLIC_BASE_URL = mediaPublicBaseUrl
    environment.ALPHA_GATEWAY_ADDR = '127.0.0.1:0'
    environment.ALPHA_GATEWAY_READY_FILE = paths.readyFile
    environment.ALPHA_GATEWAY_BEARER = bearerToken
    environment.ALPHA_GATEWAY_SUBJECT = 'alpha-desktop-persona'
    environment.ALPHA_DATA_DIR = paths.userData
    if (this.options.resourcesPath) environment.ALPHA_SECURITY_HOST_PATH = resolve(this.options.resourcesPath, 'bin', process.platform === 'win32' ? 'alpha-security-host.exe' : 'alpha-security-host')
    else if (!environment.ALPHA_SECURITY_HOST_PATH && this.options.workspaceRoot) environment.ALPHA_SECURITY_HOST_PATH = resolve(this.options.workspaceRoot, 'build', 'runtime-bundle', 'bin', process.platform === 'win32' ? 'alpha-security-host.exe' : 'alpha-security-host')
    const cacheRoot = this.options.mediaCacheRoot?.()
      ?? (this.options.desktopEngineBridge ? undefined : resolve(paths.userData, 'media-cache'))
    if (cacheRoot) environment.ALPHA_MEDIA_CACHE_ROOT = cacheRoot
    if (this.options.mediaOnly) delete environment.ALPHA_TRANSCRIPTION_WORKER
    else if (!environment.ALPHA_TRANSCRIPTION_WORKER) {
      const filename = (this.options.platform ?? process.platform) === 'win32'
        ? 'alpha-transcription-worker.exe' : 'alpha-transcription-worker'
      const worker = this.options.transcriptionWorker
        ? this.options.transcriptionWorker() ?? ''
        : this.options.resourcesPath
        ? resolve(this.options.resourcesPath, 'bin', filename)
        : this.options.workspaceRoot ? resolve(this.options.workspaceRoot, 'build', 'runtime-bundle', 'bin', filename) : ''
      if (worker && this.dependencies.exists(worker)) environment.ALPHA_TRANSCRIPTION_WORKER = worker
    }
    // The decoder is an independently packaged private executable.
    if (this.options.mediaOnly) delete environment.ALPHA_RUN_DB
    else {
      environment.ALPHA_RUN_DB = paths.runDatabase
      environment.ALPHA_AGENT_HOST_PATH = paths.agentHost
      environment.ALPHA_AGENT_HOST_NODE = agentHostNode
      environment.ELECTRON_RUN_AS_NODE = '1'
    }
    // Agent memory is an ordinary feature: its key comes from the same OS
    // credential store as the model key, so opening it never prompts.
    if (this.options.readOnlyHistory) {
      if (!config || config.mode !== 'off' || config.credential || config.credentialFile || external) throw new PersonaGatewayError('persona_gateway.configuration_invalid', 'History reader cannot execute')
      delete environment.ALPHA_EXTERNAL_MCP_RUNTIME_CONFIG
      environment.ALPHA_AGENT_HISTORY_READ_ONLY = '1'
      environment.ALPHA_AGENT_MEMORY_DB = paths.agentMemoryDatabase
      environment.ALPHA_AGENT_MEMORY_CONTEXT_LIMIT = '128'
      if (!config.memoryKeyHex || !/^[0-9a-f]{64}$/.test(config.memoryKeyHex)) throw new PersonaGatewayError('persona_gateway.agent_configuration_unavailable', 'Agent memory key is unavailable')
      environment.ALPHA_AGENT_MEMORY_KEY_PROVIDER = 'file'
      environment.ALPHA_AGENT_MEMORY_KEY_HEX = config.memoryKeyHex
    } else if (config && config.mode !== 'off' && config.memoryScope !== 'none') {
      if (!config.memoryKeyHex || !/^[0-9a-f]{64}$/.test(config.memoryKeyHex)) {
        throw new PersonaGatewayError('persona_gateway.agent_configuration_unavailable', 'Agent memory key is unavailable')
      }
      environment.ALPHA_AGENT_MEMORY_DB = paths.agentMemoryDatabase
      environment.ALPHA_AGENT_MEMORY_KEY_PROVIDER = 'file'
      environment.ALPHA_AGENT_MEMORY_KEY_HEX = config.memoryKeyHex
      environment.ALPHA_AGENT_MEMORY_CONTEXT_LIMIT = '128'
    }

    // Settings/account changes can interleave with mkdir and bridge startup.
    // Check both callbacks again immediately before the synchronous spawn.
    try {
      const current = await this.runtimeSnapshot()
      this.requireEpoch(epoch)
      if (configurationKey(current) !== configurationKey(snapshot)) throw new PersonaGatewayError('persona_gateway.configuration_changed', 'Gateway configuration changed before startup')
    } catch (error) {
      delete environment.ALPHA_EXTERNAL_MCP_RUNTIME_CONFIG
      delete environment.ALPHA_AGENT_API_KEY
      delete environment.ALPHA_AGENT_MEMORY_KEY_HEX
      if (error instanceof PersonaGatewayError) throw error
      throw new PersonaGatewayError('persona_gateway.agent_configuration_unavailable', 'Agent configuration is unavailable')
    }
    const sensitive = runtimeSecrets(environment)
    const startedAt = this.dependencies.now()
    let child: GatewayChild
    try {
      child = this.dependencies.spawn(paths.server, paths.gatewayRoot, environment)
    } catch {
      throw new PersonaGatewayError('persona_gateway.spawn_failed', 'Persona Gateway spawn failed')
    } finally {
      delete environment.ALPHA_EXTERNAL_MCP_RUNTIME_CONFIG
      if (config) { delete environment.ALPHA_AGENT_API_KEY; delete environment.ALPHA_AGENT_MEMORY_KEY_HEX }
    }
    if (!Number.isSafeInteger(child.pid) || Number(child.pid) <= 0) {
      child.once('error', () => undefined)
      child.kill()
      throw new PersonaGatewayError('persona_gateway.spawn_failed', 'Persona Gateway returned no pid')
    }
    const managed = this.manageChild(child, paths.readyFile)
    this.managed = managed
    this.attachSanitizedStderr(child, sensitive)

    try {
      if (this.stopRequested) {
        throw new PersonaGatewayError(
          'persona_gateway.exited_before_ready',
          'Persona Gateway start was canceled before readiness',
        )
      }
      const connection = await Promise.race([
        this.waitForReady(
          paths.readyFile,
          Number(child.pid),
          startedAt,
          bearerToken,
          managed,
        ),
        managed.exit.then(() => {
          throw new PersonaGatewayError(
            'persona_gateway.exited_before_ready',
            'Persona Gateway exited before publishing readiness',
          )
        }),
      ])
      if (managed.exited || this.stopRequested) {
        throw new PersonaGatewayError(
          'persona_gateway.exited_before_ready',
          'Persona Gateway exited before publishing readiness',
        )
      }
      this.connection = { ...connection, ...(config ? { configurationRevision: effectiveRuntimeRevision(config.revision, external?.revision), selectedAccountId: config.selectedAccountId } : {}) }
      return { ...this.connection }
    } catch (error) {
      if (this.managed === managed) { this.stopRequested = true; this.connection = null }
      await this.terminate(managed)
      if (this.managed === managed && managed.exited) this.managed = null
      await ignoreMissing(() => this.dependencies.remove(paths.readyFile))
      if (error instanceof PersonaGatewayError) throw error
      throw new PersonaGatewayError('persona_gateway.ready_invalid', 'Persona Gateway readiness failed')
    }
  }

  private manageChild(child: GatewayChild, readyPath: string): ManagedGateway {
    let resolveExit: () => void = () => undefined
    const managed: ManagedGateway = {
      child,
      readyPath,
      exited: false,
      exit: new Promise<void>((resolvePromise) => {
        resolveExit = resolvePromise
      }),
    }
    const finish = (code?: number | null, signal?: NodeJS.Signals | null): void => {
      if (managed.exited) return
      if (!this.stopRequested) this.dependencies.diagnostic('persona_gateway.child_exit',
        `Persona Gateway exited unexpectedly (code=${typeof code === 'number' ? code : 'none'}, signal=${signal ?? 'none'})`)
      managed.exited = true
      resolveExit()
      if (this.managed === managed) {
        this.managed = null
        this.connection = null
      }
      void ignoreMissing(() => this.dependencies.remove(readyPath)).catch(() => {
        this.dependencies.diagnostic(
          'persona_gateway.ready_cleanup_failed',
          'Persona Gateway ready-file cleanup failed',
        )
      })
    }
    child.once('exit', finish)
    child.once('error', () => {
      // An error event may be a failed kill, not an exit. Keep the child owned.
      if (this.managed === managed) { this.stopRequested = true; this.connection = null }
    })
    return managed
  }

  private async waitForReady(
    readyPath: string,
    expectedPid: number,
    startedAt: number,
    bearerToken: string,
    managed: ManagedGateway,
  ): Promise<PersonaGatewayConnection> {
    const timeout = boundedTimeout(this.options.startupTimeoutMs, DEFAULT_STARTUP_TIMEOUT_MS, 500, 30_000)
    const deadline = startedAt + timeout
    while (this.dependencies.now() <= deadline) {
      if (managed.exited || this.stopRequested) {
        throw new PersonaGatewayError(
          'persona_gateway.exited_before_ready',
          'Persona Gateway exited before publishing readiness',
        )
      }
      const snapshot = await this.dependencies.readReady(readyPath)
      if (snapshot) {
      const baseUrl = validateReadySnapshot(snapshot, expectedPid, startedAt, this.options.mediaOnly === true, this.options.desktopBootstrapBarrier === true)
        return { baseUrl, bearerToken }
      }
      await this.dependencies.sleep(POLL_INTERVAL_MS)
    }
    throw new PersonaGatewayError(
      'persona_gateway.ready_timeout',
      'Persona Gateway readiness timed out',
    )
  }

  private terminate(managed: ManagedGateway): Promise<void> {
    if (managed.termination) return managed.termination
    const operation = this.terminateOnce(managed).finally(() => { if (managed.termination === operation) managed.termination = undefined })
    managed.termination = operation
    return operation
  }

  private async terminateOnce(managed: ManagedGateway): Promise<void> {
    if (managed.exited) return
    managed.child.kill('SIGTERM')
    const timeout = boundedTimeout(
      this.options.shutdownTimeoutMs,
      DEFAULT_SHUTDOWN_TIMEOUT_MS,
      250,
      10_000,
    )
    await Promise.race([managed.exit, this.dependencies.sleep(timeout)])
    if (!managed.exited) {
      managed.child.kill('SIGKILL')
      await Promise.race([managed.exit, this.dependencies.sleep(500)])
    }
    if (!managed.exited) throw new PersonaGatewayError('persona_gateway.shutdown_timeout', 'Persona Gateway did not stop')
  }

  private attachSanitizedStderr(child: GatewayChild, sensitive: string[]): void {
    if (!child.stderr) return
    let pending = ''
    const flush = (line: string): void => {
      for (const secret of sensitive) if (secret) line = line.split(secret).join('[REDACTED_SECRET]')
      const event = diagnosticLine('gateway',line)
      const startupCode = /\b((?:AGENT_DESKTOP_|AGENT_RUNTIME_|AGENT_ENGINE_)[A-Z_]{1,48})\b/.exec(line)?.[1]
      if (startupCode) this.dependencies.diagnostic('persona_gateway.child_startup', startupCode)
      const summary = event ? JSON.stringify({schema:DIAGNOSTIC_SCHEMA,...event}) : ''
      if (summary) {
        try {
          this.dependencies.diagnostic('persona_gateway.child_stderr', summary)
        } catch {
          // Diagnostics are best-effort and never own the sidecar lifecycle.
        }
      }
    }
    child.stderr.on('data', (chunk: Buffer | string) => {
      pending += Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk)
      if (pending.length > 8_192) {
        flush(pending.slice(0, 8_192))
        pending = ''
      }
      for (;;) {
        const newline = pending.indexOf('\n')
        if (newline < 0) break
        flush(pending.slice(0, newline))
        pending = pending.slice(newline + 1)
      }
    })
    child.once('exit', () => flush(pending))
  }
}

function runtimeSecrets(environment: NodeJS.ProcessEnv): string[] {
  const secrets = [environment.ALPHA_AGENT_API_KEY, environment.ALPHA_AGENT_MEMORY_KEY_HEX,
    environment.ALPHA_GATEWAY_BEARER, environment.ALPHA_DESKTOP_ENGINE_BRIDGE_TOKEN].filter((value): value is string => Boolean(value))
  try {
    const runtime = JSON.parse(environment.ALPHA_EXTERNAL_MCP_RUNTIME_CONFIG ?? '{}') as { servers?: Array<{ credentials?: { bearer_token?: string; secret_environment?: Record<string, string> } }> }
    for (const server of runtime.servers ?? []) {
      if (server.credentials?.bearer_token) secrets.push(server.credentials.bearer_token)
      for (const value of Object.values(server.credentials?.secret_environment ?? {})) if (typeof value === 'string' && value) secrets.push(value)
    }
  } catch { /* Only the trusted service constructs this bounded private payload. */ }
  return secrets
}

export function sanitizePersonaGatewayDiagnostic(value: string): string {
  return value
    .replace(/\bhttps?:\/\/[^\s"']+/giu, '[REDACTED_URL]')
    .replace(/\b(?:Bearer\s+|(?:api[_-]?key|token|secret|authorization)\s*[:=]\s*)[^\s,;]+/giu, '[REDACTED_SECRET]')
    .replace(/\b(?:sk|key)-[A-Za-z0-9_-]{12,}/gu, '[REDACTED_SECRET]')
    .replace(/\b[A-Za-z]:[\\/][^\r\n"']+/gu, '[REDACTED_PATH]')
    .replace(/(?:^|\s)\/(?:[^\s/]+\/)+[^\s"']*/gu, ' [REDACTED_PATH]')
    .replace(/\b[A-Za-z0-9_-]{32,}\b/gu, '[REDACTED_SECRET]')
    .replace(/[\r\n\t]+/gu, ' ')
    .trim()
    .slice(0, 512)
}

function resolvePaths(options: PersonaGatewayOptions, exists: (path: string) => boolean): ResolvedPaths {
  const userData = requireAbsolute(options.userDataPath)
  const gatewayRoot = options.executionRoot ? requireAbsolute(options.executionRoot) : resolve(userData, options.mediaOnly ? 'moment-media-gateway' : 'persona-gateway')
  const executionTail = relative(userData, gatewayRoot)
  if (options.executionRoot && (!executionTail || executionTail.startsWith('..') || isAbsolute(executionTail))) throw new PersonaGatewayError('persona_gateway.execution_root_invalid', 'Session queue must stay inside application data')
  const platform = options.platform ?? process.platform
  const executableName = platform === 'win32' ? 'alpha-server.exe' : 'alpha-server'
  const developmentServer = !options.resourcesPath && options.developmentServerPath
    ? requireAbsolute(options.developmentServerPath) : undefined
  const server = resolveCandidate(
    developmentServer ? [developmentServer] : [
      options.resourcesPath ? join(requireAbsolute(options.resourcesPath), 'bin', executableName) : '',
      options.workspaceRoot ? join(requireAbsolute(options.workspaceRoot), 'target', 'debug', executableName) : '',
    ],
    exists,
    'persona_gateway.binary_not_found',
  )
  const agentHost = options.mediaOnly ? '' : resolveCandidate(
    options.agentHostPath ? [requireAbsolute(options.agentHostPath)] : [
      options.resourcesPath
        ? join(requireAbsolute(options.resourcesPath), 'bin', 'alpha-agent-host.cjs')
        : '',
      options.workspaceRoot
        ? join(requireAbsolute(options.workspaceRoot), 'workers', 'agent', 'dist', 'index.cjs')
        : '',
    ],
    exists,
    'persona_gateway.agent_host_not_found',
  )
  const readyFile = resolve(gatewayRoot, 'ready-v1.json')
  // Readiness has its own process directory; stored task history belongs to the
  // original queue. The history listener never starts recovery or execution.
  const runDatabase = resolve(options.readOnlyHistory ? resolve(userData, 'persona-gateway') : gatewayRoot, 'persona-runs.sqlite3')
  const agentMemoryRoot = resolve(userData, 'agent-memory')
  const agentMemoryDatabase = resolve(agentMemoryRoot, 'agent-memory.sqlite3')
  const legacyHelloEnvelope = resolve(agentMemoryRoot, 'agent-memory.windows-hello.v1.json')
  for (const path of [
    gatewayRoot,
    readyFile,
    runDatabase,
    agentMemoryRoot,
    agentMemoryDatabase,
    legacyHelloEnvelope,
  ]) {
    if (!isWithin(userData, path)) {
      throw new PersonaGatewayError(
        'persona_gateway.configuration_invalid',
        'Persona Gateway path left userData',
      )
    }
  }
  return {
    userData,
    gatewayRoot,
    readyFile,
    runDatabase,
    agentMemoryRoot,
    agentMemoryDatabase,
    legacyHelloEnvelope,
    server,
    agentHost,
  }
}

function resolveCandidate(
  candidates: string[],
  exists: (path: string) => boolean,
  missingCode: 'persona_gateway.binary_not_found' | 'persona_gateway.agent_host_not_found',
): string {
  const selected = candidates.filter(Boolean).find((path) => isAbsolute(path) && exists(path))
  if (!selected) throw new PersonaGatewayError(missingCode, 'Persona Gateway sidecar dependency is missing')
  return selected
}

function requireAbsolute(path: string): string {
  if (!path || !isAbsolute(path)) {
    throw new PersonaGatewayError(
      'persona_gateway.configuration_invalid',
      'Persona Gateway paths must be absolute',
    )
  }
  return resolve(path)
}

function isWithin(root: string, candidate: string): boolean {
  const value = relative(root, candidate)
  return value === '' || (!value.startsWith('..') && !isAbsolute(value))
}

function validateReadySnapshot(snapshot: ReadySnapshot, expectedPid: number, startedAt: number, mediaOnly = false, bootstrap = false): string {
  if (snapshot.bytes.length === 0 || snapshot.bytes.length > READY_FILE_LIMIT) {
    throw readyInvalid()
  }
  if (!Number.isFinite(snapshot.modifiedAtMs) || snapshot.modifiedAtMs + 1_000 < startedAt) {
    throw readyInvalid()
  }
  let value: unknown
  try {
    value = JSON.parse(snapshot.bytes.toString('utf8'))
  } catch {
    throw readyInvalid()
  }
  if (!isRecord(value) || Object.keys(value).sort().join(',') !== (mediaOnly ? 'address,pid,profile,schema' : bootstrap ? 'address,pid,schema,session_bootstrap' : 'address,pid,schema')) {
    throw readyInvalid()
  }
  if (value.schema !== READY_SCHEMA || value.pid !== expectedPid) throw readyInvalid()
  if(bootstrap && value.session_bootstrap!==true)throw readyInvalid()
  if (mediaOnly && value.profile !== 'sns-media') throw readyInvalid()
  if (typeof value.address !== 'string' || value.address.length > 128) throw readyInvalid()
  let address: URL
  try {
    address = new URL(value.address)
  } catch {
    throw readyInvalid()
  }
  const port = Number(address.port)
  if (
    address.protocol !== 'http:' ||
    address.hostname !== '127.0.0.1' ||
    !Number.isInteger(port) ||
    port < 1 ||
    port > 65_535 ||
    address.username ||
    address.password ||
    address.pathname !== '/' ||
    address.search ||
    address.hash
  ) {
    throw readyInvalid()
  }
  return address.origin
}

function readyInvalid(): PersonaGatewayError {
  return new PersonaGatewayError(
    'persona_gateway.ready_invalid',
    'Persona Gateway ready file failed validation',
  )
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isVisibleAscii(value: string): boolean {
  return /^[\x21-\x7e]+$/u.test(value)
}

function boundedTimeout(
  value: number | undefined,
  fallback: number,
  minimum: number,
  maximum: number,
): number {
  const selected = value ?? fallback
  if (!Number.isInteger(selected) || selected < minimum || selected > maximum) {
    throw new PersonaGatewayError(
      'persona_gateway.configuration_invalid',
      'Persona Gateway timeout is outside its bound',
    )
  }
  return selected
}

async function readReadyFile(path: string): Promise<ReadySnapshot | null> {
  let before
  try {
    before = await lstat(path)
  } catch (error) {
    if (isMissing(error)) return null
    throw error
  }
  if (!before.isFile() || before.isSymbolicLink() || before.size <= 0 || before.size > READY_FILE_LIMIT) {
    throw readyInvalid()
  }
  const bytes = await readFile(path)
  const after = await lstat(path)
  if (
    !after.isFile() ||
    after.isSymbolicLink() ||
    after.size !== before.size ||
    after.mtimeMs !== before.mtimeMs ||
    after.ino !== before.ino ||
    bytes.length !== before.size
  ) {
    throw readyInvalid()
  }
  return { bytes, modifiedAtMs: after.mtimeMs }
}

async function removeFile(path: string): Promise<void> {
  await rm(path, { force: true })
}

async function ignoreMissing(operation: () => Promise<void>): Promise<void> {
  try {
    await operation()
  } catch (error) {
    if (!isMissing(error)) throw error
  }
}

function isMissing(error: unknown): boolean {
  return isRecord(error) && error.code === 'ENOENT'
}

const defaultDependencies: GatewayDependencies = {
  exists: existsSync,
  mkdir: async (path) => {
    await mkdir(path, { recursive: true })
  },
  remove: removeFile,
  rename: (from, to) => rename(from, to),
  readReady: readReadyFile,
  spawn: (executable, cwd, environment) =>
    spawn(executable, [], {
      cwd,
      env: environment,
      windowsHide: true,
      shell: false,
      stdio: ['ignore', 'ignore', 'pipe'],
    }) as ChildProcess,
  randomBearer: () => randomBytes(32).toString('base64url'),
  environment: () => process.env,
  executablePath: () => process.execPath,
  now: Date.now,
  sleep: (milliseconds) => new Promise((resolvePromise) => setTimeout(resolvePromise, milliseconds)),
  diagnostic: (code,summary) => console.error(JSON.stringify({schema:DIAGNOSTIC_SCHEMA,...(diagnosticLine('gateway',summary)??diagnosticEvent({module:'gateway',operation:'lifecycle',outcome:'failed',code}))})),
}
