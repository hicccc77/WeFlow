import { randomBytes } from 'node:crypto'
import type { AgentChatGptAccountStatus, AgentProviderKind } from '../shared/agent-settings.ts'
import type { ChatGptAccountRecord, ChatGptAuthorization } from './agent-chatgpt-auth.ts'
import { callChatGptCredentialEndpoint, type ChatGptCredentialAdminConnection } from './agent-chatgpt-credential-endpoint.ts'
import type { ChatGptCredentialLease } from './agent-chatgpt-credential-owner.ts'

type Value<T> = T | Promise<T>
export interface ChatGptAccountsPort {
  ready(): Promise<void>
  status(id: string): Value<AgentChatGptAccountStatus>
  usable(id: string): Value<boolean>
  authorization(id: string): Value<ChatGptAuthorization | undefined>
  record(id: string): Value<ChatGptAccountRecord | undefined>
  findBySubject(clientId: string, subject: string): Value<string | undefined>
  hostId(): Promise<string>
  put(id: string, record: ChatGptAccountRecord): Promise<void>
  accessToken(id: string): Promise<string>
  prepareTokenFile(id: string): Promise<string>
  prepareRuntimeCredential?(id: string, providerKind?: AgentProviderKind): Promise<{ credentialFile: string; authorization: ChatGptAuthorization }>
  disarm(id?: string): Promise<void>
  signOut(id: string): Promise<boolean>
  remove(id: string): Promise<boolean>
  close(): Promise<void>
  geminiBeginLogin?(providerId?: string): Promise<string>
  geminiPollLogin?(job: string): Promise<import('./agent-aistudio-browser.ts').AiStudioLoginResult>
  geminiCancelLogin?(job: string): Promise<void>
  geminiModels?(providerId: string): Promise<import('../shared/agent-settings.ts').AgentModelOption[]>
  studioBeginLogin?(providerId?: string): Promise<string>
  studioPollLogin?(job: string): Promise<import('./agent-aistudio-browser.ts').AiStudioLoginResult>
  studioCancelLogin?(job: string): Promise<void>
  studioModels?(providerId: string): Promise<import('../shared/agent-settings.ts').AgentModelOption[]>
}

/** Replaceable Main client. Closing it never closes the credential owner. */
export class RemoteChatGptAccounts implements ChatGptAccountsPort {
  private readonly holder = { kind: 'main' as const, id: randomBytes(32).toString('hex') }
  private readonly leases = new Map<string, ChatGptCredentialLease>()
  private operations: Promise<unknown> = Promise.resolve()
  private timer: NodeJS.Timeout | undefined
  private closed = false
  private closing: Promise<void> | undefined
  private readonly statusReads = new Map<string, Promise<AgentChatGptAccountStatus>>()
  constructor(private readonly connection: (cleanup?: boolean) => Promise<ChatGptCredentialAdminConnection>, private readonly prepareStudio?:()=>Promise<import('./agent-aistudio-runtime-build.ts').AiStudioRuntimeImages>) {}

  private async prepareStudioRuntime(call = (method: string, args: unknown[]) => this.call(method, args)):Promise<void> {
    if(this.prepareStudio)await call('studio.configure',[await this.prepareStudio()])
  }

  private async prepareGeminiRuntime():Promise<void> { if(this.prepareStudio)await this.call('gemini.configure',[await this.prepareStudio()]) }

