import { allowsProviderAccess, beginProviderLogin, callAgentSecurity, matchAgentSecret } from './agent-security-service.ts'
import { createServer } from 'node:http'
import { setTimeout as delay } from 'node:timers/promises'
import type { ChatGptAccountRecord } from './agent-chatgpt-auth.ts'
import { GOOGLE_ACCOUNT_BASE_URL, GOOGLE_ACCOUNT_KIND, GOOGLE_ACCOUNT_SCOPE, GOOGLE_ACCOUNT_USER_AGENT } from '../shared/agent-google-protocol.ts'
import { googleModelFamily, googleModelEffort, modelCapabilities } from '../shared/agent-model-capabilities.ts'
import type { AgentModelOption } from '../shared/agent-settings.ts'

// Public installed-client protocol identifiers, not a user credential or Alpha signing secret.
// Interoperability reference: router-for-me/CLIProxyAPI internal/auth/antigravity/constants.go.
export const GOOGLE_ACCOUNT_CLIENT_ID = '1071006060591-tmhssin2h21lcre235vtolojh4g403ep.apps.googleusercontent.com'
export const GOOGLE_ACCOUNT_REDIRECT = 'http://localhost:51121/oauth-callback'
const TOKEN_URL = 'https://oauth2.googleapis.com/token'
const SCOPES = [GOOGLE_ACCOUNT_SCOPE, 'https://www.googleapis.com/auth/userinfo.email', 'https://www.googleapis.com/auth/userinfo.profile',
  'https://www.googleapis.com/auth/aicode', 'https://www.googleapis.com/auth/cclog', 'https://www.googleapis.com/auth/experimentsandconfigs']
type Json = Record<string, unknown>
const json = (value: unknown): value is Json => value !== null && typeof value === 'object' && !Array.isArray(value)

/** Same owner/lease machinery as ChatGPT; the discriminator keeps identity and refresh separate. */
export function isGoogleAccount(record: ChatGptAccountRecord): boolean { return record.provider === GOOGLE_ACCOUNT_KIND }
export function validGoogleAccount(record: Partial<ChatGptAccountRecord>): Promise<boolean> {
  return callAgentSecurity({ op: 'google-account', account: record })
}

