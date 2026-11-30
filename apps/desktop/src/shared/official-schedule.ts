// Metadata only. Material, tickets, frozen export specs and source URLs stay in Engine.
export type OfficialScheduleRecordState = 'queued' | 'observing' | 'waiting-input' | 'terminal'
export type OfficialScheduleRecord = {
  accountId: string
  scheduleId: string
  operationId: string
  officialAccountId: string
  state: OfficialScheduleRecordState
  phase: string
  reasonCode: string
  rendererJobId: string
  revision: string
  occurrenceUnixMs: string
  createdAtUnixMs: string
  updatedAtUnixMs: string
  dispatchStarted: boolean
  cancelRequested: boolean
  cancelConfirmed: boolean
  archived: boolean
}
export type OfficialScheduleList = { accountId: string; scheduleId?: string; limit?: number; includeArchived?: boolean }
export type OfficialScheduleOperation = { accountId: string; operationId: string }
// Decimal strings preserve uint64 revisions across the Renderer IPC boundary.
export type OfficialScheduleMutation = OfficialScheduleOperation & { expectedRevision: string }
export type OfficialScheduleArchive = OfficialScheduleMutation & { archived: boolean }
