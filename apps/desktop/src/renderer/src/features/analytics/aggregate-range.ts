/** Time ranges for 私聊分析 / 群聊分析 / 我的足迹, on local calendar-day boundaries. */

export type AggregateRangePreset = 'all' | 'recent-year' | 'recent-30' | 'recent-7' | 'today' | 'yesterday' | 'this-week' | 'last-week'
/** A preset, one calendar year, or local days `from`..`to` ('YYYY-MM-DD', both included). */
export type AggregateRange = { preset: AggregateRangePreset } | { year: number } | { from: string; to: string }
/** Inclusive `fromUnixMs`, exclusive `toUnixMs`; both absent means all time. */
export type AggregateBounds = { fromUnixMs?: number; toUnixMs?: number }

export const DEFAULT_AGGREGATE_RANGE: AggregateRange = { preset: 'all' }

export const AGGREGATE_RANGE_PRESETS: readonly { id: AggregateRangePreset; label: string }[] = [
  { id: 'all', label: '全部时间' }, { id: 'recent-year', label: '近一年' }, { id: 'recent-30', label: '近 30 天' }
]

/** 我的足迹 starts from today, as WeFlow's MyFootprint. */
export const DEFAULT_FOOTPRINT_RANGE: AggregateRange = { preset: 'today' }

/** 我的足迹's quick ranges (WeFlow's 今天 / 昨天 / 本周 / 上周, plus 近 7 天 and 近 30 天). */
export const FOOTPRINT_RANGE_PRESETS: readonly { id: AggregateRangePreset; label: string }[] = [
  { id: 'today', label: '今天' }, { id: 'yesterday', label: '昨天' }, { id: 'this-week', label: '本周' },
  { id: 'last-week', label: '上周' }, { id: 'recent-7', label: '近 7 天' }, { id: 'recent-30', label: '近 30 天' }
]

const PRESET_LABELS: Record<AggregateRangePreset, string> = {
  all: '全部时间', 'recent-year': '近一年', 'recent-30': '近 30 天', 'recent-7': '近 7 天',
  today: '今天', yesterday: '昨天', 'this-week': '本周', 'last-week': '上周'
}

/** WeChat launched in 2011; an earlier first-message year is a malformed timestamp. */
const FIRST_WECHAT_YEAR = 2011
const FALLBACK_YEARS = 5
const DAY = /^(\d{4})-(\d{2})-(\d{2})$/u
const WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六']

const localDay = (year: number, month: number, day: number) => new Date(year, month, day).getTime()

/** Minutes east of UTC at `date` (480 for China); `|| 0` keeps UTC from becoming -0. */
const offsetAt = (date: Date) => -date.getTimezoneOffset() || 0

/** Minutes east of UTC in effect at local 1 January 00:00 of `year`. */
export const yearUtcOffsetMinutes = (year: number) => offsetAt(new Date(year, 0, 1))