/** Bound responses and never follow a redirect with tokens, codes, or account material. */
async function request(fetchImpl: typeof fetch, url: string, init: RequestInit, signal?: AbortSignal): Promise<Response> {
  try { return await fetchImpl(url, { ...init, redirect: 'manual', signal: AbortSignal.any([AbortSignal.timeout(30_000), ...(signal ? [signal] : [])]) }) }
  catch { throw Error(signal?.aborted ? 'AGENT_GOOGLE_SIGNIN_CANCELLED' : 'AGENT_GOOGLE_NETWORK_FAILED') }
}
async function readJson(response: Response): Promise<Json> {
  if (!response.body) throw Error('AGENT_GOOGLE_RESPONSE_INVALID')
  const reader = response.body.getReader(), chunks: Uint8Array[] = []; let size = 0
  try {
    for (;;) {
      const part = await reader.read(); if (part.done) break
      size += part.value.byteLength
      if (size > 4 * 1024 * 1024) throw Error('AGENT_GOOGLE_RESPONSE_INVALID')
      chunks.push(part.value)
    }
    const body: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)))
    if (json(body)) return body
    throw Error()
  } catch { void reader.cancel().catch(() => undefined); throw Error('AGENT_GOOGLE_RESPONSE_INVALID') }
  finally { reader.releaseLock() }
}
async function tokenRequest(fetchImpl: typeof fetch, form: Record<string, string>, signal?: AbortSignal) {
  const encoded = await callAgentSecurity<string>({ op: 'google-form', form: Object.entries(form) })
  const response = await request(fetchImpl, TOKEN_URL, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: encoded }, signal)
  const body = await readJson(response)
  if (!response.ok) throw Error(body.error === 'invalid_grant' || body.error === 'invalid_client' ? 'AGENT_GOOGLE_SIGNIN_REQUIRED' : 'AGENT_GOOGLE_TOKEN_REJECTED')
  if (typeof body.access_token !== 'string' || !/^[\x21-\x7e]{1,16384}$/.test(body.access_token)
    || typeof body.expires_in !== 'number' || !Number.isFinite(body.expires_in) || body.expires_in <= 0 || body.expires_in > 86_400
    || (body.refresh_token !== undefined && (typeof body.refresh_token !== 'string' || !/^[\x21-\x7e]{1,16384}$/.test(body.refresh_token)))) throw Error('AGENT_GOOGLE_RESPONSE_INVALID')
  const scopes = typeof body.scope === 'string' ? body.scope.split(/\s+/).filter(Boolean) : undefined
  return { accessToken: body.access_token, refreshToken: body.refresh_token as string | undefined, expiresAt: Date.now() + body.expires_in * 1000, scopes }
}
async function accountRequest(fetchImpl: typeof fetch, accessToken: string, method: string, body: Json, signal?: AbortSignal): Promise<Json> {
  const response = await request(fetchImpl, `${GOOGLE_ACCOUNT_BASE_URL}/v1internal:${method}`, { method: 'POST',
    headers: { authorization: `Bearer ${accessToken}`, 'content-type': 'application/json', 'user-agent': GOOGLE_ACCOUNT_USER_AGENT }, body: JSON.stringify(body) }, signal)
  if (!response.ok) {
    void response.body?.cancel().catch(() => undefined)
    throw Error(response.status === 401 ? 'AGENT_GOOGLE_SIGNIN_REQUIRED' : response.status === 403 ? 'AGENT_GOOGLE_ACCOUNT_NOT_ELIGIBLE' : 'AGENT_GOOGLE_SERVICE_UNAVAILABLE')
  }
  return readJson(response)
}
/** Both sources are optional: a missing summary must not hide per-model quota. */
export async function fetchGoogleAccountQuota(fetchImpl: typeof fetch, accessToken: string, projectId: string) {
  const results = await Promise.allSettled(['retrieveUserQuotaSummary', 'fetchAvailableModels'].map(method =>
    accountRequest(fetchImpl, accessToken, method, { project: projectId })))
  const { googleQuotaBuckets } = await import('./agent-quota.ts')
  if (results.every(row => row.status === 'rejected')) throw Error('AGENT_GOOGLE_SERVICE_UNAVAILABLE')
  return googleQuotaBuckets(results[0]?.status === 'fulfilled' ? results[0].value : undefined,
    results[1]?.status === 'fulfilled' ? results[1].value : undefined)
}
export async function fetchGoogleAccountModels(fetchImpl: typeof fetch, accessToken: string, projectId: string, signal?: AbortSignal): Promise<AgentModelOption[]> {
  const body = await accountRequest(fetchImpl, accessToken, 'fetchAvailableModels', { project: projectId }, signal)
  if (!json(body.models)) throw Error('AGENT_GOOGLE_RESPONSE_INVALID')
  // This provider implements Gemini's native format. Other model families are not silently advertised.
  const groups = new Map<string, AgentModelOption>()
  for (const [id, row] of Object.entries(body.models).slice(0, 1000)) {
    if (!/^gemini-[A-Za-z0-9._:+-]{1,240}$/.test(id) || !json(row) || row.disabled === true || id.endsWith('-disabled')) continue
    const family = googleModelFamily(id), effort = googleModelEffort(id)
    const previous = groups.get(family), capabilities = { ...previous?.capabilities, ...modelCapabilities(row) }
    if (effort) {
      capabilities.reasoningModels = { ...previous?.capabilities?.reasoningModels, [effort]: id }
      capabilities.reasoningLevels = ['low', 'medium', 'high', 'xhigh'].filter(level => capabilities.reasoningModels?.[level as 'low']) as NonNullable<typeof capabilities.reasoningLevels>
    }
    const name = typeof row.displayName === 'string' ? row.displayName.slice(0, 200).replace(/\s*\((?:Low|Medium|High|XHigh)\)$/i, '') : family
    groups.set(family, { id: family, name, ...(Object.keys(capabilities).length ? { capabilities } : {}) })
  }
  return [...groups.values()]
}

