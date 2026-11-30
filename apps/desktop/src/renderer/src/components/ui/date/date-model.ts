/**
 * Pure calendar maths for DatePicker and DateTimePicker. Days are local calendar days and
 * values keep the native input formats ('YYYY-MM-DD', 'YYYY-MM-DDTHH:mm[:ss[.SSS]]'), so
 * callers keep their parsers. Weeks start on Monday, as in the rest of WeFlow-Lite.
 */
export type Day = { year: number; month: number; day: number }
export type Clock = { hour: number; minute: number; second: number; millisecond: number }
export type TimePrecision = 'minute' | 'second' | 'millisecond'

export const WEEKDAY_SHORT = ['一', '二', '三', '四', '五', '六', '日'] as const
export const MIDNIGHT: Clock = { hour: 0, minute: 0, second: 0, millisecond: 0 }

const pad = (value: number, size = 2) => String(value).padStart(size, '0')
const utc = (d: Day) => new Date(Date.UTC(d.year, d.month - 1, d.day))
const fromUtc = (date: Date): Day => ({ year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate() })

export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate()
}

export function isValidDay(d: Day): boolean {
  return Number.isInteger(d.year) && Number.isInteger(d.month) && Number.isInteger(d.day)
    && d.year >= 1 && d.year <= 9999 && d.month >= 1 && d.month <= 12 && d.day >= 1 && d.day <= daysInMonth(d.year, d.month)
}

/** 'YYYY-MM-DD' → Day; anything else (including 02-30) → null. */
export function parseDay(value: string | null | undefined): Day | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec((value ?? '').trim())
  if (!match) return null
  const day = { year: Number(match[1]), month: Number(match[2]), day: Number(match[3]) }
  return isValidDay(day) ? day : null
}

export function formatDay(d: Day): string {
  return `${pad(d.year, 4)}-${pad(d.month)}-${pad(d.day)}`
}

/** Trigger text: 2026/10/05. */
export function displayDay(d: Day): string {
  return `${pad(d.year, 4)}/${pad(d.month)}/${pad(d.day)}`
}

export function compareDays(a: Day, b: Day): number {
  return a.year - b.year || a.month - b.month || a.day - b.day
}

export const sameDay = (a: Day | null | undefined, b: Day | null | undefined) => Boolean(a && b && compareDays(a, b) === 0)

export function addDays(d: Day, count: number): Day {
  const date = utc(d)
  date.setUTCDate(date.getUTCDate() + count)
  return fromUtc(date)
}

/** Same day of another month, clamped to that month's length (Jan 31 + 1 month → Feb 28/29). */
export function addMonths(d: Day, count: number): Day {
  const index = d.year * 12 + (d.month - 1) + count
  const year = Math.floor(index / 12), month = index - year * 12 + 1
  return { year, month, day: Math.min(d.day, daysInMonth(year, month)) }
}

export function todayDay(now = new Date()): Day {
  return { year: now.getFullYear(), month: now.getMonth() + 1, day: now.getDate() }
}

/** 0 = Monday … 6 = Sunday. */
export function weekday(d: Day): number {
  return (utc(d).getUTCDay() + 6) % 7
}

/** Six Monday-first weeks covering the month: 42 days, the neighbours' days included. */
export function monthCells(year: number, month: number): Day[] {
  const first = { year, month, day: 1 }
  const start = addDays(first, -weekday(first))
  return Array.from({ length: 42 }, (_, index) => addDays(start, index))
}

export function withinRange(d: Day, min?: Day | null, max?: Day | null): boolean {
  return (!min || compareDays(d, min) >= 0) && (!max || compareDays(d, max) <= 0)
}

export function clampDay(d: Day, min?: Day | null, max?: Day | null): Day {
  if (min && compareDays(d, min) < 0) return min
  if (max && compareDays(d, max) > 0) return max
  return d
}

/** Whether any day of the month (or of the year) is selectable. */
export function monthSelectable(year: number, month: number, min?: Day | null, max?: Day | null): boolean {
  const first = { year, month, day: 1 }, last = { year, month, day: daysInMonth(year, month) }
  return (!max || compareDays(first, max) <= 0) && (!min || compareDays(last, min) >= 0)
}

export function yearSelectable(year: number, min?: Day | null, max?: Day | null): boolean {
  return (!max || year <= max.year) && (!min || year >= min.year)
}

/** First year of the twelve-year page that holds `year`. */
export const yearPageStart = (year: number) => Math.floor(year / 12) * 12

/**
 * Where a calendar key moves the focused day: arrows by a day or a week, PageUp/PageDown
 * by a month (with Shift by a year), Home/End to the week's Monday/Sunday. Null: not ours.
 */
export function calendarKeyTarget(d: Day, key: string, shift = false): Day | null {
  switch (key) {
    case 'ArrowLeft': return addDays(d, -1)
    case 'ArrowRight': return addDays(d, 1)
    case 'ArrowUp': return addDays(d, -7)
    case 'ArrowDown': return addDays(d, 7)
    case 'PageUp': return addMonths(d, shift ? -12 : -1)
    case 'PageDown': return addMonths(d, shift ? 12 : 1)
    case 'Home': return addDays(d, -weekday(d))
    case 'End': return addDays(d, 6 - weekday(d))
    default: return null
  }
}