  private async call(method: string, args: unknown[] = []): Promise<any> {
    const connection = await this.connection(method === 'main.release')
    return callChatGptCredentialEndpoint(connection, connection.token, 'admin', method, args)
  }
  private operation<T>(work: () => Promise<T>): Promise<T> {
    if (this.closed) return Promise.reject(Error('AGENT_CHATGPT_CLIENT_CLOSED'))
    const pending = this.operations.catch(() => undefined).then(() => { if (this.closed) throw Error('AGENT_CHATGPT_CLIENT_CLOSED'); return work() })
    this.operations = pending; return pending
  }
  // Settings initialization does not start an official-account backend for API-key users.
  ready(): Promise<void> { return this.closed ? Promise.reject(Error('AGENT_CHATGPT_CLIENT_CLOSED')) : Promise.resolve() }
  async geminiBeginLogin(providerId?: string): Promise<string> { await this.prepareGeminiRuntime();return this.call('gemini.begin', providerId ? [providerId] : []) }
  geminiPollLogin(job: string): Promise<import('./agent-aistudio-browser.ts').AiStudioLoginResult> { return this.call('gemini.poll', [job]) }
  geminiCancelLogin(job: string): Promise<void> { return this.call('gemini.cancel', [job]) }
  // Saved website sessions use Electron's transport; native browser images are only needed for login.
  async geminiModels(providerId: string): Promise<import('../shared/agent-settings.ts').AgentModelOption[]> { return this.call('gemini.models', [providerId]) }
  async studioBeginLogin(providerId?: string): Promise<string> { await this.prepareStudioRuntime();return this.call('studio.begin', providerId ? [providerId] : []) }
  studioPollLogin(job: string): Promise<import('./agent-aistudio-browser.ts').AiStudioLoginResult> { return this.call('studio.poll', [job]) }
  studioCancelLogin(job: string): Promise<void> { return this.call('studio.cancel', [job]) }
  async studioModels(providerId: string): Promise<import('../shared/agent-settings.ts').AgentModelOption[]> { await this.prepareStudioRuntime();return this.call('studio.models', [providerId]) }
  status(id: string): Promise<AgentChatGptAccountStatus> {
    if (this.closed) return Promise.reject(Error('AGENT_CHATGPT_CLIENT_CLOSED'))
    let reading = this.statusReads.get(id)
    if (!reading) {
      reading = this.call('status', [id]).then(value => { if (this.closed) throw Error('AGENT_CHATGPT_CLIENT_CLOSED'); return value })
      this.statusReads.set(id, reading)
      const release = () => { if (this.statusReads.get(id) === reading) this.statusReads.delete(id) }
      void reading.then(release, release)
    }
    return reading.then(value => ({ ...value }))
  }
  async usable(id: string): Promise<boolean> { const status = await this.status(id); return status.signedIn && status.planEnabled }
  authorization(id: string): Promise<ChatGptAuthorization> { return this.call('authorization', [id]) }
  record(id: string): Promise<ChatGptAccountRecord | undefined> { return this.operation(async () => (await this.call('record', [id])) ?? undefined) }
  findBySubject(clientId: string, subject: string): Promise<string | undefined> { return this.operation(async () => (await this.call('findBySubject', [clientId, subject])) ?? undefined) }
  hostId(): Promise<string> { return this.operation(() => this.call('hostId')) }
  put(id: string, value: ChatGptAccountRecord): Promise<void> {
    const { authorizationId: _id, ...record } = value
    return this.urgent('put', id, [id, record])
  }
  accessToken(id: string): Promise<string> { return this.operation(async () => this.call('accessToken', [await this.call('authorization', [id])])) }
  async prepareTokenFile(id: string): Promise<string> { return (await this.prepareRuntimeCredential(id)).credentialFile }
  prepareRuntimeCredential(id: string, providerKind?: AgentProviderKind): Promise<{ credentialFile: string; authorization: ChatGptAuthorization }> {
    return this.operation(async () => {
      // One operation uses the same verified owner. Each endpoint method still
      // checks the application guard and the original authorization separately.
      let connection = await this.connection()
      const call = async (method: string, args: unknown[]) => {
        try { return await callChatGptCredentialEndpoint(connection, connection.token, 'admin', method, args) }
        catch (error) {
          if (!(error instanceof TypeError) && !(error instanceof Error && error.name === 'TimeoutError')) throw error
          const next = await this.connection()
          if (next.instanceId === connection.instanceId) throw error
          connection = next
          return callChatGptCredentialEndpoint(connection, connection.token, 'admin', method, args)
        }
      }
      // Resolving the development image only reads local build inputs. Run it
      // alongside the authorization lookup, then admit it through the owner.
      const [authorization, studioRuntime] = await Promise.all([
        call('authorization', [id]) as Promise<ChatGptAuthorization>,
        providerKind === 'google-aistudio' ? this.prepareStudio?.() : undefined
      ])
      if (studioRuntime) {
        await call('studio.configure', [studioRuntime])
      } else if (!providerKind && this.prepareStudio && (await call('record', [id]))?.provider === 'google-aistudio') {
        await this.prepareStudioRuntime(call)
      }
      let lease = this.leases.get(id)
      if (lease && lease.authorization.authorizationId !== authorization.authorizationId) { await this.release(lease); this.leases.delete(id); lease = undefined }
      if (!lease) { lease = await call('main.acquire', [this.holder, authorization]); this.leases.set(id, lease!) }
      let resolved: { credentialFile: string }
      try { resolved = await call('main.resolve', [lease]) }
      catch (error) {
        if (!(error instanceof Error && error.message === 'AGENT_CHATGPT_LEASE_INVALID')) throw error
        // Owner recovery or lease expiry: reacquire this exact original grant.
        lease = await call('main.acquire', [this.holder, authorization]); this.leases.set(id, lease!)
        resolved = await call('main.resolve', [lease])
      }
      if (!this.timer) { this.timer = setInterval(() => { void this.operation(async () => {
        for (const [id, lease] of [...this.leases]) {
          try { await this.call('main.check', [lease]) }
          catch (error) {
            try {
              if (!(error instanceof Error && error.message === 'AGENT_CHATGPT_LEASE_INVALID')) throw error
              const fresh = await this.call('main.acquire', [this.holder, lease.authorization]) as ChatGptCredentialLease
              await this.call('main.resolve', [fresh])
              if (this.leases.get(id) === lease) this.leases.set(id, fresh)
            } catch (failure) {
              if (failure instanceof Error && /AUTHORIZATION_CHANGED|SIGNIN_REQUIRED/.test(failure.message) && this.leases.get(id) === lease) this.leases.delete(id)
              // Other accounts retain their heartbeat after a local failure.
            }
          }
        }
      }).catch(() => undefined) }, 30_000); this.timer.unref?.() }
      return { credentialFile: resolved.credentialFile, authorization }
    })
  }
  disarm(id?: string): Promise<void> { return this.operation(() => this.releaseHeld(id)) }
  signOut(id: string): Promise<boolean> { return this.urgent('signOut', id, [id]) }
  remove(id: string): Promise<boolean> { return this.urgent('remove', id, [id]) }
  close(): Promise<void> {
    if (this.closing) return this.closing
    this.closed = true; clearInterval(this.timer)
    return this.closing = (async () => { await this.operations.catch(() => undefined); await this.releaseHeld() })()
  }
  private async releaseHeld(id?: string): Promise<void> {
    for (const [provider, lease] of this.leases) {
      if (id && provider !== id) continue
      await this.release(lease); this.leases.delete(provider)
    }
    if (!this.leases.size) { clearInterval(this.timer); this.timer = undefined }
  }
  private async release(lease: ChatGptCredentialLease): Promise<void> {
    await this.call('main.release', [lease]).catch(error => {
      if (!(error instanceof Error && /LEASE_INVALID|AUTHORIZATION_CHANGED/.test(error.message))) throw error
    })
  }
  private urgent<T>(method: string, id: string, args: unknown[]): Promise<T> {
    if (this.closed) return Promise.reject(Error('AGENT_CHATGPT_CLIENT_CLOSED'))
    // Explicit grant changes reach the owner even if this client is awaiting a
    // refresh. The owner's epoch fence owns mutation ordering and invalidation.
    const previous = this.leases.get(id)
    return this.call(method, args).then(result => { if (this.leases.get(id) === previous) this.leases.delete(id); return result })
  }
}
