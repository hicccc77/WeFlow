import { createHash, randomUUID } from 'node:crypto'
import { lstat, mkdir, open, readdir, readFile, rename, rm, utimes } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'
import type { AggregateScope, WeFlowLiteAggregateSnapshot, WeFlowLiteSavedAggregate } from '../shared/aggregate-analysis.ts'
import { aggregateRequestKey, aggregateResultFromReport } from './aggregate-analysis-wire.ts'
import { MAX_REPORT_BYTES } from './aggregate-wire-fields.ts'

// Direction identity/legacy-flag semantics changed in the data runtime. Old snapshots
// must be recomputed rather than preserving an incorrect zero-sent report.
const SCHEMA = 'weflow-lite.analytics-report.v2'
const PREVIOUS_LITE_SCHEMA = 'alpha.analytics-report.v2'
const ENTRY = /^[0-9a-f]{64}\.json$/u
/** The report is capped at MAX_REPORT_BYTES; the fields around it are small. */
const MAX_FILE_BYTES = MAX_REPORT_BYTES + 4096
/** Reports kept per account; the least recently shown go first. */
export const MAX_SAVED_REPORTS = 64
/** Bytes kept per account. A full 全部时间 private report is about 6.2 MiB. */
export const MAX_SAVED_BYTES = 64 * 1024 * 1024
/** Runs whose report may still arrive; the oldest is forgotten first. */
const MAX_TRACKED_RUNS = 32

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex')
const encoder = new TextEncoder()

const scopeOf = (request: unknown): AggregateScope | undefined =>
  request && typeof request === 'object' ? (request as { scope?: AggregateScope }).scope : undefined

/** The result field a scope completes with; a private or group report also names its own scope. */
function answersScope(scope: AggregateScope | undefined, result: Omit<WeFlowLiteSavedAggregate, 'analyzedAtUnixMs'>): boolean {
  if (scope === 'annual') return Boolean(result.annualReport)
  if (scope === 'dual') return Boolean(result.dualReport)
  if (scope === 'mentions') return Boolean(result.mentionReport)
  if (scope === 'footprint') return Boolean(result.footprintReport)
  return result.report?.scope === scope
}

/**
 * The last completed 聊天分析, 年度报告 and 双人报告 result for each question,
 * so reopening a page (after a restart too) shows it without counting again;
 * 重新分析 replaces it. One directory per account hash under userData and one
 * file per question hash, holding Engine's report JSON as it arrived. Every
 * read re-checks it with the wire parser, so a damaged, foreign or outdated
 * file is never shown: it reads as "nothing saved" and is removed. Writes are
 * serialized and atomic (tmp + rename) and keep at most MAX_SAVED_REPORTS
 * files and MAX_SAVED_BYTES per account.
 */
export class AnalyticsReportStore {
  private readonly root: string
  private writes: Promise<unknown> = Promise.resolve()
  constructor(root: string) {
    if (!isAbsolute(root)) throw new Error('ANALYTICS_REPORTS_PATH_INVALID')
    this.root = root
  }

  private serialized<T>(task: () => Promise<T>): Promise<T> {
    const run = this.writes.catch(() => undefined).then(task)
    this.writes = run
    return run
  }

  private directory(accountId: string) { return join(this.root, sha256(accountId)) }

  /** The saved result for exactly this request, or null. Invalid requests throw like Start. */
  async load(accountId: unknown, request: unknown): Promise<WeFlowLiteSavedAggregate | null> {
    const { accountId: account, key } = aggregateRequestKey(accountId, request)
    const path = join(this.directory(account), `${sha256(key)}.json`)
    let raw: string
    try {
      const info = await lstat(path)
      if (info.isSymbolicLink() || !info.isFile() || info.nlink !== 1 || info.size > MAX_FILE_BYTES) return null
      raw = await readFile(path, 'utf8')
    } catch {
      return null
    }
    try {
      const value = JSON.parse(raw)
      if (!value || (value.schema !== SCHEMA && value.schema !== PREVIOUS_LITE_SCHEMA) || value.account !== sha256(account) || value.key !== sha256(key)
        || !Number.isSafeInteger(value.analyzedAtUnixMs) || value.analyzedAtUnixMs <= 0
        || !value.report || typeof value.report !== 'object' || Array.isArray(value.report)) throw new Error('ANALYTICS_REPORT_INVALID')
      const result = aggregateResultFromReport(value.report)
      if (!answersScope(scopeOf(request), result)) throw new Error('ANALYTICS_REPORT_INVALID')
      // Shown again: the file moves to the back of the eviction order.
      const now = new Date()
      await utimes(path, now, now).catch(() => undefined)
      return { ...result, analyzedAtUnixMs: value.analyzedAtUnixMs }
    } catch {
      await this.serialized(() => rm(path, { force: true })).catch(() => undefined)
      return null
    }
  }

