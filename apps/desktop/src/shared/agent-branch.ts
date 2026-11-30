import type { AgentChatAttachment, AgentChatHistory } from './agent-chat.ts'

export interface AgentBranchOrigin { threadId: string; messageId: string }
export interface AgentBranchRequest extends AgentBranchOrigin { contextId: string }
export interface AgentBranchDraft {
  threadId: string
  origin: AgentBranchOrigin
  history: AgentChatHistory
  text: string
  attachments: Array<{ meta: AgentChatAttachment; bytes: Uint8Array }>
}
