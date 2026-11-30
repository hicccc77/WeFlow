import { GEMINI_WEB_KIND } from '../shared/agent-gemini-web-protocol.ts'
import { createHash, randomUUID } from 'node:crypto'
import { unlink } from 'node:fs/promises'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { AgentChatGptAccountStatus } from '../shared/agent-settings.ts'
import { allowsProviderAccess, beginProviderLogin, callAgentSecurity, matchAgentSecret, verifyWebAccount } from './agent-security-service.ts'
import { writePrivateConfigFile } from './secure-config.ts'
import { diagnosticEvent, DIAGNOSTIC_SCHEMA } from './diagnostic-event.ts'
import { isGoogleAccount, refreshGoogleAccount } from './agent-google-auth.ts'
import { AISTUDIO_KIND } from '../shared/agent-aistudio-protocol.ts'

/**
 * Sign in with ChatGPT for open-source clients ("token sharing"): a loopback PKCE sign-in that
 * registers this install (dynamic_agent_client → an issued client ID), and tokens that let
 * Responses API requests on https://api.openai.com/v1 use the user's ChatGPT plan.
 * https://developers.openai.com/siwc/token-sharing-open-source/sign-in
 *
 * Tokens never leave Main except as the one access-token file the model host reads; errors
 * are AGENT_CHATGPT_* codes, never response bodies.
 */
export const CHATGPT_ISSUER = 'https://auth.openai.com'
const AUTHORIZE_URL = `${CHATGPT_ISSUER}/api/accounts/authorize`
const TOKEN_URL = `${CHATGPT_ISSUER}/api/accounts/oauth/token`
const DISCOVERY_URL = `${CHATGPT_ISSUER}/.well-known/openid-configuration`
const RESOURCE = 'https://api.openai.com/v1'
export const CHATGPT_PLAN_SCOPE = 'chatgpt.tokens.use.direct'
const SCOPES = `openid profile email offline_access resource.invoke ${CHATGPT_PLAN_SCOPE}`
const REGISTRATION_CLIENT = 'dynamic_agent_client'
const AGENT_NAME = 'WeFlow-Lite'
const CALLBACK_PATH = '/auth/callback'
const SIGN_IN_TIMEOUT_MS = 5 * 60_000
const REQUEST_TIMEOUT_MS = 30_000
/** Revocation is retried; each try is short so signing out or removing a service never hangs long. */
const REVOKE_TIMEOUT_MS = 8_000
const MAX_BODY_BYTES = 256 * 1024
const DISCOVERY_TTL_MS = 60 * 60_000
/** A token handed to a Main request must outlive it. */
const REQUEST_MARGIN_MS = 5 * 60_000
/** The model host's token is renewed this long before it expires, so a running reply keeps going. */
const FILE_MARGIN_MS = 15 * 60_000
const FILE_CHECK_MS = 60_000
// Refresh tokens rotate; any of these means the grant is gone and only signing in again helps.
const TERMINAL_REFRESH_ERRORS = new Set(['invalid_grant', 'invalid_refresh_token', 'token_expired', 'refresh_token_expired', 'refresh_token_invalidated', 'refresh_token_reused', 'invalid_client'])

type Json = Record<string, unknown>

export interface ChatGptAccountRecord {
  /** Absent for legacy ChatGPT grants; Google has separate refresh, identity and wire rules. */
  provider?: 'google-antigravity' | 'google-aistudio' | 'google-gemini-web'
  projectId?: string
  /** Opaque owner reference; web cookies stay in their separate encrypted store. */
  studioSessionId?: string
  /** One persisted sign-in grant. Refresh preserves it; another sign-in replaces it. */
  authorizationId?: string
  /** The client ID issued at registration; every later sign-in and refresh uses it. */
  clientId: string
  /** The validated ID token's `sub`: the account identity. */
  subject: string
  email: string | null
  /** ChatGPT's id_token_hint (may be expired); empty for Google, which verifies userinfo over TLS. */
  idToken: string
  accessToken: string | null
  refreshToken: string | null
  expiresAt: number
  earliestRefreshAt: number | null
  scopes: string[]
}

export class ChatGptOAuthError extends Error {
  readonly oauthCode: string
  readonly status: number
  /** OpenAI's error_description, cleaned; diagnostic text only. */
  readonly description: string
  constructor(oauthCode: string, status: number, description = '') {
    super('AGENT_CHATGPT_TOKEN_REJECTED')
    this.oauthCode = oauthCode
    this.status = status
    this.description = description
  }
}