  /**
   * Files Engine's completed report JSON, which the wire parser already
   * accepted, as the answer to `key` for this account. Never rejects: a report
   * that cannot be kept is simply counted again next time.
   */
  save(accountId: string, key: string, reportJson: Uint8Array, analyzedAtUnixMs: number): Promise<boolean> {
    if (!reportJson.byteLength || reportJson.byteLength > MAX_REPORT_BYTES || !Number.isSafeInteger(analyzedAtUnixMs) || analyzedAtUnixMs <= 0) {
      return Promise.resolve(false)
    }
    return this.serialized(() => this.write(accountId, key, reportJson, analyzedAtUnixMs)).catch(() => false)
  }

  /** Forgets every saved result of a removed account. */
  removeAccount(accountId: string): Promise<void> {
    const directory = this.directory(accountId)
    return this.serialized(() => rm(directory, { recursive: true, force: true })).catch(() => undefined)
  }

  private async write(accountId: string, key: string, reportJson: Uint8Array, analyzedAtUnixMs: number): Promise<boolean> {
    const directory = this.directory(accountId)
    const name = `${sha256(key)}.json`
    const path = join(directory, name)
    const temporary = `${path}.${randomUUID()}.tmp`
    // The report is one JSON object (it parsed when it arrived), embedded as sent.
    const header = JSON.stringify({ schema: SCHEMA, account: sha256(accountId), key: sha256(key), analyzedAtUnixMs })
    const body = Buffer.concat([encoder.encode(`${header.slice(0, -1)},"report":`), reportJson, encoder.encode('}\n')])
    try {
      for (const folder of [this.root, directory]) {
        await mkdir(folder, { recursive: true, mode: 0o700 })
        const info = await lstat(folder)
        if (info.isSymbolicLink() || !info.isDirectory()) return false
      }
      const file = await open(temporary, 'wx', 0o600)
      try { await file.writeFile(body); await file.sync() } finally { await file.close() }
      await rename(temporary, path)
    } catch {
      return false
    } finally {
      await rm(temporary, { force: true }).catch(() => undefined)
    }
    await this.prune(directory, name).catch(() => undefined)
    return true
  }

  /** Keeps the most recently shown or saved files within the per-account limits; `keep` always stays. */
  private async prune(directory: string, keep: string): Promise<void> {
    const entries: { name: string; size: number; touched: number }[] = []
    for (const name of await readdir(directory)) {
      if (!ENTRY.test(name)) continue
      try {
        const info = await lstat(join(directory, name))
        if (info.isFile()) entries.push({ name, size: info.size, touched: name === keep ? Infinity : info.mtimeMs })
      } catch { /* Removed meanwhile. */ }
    }
    entries.sort((a, b) => b.touched - a.touched)
    let bytes = 0
    for (const [index, entry] of entries.entries()) {
      bytes += entry.size
      if (entry.name !== keep && (index >= MAX_SAVED_REPORTS || bytes > MAX_SAVED_BYTES)) {
        await rm(join(directory, entry.name), { force: true })
        bytes -= entry.size
      }
    }
  }
}

/**
 * Which question each running analysis answers, so its report is saved the
 * moment Engine hands it over. Only runs started from the desktop window are
 * tracked; a run that ends any other way is just forgotten.
 */
export class AggregateRunArchive {
  private readonly runs = new Map<string, { accountId: string; key: string }>()
  private readonly store: Pick<AnalyticsReportStore, 'save'>
  private readonly now: () => number
  constructor(store: Pick<AnalyticsReportStore, 'save'>, now: () => number = Date.now) {
    this.store = store
    this.now = now
  }

  started(analysisId: string, accountId: unknown, request: unknown): void {
    const run = aggregateRequestKey(accountId, request)
    this.runs.delete(analysisId)
    this.runs.set(analysisId, run)
    for (const id of this.runs.keys()) {
      if (this.runs.size <= MAX_TRACKED_RUNS) break
      this.runs.delete(id)
    }
  }

  /** A completed run's report is saved once; a running one is left tracked. */
  settled(snapshot: Pick<WeFlowLiteAggregateSnapshot, 'analysisId' | 'state'>, reportJson: Uint8Array | null): Promise<boolean> {
    if (snapshot.state === 'running') return Promise.resolve(false)
    const run = this.runs.get(snapshot.analysisId)
    this.runs.delete(snapshot.analysisId)
    if (!run || snapshot.state !== 'completed' || !reportJson) return Promise.resolve(false)
    return this.store.save(run.accountId, run.key, reportJson, this.now())
  }

  /** A removed account's runs never save a report afterwards. */
  forgetAccount(accountId: string): void {
    for (const [id, run] of this.runs) if (run.accountId === accountId.trim()) this.runs.delete(id)
  }
}
