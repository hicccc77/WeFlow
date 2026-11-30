export const CHAT_EXPORT_ATTEMPT_STATES = {
  queued: '等待准备', preparing: '正在准备', submitted: '已关联导出任务', failed: '准备失败', skipped: '已跳过'
} as const
export const CHAT_EXPORT_ATTEMPT_REASONS = {
  account_unavailable: '账号尚未打开或读取连接中断', plan_invalid: '计划或数据校验失败',
  snapshot_failed: '读取导出快照失败', storage_unavailable: '任务存储暂时不可用', preparation_timeout: '准备阶段超时',
  schedule_disabled: '计划已暂停', schedule_deleted: '计划已删除', schedule_owner_changed: '计划归属已变化',
  no_new_messages: '自上次成功导出后没有新消息', destination_unavailable: '保存位置不存在或无法写入', start_failed: '导出任务未能开始'
} as const
export type ChatExportAttemptRecord = {
  accountId: string; scheduleId: string; attemptId: string; conversationId: string; occurrenceUnixMs: string
  state: keyof typeof CHAT_EXPORT_ATTEMPT_STATES; reasonCode: keyof typeof CHAT_EXPORT_ATTEMPT_REASONS | ''; runId: string
  preparationCount: number; revision: string; createdAtUnixMs: string; updatedAtUnixMs: string
  /** The run is an export-center job (shown with the export tasks), not a snapshot run. */
  exportCenter: boolean
}