const OAUTH_CODE = /^[a-z0-9_.]{1,64}$/

/** OpenAI's error text for logs and the sign-in error: one line, bounded, no markup, no token-like runs. */
function oauthDescription(value: unknown): string {
  if (typeof value !== 'string') return ''
  return value.replace(/[\u0000-\u001f\u007f<>]/g, ' ').replace(/[A-Za-z0-9_\-.~+/=]{40,}/g, '…').replace(/\s+/g, ' ').trim().slice(0, 200)
}

/** Why a sign-in failed, as OpenAI said it; carried in the AGENT_CHATGPT_SIGNIN_FAILED message. */
class ChatGptSignInFailure extends Error {
  readonly detail: string
  constructor(detail: string) {
    super('AGENT_CHATGPT_SIGNIN_FAILED')
    this.detail = detail
  }
}

function oauthDetail(stage: string, code: string, description: string): string {
  return `${stage} ${code}${description ? `: ${description}` : ''}`
}

interface TokenSet { accessToken: string; refreshToken: string | null; idToken: string | null; expiresAt: number; earliestRefreshAt: number | null; scopes: string[] | null }

export function chatGptAuthorizeUrl(input: { clientId?: string; hostId: string; redirectUri: string; state: string; nonce: string; challenge: string; idTokenHint?: string; loginHint?: string; consent?: boolean }): string {
  const params = new URLSearchParams({
    response_type: 'code', client_id: input.clientId ?? REGISTRATION_CLIENT, redirect_uri: input.redirectUri, scope: SCOPES, resource: RESOURCE,
    state: input.state, nonce: input.nonce, code_challenge: input.challenge, code_challenge_method: 'S256', ext_agent_host_id: input.hostId
  })
  // The app name is registration metadata; returning sign-ins omit it.
  if (!input.clientId) params.set('agent_name_hint', AGENT_NAME)
  if (input.idTokenHint) params.set('id_token_hint', input.idTokenHint)
  if (input.loginHint) params.set('login_hint', input.loginHint)
  if (input.consent) params.set('prompt', 'consent')
  return `${AUTHORIZE_URL}?${params.toString()}`
}

async function readText(response: Response): Promise<string | null> {
  const reader = response.body?.getReader()
  if (!reader) return null
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > MAX_BODY_BYTES) { void reader.cancel().catch(() => undefined); return null }
      chunks.push(value)
    }
  } catch { return null }
  return Buffer.concat(chunks).toString('utf8')
}

function parseJson(text: string | null): Json | null {
  if (text === null) return null
  try {
    const value: unknown = JSON.parse(text)
    return value && typeof value === 'object' && !Array.isArray(value) ? value as Json : null
  } catch { return null }
}

async function readJson(response: Response): Promise<Json | null> { return parseJson(await readText(response)) }

/**
 * A refused token request in whatever shape it came: OAuth (`error` + `error_description`),
 * OpenAI API (`error: {code, message}`), admission (`detail`), or a non-JSON page such as a
 * Cloudflare challenge. Refusals carry no credentials, so their text is safe to show.
 */
function tokenRefusal(response: Response, text: string | null): { code: string; description: string } {
  const body = parseJson(text)
  const nested = body?.error && typeof body.error === 'object' && !Array.isArray(body.error) ? body.error as Json : null
  const named = [body?.error, nested?.code, nested?.type, body?.code].find((value): value is string => typeof value === 'string' && OAUTH_CODE.test(value))
  const description = oauthDescription(body?.error_description) || oauthDescription(nested?.message) || oauthDescription(body?.detail) || oauthDescription(body?.message)
  if (named) return { code: named, description }
  if (body) return { code: `http_${response.status}`, description: description || oauthDescription(text) }
  const challenged = response.headers.get('cf-mitigated') ? 'Cloudflare challenge' : ''
  const page = oauthDescription((text ?? '').replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]*>/g, ' '))
  return { code: `http_${response.status}`, description: [challenged, page].filter(Boolean).join(' · ').slice(0, 200) }
}

/** Redirects are refused so a token or code never follows a Location header. */
async function request(fetchImpl: typeof fetch, url: string, init: RequestInit, timeoutMs = REQUEST_TIMEOUT_MS): Promise<Response> {
  try { return await fetchImpl(url, { ...init, redirect: 'manual', signal: AbortSignal.timeout(timeoutMs) }) }
  catch { throw new Error('AGENT_CHATGPT_NETWORK_FAILED') }
}

function epochMs(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) return value < 1e12 ? value * 1000 : value
  if (typeof value === 'string' && value) { const parsed = Date.parse(value); return Number.isFinite(parsed) ? parsed : null }
  return null
}

