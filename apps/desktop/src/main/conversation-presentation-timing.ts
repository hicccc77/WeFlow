import type { DiagnosticEvent } from './diagnostic-event.ts'

export const WARM_CONVERSATION_LIST_TIMING_OPERATION = 'warm_conversation_list_timing'

export type ConversationPresentationScope = {
  frame: object
  engineGeneration: number
  accountEpoch: number
}

function sameScope(a: ConversationPresentationScope, b: ConversationPresentationScope): boolean {
  return a.frame === b.frame && a.engineGeneration === b.engineGeneration && a.accountEpoch === b.accountEpoch
}

/** Observation only. Tickets are assigned to successful first-page replies and are not authorization. */
export class ConversationPresentationTiming {
  private sequence = 0
  private startupRecorded = false
  private lastWarmAction = 0
  private warmSequence = 0
  private warm: { ticket: number; action: number; observation: number } | undefined
  private frame: object | undefined
  private evidence: { ticket: number; scope: ConversationPresentationScope } | undefined
  private readonly processElapsed: () => number
  private readonly record?: (event: DiagnosticEvent) => void

  constructor(processElapsed: () => number = () => process.uptime() * 1_000, record?: (event: DiagnosticEvent) => void) {
    this.processElapsed = processElapsed
    this.record = record
  }

  begin(scope: ConversationPresentationScope): number {
    if (this.frame !== scope.frame) this.lastWarmAction = 0
    this.frame = scope.frame
    this.evidence = undefined
    this.warm = undefined
    return ++this.sequence
  }

  issue(ticket: number, before: ConversationPresentationScope, after: ConversationPresentationScope, rowCount: number): number | undefined {
    if (ticket !== this.sequence || !sameScope(before, after) || rowCount <= 0) return undefined
    this.evidence = { ticket, scope: after }
    return ticket
  }

  clear(): void {
    if (this.frame) this.sequence++
    this.frame = undefined
    this.evidence = undefined
    this.warm = undefined
    this.lastWarmAction = 0
  }

  beginWarm(scope: ConversationPresentationScope, ticket: unknown, action: unknown): boolean {
    if (!this.evidence || ticket !== this.evidence.ticket || !sameScope(scope, this.evidence.scope) ||
      typeof action !== 'number' || !Number.isSafeInteger(action) || action <= this.lastWarmAction) return false
    this.lastWarmAction = action
    this.warm = { ticket: this.evidence.ticket, action, observation: ++this.warmSequence }
    this.recordWarm('started', 'request', this.warm.ticket, this.warm.observation)
    return true
  }

  observe(scope: ConversationPresentationScope, ticket: unknown, action: unknown, elapsed: unknown): DiagnosticEvent[] | undefined {
    if (!this.evidence || ticket !== this.evidence.ticket || !sameScope(scope, this.evidence.scope)) return undefined
    const warm = action !== undefined || elapsed !== undefined
    const uptime = this.processElapsed()
    if (warm && (!this.warm || this.warm.ticket !== ticket || this.warm.action !== action ||
      typeof elapsed !== 'number' || !Number.isFinite(elapsed) || elapsed < 0 || elapsed > uptime)) return undefined
    const common = { module: 'desktop', operation: 'export_conversations_presented', outcome: 'completed' }
    const events: DiagnosticEvent[] = []
    if (!this.startupRecorded) {
      this.startupRecorded = true
      events.push({ ...common, stage: 'startup', durationMs: uptime })
    }
    if (typeof action === 'number' && typeof elapsed === 'number') {
      const observation = this.warm!
      this.warm = undefined
      this.recordWarm('completed', 'render', observation.ticket, observation.observation, uptime)
      events.push({ ...common, stage: 'render', durationMs: elapsed })
    }
    return events
  }

  private recordWarm(outcome: string, stage: string, parentId: number, requestId: number, monotonicMs?: number): void {
    if (!this.record) return
    try {
      this.record({ module: 'desktop', operation: WARM_CONVERSATION_LIST_TIMING_OPERATION, outcome, stage,
        parentId, requestId, processId: process.pid, monotonicMs: monotonicMs ?? this.processElapsed() })
    } catch { /* Observation never changes the ordinary reply. */ }
  }
}
