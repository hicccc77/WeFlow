import type { AgentSourceRef, AgentSourceView } from '../shared/agent-source.ts'
import { visitStoredAgentEvents } from './agent-history-events-reader.ts'
import { SourceMessageReferenceReplay, sourceFromRunEvents, sourceReadRangesFromRunEvents, sourceRefsFromRunEvents } from './agent-chat-wire.ts'

export interface StoredSourceRequest {
  userData: string; ownerId: string; runs: string[]; reference?: string; eventSequence?: string
}

/** Replay provenance locally, without starting an archived executor or preparing model credentials. */
export function readStoredAgentSource(input: StoredSourceRequest): AgentSourceView {
  if (!Array.isArray(input.runs) || !input.runs.length || input.runs.length > 64 || new Set(input.runs).size !== input.runs.length
    || input.reference !== undefined && (typeof input.reference !== 'string' || input.reference.length > 512)
    || input.eventSequence !== undefined && !/^[1-9]\d{0,15}$/.test(input.eventSequence)) throw Error('AGENT_CHAT_SOURCE_UNAVAILABLE')
  const short = /^ref:m[1-9]\d{0,4}$/.test(input.reference ?? '')
  const replay = short ? new SourceMessageReferenceReplay(input.reference!) : undefined
  const best = new Map<string, AgentSourceRef & { contextRank: number }>()
  const transcripts = new Map<string, AgentSourceRef & { contextRank: number }>()
  const receipts = new Map<string, string>()
  const ranges: ReturnType<typeof sourceReadRangesFromRunEvents>['ranges'] = []
  const eventTypes = new Set(['agent.tool.completed', 'agent.provider.local_tool', 'agent.provider.usage', ...(replay ? ['agent.provider.tool_call', 'agent.provider.text_delta', 'agent.provider.reasoning_delta', 'agent.provider.compaction', 'run.state_changed'] : [])])
  let retainedBytes = 0
  for (const [index, runId] of [...input.runs].reverse().entries()) {
    if (index && replay && !replay.result && !replay.nextRun()) throw Error('AGENT_CHAT_SOURCE_UNAVAILABLE')
    visitStoredAgentEvents({ ...input, runId, frontier: '0' }, row => {
      // Text/reasoning events are ordering barriers, not source content.
      const payload = ['agent.provider.text_delta', 'agent.provider.reasoning_delta'].includes(row.event_type) ? {} : row.payload
      const frame = `data: ${JSON.stringify({ event_seq: row.event_seq, event_type: row.event_type, payload })}\n\n`
      replay?.accept(frame, runId)
      if (replay?.result) for (const type of ['agent.provider.tool_call', 'agent.provider.text_delta', 'agent.provider.reasoning_delta', 'agent.provider.compaction', 'run.state_changed']) eventTypes.delete(type)
      if (['agent.tool.completed', 'agent.provider.local_tool'].includes(row.event_type)) {
        const refs = sourceRefsFromRunEvents(frame, runId)
        for (const ref of refs) {
          const prior = best.get(ref.messageId!)
          if (!prior || prior.runId !== ref.runId || ref.contextRank >= prior.contextRank) best.set(ref.messageId!, ref)
          if (ref.contextRank === 3) transcripts.set(ref.messageId!, ref)
        }
        if (best.size > 50000) throw Error('AGENT_CHAT_TRACE_TOO_LARGE')
        if (refs.length || input.eventSequence === String(row.event_seq)) {
          retainedBytes += Buffer.byteLength(frame)
          if (retainedBytes > 128 * 1024 * 1024 || receipts.size >= 8192) throw Error('AGENT_CHAT_TRACE_TOO_LARGE')
          receipts.set(`${runId}:${row.event_seq}`, frame)
        }
      } else if (row.event_type === 'agent.provider.usage') {
        ranges.push(...sourceReadRangesFromRunEvents(frame).ranges)
        if (ranges.length > 32768) throw Error('AGENT_CHAT_TRACE_TOO_LARGE')
      }
    }, eventTypes)
  }
  const ref = input.eventSequence ? { runId: input.runs[0]!, eventSequence: input.eventSequence, messageId: input.reference }
    : short ? replay?.result : best.get(input.reference ?? '')
  if (!ref) throw Error('AGENT_CHAT_SOURCE_UNAVAILABLE')
  const viewOf = (r: AgentSourceRef) => sourceFromRunEvents(receipts.get(`${r.runId}:${r.eventSequence}`) ?? '', r.eventSequence, r.messageId)
  let view = viewOf(ref)
  if (!view) throw Error('AGENT_CHAT_SOURCE_UNAVAILABLE')
  const transcript = short && ref.messageId ? transcripts.get(ref.messageId) : undefined
  if (transcript?.contextRank === 3) {
    const newer = viewOf(transcript)
    if (newer?.conversationId === view.conversationId && newer.messages[newer.anchorIndex]?.transcription) view = newer
  }
  const coverage = ranges.filter(r => r.conversationId === view!.conversationId).map(({ conversationId: _, ...range }) => range)
  return { ...view, readCoverage: { recorded: coverage.length > 0, ranges: coverage } }
}