async function tokenRequest(fetchImpl: typeof fetch, form: Record<string, string>, now: number): Promise<TokenSet> {
  const response = await request(fetchImpl, TOKEN_URL, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' }, body: new URLSearchParams(form).toString() })
  const text = await readText(response)
  if (!response.ok) {
    const refusal = tokenRefusal(response, text)
    throw new ChatGptOAuthError(refusal.code, response.status, refusal.description)
  }
  const body = parseJson(text)
  const accessToken = body?.access_token
  const expiresIn = body?.expires_in
  if (typeof accessToken !== 'string' || !accessToken || accessToken.length > 16_384) throw new Error('AGENT_CHATGPT_RESPONSE_INVALID')
  const refreshToken = typeof body?.refresh_token === 'string' && body.refresh_token ? body.refresh_token : null
  const idToken = typeof body?.id_token === 'string' && body.id_token ? body.id_token : null
  const scopes = typeof body?.scope === 'string' ? body.scope.split(/\s+/).filter(Boolean) : null
  const seconds = typeof expiresIn === 'number' && expiresIn > 0 ? expiresIn : 3600
  return { accessToken, refreshToken, idToken, expiresAt: now + seconds * 1000, earliestRefreshAt: epochMs(body?.earliest_refresh_at), scopes }
}

let discovery: { fetchedAt: number; jwksUri: string; revocationEndpoint: string | null; keys: Json[] } | null = null

async function discover(fetchImpl: typeof fetch, refreshKeys = false): Promise<NonNullable<typeof discovery>> {
  const now = Date.now()
  if (discovery && !refreshKeys && now - discovery.fetchedAt < DISCOVERY_TTL_MS) return discovery
  const config = await readJson(await request(fetchImpl, DISCOVERY_URL, { headers: { accept: 'application/json' } }))
  const { jwksUri, revocationEndpoint } = await callAgentSecurity<{ jwksUri: string; revocationEndpoint: string | null }>(
    { op: 'chatgpt-discovery', document: config }
  ).catch(() => { throw Error('AGENT_CHATGPT_DISCOVERY_FAILED') })
  const jwks = await readJson(await request(fetchImpl, jwksUri, { headers: { accept: 'application/json' } }))
  if (!Array.isArray(jwks?.keys)) throw new Error('AGENT_CHATGPT_DISCOVERY_FAILED')
  discovery = { fetchedAt: now, jwksUri, revocationEndpoint, keys: jwks.keys.filter((key): key is Json => Boolean(key) && typeof key === 'object') }
  return discovery
}

/** Drops the cached discovery document and keys (tests). */
export function resetChatGptDiscovery(): void { discovery = null }

export async function verifyChatGptIdToken(fetchImpl: typeof fetch, token: string, expect: { clientId: string; nonce?: string; now: number }): Promise<{ subject: string; email: string | null }> {
  type Identity = { subject: string; email: string | null }
  const check = (keys: Json[]) => callAgentSecurity<Identity | { unknownKey: true }>(
    { op: 'chatgpt-identity', token, keys, ...expect }
  ).catch(() => { throw Error('AGENT_CHATGPT_ID_TOKEN_INVALID') })
  let result = await check((await discover(fetchImpl)).keys)
  if ('unknownKey' in result) result = await check((await discover(fetchImpl, true)).keys)
  if ('unknownKey' in result) throw Error('AGENT_CHATGPT_ID_TOKEN_INVALID')
  return result
}

export interface ChatGptSignInOptions {
  fetch: typeof fetch
  openExternal(url: string): Promise<void>
  /** Stable for this install: ext_agent_host_id. */
  hostId: string
  /** Re-authorizes this registration; absent registers a new one. */
  clientId?: string
  idTokenHint?: string
  loginHint?: string
  consent?: boolean
  signal?: AbortSignal
  timeoutMs?: number
  now?(): number
}

export type ChatGptSignInResult = Omit<ChatGptAccountRecord, 'accessToken' | 'refreshToken'> & { accessToken: string; refreshToken: string }

function escapeHtml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

function callbackPage(ok: boolean, message: string): string {
  const title = ok ? 'ChatGPT 登录完成' : 'ChatGPT 登录没有完成'
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>${title}</title><style>body{font-family:system-ui,sans-serif;display:grid;place-items:center;min-height:100vh;margin:0;color:#202123}main{max-width:480px;padding:32px}h1{font-size:20px}p{line-height:1.6;color:#565869}</style></head><body><main><h1>${title}</h1><p>${message}</p></main></body></html>`
}

/**
 * One browser sign-in. The loopback listener on 127.0.0.1 (any free port; only the port may
 * vary between sign-ins) starts before the browser opens and closes when this settles.
 */
export async function signInWithChatGpt(options: ChatGptSignInOptions): Promise<ChatGptSignInResult> {
  const now = options.now ?? Date.now
  if (options.signal?.aborted) throw new Error('AGENT_CHATGPT_SIGNIN_CANCELLED')
  const { state, nonce, challenge, verifier } = await beginProviderLogin()
  if (options.signal?.aborted) throw new Error('AGENT_CHATGPT_SIGNIN_CANCELLED')
  let answer: ((value: { params: URLSearchParams; response: ServerResponse }) => void) | undefined
  const callback = new Promise<{ params: URLSearchParams; response: ServerResponse }>(resolve => { answer = resolve })
  const server = createServer(async (incoming: IncomingMessage, response: ServerResponse) => {
    let url: URL
    try { url = new URL(incoming.url ?? '/', 'http://127.0.0.1') }
    catch { response.writeHead(400).end(); return }
    if (incoming.method !== 'GET' || url.pathname !== CALLBACK_PATH) { response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }).end('Not found'); return }
    // Another tab or page cannot finish this sign-in without its state.
    if (url.searchParams.getAll('state').length !== 1 || await matchAgentSecret(url.searchParams.get('state') ?? '', [state]) !== 0) { response.writeHead(400, { 'content-type': 'text/html; charset=utf-8' }).end(callbackPage(false, '登录状态无效或已过期，请回到 WeFlow-Lite 重新登录。')); return }
    if (!answer) { response.writeHead(409, { 'content-type': 'text/html; charset=utf-8' }).end(callbackPage(false, '这次登录已经在处理，请回到 WeFlow-Lite 查看结果。')); return }
    answer({ params: url.searchParams, response })
    answer = undefined
  })
  let settledResponse: ServerResponse | undefined
  try {
    await new Promise<void>((resolve, reject) => {
      server.once('error', () => reject(new Error('AGENT_CHATGPT_CALLBACK_UNAVAILABLE')))
      server.listen(0, '127.0.0.1', () => resolve())
    })
    const port = (server.address() as AddressInfo).port
    const redirectUri = `http://127.0.0.1:${port}${CALLBACK_PATH}`
    const url = chatGptAuthorizeUrl({ clientId: options.clientId, hostId: options.hostId, redirectUri, state, nonce, challenge,
      idTokenHint: options.idTokenHint, loginHint: options.loginHint, consent: options.consent })
    try { await options.openExternal(url) } catch { throw new Error('AGENT_CHATGPT_BROWSER_FAILED') }
    let timer: NodeJS.Timeout | undefined
    let onAbort: (() => void) | undefined
    const { params, response } = await Promise.race([
      callback,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error('AGENT_CHATGPT_SIGNIN_TIMEOUT')), options.timeoutMs ?? SIGN_IN_TIMEOUT_MS)
        onAbort = () => reject(new Error('AGENT_CHATGPT_SIGNIN_CANCELLED'))
        options.signal?.addEventListener('abort', onAbort, { once: true })
      })
    ]).finally(() => { clearTimeout(timer); if (onAbort) options.signal?.removeEventListener('abort', onAbort) })
    settledResponse = response
    const error = params.get('error')
    if (error === 'access_denied') throw new Error('AGENT_CHATGPT_SIGNIN_DENIED')
    if (error) throw new ChatGptSignInFailure(oauthDetail('authorize', OAUTH_CODE.test(error) ? error : 'error', oauthDescription(params.get('error_description'))))
    const registration = await callAgentSecurity<{ clientId: string } | { error: string }>(
      { op: 'chatgpt-registration', current: options.clientId, issued: params.get('client_id') }
    ).catch(() => { throw new ChatGptSignInFailure('callback client_id invalid') })
    if ('error' in registration) throw new Error(registration.error)
    const { clientId } = registration
    const code = params.get('code')
    if (!code) throw new ChatGptSignInFailure('callback code missing')
    let tokens: TokenSet
    try {
      tokens = await tokenRequest(options.fetch, { grant_type: 'authorization_code', client_id: clientId, code, code_verifier: verifier, redirect_uri: redirectUri, resource: RESOURCE }, now())
    } catch (reason) {
      throw reason instanceof ChatGptOAuthError ? new ChatGptSignInFailure(oauthDetail('token', `${reason.oauthCode} (HTTP ${reason.status})`, reason.description)) : reason
    }
    if (!tokens.idToken || !tokens.refreshToken) throw new Error('AGENT_CHATGPT_RESPONSE_INVALID')
    const identity = await verifyChatGptIdToken(options.fetch, tokens.idToken, { clientId, nonce, now: now() })
    const scopes = tokens.scopes ?? (params.get('scope') ?? '').split(/\s+/).filter(Boolean)
    const planEnabled = await allowsProviderAccess(undefined, scopes)
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(callbackPage(true, planEnabled
      ? '已登录，可以关闭这个页面回到 WeFlow-Lite。' : '已登录，但没有允许 WeFlow-Lite 使用你的 ChatGPT 套餐。回到 WeFlow-Lite 可以重新授权。'))
    settledResponse = undefined
    return { clientId, subject: identity.subject, email: identity.email, idToken: tokens.idToken, accessToken: tokens.accessToken, refreshToken: tokens.refreshToken,
      expiresAt: tokens.expiresAt, earliestRefreshAt: tokens.earliestRefreshAt, scopes }
  } catch (reason) {
    const coded = reason instanceof Error && /^AGENT_CHATGPT_[A-Z_]+$/.test(reason.message)
    const code = coded ? reason.message : 'AGENT_CHATGPT_SIGNIN_FAILED'
    // OpenAI's own words (or the unexpected failure) travel with the code: without them a failed sign-in cannot be told apart.
    const detail = reason instanceof ChatGptSignInFailure ? reason.detail
      : coded ? '' : oauthDescription(reason instanceof Error ? `${reason.name}: ${reason.message}` : String(reason))
    console.warn(JSON.stringify({schema:DIAGNOSTIC_SCHEMA,...diagnosticEvent({module:'agent',operation:'request',outcome:'failed',code})}))
    settledResponse?.writeHead(400, { 'content-type': 'text/html; charset=utf-8' }).end(callbackPage(false,
      code === 'AGENT_CHATGPT_SIGNIN_DENIED' ? '你取消了授权。需要时回到 WeFlow-Lite 重新登录。'
        : `登录没有完成，请回到 WeFlow-Lite 重新尝试。${detail ? `<br><br>OpenAI 返回：<code>${escapeHtml(detail)}</code>` : ''}`))
    throw new Error(detail ? `${code} (${detail})` : code)
  } finally {
    server.close()
    server.closeAllConnections()
  }
}

