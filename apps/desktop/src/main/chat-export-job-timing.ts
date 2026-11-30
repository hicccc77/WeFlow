import { basename, dirname, isAbsolute, relative, sep } from 'node:path'
import { CHAT_EXPORT_MEDIA_KINDS, type ChatExportJobSnapshot } from '../shared/chat-export-v2.ts'
import { chatExportConversationIds, chatExportJobFinished, chatExportJobId } from './chat-export-v2-wire.ts'
import type { ConversationPresentationScope } from './conversation-presentation-timing.ts'
import type { DiagnosticEvent } from './diagnostic-event.ts'

export const CHAT_EXPORT_JOB_TIMING_OPERATION = 'chat_export_job_timing'
export const CHAT_EXPORT_HTML_TIMING_OPERATION = 'chat_export_html_commit_timing'
const MAX_OBSERVED_JOBS = 64
const definitiveWatchError = new Set(['CHAT_EXPORT_JOB_NOT_FOUND', 'CHAT_EXPORT_REQUEST_INVALID', 'CHAT_EXPORT_UNSUPPORTED'])
type ScopeReader = () => ConversationPresentationScope | undefined
type Observation = {
  readonly requestId: number
  readonly account: string
  readonly initial: ConversationPresentationScope
  readonly readScope: ScopeReader
  readonly html?: { targets: Set<string>; output: string }
  cancel?: 'pending' | 'acknowledged'
}

function sameScope(expected: ConversationPresentationScope, actual: ConversationPresentationScope | undefined) {
  return actual?.frame === expected.frame && actual.engineGeneration === expected.engineGeneration && actual.accountEpoch === expected.accountEpoch
}

function readScope(read: ScopeReader) {
  try { return read() } catch { return undefined }
}

function belongsToHtmlOutput(root: string, document: string, manifest: string) {
  if (!isAbsolute(document) || !isAbsolute(manifest) || relative(dirname(document), dirname(manifest)) !== '') return false
  const path = relative(root, document)
  if (!path || path === '..' || path.startsWith('..' + sep) || isAbsolute(path)) return false
  const name = basename(document)
  return name.toLowerCase().endsWith('.html')
    && (basename(manifest) === 'media-manifest.json' || basename(manifest) === name + '.media-manifest.json')
}

/** Observes the existing Engine ticket, cancel reply and subsequent authenticated Watch. */
export class ChatExportJobTiming {
  private sequence = 0
  private epoch = 0
  private readonly jobs = new Map<string, Observation>()
  private readonly record: (event: DiagnosticEvent) => void
  private readonly now: () => number

  constructor(record: (event: DiagnosticEvent) => void, now = () => performance.now()) {
    this.record = record
    this.now = now
  }

  clear(): void { this.epoch++; this.jobs.clear() }

  async observeStart(scope: ScopeReader, input: unknown, execute: () => Promise<{ jobId: string }>) {
    const initial = readScope(scope)
    const request = input as { accountId?: unknown; format?: unknown; media?: unknown; conversationIds?: unknown; outputDirectory?: unknown } | undefined
    const account = request?.accountId
    if (!initial || typeof account !== 'string' || !account.trim()) return execute()
    const media = request?.media
    let html: Observation['html']
    if (request?.format === 'html' && Array.isArray(media)
        && typeof request.outputDirectory === 'string' && isAbsolute(request.outputDirectory.trim())
        && media.length === CHAT_EXPORT_MEDIA_KINDS.length && CHAT_EXPORT_MEDIA_KINDS.every(kind => media.includes(kind))) {
      try {
        html = { targets: new Set(chatExportConversationIds(request.conversationIds, 500)), output: request.outputDirectory.trim() }
      } catch { /* Normal Start will reject. */ }
    }
    const requestId = ++this.sequence
    const epoch = this.epoch
    this.emit(requestId, 'started', 'request')
    if (html) this.emit(requestId, 'started', 'request', CHAT_EXPORT_HTML_TIMING_OPERATION)
    let result
    try { result = await execute() } catch (error) {
      if (this.epoch === epoch && sameScope(initial, readScope(scope))) {
        this.emit(requestId, 'failed', 'prepare')
        if (html) this.emit(requestId, 'failed', 'prepare', CHAT_EXPORT_HTML_TIMING_OPERATION)
      }
      throw error
    }
    if (this.epoch !== epoch || !sameScope(initial, readScope(scope))) return result
    let jobId: string
    try { jobId = chatExportJobId(result.jobId) } catch {
      this.emit(requestId, 'failed', 'prepare')
      if (html) this.emit(requestId, 'failed', 'prepare', CHAT_EXPORT_HTML_TIMING_OPERATION)
      return result
    }
    if (this.jobs.has(jobId)) return result
    if (this.jobs.size >= MAX_OBSERVED_JOBS) this.jobs.delete(this.jobs.keys().next().value!)
    this.jobs.set(jobId, { requestId, account: account.trim(), initial, readScope: scope, html })
    this.emit(requestId, 'completed', 'prepare')
    if (html) this.emit(requestId, 'completed', 'prepare', CHAT_EXPORT_HTML_TIMING_OPERATION)
    return result
  }

