import { createHash } from 'node:crypto'
import type { PrivateStore } from './agent-threads.ts'

export interface HistoryAccount { id: string; sourceProfile: string; subjectId: string }
export interface AccountHistoryIdentity { memoryAccountId: string; accountIds: string[] }
interface Entry extends AccountHistoryIdentity { identity: string }
interface State { version: 1; identities: Entry[] }
const UUID = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/
const HASH = /^[a-f0-9]{64}$/
const invalid = (): never => { throw Error('AGENT_ACCOUNT_HISTORY_INVALID') }
function identityOf(account: HistoryAccount): string {
  if (!account || !UUID.test(account.id) || !account.sourceProfile?.trim() || !account.subjectId?.trim()
    || account.sourceProfile.length > 512 || account.subjectId.length > 512) invalid()
  return createHash('sha256').update(JSON.stringify([account.sourceProfile, account.subjectId])).digest('hex')
}

/** AI history identity survives detachment. Execution always keeps its fresh account ID. */
export class AgentAccountHistory {
  private state: State = { version: 1, identities: [] }
  private loading?: Promise<void>
  private operation: Promise<unknown> = Promise.resolve()
  constructor(private readonly store: PrivateStore) {}

  observe(account: HistoryAccount): Promise<AccountHistoryIdentity> {
    return this.update(account)
  }

  /** Explicit recovery from an earlier account registration, never a name-only guess. */
  recover(current: HistoryAccount, previous: HistoryAccount): Promise<AccountHistoryIdentity> {
    if (identityOf(current) !== identityOf(previous)) throw Error('AGENT_ACCOUNT_HISTORY_IDENTITY_MISMATCH')
    return this.update(current, previous)
  }

  private update(account: HistoryAccount, previous?: HistoryAccount): Promise<AccountHistoryIdentity> {
    const identity = identityOf(account)
    const result = this.operation.catch(() => undefined).then(async () => {
      await this.load()
      const ids = [account.id, ...(previous ? [previous.id] : [])]
      if (this.state.identities.some(row => row.identity !== identity && ids.some(id => row.accountIds.includes(id)))) invalid()
      const existing = this.state.identities.find(row => row.identity === identity)
      const accountIds = [...new Set([...(existing?.accountIds ?? []), ...ids])]
      if (accountIds.length > 128 || !existing && this.state.identities.length >= 256) throw Error('AGENT_ACCOUNT_HISTORY_CAPACITY')
      const next: Entry = { identity, memoryAccountId: previous?.id ?? existing?.memoryAccountId ?? account.id, accountIds }
      if (JSON.stringify(existing) !== JSON.stringify(next)) {
        const state: State = { version: 1, identities: [...this.state.identities.filter(row => row.identity !== identity), next] }
        await this.store.save(state)
        this.state = state
      }
      return { memoryAccountId: next.memoryAccountId, accountIds: [...next.accountIds] }
    })
    this.operation = result
    return result
  }

  private load(): Promise<void> {
    return this.loading ??= (async () => {
      const value = await this.store.load()
      if (value === null) return
      const state = value as State
      if (!state || Object.keys(state).sort().join() !== 'identities,version' || state.version !== 1 || !Array.isArray(state.identities) || state.identities.length > 256) invalid()
      const identities = new Set<string>(), accounts = new Set<string>()
      for (const row of state.identities) {
        if (!row || Object.keys(row).sort().join() !== 'accountIds,identity,memoryAccountId' || !HASH.test(row.identity) || identities.has(row.identity)
          || !UUID.test(row.memoryAccountId) || !Array.isArray(row.accountIds) || !row.accountIds.length || row.accountIds.length > 128 || !row.accountIds.includes(row.memoryAccountId)) invalid()
        identities.add(row.identity)
        for (const id of row.accountIds) { if (!UUID.test(id) || accounts.has(id)) invalid(); accounts.add(id) }
      }
      this.state = structuredClone(state)
    })()
  }
}
