import { parentPort, workerData } from 'node:worker_threads'
import { processAgentDocument } from './agent-document-engine'

void processAgentDocument(workerData).then(result => parentPort!.postMessage({ result }), error => {
  const message = error instanceof Error ? error.message : 'DOCUMENT_OPERATION_FAILED'
  const code = /^DOCUMENT_[A-Z_]{1,80}$/.test(message) ? message : 'DOCUMENT_FORMAT_OR_COMMAND_INVALID'
  // Bounded diagnostics go only to the requesting tool, never ordinary polling.
  parentPort!.postMessage({ result: { status: 'error', code, diagnostic: message.replace(/[\u0000-\u001f]/g, ' ').slice(0, 1200) } })
})