interface PrivateStore { load(): Promise<unknown | null>; save(value: unknown): Promise<void> }

export interface ChatGptAccountsDependencies {
  fetch: typeof fetch
  /** The file the model host reads its access token from. */
  tokenFile: string
  now?(): number
  studioCredential?(id: string, record: ChatGptAccountRecord): string
}

/**
 * Saved OAuth accounts, keyed by service ID. Legacy class/store/lease names stay stable for
 * persisted ChatGPT sessions. Google records have an explicit discriminator and separate
 * refresh rules. Refreshes are serialized per account and written before use.
 */
export class ChatGptAccounts {
  private readonly store: PrivateStore
  private readonly deps: ChatGptAccountsDependencies
  private accounts = new Map<string, ChatGptAccountRecord>()
  private host: string | null = null
  private loading: Promise<void> | null = null
  private writes: Promise<unknown> = Promise.resolve()
  private readonly refreshing = new Map<string, Promise<string>>()
  private armed = new Set<string>()
  private legacyOwner: string | null | undefined
  private tokenWrites = new Map<string, Promise<void>>()
  private closed = false
  private timer: NodeJS.Timeout | null = null
  private loadFailed = false

  constructor(store: PrivateStore, deps: ChatGptAccountsDependencies) {
    this.store = store
    this.deps = deps
  }

