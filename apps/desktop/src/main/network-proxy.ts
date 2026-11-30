import { NETWORK_PROXY_DEFAULT, parseNetworkProxySettings, proxyFromPacResult, type NetworkProxySettings, type NetworkProxyStatus } from '../shared/network-proxy.ts'
import { readSettingsFile, writeSettingsFile } from './settings-file.ts'
import type { Session } from 'electron'

const SCHEMA = 'alpha.network-proxy.v1'
const LOOPBACK = 'localhost,127.0.0.1,::1'

export async function readNetworkProxySettings(path: string, fallback = NETWORK_PROXY_DEFAULT): Promise<NetworkProxySettings> {
  const raw = await readSettingsFile(path, 4096)
  try {
    if (raw && typeof raw === 'object' && !Array.isArray(raw) && (raw as Record<string, unknown>).schema === SCHEMA) {
      const { schema: _schema, ...value } = raw as Record<string, unknown>
      return parseNetworkProxySettings(value)
    }
  } catch { /* Keep the current explicit settings if the file cannot be parsed. */ }
  return { ...fallback }
}

/** Serialize actual setting changes per session. In system mode, Chromium
 * owns PAC resolution for each destination and keeps its existing connections. */
export function createProxySessionConfigurator() {
  const sessions = new WeakMap<Session, { identity?: string; pending?: Promise<void> }>()
  return (session: Session, settings: NetworkProxySettings): Promise<void> => {
    const previous = sessions.get(session) ?? {}
    sessions.set(session, previous)
    const { mode, url } = settings
    const identity = mode === 'custom' ? url : mode
    const pending = (previous.pending ?? Promise.resolve()).catch(() => undefined).then(async () => {
      if (previous.identity === identity) return
      await session.setProxy(mode === 'custom' ? { mode: 'fixed_servers', proxyRules: url } : { mode })
      if (previous.identity !== undefined) await session.closeAllConnections()
      previous.identity = identity
    })
    previous.pending = pending
    return pending
  }
}

interface Dependencies {
  /** Chromium's PAC-style answer for a URL under the OS proxy settings, e.g. "PROXY 127.0.0.1:7890". */
  resolveSystemProxy(url: string): Promise<string>
  /** Applies the mode to the Electron session Main lists models through. */
  applySession(settings: NetworkProxySettings): Promise<void>
  /** Ends model sessions started under the old proxy. */
  stopGateway(): Promise<void>
  /** The AI endpoint to resolve the system proxy for. */
  probeUrl(): Promise<string>
}

/**
 * Proxy for AI model requests. Main lists models through an Electron session set to the same
 * mode; the agent worker (Node fetch) gets HTTP(S)_PROXY with NODE_USE_ENV_PROXY=1 at gateway
 * start. The gateway's own HTTP clients are built with no_proxy, so only the worker is affected.
 */
export class NetworkProxyService {
  private readonly path: string
  private readonly deps: Dependencies
  private settings: NetworkProxySettings = { ...NETWORK_PROXY_DEFAULT }
  private operation: Promise<unknown> = Promise.resolve()

  constructor(path: string, deps: Dependencies) {
    this.path = path
    this.deps = deps
  }

  async initialize(): Promise<void> {
    this.settings = await readNetworkProxySettings(this.path, this.settings)
    await this.deps.applySession(this.settings).catch(() => undefined)
  }

  async currentSettings(): Promise<NetworkProxySettings> {
    await this.operation.catch(() => undefined)
    return { ...this.settings }
  }

  async get(): Promise<NetworkProxyStatus> {
    const settings = await this.currentSettings()
    const probeUrl = await this.deps.probeUrl()
    return { ...settings, probeUrl, effective: await this.effective(probeUrl, settings) }
  }

  update(value: unknown): Promise<NetworkProxyStatus> {
    let next: NetworkProxySettings
    try { next = parseNetworkProxySettings(value) } catch (error) { return Promise.reject(error) }
    const operation = this.operation.catch(() => undefined).then(async () => {
      await writeSettingsFile(this.path, { schema: SCHEMA, ...next })
      this.settings = next
      await this.deps.applySession(next)
      await this.deps.stopGateway()
    })
    this.operation = operation
    return operation.then(() => this.get())
  }

  /** Environment for the gateway, whose agent worker makes the model requests to `url`. */
  async gatewayEnvironment(url: string, inherited: NodeJS.ProcessEnv): Promise<NodeJS.ProcessEnv> {
    const effective = await this.effective(url)
    // Node's fetch reads HTTP(S)_PROXY only with NODE_USE_ENV_PROXY=1, so a shell's own proxy
    // variables stay for other child processes (external MCP) but never steer model requests.
    const environment: NodeJS.ProcessEnv = {}
    for (const [key, value] of Object.entries(inherited)) {
      const name = key.toUpperCase()
      if (name === 'NODE_USE_ENV_PROXY' || (effective.kind === 'proxy' && ['HTTP_PROXY', 'HTTPS_PROXY', 'NO_PROXY'].includes(name))) continue
      environment[key] = value
    }
    if (effective.kind === 'proxy') {
      const bypass = [...new Set([...LOOPBACK.split(','), ...noProxyOf(inherited)])].join(',')
      Object.assign(environment, { HTTP_PROXY: effective.proxy, HTTPS_PROXY: effective.proxy, NO_PROXY: bypass, NODE_USE_ENV_PROXY: '1' })
    }
    return environment
  }

  private async effective(url: string, settings = this.settings): Promise<NetworkProxyStatus['effective']> {
    if (settings.mode === 'direct') return { kind: 'direct' }
    if (settings.mode === 'custom') return { kind: 'proxy', proxy: settings.url }
    try {
      const host = new URL(url).hostname
      if (['localhost', '127.0.0.1', '[::1]'].includes(host)) return { kind: 'direct' }
      return proxyFromPacResult(await this.deps.resolveSystemProxy(url))
    } catch { return { kind: 'unknown' } }
  }
}

function noProxyOf(environment: NodeJS.ProcessEnv): string[] {
  const entry = Object.entries(environment).find(([key]) => key.toUpperCase() === 'NO_PROXY')?.[1] ?? ''
  return entry.split(',').map(item => item.trim()).filter(Boolean)
}
