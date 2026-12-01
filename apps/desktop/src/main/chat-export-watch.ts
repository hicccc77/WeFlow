import type { ChatExportJobItem, ChatExportJobSnapshot } from '../shared/chat-export-v2.ts'
import { chatExportJobFinished } from './chat-export-v2-wire.ts'

export type ChatExportWatchPorts = {
  /** One Engine snapshot of the job. */
  watch(jobId: string): Promise<ChatExportJobSnapshot>
  /** Sends a snapshot to one window; false when that window is gone. */
  deliver(sender: number, snapshot: ChatExportJobSnapshot): boolean
  intervalMs: number
  /** The wait after a poll that failed in transit. */
  retryMs: number
}

type WatchedJob = { senders: Map<number, number>; last?: ChatExportJobSnapshot; timer?: ReturnType<typeof setTimeout>; polling: boolean }

/** Codes after which the Engine will not report the job again. */
const GONE = new Set(['CHAT_EXPORT_JOB_NOT_FOUND', 'CHAT_EXPORT_REQUEST_INVALID', 'CHAT_EXPORT_UNSUPPORTED'])

/**
 * Snapshots of watched export jobs: one Engine poll per job however many
 * windows watch it, at most every `intervalMs`, until the job finishes or
 * nobody watches. A job the Engine no longer knows (it restarted) ends as
 * failed from its last snapshot.
 */
export class ChatExportWatchers {
  private readonly jobs = new Map<string, WatchedJob>()
  private readonly ports: ChatExportWatchPorts

  constructor(ports: ChatExportWatchPorts) {
    this.ports = ports
  }

  subscribe(sender: number, jobId: string): void {
    let job = this.jobs.get(jobId)
    if (!job) {
      job = { senders: new Map(), polling: false }
      this.jobs.set(jobId, job)
    }
    job.senders.set(sender, (job.senders.get(sender) ?? 0) + 1)
    // A new watcher gets the latest snapshot at once; the next poll follows.
    if (job.last && !this.ports.deliver(sender, job.last)) job.senders.delete(sender)
    if (!job.senders.size) this.stop(jobId)
    else if (!job.polling && !job.timer) this.schedule(jobId, job, 0)
  }

  unsubscribe(sender: number, jobId: string): void {
    const job = this.jobs.get(jobId)
    if (!job) return
    const count = (job.senders.get(sender) ?? 0) - 1
    if (count > 0) job.senders.set(sender, count)
    else job.senders.delete(sender)
    if (!job.senders.size) this.stop(jobId)
  }

  /** A closed window watches nothing. */
  clear(sender: number): void {
    for (const [jobId, job] of [...this.jobs]) {
      job.senders.delete(sender)
      if (!job.senders.size) this.stop(jobId)
    }
  }

  watching(jobId: string): boolean {
    return this.jobs.has(jobId)
  }

  private stop(jobId: string): void {
    const job = this.jobs.get(jobId)
    if (job?.timer) clearTimeout(job.timer)
    this.jobs.delete(jobId)
  }

  private schedule(jobId: string, job: WatchedJob, delay: number): void {
    job.timer = setTimeout(() => {
      job.timer = undefined
      void this.poll(jobId, job)
    }, delay)
  }

  private async poll(jobId: string, job: WatchedJob): Promise<void> {
    if (this.jobs.get(jobId) !== job) return
    job.polling = true
    let snapshot: ChatExportJobSnapshot | undefined
    let retry = false
    try {
      snapshot = await this.ports.watch(jobId)
    } catch (error) {
      const code = error instanceof Error ? error.message : ''
      if (code === 'CHAT_EXPORT_JOB_NOT_FOUND' && job.last) snapshot = lost(job.last)
      else retry = !GONE.has(code)
    }
    job.polling = false
    // Everyone stopped watching while the poll ran.
    if (this.jobs.get(jobId) !== job) return
    if (!snapshot) {
      if (retry) this.schedule(jobId, job, this.ports.retryMs)
      else this.stop(jobId)
      return
    }
    job.last = snapshot
    for (const sender of [...job.senders.keys()]) {
      if (!this.ports.deliver(sender, snapshot)) job.senders.delete(sender)
    }
    if (chatExportJobFinished(snapshot) || !job.senders.size) this.stop(jobId)
    else this.schedule(jobId, job, this.ports.intervalMs)
  }
}

/** The Engine lost the job: finished conversations stay, the rest did not finish. */
function lost(last: ChatExportJobSnapshot): ChatExportJobSnapshot {
  const now = String(Date.now())
  return {
    ...last,
    state: 'failed',
    errorCode: 'CHAT_EXPORT_JOB_NOT_FOUND',
    updatedAtUnixMs: now,
    finishedAtUnixMs: now,
    items: last.items.map((item): ChatExportJobItem => {
      if (item.state === 'completed' || item.state === 'failed') return item
      const { phase: _phase, mediaIndexing: _indexing, ...rest } = item
      return { ...rest, state: 'canceled' }
    })
  }
}
