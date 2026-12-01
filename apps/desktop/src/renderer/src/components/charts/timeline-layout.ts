/** Pure layout for the TimelineRibbon: axis ticks, span segments and pins as percentages. */
import { tickLabelWidth, type ChartAccent } from './chart-scale.ts'

/** A calendar date 'YYYY-MM-DD', or Unix milliseconds read as the local calendar day. */
export type TimelineDate = string | number
export type TimelineLane = 'primary' | 'secondary'
/** A run of days, inclusive at both ends. `label` is printed above the segment. */
export type TimelineSpanInput = { start: TimelineDate; end: TimelineDate; label: string; lane?: TimelineLane; accent?: ChartAccent }
export type TimelinePinInput = { date: TimelineDate; label: string; accent?: ChartAccent }
/** `align: 'end'` hangs a tick's label left of its rule (the last tick, at the very end of the axis). */
export type TimelineTick = { label: string; left: number; align: 'start' | 'end' }
/** `align: 'end'` hangs the label from the right edge so it stays inside the ribbon. */
export type SpanPlacement = { left: number; width: number; lane: TimelineLane; align: 'start' | 'end' }
export type PinPlacement = { left: number; align: 'start' | 'end' }

/** Ranges up to this many days get month ticks; longer ones get year ticks. */
export const TIMELINE_MONTH_TICK_DAYS = 400
const MAX_YEAR_TICKS = 12
const DAY_MS = 86_400_000
/** The ribbon width assumed when none is measured: a report chapter at the 900 px minimum window. */
export const TIMELINE_MIN_WIDTH_PX = 436
/** A tick label sits 4 px from its rule; neighbouring labels keep 4 px apart. */
const TICK_PADDING_PX = 4
const TICK_GAP_PX = 4

const percent = (value: number) => Math.round(value * 100) / 100

/** Days since 1970-01-01 on the calendar of the given date; null when it is not a date. */
export function timelineDay(value: TimelineDate): number | null {
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return null
    const local = new Date(value)
    return Date.UTC(local.getFullYear(), local.getMonth(), local.getDate()) / DAY_MS
  }
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  if (!match) return null
  const [year, month, day] = match.slice(1).map(Number)
  const ms = Date.UTC(year, month - 1, day)
  const check = new Date(ms)
  return check.getUTCMonth() === month - 1 && check.getUTCDate() === day ? ms / DAY_MS : null
}

/**
 * Month or year ticks along a `width` px ribbon. Each label hangs right of its rule; one
 * that would run past the end hangs left instead, and a label that would touch the one
 * before it is dropped (it marks only a few days, or the label before already covers it).
 */
function axisTicks(first: number, last: number, width: number): TimelineTick[] {
  const days = last - first + 1
  const start = new Date(first * DAY_MS)
  const ticks: { day: number; label: string }[] = []
  if (days <= TIMELINE_MONTH_TICK_DAYS) {
    const spansYears = start.getUTCFullYear() !== new Date(last * DAY_MS).getUTCFullYear()
    for (let year = start.getUTCFullYear(), month = start.getUTCMonth(); ; month++) {
      const day = Date.UTC(year, month, 1) / DAY_MS
      if (day > last) break
      if (day < first) continue
      const date = new Date(day * DAY_MS)
      const label = spansYears && date.getUTCMonth() === 0 ? `${date.getUTCFullYear()}年1月` : `${date.getUTCMonth() + 1}月`
      ticks.push({ day, label })
    }
  } else {
    for (let year = start.getUTCFullYear(); ; year++) {
      const day = Date.UTC(year, 0, 1) / DAY_MS
      if (day > last) break
      if (day >= first) ticks.push({ day, label: `${year}年` })
    }
  }
  const step = days > TIMELINE_MONTH_TICK_DAYS ? Math.max(1, Math.ceil(ticks.length / MAX_YEAR_TICKS)) : 1
  const placed: TimelineTick[] = []
  let edge = Number.NEGATIVE_INFINITY
  for (const tick of ticks.filter((_, index) => index % step === 0)) {
    const left = percent((tick.day - first) / days * 100)
    const x = left / 100 * width, size = TICK_PADDING_PX + tickLabelWidth(tick.label)
    const align = x + size <= width ? 'start' : 'end'
    const from = align === 'start' ? x : x - size
    if (from < 0 || from < edge + TICK_GAP_PX) continue
    placed.push({ label: tick.label, left, align })
    edge = align === 'start' ? x + size : x
  }
  return placed
}

/**
 * Places spans and pins on the inclusive day range [start, end]. Spans are clipped to the
 * range and dropped when they fall outside it; pins outside the range are dropped. Every
 * value is a percentage of the ribbon width; `width` (px, default the narrowest ribbon)
 * only decides which axis labels fit. An invalid or reversed range lays out nothing.
 */
export function timelineLayout<S extends TimelineSpanInput, P extends TimelinePinInput>(input: {
  start: TimelineDate
  end: TimelineDate
  spans: readonly S[]
  pins?: readonly P[]
  width?: number
}): { days: number; ticks: TimelineTick[]; spans: (S & SpanPlacement)[]; pins: (P & PinPlacement)[] } {
  const first = timelineDay(input.start), last = timelineDay(input.end)
  if (first === null || last === null || last < first) return { days: 0, ticks: [], spans: [], pins: [] }
  const days = last - first + 1
  const spans: (S & SpanPlacement)[] = []
  for (const span of input.spans) {
    const from = timelineDay(span.start), to = timelineDay(span.end)
    if (from === null || to === null || to < from) continue
    const clippedFrom = Math.max(first, from), clippedTo = Math.min(last, to)
    if (clippedTo < clippedFrom) continue
    const left = percent((clippedFrom - first) / days * 100)
    const width = percent((clippedTo - clippedFrom + 1) / days * 100)
    spans.push({ ...span, left, width, lane: span.lane ?? 'primary', align: left + width / 2 > 50 ? 'end' : 'start' })
  }
  const pins: (P & PinPlacement)[] = []
  for (const pin of input.pins ?? []) {
    const day = timelineDay(pin.date)
    if (day === null || day < first || day > last) continue
    const left = percent((day - first + 0.5) / days * 100)
    pins.push({ ...pin, left, align: left > 60 ? 'end' : 'start' })
  }
  const width = input.width !== undefined && input.width > 0 ? input.width : TIMELINE_MIN_WIDTH_PX
  return { days, ticks: axisTicks(first, last, width), spans, pins }
}

/** The ribbon's accessible name: every printed label, in reading order. */
export function timelineSummary(title: string, layout: { spans: readonly { label: string }[]; pins: readonly { label: string }[] }): string {
  const parts = [...layout.spans, ...layout.pins].map(item => item.label).filter(Boolean)
  return parts.length ? `${title}：${parts.join('；')}` : `${title}：暂无数据`
}
