/** Detail panels expose stable diagnostics, never raw IPC bodies or paths. */
export function detailFailureCode(reason: unknown, fallback: string): string {
  const text = reason instanceof Error ? reason.message : typeof reason === 'string' ? reason : ''
  return text.match(/\b(?:MESSAGE|MOMENTS|ANALYSIS|ANALYTICS|AGGREGATE|DATA|REPORT|FAVORITE|FORENSIC|IMAGE|MEDIA|NATIVE|ENGINE)_[A-Z0-9_]{1,100}\b/)?.[0] ?? fallback
}

export function detailTimestamp(value: string): string {
  const milliseconds = Number(value)
  if (!/^[0-9]+$/.test(value) || !Number.isSafeInteger(milliseconds) || milliseconds <= 0 || milliseconds > 8_640_000_000_000_000) return '时间未提供'
  return new Date(milliseconds).toLocaleString('zh-CN', { hour12: false })
}

export function canReloadMessageImage(reason: unknown): boolean {
  return !/NOT_AUTHORIZED|IMAGE_KEY|NOT_CONFIGURED|TOO_LARGE|UNSUPPORTED/.test(detailFailureCode(reason, 'MEDIA_LOAD_FAILED'))
}

export function protectionSummary(status: { enabled: boolean; verified: boolean; usable: boolean; partial?: boolean } | null | undefined): string {
  if (!status) return '状态待检查'
  if (status.enabled && status.partial) return '已开启，部分记录尚未覆盖'
  if (status.enabled) return status.verified ? '已开启并验证' : '已开启，等待实际记录验证'
  return status.usable ? '尚未开启' : '当前暂不可启用'
}