/** 'YYYY-MM-DD' of a local date. */
export const dayKey = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`

/** The local date of 'YYYY-MM-DD', or null when it is not a real calendar day. */
export function parseDayKey(value: string): Date | null {
  const match = DAY.exec(value)
  if (!match) return null
  const [year, month, day] = [Number(match[1]), Number(match[2]) - 1, Number(match[3])]
  const date = new Date(year, month, day)
  return date.getFullYear() === year && date.getMonth() === month && date.getDate() === day && year >= 1970 ? date : null
}

/** Local days `from`..`to` exist and are in order. */
export const validDays = (range: { from: string; to: string }) => {
  const from = parseDayKey(range.from), to = parseDayKey(range.to)
  return Boolean(from && to && from.getTime() <= to.getTime())
}

/** Monday of the week containing `date` (WeFlow's week). */
const weekStart = (date: Date) => {
  const shift = (date.getDay() + 6) % 7
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() - shift)
}

/**
 * One calendar year at one fixed offset: `Y-01-01 00:00` to `(Y+1)-01-01
 * 00:00`, both at `utcOffsetMinutes`. Only this exact range is a year to
 * alpha-wcdb (contract §7 期间判定), so a request must send these bounds
 * together with that same offset.
 */
export function yearBounds(year: number, utcOffsetMinutes: number): Required<AggregateBounds> {
  const shift = utcOffsetMinutes * 60_000
  return { fromUnixMs: Date.UTC(year, 0, 1) - shift, toUnixMs: Date.UTC(year + 1, 0, 1) - shift }
}

/** The local days a range covers, both included; null for 全部时间 and the rolling year. */
export function rangeDays(range: AggregateRange, now = new Date()): { from: Date; to: Date } | null {
  if ('year' in range) return { from: new Date(range.year, 0, 1), to: new Date(range.year, 11, 31) }
  if ('from' in range) {
    const from = parseDayKey(range.from), to = parseDayKey(range.to)
    return from && to ? { from, to } : null
  }
  const y = now.getFullYear(), m = now.getMonth(), d = now.getDate()
  const today = new Date(y, m, d)
  switch (range.preset) {
    case 'today': return { from: today, to: today }
    case 'yesterday': return { from: new Date(y, m, d - 1), to: new Date(y, m, d - 1) }
    case 'recent-7': return { from: new Date(y, m, d - 6), to: today }
    case 'recent-30': return { from: new Date(y, m, d - 29), to: today }
    case 'this-week': {
      const start = weekStart(today)
      return { from: start, to: new Date(start.getFullYear(), start.getMonth(), start.getDate() + 6) }
    }
    case 'last-week': {
      const start = weekStart(today)
      return { from: new Date(start.getFullYear(), start.getMonth(), start.getDate() - 7), to: new Date(start.getFullYear(), start.getMonth(), start.getDate() - 1) }
    }
    default: return null
  }
}

/**
 * Local-time bounds for a range: `from` is the start of a local day and `to`
 * the start of the day after the last included one. `new Date(y, m, d)`
 * normalises month/day overflow and daylight-saving shifts.
 * 近一年 is the 365/366 days ending today; 近 30 / 7 天 include today; 本周 runs
 * Monday to Sunday. A year is taken at its 1 January offset all through, even
 * where daylight saving moves the clock later in the year (see `aggregateRequestWindow`).
 */
export function aggregateRangeBounds(range: AggregateRange, now = new Date()): AggregateBounds {
  if ('year' in range) return yearBounds(range.year, yearUtcOffsetMinutes(range.year))
  if (!('from' in range) && range.preset === 'recent-year') {
    const y = now.getFullYear(), m = now.getMonth(), d = now.getDate()
    return { fromUnixMs: localDay(y - 1, m, d + 1), toUnixMs: localDay(y, m, d + 1) }
  }
  const days = rangeDays(range, now)
  if (!days) return {}
  return {
    fromUnixMs: days.from.getTime(),
    toUnixMs: localDay(days.to.getFullYear(), days.to.getMonth(), days.to.getDate() + 1)
  }
}

/**
 * What one aggregate request sends for a range: the UTC offset and the
 * bounds. A year (私聊分析's year choice, 年度报告, 双人报告) uses its
 * 1 January offset for the offset and both bounds, so the owner reports it as
 * that year whatever today's daylight-saving offset is, and its query key
 * stays the same across a daylight-saving switch. The presets and day ranges
 * use today's offset.
 */
export function aggregateRequestWindow(range: AggregateRange, now = new Date()): AggregateBounds & { utcOffsetMinutes: number } {
  if ('year' in range) {
    const utcOffsetMinutes = yearUtcOffsetMinutes(range.year)
    return { utcOffsetMinutes, ...yearBounds(range.year, utcOffsetMinutes) }
  }
  return { utcOffsetMinutes: offsetAt(now), ...aggregateRangeBounds(range, now) }
}

/** "10月18日 周日", with the year when it is not `now`'s. */
export function dayLabel(date: Date, now = new Date()): string {
  const base = `${date.getMonth() + 1}月${date.getDate()}日`
  return `${date.getFullYear() === now.getFullYear() ? base : `${date.getFullYear()}年${base}`} 周${WEEKDAYS[date.getDay()]}`
}

export function aggregateRangeLabel(range: AggregateRange, now = new Date()): string {
  if ('year' in range) return `${range.year} 年`
  if ('from' in range) {
    const days = rangeDays(range)
    if (!days) return '自定义日期'
    if (range.from === range.to) return dayLabel(days.from, now)
    const short = (date: Date) => `${date.getMonth() + 1}月${date.getDate()}日`
    // The year shows outside the current one, and on both ends when they differ.
    const sameYear = days.from.getFullYear() === days.to.getFullYear()
    const start = sameYear && days.from.getFullYear() === now.getFullYear() ? '' : `${days.from.getFullYear()}年`
    return `${start}${short(days.from)} – ${sameYear ? '' : `${days.to.getFullYear()}年`}${short(days.to)}`
  }
  return PRESET_LABELS[range.preset] ?? '全部时间'
}

export const isAllTime = (range: AggregateRange) => !('year' in range) && !('from' in range) && range.preset === 'all'
export const sameRange = (a: AggregateRange, b: AggregateRange) =>
  'year' in a ? 'year' in b && a.year === b.year
    : 'from' in a ? 'from' in b && a.from === b.from && a.to === b.to
      : !('year' in b) && !('from' in b) && a.preset === b.preset

/** The range ends after `now`: new messages may still arrive in it. */
export function rangeIsLive(range: AggregateRange, now = new Date()): boolean {
  if (isAllTime(range)) return true
  const { toUnixMs } = aggregateRangeBounds(range, now)
  return toUnixMs === undefined || toUnixMs > now.getTime()
}

/**
 * The same number of days just before (-1) or after (+1) the range, as a day
 * range; a quick range with exactly those days is returned instead, so its
 * chip stays pressed. Null for 全部时间 / 近一年, or when the window would start after today.
 */
export function shiftRange(range: AggregateRange, step: -1 | 1, presets: readonly { id: AggregateRangePreset }[], now = new Date()): AggregateRange | null {
  if ('year' in range) {
    const year = range.year + step
    return year > now.getFullYear() || year < FIRST_WECHAT_YEAR ? null : { year }
  }
  const days = rangeDays(range, now)
  if (!days) return null
  const length = Math.round((days.to.getTime() - days.from.getTime()) / 86_400_000) + 1
  const move = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate() + step * length)
  const from = move(days.from), to = move(days.to)
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  if (from.getTime() > today.getTime() || from.getFullYear() < FIRST_WECHAT_YEAR) return null
  const next = { from: dayKey(from), to: dayKey(to) }
  const preset = presets.find(item => {
    const candidate = rangeDays({ preset: item.id }, now)
    return candidate && dayKey(candidate.from) === next.from && dayKey(candidate.to) === next.to
  })
  return preset ? { preset: preset.id } : next
}

/**
 * Years for the year picker, newest first: from the earliest message year
 * (taken from an all-time report when one exists) to the current year, else
 * the current year and the five before it.
 */
export function aggregateYearOptions(earliestYear: number | null, now = new Date()): number[] {
  const current = now.getFullYear()
  const first = earliestYear !== null && Number.isInteger(earliestYear)
    ? Math.min(current, Math.max(FIRST_WECHAT_YEAR, earliestYear))
    : current - FALLBACK_YEARS
  return Array.from({ length: current - first + 1 }, (_, index) => current - index)
}

/** Local calendar year of a timestamp, in the offset the report was computed in. */
export function reportYear(unixMs: number | null, utcOffsetMinutes: number): number | null {
  if (unixMs === null || !Number.isFinite(unixMs) || unixMs <= 0) return null
  return new Date(unixMs + utcOffsetMinutes * 60_000).getUTCFullYear()
}
