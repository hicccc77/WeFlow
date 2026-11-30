/** One credential owner; Main and session hosts are separate lease holders.
 *
 * This module does not launch an owner or expose an IPC endpoint. Its instance
 * must remain private to that owner; clients must not instantiate independent
 * copies over the same account store (refresh tokens rotate).
 */
import { randomBytes } from 'node:crypto'
import { ChatGptAccounts, type ChatGptAccountRecord, type ChatGptAccountsDependencies, type ChatGptAuthorization } from './agent-chatgpt-auth.ts'

interface Store { load(): Promise<unknown | null>; save(value: unknown): Promise<void> }
export interface ChatGptCredentialHolder { kind: 'main' | 'session'; id: string }
export interface ChatGptCredentialLease {
  schema: 'alpha.agent.chatgpt-credential-lease.v1'
  id: string
  holder: ChatGptCredentialHolder
  authorization: ChatGptAuthorization
}
interface Held { lease: ChatGptCredentialLease; credentialFile: string }

/** Transport authorization and the runtime's license/lock guards remain required. */
export class ChatGptCredentialOwner {
  private readonly accounts: ChatGptAccounts
  private readonly leases = new Map<string, Held>()
  private readonly epochs = new Map<string, number>()
  private pending: Promise<unknown> = Promise.resolve()
  private closing: Promise<void> | undefined
  private closed = false

  constructor(store: Store, dependencies: ChatGptAccountsDependencies) { this.accounts = new ChatGptAccounts(store, dependencies) }

  ready(): Promise<void> { return this.operation(() => this.accounts.ready()) }
  async status(providerId: string) {
    if (this.closed) throw Error('AGENT_CHATGPT_OWNER_CLOSED')
    await this.accounts.ready()
    if (this.closed) throw Error('AGENT_CHATGPT_OWNER_CLOSED')
    // Committed metadata is independent of token-file refresh. It grants no
    // lease: acquisition/use still check the original grant and mutation epoch.
    return this.accounts.status(providerId)
  }
  record(providerId: string) { return this.operation(async () => { await this.accounts.ready(); return this.accounts.record(providerId) }) }
  /** Read committed account material under an existing grant without joining the refresh queue. */
  async recordForLease(lease: ChatGptCredentialLease): Promise<ChatGptAccountRecord> {
    const expected = copyLease(lease)
    await this.check(expected)
    this.held(expected)
    const record = this.accounts.record(expected.authorization.providerId)
    if (!record || record.authorizationId !== expected.authorization.authorizationId) throw Error('AGENT_CHATGPT_AUTHORIZATION_CHANGED')
    return record
  }
  hostId(): Promise<string> { return this.operation(() => this.accounts.hostId()) }
  findBySubject(clientId: string, subject: string) { return this.operation(async () => { await this.accounts.ready(); return this.accounts.findBySubject(clientId, subject) }) }

  authorization(providerId: string): Promise<ChatGptAuthorization> {
    return this.operation(async () => {
      await this.accounts.ready()
      const binding = await this.accounts.authorization(providerId)
      if (!binding) throw Error('AGENT_CHATGPT_SIGNIN_REQUIRED')
      return binding
    })
  }

  /** A sign-in always creates a new grant, even for the same subject. */
  put(providerId: string, record: ChatGptAccountRecord): Promise<void> {
    const disarmed = this.invalidate(providerId)
    return this.operation(async () => { await disarmed; await this.accounts.put(providerId, record) })
  }

  accessToken(binding: ChatGptAuthorization): Promise<string> {
    const expected = copyAuthorization(binding), epoch = this.epoch(expected.providerId)
    return this.operation(async () => {
      await this.requireAuthorization(expected, epoch)
      const token = await this.accounts.accessToken(expected.providerId)
      await this.requireAuthorization(expected, epoch)
      return token
    })
  }

  /** Repeated acquisition by the same holder and grant returns the same lease. */
  acquire(holder: ChatGptCredentialHolder, binding: ChatGptAuthorization): Promise<ChatGptCredentialLease> {
    const caller = copyHolder(holder), expected = copyAuthorization(binding), epoch = this.epoch(expected.providerId)
    return this.operation(async () => {
      await this.requireAuthorization(expected, epoch)
      const old = [...this.leases.values()].find(row => sameHolder(row.lease.holder, caller) && sameAuthorization(row.lease.authorization, expected))
      if (old) return structuredClone(old.lease)
      let credentialFile: string
      try {
        credentialFile = await this.accounts.prepareTokenFile(expected.providerId)
        await this.requireAuthorization(expected, epoch)
      } catch (error) {
        // A pending refresh must not recreate material after sign-out/close.
        if (this.closed || epoch !== this.epoch(expected.providerId)) await this.accounts.disarm(expected.providerId)
        throw error
      }
      const lease: ChatGptCredentialLease = { schema: 'alpha.agent.chatgpt-credential-lease.v1', id: randomBytes(32).toString('hex'), holder: caller, authorization: expected }
      this.leases.set(lease.id, { lease, credentialFile })
      return structuredClone(lease)
    })
  }

  /** The file remains renewable until the last holder releases this grant. */
  resolve(lease: ChatGptCredentialLease): Promise<{ credentialFile: string }> {
    const expected = copyLease(lease), epoch = this.epoch(expected.authorization.providerId)
    return this.operation(async () => {
      const held = this.held(expected)
      await this.requireAuthorization(held.lease.authorization, epoch)
      try {
        const credentialFile = await this.accounts.prepareTokenFile(expected.authorization.providerId)
        this.held(expected)
        await this.requireAuthorization(held.lease.authorization, epoch)
        return { credentialFile }
      } catch (error) {
        if (this.closed || epoch !== this.epoch(expected.authorization.providerId)) await this.accounts.disarm(expected.authorization.providerId)
        throw error
      }
    })
  }

