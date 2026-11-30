export const MOMENTS_PAGE_SIZE = 50

/** Panel filters: one author (internal wxid), body keyword and an inclusive local date range. */
export type MomentFilterDraft = {
  username: string
  keyword: string
  /** Date-only 'YYYY-MM-DD'; empty means unbounded. */
  startDate: string
  endDate: string
}

/** Minute/second precision bounds; chat export still passes datetime-local values through here. */
export type MomentLocalTimeDraft = {
  username: string
  keyword: string
  startLocal: string
  endLocal: string
}

export const EMPTY_MOMENT_FILTERS: MomentFilterDraft = { username: '', keyword: '', startDate: '', endDate: '' }

export type MomentQueryFilters = {
  username?: string
  keyword?: string
  startTimeUnixMs?: string
  endTimeUnixMs?: string
}

export type MomentQueryOptions = MomentQueryFilters & {
  limit: number
  offset: number
}

export type MomentQueryErrorDetails = {
  code: string
  message: string
}

export class MomentFilterValidationError extends Error {
  readonly code: string

  constructor(code: string, message: string) {
    super(message)
    this.name = 'MomentFilterValidationError'
    this.code = code
  }
}

export function normalizeMomentFilters(draft: MomentFilterDraft | MomentLocalTimeDraft): MomentQueryFilters {
  const username = draft.username.trim()
  const keyword = draft.keyword.trim()
  if (utf8Length(username) > 1024 || username.includes('\0')) {
    throw new MomentFilterValidationError('MOMENTS_USERNAME_INVALID', '用户名最多 1024 字节且不得包含空字符。')
  }
  if (utf8Length(keyword) > 512 || keyword.includes('\0')) {
    throw new MomentFilterValidationError('MOMENTS_KEYWORD_INVALID', '关键词最多 512 字节且不得包含空字符。')
  }

  const dateOnly = 'startDate' in draft
  const startTimeUnixMs = dateOnly
    ? parseLocalDate(draft.startDate, 'MOMENTS_START_TIME_INVALID', false)
    : parseLocalDateTime(draft.startLocal, 'MOMENTS_START_TIME_INVALID')
  const endTimeUnixMs = dateOnly
    ? parseLocalDate(draft.endDate, 'MOMENTS_END_TIME_INVALID', true)
    : parseLocalDateTime(draft.endLocal, 'MOMENTS_END_TIME_INVALID')
  if (startTimeUnixMs && endTimeUnixMs && BigInt(endTimeUnixMs) < BigInt(startTimeUnixMs)) {
    throw new MomentFilterValidationError('MOMENTS_TIME_RANGE_INVALID', dateOnly ? '结束日期需要晚于或等于开始日期。' : '结束时间需要晚于或等于开始时间。')
  }

  return {
    ...(username ? { username } : {}),
    ...(keyword ? { keyword } : {}),
    ...(startTimeUnixMs ? { startTimeUnixMs } : {}),
    ...(endTimeUnixMs ? { endTimeUnixMs } : {})
  }
}

export function buildMomentQueryOptions(filters: MomentQueryFilters, offset: number): MomentQueryOptions {
  if (!Number.isSafeInteger(offset) || offset < 0 || offset > 2_000_000_000) {
    throw new MomentFilterValidationError('MOMENTS_OFFSET_INVALID', '朋友圈分页偏移量无效。')
  }
  return { ...filters, limit: MOMENTS_PAGE_SIZE, offset }
}

export function nextMomentPageOffset(pages: ReadonlyArray<ReadonlyArray<unknown>>): number | undefined {
  const lastPage = pages.at(-1)
  if (!lastPage || lastPage.length < MOMENTS_PAGE_SIZE) return undefined
  const offset = pages.reduce((total, page) => total + page.length, 0)
  return offset <= 2_000_000_000 ? offset : undefined
}

/** Cover updates are not feed posts; keep raw pages intact for pagination. */
export function visibleMoments<T extends { id: string; type: number }>(pages: ReadonlyArray<ReadonlyArray<T>>): T[] {
  const seen = new Set<string>()
  return pages.flatMap(page => page.filter(moment => {
    if (moment.type === 7 || moment.id && seen.has(moment.id)) return false
    if (moment.id) seen.add(moment.id)
    return true
  }))
}

export function momentQueryErrorDetails(error: unknown): MomentQueryErrorDetails {
  const explicitCode = objectString(error, 'code')
  const message = error instanceof Error
    ? error.message
    : objectString(error, 'message') || String(error || 'MOMENTS_QUERY_FAILED')
  const embeddedCode = message.match(/(?:^|:\s)([A-Z][A-Z0-9_]{2,}|[a-z][a-z0-9]*(?:[._-][a-z0-9]+)+)$/)?.[1]
  return { code: explicitCode || embeddedCode || 'MOMENTS_QUERY_FAILED', message }
}

/** Panel filters are active when any applied field is non-blank. */
export function hasActiveMomentFilters(draft: MomentFilterDraft): boolean {
  return Boolean(draft.username.trim() || draft.keyword.trim() || draft.startDate || draft.endDate)
}

/** A whole local day: start at 00:00:00.000, end at 23:59:59.999, so both ends are inclusive. */
function parseLocalDate(value: string, code: string, endOfDay: boolean): string | undefined {
  if (!value) return undefined
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  if (!match) throw new MomentFilterValidationError(code, '日期格式无效。')
  const [year, month, day] = match.slice(1).map(Number)
  const date = endOfDay ? new Date(year, month - 1, day, 23, 59, 59, 999) : new Date(year, month - 1, day, 0, 0, 0, 0)
  if (!Number.isFinite(date.getTime()) || date.getTime() <= 0 || date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) {
    throw new MomentFilterValidationError(code, '日期值无效。')
  }
  return String(date.getTime())
}

function parseLocalDateTime(value: string, code: string): string | undefined {
  if (!value) return undefined
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(value)
  if (!match) throw new MomentFilterValidationError(code, '时间格式无效。')
  const [, yearText, monthText, dayText, hourText, minuteText, secondText = '0'] = match
  const parts = [yearText, monthText, dayText, hourText, minuteText, secondText].map(Number)
  const [year, month, day, hour, minute, second] = parts
  const date = new Date(year, month - 1, day, hour, minute, second, 0)
  if (
    !Number.isFinite(date.getTime())
    || date.getFullYear() !== year
    || date.getMonth() !== month - 1
    || date.getDate() !== day
    || date.getHours() !== hour
    || date.getMinutes() !== minute
    || date.getSeconds() !== second
  ) {
    throw new MomentFilterValidationError(code, '时间值无效。')
  }
  return String(date.getTime())
}

function utf8Length(value: string): number {
  return new TextEncoder().encode(value).byteLength
}

function objectString(value: unknown, key: string): string {
  if (!value || typeof value !== 'object') return ''
  const candidate = (value as Record<string, unknown>)[key]
  return typeof candidate === 'string' ? candidate : ''
}
