/** A pointer to an exact successful tool receipt, never an arbitrary database locator. */
export interface AgentSourceRef { runId: string; eventSequence: string; messageId?: string }
export interface AgentAnswerCorrection {
  runId: string
  answerId: string
  quote: string
  instruction: string
  sourceMessageIds?: string[]
}

/** The visible user message is also the text sent and saved for this correction. */
export function answerCorrectionMessage(correction: Pick<AgentAnswerCorrection, 'quote' | 'instruction'>): string {
  return `请核对这段回答：\n\n标记原句：\n${correction.quote}\n\n纠正说明：\n${correction.instruction.trim()}`
}
export interface AgentSourceMessage {
  id?: string
  serverId?: string
  at?: number
  senderId?: string
  senderName?: string
  senderRole: 'self' | 'other' | 'system' | 'unknown'
  kind: string
  text: string
  truncated: boolean
  /** Recognized text from this exact voice message, not a verified verbatim recording. */
  transcription?: { status: 'available'; source: 'wechat' | 'local-model' }
}
/** On-demand plain display projection of the messages already read during this run. */
export interface AgentSourceView {
  contextKind: 'window' | 'message'
  conversationId: string
  messages: AgentSourceMessage[]
  anchorIndex: number
  omittedBefore: number
  omittedAfter: number
  target?: import('./bridge').WeFlowLiteSearchResult
  serverId?: string
  readCoverage?: { recorded: boolean; ranges: AgentSourceTextRange[] }
}

export interface AgentSourceTextRange {
  messageId: string
  startUtf16: number
  endUtf16: number
  textSha256: string
}
