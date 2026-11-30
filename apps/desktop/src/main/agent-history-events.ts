import { Worker } from 'node:worker_threads'
import { join } from 'node:path'
import type { AgentRunEvent } from '../shared/agent-chat.ts'
let activeReaders = 0
export function readArchivedAgentSource(input: import('./agent-source-reader.ts').StoredSourceRequest): Promise<import('../shared/agent-source.ts').AgentSourceView> {
  return runHistoryWorker({ ...input, mode: 'source' })
}
const waitingReaders: Array<() => void> = []

/** Only Alpha's app-owned event store; never a caller-supplied database path. */
export function readArchivedAgentEvents(userData: string, ownerId: string, runId: string, frontier: string): Promise<AgentRunEvent[]> {
  if (ownerId !== 'local' && !/^[a-f0-9]{32}$/.test(ownerId) || !/^[a-f0-9-]{36}$/.test(runId) || !/^(0|[1-9]\d{0,15})$/.test(frontier)) return Promise.reject(Error('AGENT_CHAT_TRACE_INVALID'))
  return runHistoryWorker({ userData, ownerId, runId, frontier })
}

export function readArchivedAgentRun(userData: string, runId: string, ownerId = 'local'): Promise<import('../shared/agent-chat.ts').AgentChatRun> {
  return runHistoryWorker({ userData, ownerId, runId, mode: 'run' })
}

export function readArchivedAgentStats(input: Parameters<typeof import('./agent-history-events-reader.ts').readStoredAgentStats>[0]): Promise<import('../shared/agent-chat.ts').AgentReplyStats> {
  return runHistoryWorker({ ...input, mode: 'stats' })
}

export function readArchivedAgentWorkNotes(input: { userData: string; ownerId: string; runId: string; eventSequence: string; cursor?: string }): Promise<import('../shared/agent-work-notes.ts').AgentWorkNotesPage> {
  return runHistoryWorker({ ...input, mode: 'workNotes' })
}

function runHistoryWorker<T>(input: Record<string, unknown>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    waitingReaders.push(() => {
      activeReaders++
      void startHistoryWorker<T>(input).then(resolve, reject).finally(() => { activeReaders--; drainReaders() })
    })
    drainReaders()
  })
}
function drainReaders(): void { while (activeReaders < 4 && waitingReaders.length) waitingReaders.shift()!() }
function startHistoryWorker<T>(input: Record<string, unknown>): Promise<T> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(join(__dirname, 'agent-history-events-worker.js'), {
      workerData: input, resourceLimits: { maxOldGenerationSizeMb: 384 }
    })
    const done = (error?: Error, events?: T) => {
      clearTimeout(timer); worker.removeAllListeners(); void worker.terminate()
      error ? reject(error) : resolve(events!)
    }
    const timer = setTimeout(() => done(Error('AGENT_CHAT_HISTORY_TIMEOUT')), 30_000)
    worker.once('message', value => value.error ? done(Error(value.error)) : done(undefined, value.result))
    worker.once('error', () => done(Error('AGENT_CHAT_HISTORY_READ_FAILED')))
    worker.once('exit', () => done(Error('AGENT_CHAT_HISTORY_READ_FAILED')))
  })
}
