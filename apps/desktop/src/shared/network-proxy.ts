// Outbound proxy for AI model requests (chat turns and model lists). Non-secret.
export type NetworkProxyMode = 'system' | 'direct' | 'custom'

export interface NetworkProxySettings {
  mode: NetworkProxyMode
  // http(s)://host:port, used in custom mode; kept while another mode is chosen.
  url: string
}

export interface NetworkProxyStatus extends NetworkProxySettings {
  /** What AI requests to `probeUrl` use right now. */
  effective: { kind: 'direct' } | { kind: 'proxy'; proxy: string } | { kind: 'unsupported'; detail: string } | { kind: 'unknown' }
  probeUrl: string
}

export interface NetworkProxyBridge {
  get(): Promise<NetworkProxyStatus>
  update(settings: NetworkProxySettings): Promise<NetworkProxyStatus>
}

export const NETWORK_PROXY_DEFAULT: NetworkProxySettings = { mode: 'system', url: '' }

/** http(s)://host:port with nothing else; returns the normalized origin. */
export function parseProxyUrl(value: string): string {
  let url: URL
  try { url = new URL(value) } catch { throw new Error('NETWORK_PROXY_URL_INVALID') }
  if (value.trim() !== value || !['http:', 'https:'].includes(url.protocol) || !url.hostname
    || url.username || url.password || url.search || url.hash || (url.pathname !== '/' && url.pathname !== '')) throw new Error('NETWORK_PROXY_URL_INVALID')
  return url.origin
}

export function parseNetworkProxySettings(value: unknown): NetworkProxySettings {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('NETWORK_PROXY_INVALID')
  const v = value as Record<string, unknown>
  if (Object.keys(v).some(key => key !== 'mode' && key !== 'url')
    || typeof v.mode !== 'string' || !['system', 'direct', 'custom'].includes(v.mode)
    || typeof v.url !== 'string' || v.url.length > 512) throw new Error('NETWORK_PROXY_INVALID')
  const url = v.mode === 'custom' || v.url ? parseProxyUrl(v.url) : ''
  return { mode: v.mode as NetworkProxyMode, url }
}

/**
 * The first entry of a Chromium/PAC result ("PROXY h:p; DIRECT", "HTTPS h:p", "SOCKS5 h:p").
 * Model requests run on Node's env proxy, which speaks HTTP(S) proxies only.
 */
export function proxyFromPacResult(result: string): NetworkProxyStatus['effective'] {
  const first = result.split(';')[0]?.trim() ?? ''
  if (!first || /^DIRECT$/i.test(first)) return { kind: 'direct' }
  const match = first.match(/^(PROXY|HTTPS|SOCKS4?|SOCKS5)\s+(\S+)$/i)
  if (!match) return { kind: 'unsupported', detail: first.slice(0, 200) }
  const kind = match[1]!.toUpperCase()
  if (kind.startsWith('SOCKS')) return { kind: 'unsupported', detail: first.slice(0, 200) }
  try { return { kind: 'proxy', proxy: parseProxyUrl(`${kind === 'HTTPS' ? 'https' : 'http'}://${match[2]}`) } }
  catch { return { kind: 'unsupported', detail: first.slice(0, 200) } }
}