/** Screen-reader name of a day: 2026年10月5日 星期日. */
export function dayLabel(d: Day): string {
  return `${d.year}年${d.month}月${d.day}日 星期${'一二三四五六日'[weekday(d)]}`
}

/** 'YYYY-MM-DDTHH:mm', ':ss' or '.S'–'.SSS' (a space also separates) → parts; else null. */
export function parseDateTime(value: string | null | undefined): { day: Day; clock: Clock } | null {
  const match = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?$/.exec((value ?? '').trim())
  if (!match) return null
  const day = parseDay(match[1])
  const clock = { hour: Number(match[2]), minute: Number(match[3]), second: Number(match[4] ?? 0), millisecond: Number((match[5] ?? '0').padEnd(3, '0')) }
  if (!day || clock.hour > 23 || clock.minute > 59 || clock.second > 59) return null
  return { day, clock }
}

/** Parts → the datetime-local value at the field's precision. */
export function formatDateTime(day: Day, clock: Clock, precision: TimePrecision): string {
  const base = `${formatDay(day)}T${pad(clock.hour)}:${pad(clock.minute)}`
  if (precision === 'minute') return base
  const seconds = `${base}:${pad(clock.second)}`
  return precision === 'second' ? seconds : `${seconds}.${pad(clock.millisecond, 3)}`
}

/** Trigger text: 2026/10/05 22:43:20(.123). */
export function displayDateTime(day: Day, clock: Clock, precision: TimePrecision): string {
  return formatDateTime(day, clock, precision).replace('T', ' ').replace(/^(\d{4})-(\d{2})-(\d{2})/, '$1/$2/$3')
}

export function clockOf(date: Date): Clock {
  return { hour: date.getHours(), minute: date.getMinutes(), second: date.getSeconds(), millisecond: date.getMilliseconds() }
}

/** Parses 'HH:mm[:ss[.SSS]]' (a caller's default time); invalid input → midnight. */
export function parseClock(value: string | undefined): Clock {
  const parsed = parseDateTime(`2000-01-01T${value ?? ''}`)
  return parsed ? parsed.clock : MIDNIGHT
}

/**
 * A typed day, leniently: 2026-10-05, 2026/10/5, 2026.10.5, 2026年10月5日 or 20261005.
 * '' → null (no bound); anything else unreadable → undefined.
 */
export function parseTypedDay(text: string): Day | null | undefined {
  const value = text.trim()
  if (!value) return null
  const match = /^(\d{4})\s*[-/.年]\s*(\d{1,2})\s*[-/.月]\s*(\d{1,2})\s*日?$/.exec(value) ?? /^(\d{4})(\d{2})(\d{2})$/.exec(value)
  if (!match) return undefined
  const day = { year: Number(match[1]), month: Number(match[2]), day: Number(match[3]) }
  return isValidDay(day) ? day : undefined
}

/** Quick ranges of the range picker, WeFlow's list plus calendar months and the year. */
export type RangePresetId = 'today' | 'yesterday' | '7d' | '30d' | 'thisMonth' | 'lastMonth' | 'thisYear' | '365d'
export const RANGE_PRESETS: readonly { id: RangePresetId; label: string }[] = [
  { id: 'today', label: '今天' }, { id: 'yesterday', label: '昨天' }, { id: '7d', label: '最近 7 天' }, { id: '30d', label: '最近 30 天' },
  { id: 'thisMonth', label: '本月' }, { id: 'lastMonth', label: '上个月' }, { id: 'thisYear', label: '今年' }, { id: '365d', label: '最近一年' }
]
/** The presets that are calendar spans, for fields whose own selector already offers rolling 最近 N 天. */
export const CALENDAR_RANGE_PRESETS: readonly RangePresetId[] = ['yesterday', 'thisMonth', 'lastMonth', 'thisYear']

/** A preset's inclusive days; 最近 N 天 counts today. */
export function rangePreset(id: RangePresetId, today: Day): { start: Day; end: Day } {
  const monthStart = { ...today, day: 1 }
  switch (id) {
    case 'today': return { start: today, end: today }
    case 'yesterday': { const day = addDays(today, -1); return { start: day, end: day } }
    case '7d': return { start: addDays(today, -6), end: today }
    case '30d': return { start: addDays(today, -29), end: today }
    case 'thisMonth': return { start: monthStart, end: today }
    case 'lastMonth': { const start = addMonths(monthStart, -1); return { start, end: addDays(monthStart, -1) } }
    case 'thisYear': return { start: { year: today.year, month: 1, day: 1 }, end: today }
    case '365d': return { start: addDays(addMonths(today, -12), 1), end: today }
  }
}

/** A preset cut to min–max, or null when none of its days is selectable. */
export function boundedRangePreset(id: RangePresetId, today: Day, min?: Day | null, max?: Day | null): { start: Day; end: Day } | null {
  const range = rangePreset(id, today)
  if ((max && compareDays(range.start, max) > 0) || (min && compareDays(range.end, min) < 0)) return null
  return { start: clampDay(range.start, min, max), end: clampDay(range.end, min, max) }
}

/** Trigger text of a range: 'a – b', 'a 起', '截至 b', or '' when both ends are open. */
export function displayRange(start: string, end: string): string {
  if (start && end) return `${start} – ${end}`
  if (start) return `${start} 起`
  return end ? `截至 ${end}` : ''
}