  async observeCancel(scope: ScopeReader, jobId: unknown, execute: () => Promise<boolean>): Promise<void> {
    if (typeof jobId !== 'string') { await execute(); return }
    const job = this.current(jobId)
    if (!job || job.cancel || !sameScope(job.initial, readScope(scope))) { await execute(); return }
    job.cancel = 'pending'
    this.emit(job.requestId, 'started', 'dispatch')
    let acknowledged: boolean
    try { acknowledged = await execute() } catch (error) {
      if (this.current(jobId) === job) this.finish(jobId, job, 'failed', 'response')
      throw error
    }
    if (this.current(jobId) !== job) return
    if (!acknowledged) { this.finish(jobId, job, 'failed', 'response'); return }
    job.cancel = 'acknowledged'
    this.emit(job.requestId, 'completed', 'response')
  }

  async observeWatch(jobId: string, execute: () => Promise<ChatExportJobSnapshot>) {
    const job = this.current(jobId)
    const postCancel = job?.cancel === 'acknowledged'
    let snapshot
    try { snapshot = await execute() } catch (error) {
      if (job && this.current(jobId) === job && error instanceof Error && definitiveWatchError.has(error.message)) {
        this.finish(jobId, job, 'failed', 'commit')
      }
      throw error
    }
    if (!job || this.current(jobId) !== job) return snapshot
    if (snapshot.jobId !== jobId || snapshot.accountId !== job.account || (snapshot.kind && snapshot.kind !== 'chat')) {
      this.finish(jobId, job, 'failed', 'commit')
    } else if (chatExportJobFinished(snapshot)) {
      const confirmed = postCancel && snapshot.state === 'canceled'
      const html = job.html
      const htmlCommitted = !!html && !job.cancel && snapshot.state === 'completed' && snapshot.format === 'html'
        && snapshot.allMediaHtmlSelected === true && snapshot.finishedAtUnixMs !== undefined && !snapshot.errorCode
        && snapshot.items.length === html.targets.size && new Set(snapshot.items.map(item => item.conversationId)).size === html.targets.size
        && snapshot.items.every(item => html.targets.has(item.conversationId) &&
          item.state === 'completed' && !item.errorCode && !item.unchanged && item.mediaFailed === 0
          && !!item.path && !!item.mediaManifestPath && belongsToHtmlOutput(html.output, item.path, item.mediaManifestPath))
      this.finish(jobId, job, confirmed ? 'cancelled' : 'stopped', 'commit', htmlCommitted ? snapshot.items.length : 0)
    }
    return snapshot
  }

  private current(jobId: string): Observation | undefined {
    const job = this.jobs.get(jobId)
    if (!job || sameScope(job.initial, readScope(job.readScope))) return job
    this.jobs.delete(jobId)
  }

  private finish(jobId: string, job: Observation, outcome: string, stage: string, htmlCommitted = 0): void {
    this.jobs.delete(jobId)
    this.emit(job.requestId, outcome, stage)
    if (job.html && stage === 'commit') {
      this.emit(job.requestId, htmlCommitted ? 'completed' : 'failed', stage, CHAT_EXPORT_HTML_TIMING_OPERATION, htmlCommitted)
    }
  }

  private emit(requestId: number, outcome: string, stage: string, operation = CHAT_EXPORT_JOB_TIMING_OPERATION, completed?: number): void {
    try {
      this.record({ module: 'desktop', operation, outcome, stage,
        processId: process.pid, requestId, monotonicMs: this.now(), ...(completed === undefined ? {} : { itemsCompleted: completed }) })
    } catch { /* Diagnostics do not change the job or its cleanup rights. */ }
  }
}
