/** Transport failures do not prove a submitted export stopped writing. */
export function exportOutcomeUnknown(error: unknown): boolean {
  const text = error instanceof Error ? error.message : String(error ?? '')
  return /timeout|timed out|ENGINE_(?:EXIT|STOP|CLOSE|UNAVAILABLE|DISCONNECTED)|CONNECTION_(?:CLOSED|RESET)|ECONNRESET|EPIPE|IPC_(?:ERROR|FAILED|CLOSED)/iu.test(text)
}

export function workspaceWorkflowError(error: unknown, action: 'query' | 'export' | 'plan' = 'query'): string {
  const text = error instanceof Error ? error.message : String(error ?? '')
  if (/APP_LOCK|LOCKED/iu.test(text)) return '应用已锁定，请先解锁，再刷新当前状态。'
  if (/OFFICIAL_EXPORT_REVEAL_NO_FILES/iu.test(text)) return '这次导出尚未生成可查看的文件，请先刷新导出进度。'
  if (/OFFICIAL_EXPORT_REVEAL_EVENT_LIMIT/iu.test(text)) return '这次任务的记录较多，暂时无法定位输出。这不表示没有生成文件，请保留任务编号和问题详情。'
  if (/EXPORT_REVEAL_DIRECTORY_(?:UNAVAILABLE|INVALID|CHANGED)/iu.test(text)) return '暂时无法访问输出目录，请检查目录权限，以及文件是否已被移动或删除。'
  if (/EXPORT_REVEAL_(?:NOT_ALLOWED|BINDING|RUNTIME)/iu.test(text)) return '请解锁应用并回到这次导出所属的账号，再查看文件。'
  if (/ACCOUNT.*(?:NOT_READY|NOT_OPEN|NOT_FOUND)|account_not_open|ACCOUNT_SOURCE/iu.test(text)) return '当前账号尚未连接，请先在账号设置中完成连接，再回来重试。'
  if (/LICENSE|ENTITLEMENT|PERMISSION_DENIED|FORBIDDEN/iu.test(text)) return '当前账号或授权暂不允许此操作，请先检查账号与授权状态。'
  if (/CONFLICT|STALE_REVISION/iu.test(text)) return '内容已发生变化。请先刷新并核对最新状态，再决定是否保存。'
  if (/NOT_FOUND/iu.test(text) && action === 'plan') return '没有查到这条计划或记录。请核对当前账号，或刷新列表。'
  if (/MATERIAL.*(?:EXPIRED|MISSING|REQUIRED)|BUNDLE.*(?:EXPIRED|MISSING)/iu.test(text)) return '微信连接信息已失效，请重新准备当前账号的连接信息后继续。'
  if (exportOutcomeUnknown(text)) return action === 'export'
    ? '尚未收到导出完成结果，后台可能仍在写入。请先检查保存位置，避免重复导出。'
    : action === 'plan' ? '操作结果尚未确认，请先刷新原计划或记录。不要重复提交。' : '暂时没有读取到结果，请稍后重新查询。'
  if (/[\u3400-\u9fff]/u.test(text) && !/^Error invoking/iu.test(text)) return text
  return action === 'export' ? '导出未完成，请检查保存位置、磁盘空间与账号连接，再重试。'
    : action === 'plan' ? '计划操作未完成，请核对配置并刷新当前状态。' : '读取未完成，请调整筛选条件或重新查询。'
}

export function friendlyDuration(seconds: number): string {
  if (seconds === 0) return '全部历史'
  if (seconds % 86400 === 0) return `${seconds / 86400} 天`
  if (seconds % 3600 === 0) return `${seconds / 3600} 小时`
  if (seconds % 60 === 0) return `${seconds / 60} 分钟`
  return `${seconds} 秒`
}

export function localScheduleTime(value: string): string {
  if (!value) return ''
  const date = new Date(Number(value))
  if (!Number.isFinite(date.getTime())) return ''
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 19)
}

export function scheduleTimeFromLocal(value: string): string {
  const time = new Date(value).getTime()
  return value && Number.isFinite(time) ? String(time) : ''
}
