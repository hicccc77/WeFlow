import { parentPort, workerData } from 'node:worker_threads'
import { readStoredAgentEvents, readStoredAgentRun, readStoredAgentStats, readStoredAgentWorkNotes } from './agent-history-events-reader.ts'
import { readStoredAgentSource } from './agent-source-reader.ts'
try { parentPort!.postMessage({ result: workerData.mode === 'source' ? readStoredAgentSource(workerData) : workerData.mode === 'run' ? readStoredAgentRun(workerData) : workerData.mode === 'stats' ? readStoredAgentStats(workerData) : workerData.mode === 'workNotes' ? readStoredAgentWorkNotes(workerData) : readStoredAgentEvents(workerData) }) }
catch (error) {
  const code = error instanceof Error && /^AGENT_CHAT_[A-Z_]+$/.test(error.message) ? error.message : 'AGENT_CHAT_HISTORY_READ_FAILED'
  parentPort!.postMessage({ error: code })
}