  ready(): Promise<void> {
    if (!this.loading) this.loading = this.load()
    return this.loading
  }

  /** Records that cannot be read stay unreadable (signed out) rather than being overwritten. */
  get failed(): boolean { return this.loadFailed }

  async status(id: string): Promise<AgentChatGptAccountStatus> {
    const account = this.accounts.get(id)
    return account ? callAgentSecurity({ op: 'account-status', account }) : { email: null, signedIn: false, planEnabled: false }
  }

  async usable(id: string): Promise<boolean> {
    const status = await this.status(id)
    return status.signedIn && status.planEnabled
  }

  record(id: string): ChatGptAccountRecord | undefined {
    const record = this.accounts.get(id)
    return record ? { ...record, scopes: [...record.scopes] } : undefined
  }

  /** Opaque identity for an original grant, never its rotating credential or subject. */
  async authorization(id: string): Promise<ChatGptAuthorization | undefined> {
    const record = this.accounts.get(id)
    const authorizationId = record?.authorizationId
    return authorizationId && await this.usable(id) && this.accounts.get(id) === record
      ? { schema: 'alpha.agent.chatgpt-authorization.v1', providerId: id, authorizationId } : undefined
  }

  /** The service saved for this account identity, if any. */
  findBySubject(clientId: string, subject: string): string | undefined {
    for (const [id, record] of this.accounts) if (record.clientId === clientId && record.subject === subject) return id
    return undefined
  }

