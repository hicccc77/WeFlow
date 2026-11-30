import { Worker } from 'node:worker_threads'
import { join } from 'node:path'

/** Heavy parsers run outside Main with a memory limit, cancellation and deadline. */
export function runAgentDocument(input: Record<string, unknown>, signal: AbortSignal): Promise<Record<string, unknown>> {
  if (signal.aborted) return Promise.reject(Error('DOCUMENT_CANCELED'))
  return new Promise((resolve, reject) => {
    const worker = new Worker(join(__dirname, 'agent-document-worker.js'), { workerData: input, resourceLimits: { maxOldGenerationSizeMb: 384 } })
    const done = (error?: Error, result?: Record<string, unknown>) => {
      clearTimeout(timeout); signal.removeEventListener('abort', abort)
      worker.removeAllListeners(); void worker.terminate()
      error ? reject(error) : resolve(result!)
    }
    const abort = () => done(Error('DOCUMENT_CANCELED'))
    const timeout = setTimeout(() => done(Error('DOCUMENT_TIMEOUT')), 30_000)
    signal.addEventListener('abort', abort, { once: true })
    worker.once('message', message => message.error ? done(Error(message.error)) : done(undefined, message.result))
    worker.once('error', () => done(Error('DOCUMENT_WORKER_FAILED')))
    worker.once('exit', () => done(Error('DOCUMENT_WORKER_EXITED')))
    if (signal.aborted) abort()
  })
}
