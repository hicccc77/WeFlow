import type { ConversationPresentationScope } from './conversation-presentation-timing.ts'
import type { DiagnosticEvent } from './diagnostic-event.ts'

export const CONVERSATION_EXPORT_TIMING_OPERATION = 'conversation_export_json'

type ExportResult = { format: string; destinationPath: string; itemCount: number }

/** Records the normal JSON request and its authenticated Engine commit response. */
export class ConversationExportTiming {
  private request = 0
  private consentEpoch = 0
  private readonly record: (event: DiagnosticEvent) => void
  private readonly now: () => number

  constructor(record: (event: DiagnosticEvent) => void, now = () => performance.now()) {
    this.record = record
    this.now = now
  }

  clear(): void { this.consentEpoch++ }

  async observe<T extends ExportResult>(scope: () => ConversationPresentationScope | undefined, execute: () => Promise<T>): Promise<T> {
    const before = this.readScope(scope)
    if (!before) return execute()
    const consent = this.consentEpoch
    const requestId = ++this.request
    this.emit(requestId, 'started', 'request')
    try {
      const result = await execute()
      if (this.isCurrent(scope, before, consent)) {
        // A successful transport reply for an empty export is not a business result.
        const committed = result.format === 'json' && Boolean(result.destinationPath) && Number.isSafeInteger(result.itemCount) && result.itemCount > 0
        this.emit(requestId, committed ? 'completed' : 'stopped', committed ? 'commit' : 'response')
      }
      return result
    } catch (error) {
      if (this.isCurrent(scope, before, consent)) this.emit(requestId, 'failed', 'response')
      throw error
    }
  }

  private readScope(scope: () => ConversationPresentationScope | undefined) {
    try { return scope() } catch { return undefined }
  }

  private isCurrent(scope: () => ConversationPresentationScope | undefined, before: ConversationPresentationScope, consent: number) {
    const after = this.readScope(scope)
    return this.consentEpoch === consent && after?.frame === before.frame &&
      after.engineGeneration === before.engineGeneration && after.accountEpoch === before.accountEpoch
  }

  private emit(requestId: number, outcome: string, stage: string): void {
    try {
      this.record({ module: 'desktop', operation: CONVERSATION_EXPORT_TIMING_OPERATION, outcome, stage,
        processId: process.pid, requestId, monotonicMs: this.now() })
    } catch { /* Diagnostics cannot affect the user's export. */ }
  }
}
