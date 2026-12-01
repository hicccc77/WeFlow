export type DatabaseBackupOptions = { includeImages: boolean; includeVideos: boolean; includeFiles: boolean }
export type DatabaseBackupInfo = {
  inspectionId: string; sourceSubject: string; createdAt: string; tables: number; rows: number
  images: number; videos: number; files: number; canRestore: boolean; errorCode: string; excludedTables: number
  databases: Array<{ kind: string; relativePath: string; tables: number; rows: number }>
}
export type DatabaseBackupJob = {
  jobId: string; accountId: string; operation: string; state: string; phase: string
  current: number; total: number; bytesDone: number; rowsDone: number; archivePath: string; errorCode: string
  inserted: number; ignored: number; skipped: number; commitUnknown: boolean; info?: DatabaseBackupInfo
}
export type DatabaseBackupResult = { supported: boolean; job?: DatabaseBackupJob; jobs: DatabaseBackupJob[] }
export type DatabaseBackupRequest = {
  accountId: string; action: 'capabilities' | 'create' | 'inspect' | 'restore' | 'poll' | 'list' | 'cancel'
  options?: DatabaseBackupOptions; jobId?: string; inspectionId?: string
}
export type DatabaseBackupBridge = { run(request: DatabaseBackupRequest): Promise<DatabaseBackupResult | null> }
export function databaseBackupActive(job: DatabaseBackupJob | null | undefined): boolean {
  return !!job && ['queued', 'running', 'canceling'].includes(job.state)
}
export function databaseBackupError(code: string): string {
  const messages: Record<string, string> = {
    DATABASE_BACKUP_ACCOUNT_MISMATCH: '这个备份属于其他微信账号，请切换到对应账号后重新选择。',
    DATABASE_BACKUP_ACCOUNT_CHANGED: '账号连接已变化，请在当前账号重新选择备份。',
    DATABASE_BACKUP_INSPECTION_REQUIRED: '这次检查已用于载入，请重新选择并检查备份。',
    DATABASE_BACKUP_UNSUPPORTED: '当前数据组件尚不支持备份迁移，请更新组件后重试。',
    DATABASE_BACKUP_BUSY: '已有备份或迁移任务正在进行，请等它完成或先取消。',
    DATABASE_BACKUP_ARCHIVE_CHANGED: '备份文件已发生变化，请重新选择并检查。',
    DATABASE_BACKUP_IDENTITY_MAPPING_UNSUPPORTED: '这个旧备份缺少内部账号编号，无法安全合并。请使用新版 WeFlow-Lite 重新创建备份。',
    DATABASE_BACKUP_IDENTITY_CONFLICT: '备份与当前库的内部账号编号冲突，已停止合并，避免消息发送人错配。',
    DATABASE_BACKUP_SQLITE_5_REJECTED: '数据库正在被占用。请退出微信，重新检查备份后再载入。',
    DATABASE_BACKUP_OUTPUT_EXISTS_OR_UNSAFE: '这个位置已有同名文件，或位于微信数据目录内，请换一个保存位置。',
    DATABASE_BACKUP_COMMIT_UNKNOWN: '部分写入已提交，但最终确认失败。请保留备份与当前数据库，重新读取状态后再处理。',
    DATABASE_BACKUP_CANCELED: '任务已取消。已完成的合并会保留。'
  }
  return messages[code] ?? '任务未完成，请查看错误详情；已完成的合并会保留。'
}
