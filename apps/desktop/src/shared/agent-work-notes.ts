export interface AgentWorkNote {
  id: string
  kind?: string
  state?: string
  version?: number
  reason?: string
  body: string
  /** UTF-16 offset within this exact retained note body. */
  offset: number
}

export interface AgentWorkNotesPage {
  toolName: string
  status: 'saved' | 'read' | 'listed'
  revision?: number
  total: number
  notes: AgentWorkNote[]
  nextCursor?: string
  /** The original tool read was itself a partial note or directory page. */
  partial?: boolean
}

export const WORK_NOTE_TOOLS = ['alpha.agent.update_notes', 'alpha.agent.read_note', 'alpha.agent.list_notes', 'alpha.agent.save_working_state'] as const