  async hostId(): Promise<string> {
    await this.ready()
    if (!this.host) {
      this.host = `urn:uuid:${randomUUID()}`
      await this.persist()
    }
    return this.host
  }

  async put(id: string, record: ChatGptAccountRecord): Promise<void> {
    await this.ready()
    if (this.closed) throw new Error('AGENT_CHATGPT_SIGNIN_REQUIRED')
    if (this.loadFailed) throw new Error('AGENT_CHATGPT_STORE_UNAVAILABLE')
    // A sign-in replaces a grant. Never publish its material at an old host's
    // frozen file path, even when the saved provider and subject are unchanged.
    await this.disarm(id)
    this.accounts.set(id, { ...record, authorizationId: randomUUID(), scopes: [...record.scopes] })
    await this.persist()
  }

  /** A token valid for at least `margin`; refreshes (once at a time per account) when it is not. */
  async accessToken(id: string, margin = REQUEST_MARGIN_MS): Promise<string> {
    await this.ready()
    if (this.closed) throw new Error('AGENT_CHATGPT_SIGNIN_REQUIRED')
    const record = this.accounts.get(id)
    if (record?.provider === AISTUDIO_KIND || record?.provider === GEMINI_WEB_KIND) {
      if (!record.accessToken || !await verifyWebAccount(record)) throw Error('AGENT_AISTUDIO_SIGNIN_REQUIRED')
      if (!this.deps.studioCredential) throw Error('AGENT_AISTUDIO_RUNTIME_UNAVAILABLE')
      return this.deps.studioCredential(id, record)
    }
    if (!record?.accessToken || !record.refreshToken) throw new Error('AGENT_CHATGPT_SIGNIN_REQUIRED')
    if (!(await this.status(id)).planEnabled) throw new Error('AGENT_CHATGPT_PLAN_NOT_ENABLED')
    if (this.closed || this.accounts.get(id) !== record) throw new Error('AGENT_CHATGPT_SIGNIN_REQUIRED')
    const now = this.now()
    if (record.expiresAt - now > margin) return record.accessToken
    // Too early to renew (earliest_refresh_at): use the current token while it still works.
    if (record.earliestRefreshAt && now < record.earliestRefreshAt && record.expiresAt - now > 30_000) return record.accessToken
    const refreshKey = JSON.stringify([id, record.authorizationId])
    let pending = this.refreshing.get(refreshKey)
    if (!pending) {
      pending = this.refresh(id, record).finally(() => this.refreshing.delete(refreshKey))
      this.refreshing.set(refreshKey, pending)
    }
    return pending
  }

  /** Writes a fresh token for the model host and keeps renewing it until disarmed. */
  async prepareTokenFile(id: string): Promise<string> {
    await this.ready()
    const authorizationId = this.accounts.get(id)?.authorizationId
    const token = await this.accessToken(id, FILE_MARGIN_MS)
    if (this.closed || this.accounts.get(id)?.authorizationId !== authorizationId) throw new Error('AGENT_CHATGPT_SIGNIN_REQUIRED')
    if (this.legacyOwner === undefined) {
      this.legacyOwner = await callAgentSecurity<string | null>({ op: 'legacy-token-owner',
        accounts: [...this.accounts].map(([id, account]) => [id, account.accessToken]) })
      if (this.legacyOwner) this.armed.add(this.legacyOwner)
    }
    this.armed.add(id)
    await this.writeTokenFile(id, token, authorizationId)
    if (this.closed || this.accounts.get(id)?.authorizationId !== authorizationId) throw new Error('AGENT_CHATGPT_SIGNIN_REQUIRED')
    if (!this.timer) {
      this.timer = setInterval(() => { void this.renewArmed() }, FILE_CHECK_MS)
      this.timer.unref?.()
    }
    return this.tokenFile(id, authorizationId)
  }

