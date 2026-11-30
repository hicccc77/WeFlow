import { createHash, randomUUID } from 'node:crypto'
import { lstat, mkdir, open, readFile, rename, rm } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'
import type { AnalyticsPreferences } from '../shared/aggregate-analysis.ts'
import { excludedConversationIds } from './aggregate-analysis-wire.ts'

const SCHEMA = 'weflow-lite.analytics-preferences.v1'
const PREVIOUS_LITE_SCHEMA = 'alpha.analytics-preferences.v1'
// 5000 ids of at most 256 UTF-16 units, each at most 3 UTF-8 bytes, plus framing.
const MAX_FILE_BYTES = 5 * 1024 * 1024

const accountHash = (accountId: string) => createHash('sha256').update(accountId).digest('hex')

/**
 * App-owned 聊天分析 preferences, one file per account under userData. The file
 * stores the account hash rather than the id; writes are revision-checked,
 * serialized and atomic (tmp + rename). An unreadable file reads as empty at
 * revision 0 and is only replaced by an explicit write quoting that revision.
 */
export class AnalyticsPreferencesStore {
  private readonly root: string
  private writes: Promise<unknown> = Promise.resolve()
  constructor(root: string) {
    if (!isAbsolute(root)) throw new Error('ANALYTICS_PREFERENCES_PATH_INVALID')
    this.root = root
  }

  private account(accountId: unknown): string {
    if (typeof accountId !== 'string' || !accountId || accountId !== accountId.trim() || accountId.length > 256 || /[\x00-\x1f\x7f]/u.test(accountId)) {
      throw new Error('ANALYTICS_PREFERENCES_INVALID')
    }
    return accountId
  }

  async get(accountId: unknown): Promise<AnalyticsPreferences> {
    const account = this.account(accountId)
    const hash = accountHash(account)
    const empty: AnalyticsPreferences = { accountId: account, revision: 0, excludedConversationIds: [] }
    const path = join(this.root, `${hash}.json`)
    try {
      const info = await lstat(path)
      if (info.isSymbolicLink() || !info.isFile() || info.nlink !== 1 || info.size > MAX_FILE_BYTES) return empty
      const value = JSON.parse(await readFile(path, 'utf8'))
      if (!value || (value.schema !== SCHEMA && value.schema !== PREVIOUS_LITE_SCHEMA) || value.account !== hash
        || !Number.isSafeInteger(value.revision) || value.revision < 1) return empty
      return { accountId: account, revision: value.revision, excludedConversationIds: excludedConversationIds(value.excludedConversationIds ?? null) }
    } catch {
      // Missing, unreadable or corrupt: never repaired implicitly.
      return empty
    }
  }

  async setExcluded(accountId: unknown, revision: unknown, ids: unknown): Promise<AnalyticsPreferences> {
    const account = this.account(accountId)
    if (typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 0) throw new Error('ANALYTICS_PREFERENCES_INVALID')
    const excluded = excludedConversationIds(ids ?? null, 'ANALYTICS_PREFERENCES_INVALID')
    // Serialize read-check-write so two writers quoting one revision cannot both succeed.
    const write = this.writes.catch(() => undefined).then(() => this.write(account, revision, excluded))
    this.writes = write
    return await write
  }

  private async write(accountId: string, revision: number, excluded: string[]): Promise<AnalyticsPreferences> {
    const current = await this.get(accountId)
    if (current.revision !== revision) throw new Error('ANALYTICS_PREFERENCES_CONFLICT')
    const hash = accountHash(accountId)
    const next = { schema: SCHEMA, account: hash, revision: revision + 1, excludedConversationIds: excluded }
    const path = join(this.root, `${hash}.json`)
    const temporary = `${path}.${randomUUID()}.tmp`
    try {
      await mkdir(this.root, { recursive: true, mode: 0o700 })
      const root = await lstat(this.root)
      if (root.isSymbolicLink() || !root.isDirectory()) throw new Error('ANALYTICS_PREFERENCES_PATH_INVALID')
      const file = await open(temporary, 'wx', 0o600)
      try { await file.writeFile(JSON.stringify(next) + '\n'); await file.sync() } finally { await file.close() }
      await rename(temporary, path)
    } catch {
      // fs errors carry local paths; the renderer gets a stable code only.
      throw new Error('ANALYTICS_PREFERENCES_WRITE_FAILED')
    } finally {
      await rm(temporary, { force: true }).catch(() => undefined)
    }
    return { accountId, revision: next.revision, excludedConversationIds: excluded }
  }
}
