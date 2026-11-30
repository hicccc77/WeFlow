export type ChatExportRange = { startTimeUnixMs?: string; endTimeUnixMs?: string }
export function validateExportRange(raw: unknown = {}): ChatExportRange {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('EXPORT_RANGE_INVALID')
  const input = raw as Record<string, unknown>
  if (Object.keys(input).some(key => !['startTimeUnixMs', 'endTimeUnixMs'].includes(key))) throw new Error('EXPORT_RANGE_INVALID')
  const result: ChatExportRange = {}
  for (const key of ['startTimeUnixMs', 'endTimeUnixMs'] as const) {
    const value = input[key]
    if (value === undefined) continue
    if (typeof value !== 'string' || !/^[1-9]\d{0,18}$/.test(value) || BigInt(value) > 9223372036854775807n) throw new Error('EXPORT_RANGE_INVALID')
    result[key] = value
  }
  if (result.startTimeUnixMs && result.endTimeUnixMs && BigInt(result.startTimeUnixMs) > BigInt(result.endTimeUnixMs)) throw new Error('EXPORT_RANGE_INVALID')
  return result
}
export function requireExportRangeSupport(range: ChatExportRange, supported: boolean): void {
  if ((range.startTimeUnixMs || range.endTimeUnixMs) && !supported) throw new Error('当前 Engine 尚未支持日期范围导出，请更新 Engine 后再试；本次未提交导出。')
}