  /** Cheap heartbeat/authorization check; it does not rewrite material or call a provider. */
  check(lease: ChatGptCredentialLease): Promise<void> {
    const expected = copyLease(lease), epoch = this.epoch(expected.authorization.providerId)
    // No credential mutation: a heartbeat must not wait behind a network refresh.
    return (async () => { const held = this.held(expected); await this.requireAuthorization(held.lease.authorization, epoch); this.held(expected) })()
  }

  release(lease: ChatGptCredentialLease): Promise<void> {
    const expected = copyLease(lease)
    return this.operation(async () => {
      this.held(expected)
      this.leases.delete(expected.id)
      if (![...this.leases.values()].some(row => row.lease.authorization.providerId === expected.authorization.providerId)) await this.accounts.disarm(expected.authorization.providerId)
    })
  }

  signOut(providerId: string): Promise<boolean> {
    const disarmed = this.invalidate(providerId)
    return this.operation(async () => { await disarmed; return this.accounts.signOut(providerId) })
  }
  remove(providerId: string): Promise<boolean> {
    const disarmed = this.invalidate(providerId)
    return this.operation(async () => { await disarmed; return this.accounts.remove(providerId) })
  }

  /** Full owner stop only. A Main detach must release its own leases instead. */
  close(): Promise<void> {
    if (this.closing) return this.closing
    this.closed = true
    this.leases.clear()
    this.closing = (async () => {
      await this.accounts.close()
      await this.pending.catch(() => undefined)
    })()
    return this.closing
  }

  private epoch(id: string): number { return this.epochs.get(id) ?? 0 }
  private invalidate(id: string): Promise<void> {
    this.epochs.set(id, this.epoch(id) + 1)
    for (const [key, held] of this.leases) if (held.lease.authorization.providerId === id) this.leases.delete(key)
    // Remove usable material before waiting for an in-flight refresh/revocation.
    return this.accounts.disarm(id)
  }
  private held(expected: ChatGptCredentialLease): Held {
    const held = this.leases.get(expected.id)
    if (!held || !sameHolder(held.lease.holder, expected.holder) || !sameAuthorization(held.lease.authorization, expected.authorization)) throw Error('AGENT_CHATGPT_LEASE_INVALID')
    return held
  }
  private async requireAuthorization(expected: ChatGptAuthorization, epoch: number): Promise<void> {
    if (this.closed) throw Error('AGENT_CHATGPT_OWNER_CLOSED')
    await this.accounts.ready()
    if (this.closed) throw Error('AGENT_CHATGPT_OWNER_CLOSED')
    const actual = await this.accounts.authorization(expected.providerId)
    if (this.closed) throw Error('AGENT_CHATGPT_OWNER_CLOSED')
    if (epoch !== this.epoch(expected.providerId) || !actual || !sameAuthorization(actual, expected)) throw Error('AGENT_CHATGPT_AUTHORIZATION_CHANGED')
  }
  private operation<T>(work: () => Promise<T>): Promise<T> {
    if (this.closed) return Promise.reject(Error('AGENT_CHATGPT_OWNER_CLOSED'))
    const operation = this.pending.catch(() => undefined).then(() => { if (this.closed) throw Error('AGENT_CHATGPT_OWNER_CLOSED'); return work() })
    this.pending = operation
    return operation
  }
}

function copyHolder(value: ChatGptCredentialHolder): ChatGptCredentialHolder {
  if (!value || Object.keys(value).sort().join() !== 'id,kind' || !['main','session'].includes(value.kind)
    || typeof value.id !== 'string' || !/^[A-Za-z0-9_.:-]{1,128}$/.test(value.id)) throw Error('AGENT_CHATGPT_HOLDER_INVALID')
  return { kind: value.kind, id: value.id }
}
function copyAuthorization(value: ChatGptAuthorization): ChatGptAuthorization {
  if (!value || Object.keys(value).sort().join() !== 'authorizationId,providerId,schema' || value.schema !== 'alpha.agent.chatgpt-authorization.v1'
    || !/^[0-9a-f-]{36}$/.test(value.providerId) || !/^[0-9a-f-]{36}$/.test(value.authorizationId)) throw Error('AGENT_CHATGPT_AUTHORIZATION_INVALID')
  return { schema: value.schema, providerId: value.providerId, authorizationId: value.authorizationId }
}
function copyLease(value: ChatGptCredentialLease): ChatGptCredentialLease {
  if (!value || Object.keys(value).sort().join() !== 'authorization,holder,id,schema' || value.schema !== 'alpha.agent.chatgpt-credential-lease.v1'
    || typeof value.id !== 'string' || !/^[0-9a-f]{64}$/.test(value.id)) throw Error('AGENT_CHATGPT_LEASE_INVALID')
  return { schema: value.schema, id: value.id, holder: copyHolder(value.holder), authorization: copyAuthorization(value.authorization) }
}
const sameAuthorization = (a: ChatGptAuthorization, b: ChatGptAuthorization) => a.providerId === b.providerId && a.authorizationId === b.authorizationId
const sameHolder = (a: ChatGptCredentialHolder, b: ChatGptCredentialHolder) => a.kind === b.kind && a.id === b.id