/** First use can require server-managed enrollment; accept only a project returned by Google. */
async function resolveProject(fetchImpl: typeof fetch, accessToken: string, signal: AbortSignal): Promise<string> {
  const extract = (value: unknown): string | undefined => {
    const id = typeof value === 'string' ? value : json(value) ? value.id : undefined
    return typeof id === 'string' && /^[a-zA-Z0-9._:-]{1,256}$/.test(id) ? id : undefined
  }
  const loaded = await accountRequest(fetchImpl, accessToken, 'loadCodeAssist', { metadata: { ideType: 'ANTIGRAVITY' } }, signal)
  const existing = extract(loaded.cloudaicompanionProject)
  if (existing) return existing
  const allowed = Array.isArray(loaded.allowedTiers) ? loaded.allowedTiers.filter(json).filter(row => row.userDefinedCloudaicompanionProject !== true) : []
  const tier = allowed.find(row => row.isDefault === true) ?? allowed[0]
  if (!tier || typeof tier.id !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(tier.id)) throw Error('AGENT_GOOGLE_ACCOUNT_NOT_ELIGIBLE')
  for (let attempt = 0; attempt < 6; attempt++) {
    const enrolled = await accountRequest(fetchImpl, accessToken, 'onboardUser', { tier_id: tier.id,
      metadata: { ide_type: 'ANTIGRAVITY', ide_name: 'antigravity', ide_version: GOOGLE_ACCOUNT_USER_AGENT.split('/').at(-1) } }, signal)
    if (enrolled.error) throw Error('AGENT_GOOGLE_ACCOUNT_NOT_ELIGIBLE')
    if (enrolled.done === true) {
      const project = json(enrolled.response) ? extract(enrolled.response.cloudaicompanionProject) : undefined
      if (!project) throw Error('AGENT_GOOGLE_ACCOUNT_NOT_ELIGIBLE')
      return project
    }
    if (attempt < 5) await delay(1000, undefined, { signal })
  }
  throw Error('AGENT_GOOGLE_SERVICE_UNAVAILABLE')
}
export async function refreshGoogleAccount(fetchImpl: typeof fetch, record: ChatGptAccountRecord): Promise<ChatGptAccountRecord> {
  if (!await validGoogleAccount(record) || !record.refreshToken) throw Error('AGENT_GOOGLE_SIGNIN_REQUIRED')
  const token = await tokenRequest(fetchImpl, { grant_type: 'refresh_token', refresh_token: record.refreshToken })
  if (token.scopes && !await allowsProviderAccess(GOOGLE_ACCOUNT_KIND, token.scopes)) throw Error('AGENT_GOOGLE_SIGNIN_REQUIRED')
  return { ...record, ...token, refreshToken: token.refreshToken ?? record.refreshToken, scopes: token.scopes ?? record.scopes, earliestRefreshAt: null }
}
export interface GoogleSignInOptions {
  fetch: typeof fetch
  openExternal(url: string): Promise<void>
  signal?: AbortSignal
  timeoutMs?: number
  loginHint?: string
}
function page(ok: boolean): string {
  return `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="referrer" content="no-referrer"><title>Google 账号登录</title><body><h1>${ok ? '已收到 Google 授权' : '登录没有完成'}</h1><p>请回到 WeFlow-Lite 查看登录和模型加载结果。</p></body></html>`
}
export async function signInWithGoogle(options: GoogleSignInOptions): Promise<ChatGptAccountRecord> {
  if (options.signal?.aborted) throw Error('AGENT_GOOGLE_SIGNIN_CANCELLED')
  const { state, verifier, challenge } = await beginProviderLogin()
  if (options.signal?.aborted) throw Error('AGENT_GOOGLE_SIGNIN_CANCELLED')
  const lifetime = new AbortController(), signal = AbortSignal.any([lifetime.signal, ...(options.signal ? [options.signal] : [])])
  const redirect = new URL(GOOGLE_ACCOUNT_REDIRECT)
  let answer: ((params: URLSearchParams) => void) | undefined
  const callback = new Promise<URLSearchParams>(resolve => { answer = resolve })
  const server = createServer(async (incoming, response) => {
    response.setHeader('cache-control', 'no-store'); response.setHeader('referrer-policy', 'no-referrer')
    response.setHeader('connection', 'close')
    let url: URL
    try { url = new URL(incoming.url ?? '/', redirect.origin) } catch { response.writeHead(400).end(); return }
    if (incoming.method !== 'GET' || incoming.headers.host !== redirect.host || url.pathname !== redirect.pathname) { response.writeHead(404).end(); return }
    if (url.searchParams.getAll('state').length !== 1 || await matchAgentSecret(url.searchParams.get('state') ?? '', [state]) !== 0) { response.writeHead(400).end(); return }
    if (!answer) { response.writeHead(409).end(); return }
    const done = answer; answer = undefined
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(page(!url.searchParams.has('error')))
    done(url.searchParams)
  })
  let timer: NodeJS.Timeout | undefined, abort: (() => void) | undefined
  let issued: ChatGptAccountRecord | undefined, timedOut = false
  const stopped = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => { timedOut = true; lifetime.abort(); reject(Error('AGENT_GOOGLE_SIGNIN_TIMEOUT')) }, options.timeoutMs ?? 300_000)
    abort = () => reject(Error('AGENT_GOOGLE_SIGNIN_CANCELLED'))
    options.signal?.addEventListener('abort', abort, { once: true })
  })
  // Attach a rejection handler before opening the browser or awaiting a listener.
  void stopped.catch(() => undefined)
  try {
    await new Promise<void>((resolve, reject) => { server.once('error', () => reject(Error('AGENT_GOOGLE_CALLBACK_UNAVAILABLE'))); server.listen(Number(redirect.port), '127.0.0.1', resolve) })
    if (signal.aborted) throw Error('AGENT_GOOGLE_SIGNIN_CANCELLED')
    const params = new URLSearchParams({ client_id: GOOGLE_ACCOUNT_CLIENT_ID, response_type: 'code', redirect_uri: GOOGLE_ACCOUNT_REDIRECT,
      scope: SCOPES.join(' '), state, code_challenge: challenge, code_challenge_method: 'S256', access_type: 'offline', prompt: 'consent' })
    if (options.loginHint) params.set('login_hint', options.loginHint)
    try { await Promise.race([options.openExternal(`https://accounts.google.com/o/oauth2/v2/auth?${params}`), stopped]) }
    catch (error) { if (error instanceof Error && /^AGENT_GOOGLE_/.test(error.message)) throw error; throw Error('AGENT_GOOGLE_BROWSER_FAILED') }
    const result = await Promise.race([callback, stopped])
    if (result.get('error')) throw Error(result.get('error') === 'access_denied' ? 'AGENT_GOOGLE_SIGNIN_DENIED' : 'AGENT_GOOGLE_TOKEN_REJECTED')
    const code = result.get('code')
    if (!code || code.length > 8192) throw Error('AGENT_GOOGLE_RESPONSE_INVALID')
    const token = await tokenRequest(options.fetch, { code, code_verifier: verifier, grant_type: 'authorization_code', redirect_uri: GOOGLE_ACCOUNT_REDIRECT }, signal)
    if (!token.refreshToken) throw Error('AGENT_GOOGLE_RESPONSE_INVALID')
    issued = { provider: GOOGLE_ACCOUNT_KIND, projectId: '', clientId: GOOGLE_ACCOUNT_CLIENT_ID, subject: '', email: null, idToken: '',
      accessToken: token.accessToken, refreshToken: token.refreshToken, expiresAt: token.expiresAt, earliestRefreshAt: null, scopes: token.scopes ?? [...SCOPES] }
    if (!await allowsProviderAccess(GOOGLE_ACCOUNT_KIND, issued.scopes)) throw Error('AGENT_GOOGLE_ACCOUNT_NOT_ELIGIBLE')
    const profileResponse = await request(options.fetch, 'https://www.googleapis.com/oauth2/v2/userinfo?alt=json', { headers: { authorization: `Bearer ${token.accessToken}` } }, signal)
    if (!profileResponse.ok) { void profileResponse.body?.cancel().catch(() => undefined); throw Error('AGENT_GOOGLE_RESPONSE_INVALID') }
    const profile = await readJson(profileResponse)
    const identity = await callAgentSecurity<{ subject: string; email: string | null }>({ op: 'google-identity', profile })
      .catch(() => { throw Error('AGENT_GOOGLE_RESPONSE_INVALID') })
    const projectId = await resolveProject(options.fetch, token.accessToken, signal)
    issued = { ...issued, ...identity, projectId: typeof projectId === 'string' ? projectId : '' }
    if (!await validGoogleAccount(issued)) throw Error('AGENT_GOOGLE_ACCOUNT_NOT_ELIGIBLE')
    if (signal.aborted) throw Error('AGENT_GOOGLE_SIGNIN_CANCELLED')
    return issued
  } catch (error) {
    if (timedOut) throw Error('AGENT_GOOGLE_SIGNIN_TIMEOUT')
    if (signal.aborted) throw Error('AGENT_GOOGLE_SIGNIN_CANCELLED')
    throw error
  } finally {
    clearTimeout(timer); if (abort) options.signal?.removeEventListener('abort', abort)
    server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve()))
  }
}
