export interface HttpApiConfig {
  enabled: boolean
  port: number
  pushEnabled: boolean
  /** Also listen on the local network (0.0.0.0) instead of this computer only (127.0.0.1). */
  lan: boolean
}
export interface HttpApiStatus extends HttpApiConfig {
  state: 'stopped' | 'running' | 'blocked' | 'error'
  baseUrl?: string
  /** Addresses other devices on the network can reach while the listener is open to the LAN. */
  lanUrls?: string[]
  tokenConfigured: boolean
  /** When the current token was saved; absent for older configurations. */
  tokenUpdatedAt?: number
  errorCode?: string
  /** Absolute path of the installed STDIO bridge for MCP clients that only launch commands. */
  mcpStdioPath?: string
}
export interface HttpApiUpdate extends HttpApiConfig { accessToken?: string }

/**
 * Which conversations 主动推送 covers for one account, like WeFlow's push filter:
 * every conversation, only the whitelist, or all but the blacklist. As with new-message
 * notifications, the blacklist starts from the chats muted in WeChat (消息免打扰) and
 * follows them; `allowed` holds muted chats the user took back out. Every list is kept,
 * so switching the mode back loses nothing. Ids are WeChat usernames.
 */
export const HTTP_API_PUSH_FILTER_MODES = ['all', 'whitelist', 'blacklist'] as const
export type HttpApiPushFilterMode = typeof HTTP_API_PUSH_FILTER_MODES[number]
export interface HttpApiPushFilter {
  mode: HttpApiPushFilterMode
  whitelist: string[]
  blacklist: string[]
  /** Muted conversations the user took out of the blacklist. */
  allowed: string[]
  /** Muted conversations are on the blacklist unless taken out. */
  followMuted: boolean
}
export type HttpApiPushFilterUpdate = Partial<HttpApiPushFilter>

/** The Gateway accepts this many filter ids on one subscription. */
export const HTTP_API_PUSH_FILTER_MAX_IDS = 5000
const MAX_ID_LENGTH = 256

export const DEFAULT_HTTP_API_PUSH_FILTER: HttpApiPushFilter = Object.freeze({ mode: 'all', whitelist: [], blacklist: [], allowed: [], followMuted: true }) as HttpApiPushFilter

function idList(value: unknown): string[] | undefined {
  if (!Array.isArray(value) || value.length > HTTP_API_PUSH_FILTER_MAX_IDS) return undefined
  const ids = new Set<string>()
  for (const item of value) {
    if (typeof item !== 'string') return undefined
    const id = item.trim()
    if (!id || id.length > MAX_ID_LENGTH || /[\u0000-\u001f]/.test(id)) return undefined
    ids.add(id)
  }
  return [...ids]
}

/** `current` with a validated update applied, or undefined when the update is not one. */
export function httpApiPushFilterAfter(current: HttpApiPushFilter, update: unknown): HttpApiPushFilter | undefined {
  if (!update || typeof update !== 'object' || Array.isArray(update)) return undefined
  const value = update as Record<string, unknown>
  if (Object.keys(value).some(key => !['mode', 'whitelist', 'blacklist', 'allowed', 'followMuted'].includes(key))) return undefined
  const mode = value.mode === undefined ? current.mode : HTTP_API_PUSH_FILTER_MODES.find(item => item === value.mode)
  const whitelist = value.whitelist === undefined ? [...current.whitelist] : idList(value.whitelist)
  const blacklist = value.blacklist === undefined ? [...current.blacklist] : idList(value.blacklist)
  const allowed = value.allowed === undefined ? [...current.allowed] : idList(value.allowed)
  const followMuted = value.followMuted === undefined ? current.followMuted : typeof value.followMuted === 'boolean' ? value.followMuted : undefined
  return mode && whitelist && blacklist && allowed && followMuted !== undefined ? { mode, whitelist, blacklist, allowed, followMuted } : undefined
}

/**
 * The SSE address a subscriber connects to. With `token` it is complete on its own, as
 * WeFlow's is: the access token rides in the URL for subscribers that cannot set a header.
 */
export function httpApiPushUrl(port: number, accountId: string, token = '', host = '127.0.0.1'): string {
  return `http://${host}:${port}/api/v1/push/messages?accountId=${encodeURIComponent(accountId)}${token ? `&access_token=${encodeURIComponent(token)}` : ''}`
}