  async disarm(id?: string): Promise<void> {
    const ids = id ? [id] : [...this.armed]
    for (const account of ids) {
      const file = this.tokenFile(account)
      this.armed.delete(account)
      await this.tokenWrites.get(account)?.catch(() => undefined)
      await unlink(file).catch(() => undefined)
      // Retire the old provider-only path; it is never reused for a new grant.
      await unlink(this.deps.tokenFile + '.' + createHash('sha256').update(account).digest('hex').slice(0, 24)).catch(() => undefined)
    }
    if (!id || this.legacyOwner === id) { await unlink(this.deps.tokenFile).catch(() => undefined); this.legacyOwner = null }
    if (!this.armed.size && this.timer) { clearInterval(this.timer); this.timer = null }
  }

  /** Revokes the refresh token, then clears the tokens and keeps the registration for the next sign-in. */
  async signOut(id: string): Promise<boolean> {
    await this.ready()
    const record = this.accounts.get(id)
    if (!record) return true
    // Google uses a shared installed-client grant. Revoking it can also sign out
    // unrelated clients; only clear this app's Google material and leases here.
    const revoked = record.provider === AISTUDIO_KIND || record.provider === GEMINI_WEB_KIND || isGoogleAccount(record) ? false : record.refreshToken ? await this.revoke(record) : true
    const current = this.accounts.get(id)
    if (current) {
      this.accounts.set(id, { ...current, accessToken: null, refreshToken: null, expiresAt: 0, earliestRefreshAt: null })
      await this.persist()
    }
    await this.disarm(id)
    return revoked
  }

  async remove(id: string): Promise<boolean> {
    const revoked = await this.signOut(id)
    if (this.accounts.delete(id)) await this.persist()
    return revoked
  }

  async close(): Promise<void> {
    this.closed = true
    await this.disarm()
    // Rotating refreshes already issued must finish their durable update before
    // the owner releases its encrypted store. No new file may be armed meanwhile.
    await Promise.allSettled([...this.refreshing.values()])
    await this.writes.catch(() => undefined)
  }

  private now(): number { return (this.deps.now ?? Date.now)() }

  private async renewArmed(): Promise<void> {
    for (const id of [...this.armed]) { const authorizationId = this.accounts.get(id)?.authorizationId
    try { await this.accessToken(id, FILE_MARGIN_MS) }
    catch (reason) {
      // A grant that is gone stops the model host from using a dead token; a network error retries next tick.
      if (this.accounts.get(id)?.authorizationId === authorizationId && reason instanceof Error && /SIGNIN_REQUIRED|PLAN_NOT_ENABLED/.test(reason.message)) await this.disarm(id)
    } }
  }

  private async refresh(id: string, record: ChatGptAccountRecord): Promise<string> {
    if (isGoogleAccount(record)) {
      let next: ChatGptAccountRecord
      try { next = await refreshGoogleAccount(this.deps.fetch, record) }
      catch (error) {
        if (error instanceof Error && error.message === 'AGENT_GOOGLE_SIGNIN_REQUIRED') {
          const current = this.accounts.get(id)
          if (current?.authorizationId === record.authorizationId && current?.refreshToken === record.refreshToken) {
            this.accounts.set(id, { ...current, accessToken: null, refreshToken: null, expiresAt: 0 })
            await this.persist(); await this.disarm(id)
          }
        }
        throw error
      }
      const current = this.accounts.get(id)
      if (this.closed || !current || current.authorizationId !== record.authorizationId || current.refreshToken !== record.refreshToken) throw Error('AGENT_GOOGLE_SIGNIN_REQUIRED')
      this.accounts.set(id, next); await this.persist()
      if (this.armed.has(id)) await this.writeTokenFile(id, next.accessToken!)
      return next.accessToken!
    }
    let tokens: TokenSet
    try {
      tokens = await tokenRequest(this.deps.fetch, { grant_type: 'refresh_token', client_id: record.clientId, refresh_token: record.refreshToken!, resource: RESOURCE }, this.now())
    } catch (reason) {
      if (reason instanceof ChatGptOAuthError && TERMINAL_REFRESH_ERRORS.has(reason.oauthCode)) {
        const current = this.accounts.get(id)
        if (current?.authorizationId === record.authorizationId && current?.refreshToken === record.refreshToken) {
          this.accounts.set(id, { ...current, accessToken: null, refreshToken: null, expiresAt: 0, earliestRefreshAt: null })
          await this.persist()
          await this.disarm(id)
        }
        throw new Error('AGENT_CHATGPT_SIGNIN_REQUIRED')
      }
      throw new Error(reason instanceof Error && reason.message === 'AGENT_CHATGPT_NETWORK_FAILED' ? reason.message : 'AGENT_CHATGPT_REFRESH_FAILED')
    }
    let idToken = record.idToken
    if (tokens.idToken) {
      // A refreshed ID token must still name the same account.
      const identity = await verifyChatGptIdToken(this.deps.fetch, tokens.idToken, { clientId: record.clientId, now: this.now() })
      if (await matchAgentSecret(identity.subject, [record.subject]) !== 0) throw new Error('AGENT_CHATGPT_ACCOUNT_MISMATCH')
      idToken = tokens.idToken
    }
    const current = this.accounts.get(id)
    // Signed out, removed or signed in again meanwhile: this result is not the account's anymore.
    if (!current || current.authorizationId !== record.authorizationId || current.refreshToken !== record.refreshToken) throw new Error('AGENT_CHATGPT_SIGNIN_REQUIRED')
    const next: ChatGptAccountRecord = { ...current, idToken, accessToken: tokens.accessToken, refreshToken: tokens.refreshToken ?? current.refreshToken,
      expiresAt: tokens.expiresAt, earliestRefreshAt: tokens.earliestRefreshAt, scopes: tokens.scopes ?? current.scopes }
    this.accounts.set(id, next)
    await this.persist()
    if (this.armed.has(id)) await this.writeTokenFile(id, next.accessToken!)
    return next.accessToken!
  }

