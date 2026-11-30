import { GEMINI_WEB_KIND, GEMINI_WEB_SCOPE } from '../shared/agent-gemini-web-protocol.ts'
/** Private owner IPC. Main has management authority; each session has one bound grant. */
import { createServer } from 'node:http'
import { once } from 'node:events'
import { randomBytes } from 'node:crypto'
import { isProtectionFailure } from './joint-protection.ts'
import { matchAgentSecret, verifyWebAccount } from './agent-security-service.ts'
import { ChatGptCredentialOwner, type ChatGptCredentialHolder, type ChatGptCredentialLease } from './agent-chatgpt-credential-owner.ts'
import type { ChatGptAccountRecord, ChatGptAuthorization } from './agent-chatgpt-auth.ts'
import { validGoogleAccount } from './agent-google-auth.ts'
import { AISTUDIO_KIND } from '../shared/agent-aistudio-protocol.ts'
import type { AiStudioBrowser } from './agent-aistudio-browser.ts'

interface Store { load(): Promise<unknown | null>; save(value: unknown): Promise<void> }
export interface ChatGptSessionCredentialCapability {
  schema: 'alpha.agent.session-credential.v1'
  ownerId: string; imageId: string; token: string; authorization: ChatGptAuthorization
}
export interface ChatGptCredentialEndpoint {
  schema: 'alpha.agent.credential-endpoint.v1'
  pid: number; instanceId: string; url: string
}
export interface ChatGptCredentialAdminConnection extends ChatGptCredentialEndpoint { token: string }
const exact = (value: unknown, keys: string): value is Record<string, any> => value !== null && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).sort().join() === keys
const id = (value: unknown, pattern: RegExp): value is string => typeof value === 'string' && pattern.test(value)
const sameAuthorization = (a: ChatGptAuthorization, b: ChatGptAuthorization) => a.providerId === b.providerId && a.authorizationId === b.authorizationId
const code = (error: unknown) => error instanceof Error && (/^(?:AGENT_|APP_LOCK_)[A-Z0-9_]{1,100}$/.test(error.message) || isProtectionFailure(error.message)) ? error.message : 'AGENT_CHATGPT_ENDPOINT_FAILED'
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
function authorization(value: unknown): ChatGptAuthorization {
  if (!exact(value, 'authorizationId,providerId,schema') || value.schema !== 'alpha.agent.chatgpt-authorization.v1'
    || !id(value.providerId, uuid) || !id(value.authorizationId, uuid)) throw Error('AGENT_CHATGPT_AUTHORIZATION_INVALID')
  return structuredClone(value) as ChatGptAuthorization
}
function capability(value: unknown): ChatGptSessionCredentialCapability {
  if (!exact(value, 'authorization,imageId,ownerId,schema,token') || value.schema !== 'alpha.agent.session-credential.v1'
    || !id(value.ownerId, /^[0-9a-f]{32}$/) || !id(value.imageId, /^[0-9a-f]{64}$/) || !id(value.token, /^[0-9a-f]{64}$/)) throw Error('AGENT_CHATGPT_SESSION_CAPABILITY_INVALID')
  return { schema: value.schema, ownerId: value.ownerId, imageId: value.imageId, token: value.token, authorization: authorization(value.authorization) }
}
async function account(value: unknown): Promise<ChatGptAccountRecord> {
  const google = value !== null && typeof value === 'object' && (value as Record<string, unknown>).provider === 'google-antigravity'
  const studio = value !== null && typeof value === 'object' && [AISTUDIO_KIND,GEMINI_WEB_KIND].includes((value as any).provider)
  if (!exact(value, google ? 'accessToken,clientId,earliestRefreshAt,email,expiresAt,idToken,projectId,provider,refreshToken,scopes,subject'
    : studio ? 'accessToken,clientId,earliestRefreshAt,email,expiresAt,idToken,provider,refreshToken,scopes,studioSessionId,subject' : 'accessToken,clientId,earliestRefreshAt,email,expiresAt,idToken,refreshToken,scopes,subject')
    || (google && !await validGoogleAccount(value as Partial<ChatGptAccountRecord>))
    || (studio && !await verifyWebAccount(value))
    || !id(value.clientId, /^[A-Za-z0-9_.:-]{1,256}$/) || !id(value.subject, /^[^\x00-\x1f]{1,1024}$/)
    || typeof value.idToken !== 'string' || value.idToken.length > 32_768 || (!google && !studio && !value.idToken)
    || ![value.accessToken, value.refreshToken].every(token => token === null || (typeof token === 'string' && token.length > 0 && token.length <= 16_384 && !/[\x00-\x20\x7f]/.test(token)))
    || !(value.email === null || (typeof value.email === 'string' && value.email.length <= 1024))
    || !Number.isSafeInteger(value.expiresAt) || value.expiresAt < 0 || !(value.earliestRefreshAt === null || (Number.isSafeInteger(value.earliestRefreshAt) && value.earliestRefreshAt >= 0))
    || !Array.isArray(value.scopes) || value.scopes.length > 64 || !value.scopes.every(scope => typeof scope === 'string' && scope.length > 0 && scope.length <= 256)) throw Error('AGENT_CHATGPT_ACCOUNT_INVALID')
  return structuredClone(value) as ChatGptAccountRecord
}
function holder(value: unknown): ChatGptCredentialHolder {
  if (!exact(value, 'id,kind') || value.kind !== 'main' || !id(value.id, /^[A-Za-z0-9_.:-]{1,128}$/)) throw Error('AGENT_CHATGPT_HOLDER_INVALID')
  return { kind: 'main', id: value.id }
}

