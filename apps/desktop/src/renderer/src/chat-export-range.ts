import { normalizeMomentFilters } from './moments.ts'
import { validateExportRange } from '../../shared/export-range.ts'
export function chatExportRange(start: string, end: string) {
  const times = normalizeMomentFilters({ username: '', keyword: '', startLocal: start, endLocal: end })
  return validateExportRange({ ...(times.startTimeUnixMs ? { startTimeUnixMs: times.startTimeUnixMs } : {}), ...(times.endTimeUnixMs ? { endTimeUnixMs: times.endTimeUnixMs } : {}) })
}
export function chatExportRangeLabel(start: string, end: string): string {
  return !start && !end ? '完整会话（不限时间）' : `${start || '不限开始'} 至 ${end || '不限结束'}（本地时间，两端包含）`
}