  private async revoke(record: ChatGptAccountRecord): Promise<boolean> {
    for (let attempt = 0; attempt < 3; attempt++) {
      if (attempt) await new Promise(resolve => setTimeout(resolve, 500 * 3 ** (attempt - 1)))
      try {
        const endpoint = (await discover(this.deps.fetch)).revocationEndpoint
        if (!endpoint) return false
        const response = await request(this.deps.fetch, endpoint, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ token: record.refreshToken!, token_type_hint: 'refresh_token', client_id: record.clientId }).toString() }, REVOKE_TIMEOUT_MS)
        void response.body?.cancel().catch(() => undefined)
        if (response.ok) return true
        if (response.status < 500) return false
      } catch { /* network: retry */ }
    }
    return false
  }

  private tokenFile(id: string, authorizationId = this.accounts.get(id)?.authorizationId): string {
    return this.deps.tokenFile + '.grant.' + createHash('sha256').update(JSON.stringify([id, authorizationId ?? null])).digest('hex')
  }
  private async writeTokenFile(id: string, token: string, authorizationId = this.accounts.get(id)?.authorizationId): Promise<void> {
    const operation = (this.tokenWrites.get(id) ?? Promise.resolve()).catch(() => undefined).then(async () => {
      if (this.closed || !this.armed.has(id) || this.accounts.get(id)?.authorizationId !== authorizationId) return
      const record = this.accounts.get(id)!
      const material = isGoogleAccount(record) ? JSON.stringify({ accessToken: token, projectId: record.projectId }) : token
      await writePrivateConfigFile(this.tokenFile(id, authorizationId), Buffer.from(material, 'utf8'))
      if (this.legacyOwner === id) await writePrivateConfigFile(this.deps.tokenFile, Buffer.from(token, 'utf8'))
    })
    this.tokenWrites.set(id, operation)
    try { await operation } finally { if (this.tokenWrites.get(id) === operation) this.tokenWrites.delete(id) }
  }

  private persist(): Promise<void> {
    if (this.loadFailed) return Promise.reject(new Error('AGENT_CHATGPT_STORE_UNAVAILABLE'))
    const snapshot = { version: 1, hostId: this.host, accounts: Object.fromEntries(this.accounts) }
    const write = this.writes.catch(() => undefined).then(() => this.store.save(snapshot))
    this.writes = write
    return write
  }

  private async load(): Promise<void> {
    let raw: unknown
    try { raw = await this.store.load() } catch { this.loadFailed = true; return }
    if (raw === null) return
    try {
      const value = await callAgentSecurity<{ hostId: string | null; accounts: Record<string, ChatGptAccountRecord>; migrated: boolean }>(
        { op: 'stored-accounts', state: raw })
      this.accounts = new Map(Object.entries(value.accounts))
      this.host = value.hostId
      // Persist legacy identities before any caller can freeze one in a session.
      if (value.migrated) await this.persist()
    } catch { this.accounts.clear(); this.host = null; this.loadFailed = true }
  }
}

export interface ChatGptAuthorization {
  schema: 'alpha.agent.chatgpt-authorization.v1'
  providerId: string
  authorizationId: string
}