export async function openChatGptCredentialEndpoint(options: {
  owner: ChatGptCredentialOwner
  studio?: Pick<AiStudioBrowser, 'beginLogin' | 'pollLogin' | 'cancelLogin' | 'adopt' | 'models' | 'prepare' | 'arm' | 'generate' | 'drop' | 'close' | 'state'> & Partial<Pick<AiStudioBrowser,'configureRuntime'>>
  gemini?: Pick<AiStudioBrowser, 'beginLogin' | 'pollLogin' | 'cancelLogin' | 'adopt' | 'models' | 'prepare' | 'arm' | 'generate' | 'drop' | 'close' | 'state'> & Partial<Pick<AiStudioBrowser,'configureRuntime'>>
  /** Existing encrypted private store. Only session-scoped capabilities are durable. */
  sessions: Store
  /** The backend must supply its normal license/lock/security guard. Cleanup stays allowed. */
  guard(operation: 'use' | 'manage' | 'release'): Promise<void>
  now?(): number
  leaseIdleMs?: number
  onStop?(): void
}) {
  const registrations = new Map<string, ChatGptSessionCredentialCapability>(), sessionLeases = new Map<string, ChatGptCredentialLease>()
  const active = new Map<string, { lease: ChatGptCredentialLease; at: number }>(), sockets = new Set<import('node:net').Socket>()
  const idleMs = options.leaseIdleMs ?? 90_000, now = options.now ?? Date.now
  if (!Number.isSafeInteger(idleMs) || idleMs < 10_000 || idleMs > 600_000) throw Error('AGENT_CHATGPT_ENDPOINT_OPTIONS_INVALID')
  const raw = await options.sessions.load()
  if (raw !== null) {
    if (!exact(raw, 'registrations,schema') || raw.schema !== 'alpha.agent.credential-sessions.v1' || !Array.isArray(raw.registrations) || raw.registrations.length > 10_000) throw Error('AGENT_CHATGPT_SESSIONS_INVALID')
    for (const entry of raw.registrations) { const row = capability(entry); if (registrations.has(row.ownerId)) throw Error('AGENT_CHATGPT_SESSIONS_INVALID'); registrations.set(row.ownerId, row) }
  }
  await options.owner.ready()
  const token = randomBytes(32).toString('hex'), instanceId = randomBytes(32).toString('hex')
  let stopping: Promise<void> | undefined, operations: Promise<unknown> = Promise.resolve()
  const serialize = <T>(work: () => Promise<T>): Promise<T> => {
    const operation = operations.catch(() => undefined).then(() => { if (stopping) throw Error('AGENT_CHATGPT_OWNER_CLOSED'); return work() })
    operations = operation; return operation
  }
  const remember = async () => options.sessions.save({ schema: 'alpha.agent.credential-sessions.v1', registrations: [...registrations.values()] })
  const touch = (lease: ChatGptCredentialLease) => { active.set(lease.id, { lease, at: now() }); return lease }
  const release = async (lease: ChatGptCredentialLease) => {
    active.delete(lease.id)
    for (const [key, current] of sessionLeases) if (current.id === lease.id) sessionLeases.delete(key)
    await options.owner.release(lease).catch(error => { if (!(error instanceof Error && /LEASE_INVALID|AUTHORIZATION_CHANGED/.test(error.message))) throw error })
  }
  const sessionLease = async (row: ChatGptSessionCredentialCapability) => {
    let lease = sessionLeases.get(row.ownerId)
    if (!lease) {
      lease = await options.owner.acquire({ kind: 'session', id: row.ownerId }, row.authorization)
      sessionLeases.set(row.ownerId, lease)
    }
    return touch(lease)
  }
  const mainLease = (value: unknown): ChatGptCredentialLease => {
    if (!exact(value, 'authorization,holder,id,schema') || value.schema !== 'alpha.agent.chatgpt-credential-lease.v1' || !id(value.id, /^[a-f0-9]{64}$/)) throw Error('AGENT_CHATGPT_LEASE_INVALID')
    const lease = { schema: value.schema, id: value.id, holder: holder(value.holder), authorization: authorization(value.authorization) } as ChatGptCredentialLease
    const current = active.get(lease.id)?.lease
    if (!current || current.holder.kind !== 'main' || current.holder.id !== lease.holder.id || !sameAuthorization(current.authorization, lease.authorization)) throw Error('AGENT_CHATGPT_LEASE_INVALID')
    return lease
  }
  const dispatch = async (method: string, args: unknown[], row?: ChatGptSessionCredentialCapability): Promise<unknown> => {
    const count = (n: number) => { if (args.length !== n) throw Error('AGENT_CHATGPT_ENDPOINT_REQUEST_INVALID') }
    const provider = (value: unknown) => { if (!id(value, uuid)) throw Error('AGENT_CHATGPT_ACCOUNT_INVALID'); return value }
    const cleanup = method === 'stop' || method === 'release' || method === 'main.release' || method === 'releaseSession' || method === 'signOut' || method === 'remove' || method === 'studio.cancel' || method === 'gemini.cancel'
    await options.guard(cleanup ? 'release' : row || method.startsWith('main.') || method === 'accessToken' ? 'use' : 'manage')
    if (row) {
      if (method === 'prepareStudio' || method==='armStudio') {
        count(1); const input=args[0] as {model?:unknown;prompt?:unknown}
        if (!exact(input,'model,prompt') || typeof input.model!=='string' || !/^gemini-[A-Za-z0-9._:+-]{1,240}$/.test(input.model)
          || typeof input.prompt!=='string' || !input.prompt || input.prompt.length>25000)throw Error('AGENT_AISTUDIO_REQUEST_INVALID')
        const lease=await sessionLease(row); await options.owner.check(lease)
        const record=await options.owner.record(row.authorization.providerId)
        if(!options.studio || record?.provider!==AISTUDIO_KIND || record.authorizationId!==row.authorization.authorizationId)throw Error('AGENT_AISTUDIO_ACCESS_DENIED')
        if(method==='prepareStudio')options.studio.prepare(record,input.model,input.prompt)
        else options.studio.arm(record,input.model,input.prompt)
        return null
      }
      count(0)
      if (method === 'release') { const lease = sessionLeases.get(row.ownerId); if (lease) await release(lease); return null }
      if (!['resolve', 'check'].includes(method)) throw Error('AGENT_CHATGPT_ENDPOINT_ACCESS_DENIED')
      if (method === 'check') {
        const lease = sessionLeases.get(row.ownerId)
        if (!lease) throw Error('AGENT_CHATGPT_LEASE_INVALID')
        await options.owner.check(touch(lease)); return null
      }
      const lease = await sessionLease(row)
      return options.owner.resolve(lease)
    }
    switch (method) {
      case 'gemini.configure': count(1);if(!options.gemini?.configureRuntime)throw Error('AGENT_GEMINI_WEB_RUNTIME_UNAVAILABLE');await options.gemini.configureRuntime(args[0]);return null
      case 'gemini.begin': {
        if (args.length > 1) throw Error('AGENT_CHATGPT_ENDPOINT_REQUEST_INVALID')
        if (!options.gemini) throw Error('AGENT_GEMINI_WEB_RUNTIME_UNAVAILABLE')
        const record = args.length ? await options.owner.record(provider(args[0])) : undefined
        if (record && record.provider !== GEMINI_WEB_KIND) throw Error('AGENT_GEMINI_WEB_ACCOUNT_MISMATCH')
        return options.gemini.beginLogin(record)
      }
      case 'gemini.state': count(0); if (!options.gemini) throw Error('AGENT_GEMINI_WEB_RUNTIME_UNAVAILABLE'); return options.gemini.state()
      case 'gemini.poll': case 'gemini.cancel': {
        count(1); if (!options.gemini || !id(args[0], /^[a-f0-9]{64}$/)) throw Error('AGENT_GEMINI_WEB_SIGNIN_CANCELLED')
        if (method === 'gemini.poll') return options.gemini.pollLogin(args[0])
        await options.gemini.cancelLogin(args[0]); return null
      }
      case 'gemini.models': {
        count(1); const record = await options.owner.record(provider(args[0]))
        if (!options.gemini || record?.provider !== GEMINI_WEB_KIND || !record.accessToken) throw Error('AGENT_GEMINI_WEB_SIGNIN_REQUIRED')
        return options.gemini.models(record)
      }
      case 'studio.configure': count(1);if(!options.studio?.configureRuntime)throw Error('AGENT_AISTUDIO_RUNTIME_UNAVAILABLE');await options.studio.configureRuntime(args[0]);return null
      case 'studio.begin': {
        if (args.length > 1) throw Error('AGENT_CHATGPT_ENDPOINT_REQUEST_INVALID')
        if (!options.studio) throw Error('AGENT_AISTUDIO_RUNTIME_UNAVAILABLE')
        const record = args.length ? await options.owner.record(provider(args[0])) : undefined
        if (record && record.provider !== AISTUDIO_KIND) throw Error('AGENT_AISTUDIO_ACCOUNT_MISMATCH')
        return options.studio.beginLogin(record)
      }
      case 'studio.state': count(0); if (!options.studio) throw Error('AGENT_AISTUDIO_RUNTIME_UNAVAILABLE'); return options.studio.state()
      case 'studio.poll': case 'studio.cancel': {
        count(1); if (!options.studio || !id(args[0], /^[a-f0-9]{64}$/)) throw Error('AGENT_AISTUDIO_SIGNIN_CANCELLED')
        if (method === 'studio.poll') return options.studio.pollLogin(args[0])
        await options.studio.cancelLogin(args[0]); return null
      }
      case 'studio.models': {
        count(1); const record = await options.owner.record(provider(args[0]))
        if (!options.studio || record?.provider !== AISTUDIO_KIND || !record.accessToken) throw Error('AGENT_AISTUDIO_SIGNIN_REQUIRED')
        return options.studio.models(record)
      }
      case 'identity': count(0); return { pid: process.pid, instanceId }
      case 'stop': count(0); if (!options.onStop) throw Error('AGENT_CHATGPT_ENDPOINT_REQUEST_INVALID'); setImmediate(options.onStop); return null
      case 'ready': count(0); await options.owner.ready(); return null
      case 'hostId': count(0); return options.owner.hostId()
      case 'status': count(1); return options.owner.status(provider(args[0]))
      case 'record': count(1); return (await options.owner.record(provider(args[0]))) ?? null
      case 'authorization': count(1); return options.owner.authorization(provider(args[0]))
      case 'findBySubject': count(2); if (!id(args[0], /^[A-Za-z0-9_.:-]{1,256}$/) || !id(args[1], /^[^\x00-\x1f]{1,1024}$/)) throw Error('AGENT_CHATGPT_ACCOUNT_INVALID'); return (await options.owner.findBySubject(args[0], args[1])) ?? null
      case 'put': {
        count(2); const providerId = provider(args[0]), next = await account(args[1]), prior = options.owner.record(providerId)
        await options.owner.put(providerId, next)
        if (next.provider === AISTUDIO_KIND) await options.studio?.adopt(next.studioSessionId!)
        if (next.provider === GEMINI_WEB_KIND) await options.gemini?.adopt(next.studioSessionId!)
        const old = await prior
        if (old?.provider === AISTUDIO_KIND && old.studioSessionId !== next.studioSessionId) await options.studio?.drop(old.studioSessionId!)
        if (old?.provider === GEMINI_WEB_KIND && old.studioSessionId !== next.studioSessionId) await options.gemini?.drop(old.studioSessionId!)
        return null
      }
      case 'accessToken': count(1); return options.owner.accessToken(authorization(args[0]))
      case 'signOut': case 'remove': {
        count(1); const providerId = provider(args[0]), prior = options.owner.record(providerId)
        const result = await (method === 'signOut' ? options.owner.signOut(providerId) : options.owner.remove(providerId))
        const old = await prior
        if (old?.provider === AISTUDIO_KIND) await options.studio?.drop(old.studioSessionId!)
        if (old?.provider === GEMINI_WEB_KIND) await options.gemini?.drop(old.studioSessionId!)
        return result
      }
      case 'main.acquire': count(2); return touch(await options.owner.acquire(holder(args[0]), authorization(args[1])))
      case 'main.resolve': count(1); return options.owner.resolve(touch(mainLease(args[0])))
      case 'main.check': count(1); await options.owner.check(touch(mainLease(args[0]))); return null
      case 'main.release': count(1); await release(mainLease(args[0])); return null
      case 'createSession': {
        count(3)
        if (!id(args[0], /^[a-f0-9]{32}$/) || !id(args[1], /^[a-f0-9]{64}$/)) throw Error('AGENT_CHATGPT_SESSION_CAPABILITY_INVALID')
        const binding = authorization(args[2]), actual = await options.owner.authorization(binding.providerId)
        if (!sameAuthorization(actual, binding)) throw Error('AGENT_CHATGPT_AUTHORIZATION_CHANGED')
        const previous = registrations.get(args[0])
        if (previous) {
          if (previous.imageId !== args[1] || !sameAuthorization(previous.authorization, binding)) throw Error('AGENT_CHATGPT_SESSION_BINDING_CONFLICT')
          return structuredClone(previous)
        }
        if (registrations.size >= 10_000) throw Error('AGENT_CHATGPT_SESSIONS_LIMIT')
        const next: ChatGptSessionCredentialCapability = { schema: 'alpha.agent.session-credential.v1', ownerId: args[0], imageId: args[1], token: randomBytes(32).toString('hex'), authorization: binding }
        registrations.set(next.ownerId, next)
        try { await remember() } catch (error) { registrations.delete(next.ownerId); throw error }
        // AI-page preparation already has an authorized account binding. Start
        // its shared website runtime now, alongside executor startup, instead
        // of deferring every network prerequisite until the first click Send.
        if (options.studio || options.gemini) {
          void options.owner.record(binding.providerId).then(record => {
            if (record?.authorizationId !== binding.authorizationId) return
            if (record.provider === AISTUDIO_KIND) options.studio?.prepare(record, '', '')
            else if (record.provider === GEMINI_WEB_KIND) options.gemini?.prepare(record, '', '')
          }).catch(() => undefined)
        }
        return structuredClone(next)
      }
      case 'releaseSession': {
        count(1); if (!id(args[0], /^[a-f0-9]{32}$/)) throw Error('AGENT_CHATGPT_SESSION_CAPABILITY_INVALID')
        const previous = registrations.get(args[0]); if (!previous) return null
        registrations.delete(args[0])
        const lease = sessionLeases.get(args[0]); if (lease) await release(lease)
        try { await remember() } catch (error) { registrations.set(previous.ownerId, previous); throw error }
        return null
      }
      default: throw Error('AGENT_CHATGPT_ENDPOINT_REQUEST_INVALID')
    }
  }
  const server = createServer(async (request, response) => {
    const reply = (status: number, value: unknown) => { if (!response.destroyed) { response.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' }); response.end(JSON.stringify(value)) } }
    request.on('error', () => undefined); response.on('error', () => undefined)
    const bearer = request.headers.authorization ?? ''
    if (request.url === '/studio' || request.url === '/gemini-web') {
      const studio = request.url === '/gemini-web' ? options.gemini : options.studio
      const studioKind = request.url === '/gemini-web' ? GEMINI_WEB_KIND : AISTUDIO_KIND
      const controller = new AbortController(); response.once('close', () => controller.abort())
      try {
        if (stopping || !studio || request.method !== 'POST' || request.headers.origin || request.headers['content-type'] !== 'application/json' || !/^Bearer [a-f0-9]{64}$/.test(bearer)) throw Error('AGENT_AISTUDIO_ACCESS_DENIED')
        await options.guard('use')
        let size = 0; const chunks: Buffer[] = []
        for await (const chunk of request) { size += chunk.length; if (size > 32 * 1024 * 1024) throw Error('AGENT_AISTUDIO_BODY_LIMIT'); chunks.push(Buffer.from(chunk)) }
        const input = JSON.parse(Buffer.concat(chunks).toString('utf8'))
        if (!exact(input, 'authorization,model,request') || typeof input.model !== 'string' || !/^gemini-[A-Za-z0-9._:+-]{1,240}$/.test(input.model)
          || !input.request || typeof input.request !== 'object' || Array.isArray(input.request)) throw Error('AGENT_AISTUDIO_REQUEST_INVALID')
        const binding = authorization(input.authorization)
        const activeGrant = () => {
          const lease = [...active.values()].find(v => sameAuthorization(v.lease.authorization, binding))?.lease
          if (!lease) throw Error('AGENT_AISTUDIO_ACCESS_DENIED')
          return lease
        }
        const grant = activeGrant()
        const record = await options.owner.recordForLease(grant)
        if (!active.has(grant.id) || record.provider !== studioKind || !record.accessToken || await matchAgentSecret(bearer, ['Bearer ' + record.accessToken]) !== 0) throw Error('AGENT_AISTUDIO_ACCESS_DENIED')
        const requireGrant = async () => {
          const lease = activeGrant()
          // Check the actual lease and its grant epoch without waiting behind
          // another provider's token refresh in the credential mutation queue.
          await options.owner.check(lease)
          if (!active.has(lease.id)) throw Error('AGENT_AISTUDIO_ACCESS_DENIED')
        }
        // Accept the authenticated stream immediately. Waiting to send local
        // headers until the model's first frame conceals the upstream wait.
        response.writeHead(200, { 'content-type': 'application/x-ndjson', 'cache-control': 'no-store' })
        response.flushHeaders()
        for await (const text of studio.generate(record, input.model, input.request, controller.signal)) {
          await requireGrant()
          if (controller.signal.aborted || response.destroyed) return
          // A closed reader must also release a paused writer and its
          // upstream iterator. Abortable once removes the drain listener.
          // Chromium's download chunks can exceed the model host's NDJSON
          // record limit. Forward them as bounded records without buffering.
          for (let offset = 0; offset === 0 || offset < text.length; offset += 32_768) {
            if (offset) await requireGrant()
            if (controller.signal.aborted || response.destroyed) return
            if (!response.write(JSON.stringify({ text: text.slice(offset, offset + 32_768) }) + '\n')) {
              await once(response, 'drain', { signal: controller.signal })
            }
          }
        }
        if (controller.signal.aborted || response.destroyed) return
        await requireGrant()
        if (!response.destroyed) response.end()
      } catch (error) {
        if (response.headersSent) {
          const delay = error && typeof error === 'object' && 'retryAfterMs' in error ? error.retryAfterMs : undefined
          if (!response.destroyed) response.end(JSON.stringify({ error: code(error), ...(typeof delay === 'number' && Number.isSafeInteger(delay) && delay >= 0 && delay <= 86400000 ? { retryAfterMs: delay } : {}) }) + '\n')
        }
        else reply(400, { error: code(error) })
      } finally { controller.abort() }
      return
    }
    if (stopping || request.method !== 'POST' || request.headers.origin || request.headers['content-type'] !== 'application/json'
      || typeof bearer !== 'string' || !bearer.startsWith('Bearer ') || !['/admin', '/session'].includes(request.url ?? '')) {
      reply(403, { error: 'AGENT_CHATGPT_ENDPOINT_ACCESS_DENIED' }); return
    }
    const registered = request.url === '/session' ? [...registrations.values()] : []
    const matched = await matchAgentSecret(bearer, request.url === '/admin' ? ['Bearer ' + token]
      : registered.map(value => 'Bearer ' + value.token))
    const row = request.url === '/session' && matched !== null ? registered[matched] : undefined
    if (stopping || (request.url === '/admin' ? matched !== 0 : !row || registrations.get(row.ownerId) !== row)) {
      reply(403, { error: 'AGENT_CHATGPT_ENDPOINT_ACCESS_DENIED' }); return
    }
    try {
      let size = 0; const chunks: Buffer[] = []
      for await (const chunk of request) { size += chunk.length; if (size > 128 * 1024) throw Error('AGENT_CHATGPT_ENDPOINT_BODY_LIMIT'); chunks.push(Buffer.from(chunk)) }
      const input = JSON.parse(Buffer.concat(chunks).toString('utf8'))
      if (!exact(input, 'args,method') || typeof input.method !== 'string' || input.method.length > 64 || !Array.isArray(input.args) || input.args.length > 3) throw Error('AGENT_CHATGPT_ENDPOINT_REQUEST_INVALID')
      const invoke = async () => {
        if (row && registrations.get(row.ownerId) !== row) throw Error('AGENT_CHATGPT_ENDPOINT_ACCESS_DENIED')
        return dispatch(input.method, input.args, row)
      }
      // Grant replacement/revocation must fence material immediately, including
      // while another request is waiting on refresh. The owner queues durable
      // mutations itself; it invalidates affected leases before that wait.
      // Status only reads committed metadata; it neither renews nor grants a lease.
      // Website catalog I/O owns no credential lease. In particular a slow
      // Google selector must not queue session.resolve or another provider's
      // admission behind a remote page load. The browser coalesces its own I/O.
      const independent = input.method === 'check' || input.method === 'main.check' || !row && (input.method.startsWith('studio.') || input.method === 'gemini.models' || ['put', 'signOut', 'remove', 'stop', 'identity', 'status'].includes(input.method))
      const result = independent ? await invoke() : await serialize(invoke)
      reply(200, { result })
    } catch (error) { reply(400, { error: code(error) }) }
  })
  server.requestTimeout = 120_000; server.headersTimeout = 10_000
  server.on('connection', socket => { sockets.add(socket); socket.once('close', () => sockets.delete(socket)) })
  await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', () => { server.removeListener('error', reject); resolve() }) })
  const address = server.address()
  if (!address || typeof address === 'string') { server.close(); throw Error('AGENT_CHATGPT_ENDPOINT_ADDRESS_INVALID') }
  const endpoint: ChatGptCredentialEndpoint = { schema: 'alpha.agent.credential-endpoint.v1', pid: process.pid, instanceId, url: `http://127.0.0.1:${address.port}` }
  const expireLeases = () => serialize(async () => { for (const row of [...active.values()]) if (now() - row.at >= idleMs) await release(row.lease) })
  const timer = setInterval(() => { void expireLeases().catch(() => undefined) }, 30_000); timer.unref?.()
  return { endpoint, admin: { ...endpoint, token } as ChatGptCredentialAdminConnection, expireLeases,
    close: () => stopping ??= (async () => {
      clearInterval(timer)
      const closed = options.owner.close()
      await options.studio?.close(); await options.gemini?.close()
      for (const socket of sockets) socket.destroy()
      await new Promise<void>(resolve => server.close(() => resolve()))
      await operations.catch(() => undefined)
      await closed
    })() }
}

/** The locator is read again after owner recovery; it contains no management token. */
export async function callChatGptCredentialEndpoint(endpoint: ChatGptCredentialEndpoint, token: string, role: 'admin' | 'session', method: string, args: unknown[] = [], timeoutMs = 120_000): Promise<any> {
  let url: URL
  try { url = new URL(endpoint.url) } catch { throw Error('AGENT_CHATGPT_ENDPOINT_CONNECTION_INVALID') }
  if (endpoint.schema !== 'alpha.agent.credential-endpoint.v1' || !Number.isSafeInteger(endpoint.pid) || endpoint.pid < 1 || !id(endpoint.instanceId, /^[a-f0-9]{64}$/) || !id(token, /^[a-f0-9]{64}$/)
    || url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || !url.port || url.pathname !== '/' || url.search || url.hash || url.username || url.password || !['admin', 'session'].includes(role)
    || !Number.isSafeInteger(timeoutMs) || timeoutMs < 100 || timeoutMs > 120_000) throw Error('AGENT_CHATGPT_ENDPOINT_CONNECTION_INVALID')
  const response = await fetch(new URL('/' + role, url), { method: 'POST', redirect: 'error', cache: 'no-store', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token }, body: JSON.stringify({ method, args }), signal: AbortSignal.timeout(timeoutMs) })
  const chunks: Uint8Array[] = []; let size = 0
  if (!response.body) throw Error('AGENT_CHATGPT_ENDPOINT_RESPONSE_INVALID')
  const reader = response.body.getReader()
  try {
    for (;;) {
      const part = await reader.read(); if (part.done) break
      size += part.value.length
      if (size > 256 * 1024) { await reader.cancel(); throw Error('AGENT_CHATGPT_ENDPOINT_RESPONSE_INVALID') }
      chunks.push(part.value)
    }
  } finally { reader.releaseLock() }
  let result: unknown
  try { result = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks))) }
  catch { throw Error('AGENT_CHATGPT_ENDPOINT_RESPONSE_INVALID') }
  if (!result || typeof result !== 'object') throw Error('AGENT_CHATGPT_ENDPOINT_RESPONSE_INVALID')
  const parsed = result as { error?: unknown }
  if (!response.ok || parsed.error) throw Error(typeof parsed.error === 'string' ? code(new Error(parsed.error)) : 'AGENT_CHATGPT_ENDPOINT_FAILED')
  if (!exact(result, 'result')) throw Error('AGENT_CHATGPT_ENDPOINT_RESPONSE_INVALID')
  return result.result
}
