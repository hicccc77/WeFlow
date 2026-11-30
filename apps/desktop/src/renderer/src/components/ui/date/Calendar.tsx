import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import {
  addMonths, calendarKeyTarget, clampDay, compareDays, dayLabel, daysInMonth, formatDay, monthCells, monthSelectable, parseDay, sameDay, todayDay,
  WEEKDAY_SHORT, withinRange, yearPageStart, yearSelectable, type Day
} from './date-model'
import './date-picker.css'

type View = 'days' | 'months' | 'years'

/** An optional note under a day's number, e.g. a message count, with a 0–4 shading level. */
export type CalendarDayMeta = { caption: string; level: 0 | 1 | 2 | 3 | 4; description: string }

/**
 * Range mode: both ends are selected and the days between are banded. With `anchor` (one
 * end placed, the other still to pick) the band previews from it to the hovered day.
 */
export type CalendarRange = { start: string; end: string; anchor?: string }

/**
 * One month as a Monday-first grid; the title steps out to a month and a twelve-year view
 * (as in WeFlow's date popover). Arrows, PageUp/PageDown (Shift: a year) and Home/End move
 * the focused day; Enter or a click selects it. Days outside min–max are disabled.
 */
export function Calendar({ value, min, max, onSelect, autoFocus = false, onMonthChange, dayMeta, showToday = true, range, showDay }: {
  /** 'YYYY-MM-DD', or '' for none. */
  value: string
  min?: string
  max?: string
  onSelect(value: string): void
  /** Focus the selected (or today's) day when mounted. */
  autoFocus?: boolean
  /** The month on show, on mount and whenever it changes. */
  onMonthChange?(year: number, month: number): void
  /** Days of the shown month with a note ('YYYY-MM-DD' in); taller cells while set. */
  dayMeta?(value: string): CalendarDayMeta | undefined
  showToday?: boolean
  /** Range mode; `value` is then ignored. */
  range?: CalendarRange
  /** Bring this day's month into view whenever it changes ('YYYY-MM-DD'). */
  showDay?: string
}) {
  const rangeStart = parseDay(range?.start), rangeEnd = parseDay(range?.end), anchor = parseDay(range?.anchor)
  const selected = range ? null : parseDay(value)
  const minDay = parseDay(min), maxDay = parseDay(max)
  const today = todayDay()
  const [focus, setFocus] = useState<Day>(() => clampDay(selected ?? rangeStart ?? rangeEnd ?? today, minDay, maxDay))
  const [hover, setHover] = useState<Day | null>(null)
  const [view, setView] = useState<View>('days')
  const [yearPage, setYearPage] = useState(() => yearPageStart(focus.year))
  const body = useRef<HTMLDivElement>(null)
  const moveFocus = useRef(autoFocus)
  const monthChange = useRef(onMonthChange)
  monthChange.current = onMonthChange
  useEffect(() => { monthChange.current?.(focus.year, focus.month) }, [focus.year, focus.month])
  useEffect(() => {
    const day = parseDay(showDay)
    if (day) { setFocus(clampDay(day, minDay, maxDay)); setView('days') }
  }, [showDay])
  // After a keyboard move (or on opening) the focused cell takes DOM focus.
  useLayoutEffect(() => {
    if (!moveFocus.current) return
    moveFocus.current = false
    body.current?.querySelector<HTMLButtonElement>('[data-focus="true"]')?.focus()
  })
  const go = (next: Day, takeFocus = false) => {
    setFocus(clampDay(next, minDay, maxDay))
    moveFocus.current = takeFocus
  }
  const pick = (d: Day) => { if (withinRange(d, minDay, maxDay)) onSelect(formatDay(d)) }
  const onGridKey = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); pick(focus); return }
    const target = calendarKeyTarget(focus, event.key, event.shiftKey)
    if (!target) return
    event.preventDefault()
    go(target, true)
    if (anchor) setHover(clampDay(target, minDay, maxDay))
  }
  // The band: the chosen range, or anchor → hovered day while the second end is pending.
  const preview = anchor && hover ? (compareDays(anchor, hover) <= 0 ? [anchor, hover] : [hover, anchor]) : null
  const band = (d: Day): 'single' | 'start' | 'end' | 'inside' | undefined => {
    const [from, to] = preview ?? [rangeStart, rangeEnd]
    if (!from || !to) return undefined
    if (sameDay(d, from)) return sameDay(from, to) ? 'single' : 'start'
    if (sameDay(d, to)) return 'end'
    return compareDays(d, from) > 0 && compareDays(d, to) < 0 ? 'inside' : undefined
  }
  const isSelected = (d: Day) => range ? sameDay(d, rangeStart) || sameDay(d, rangeEnd) || sameDay(d, anchor) : sameDay(d, selected)
  const step = (direction: 1 | -1) => {
    if (view === 'days') go(addMonths(focus, direction))
    else if (view === 'months') go(addMonths(focus, direction * 12))
    else setYearPage(page => page + direction * 12)
  }
  const title = view === 'days' ? `${focus.year}年${focus.month}月` : view === 'months' ? `${focus.year}年` : `${yearPage}–${yearPage + 11}年`
  const unit = view === 'days' ? '月' : view === 'months' ? '年' : '页'
  return <div className="ui-calendar" data-view={view} data-annotated={dayMeta ? 'true' : undefined} data-range={range ? 'true' : undefined}>
    <div className="ui-calendar-head">
      <button type="button" className="ui-calendar-step" aria-label={`上一${unit}`} onClick={() => step(-1)}><ChevronLeft size={16} aria-hidden="true" /></button>
      <button type="button" className="ui-calendar-title" disabled={view === 'years'} aria-live="polite"
        aria-label={view === 'years' ? title : `${title}，切换到${view === 'days' ? '月份' : '年份'}`}
        onClick={() => { if (view === 'days') setView('months'); else if (view === 'months') { setYearPage(yearPageStart(focus.year)); setView('years') } }}>{title}</button>
      <button type="button" className="ui-calendar-step" aria-label={`下一${unit}`} onClick={() => step(1)}><ChevronRight size={16} aria-hidden="true" /></button>
    </div>
    <div ref={body} className="ui-calendar-body">
      {view === 'days' && <div className="ui-calendar-grid" role="grid" aria-label={title} aria-multiselectable={range ? true : undefined}
        onKeyDown={onGridKey} onMouseLeave={() => setHover(null)}>
        <div className="ui-calendar-row" role="row">
          {WEEKDAY_SHORT.map(name => <span key={name} className="ui-calendar-weekday" role="columnheader" aria-label={`星期${name}`}>{name}</span>)}
        </div>
        {Array.from({ length: 6 }, (_, week) => <div key={week} className="ui-calendar-row" role="row">
          {monthCells(focus.year, focus.month).slice(week * 7, week * 7 + 7).map(d => {
            const enabled = withinRange(d, minDay, maxDay)
            const meta = d.month === focus.month ? dayMeta?.(formatDay(d)) : undefined
            return <button key={formatDay(d)} type="button" role="gridcell" className="ui-calendar-day"
              tabIndex={sameDay(d, focus) ? 0 : -1} disabled={!enabled} aria-label={meta ? `${dayLabel(d)}，${meta.description}` : dayLabel(d)} aria-selected={isSelected(d)}
              data-focus={sameDay(d, focus) ? 'true' : undefined} data-outside={d.month !== focus.month ? 'true' : undefined}
              data-today={sameDay(d, today) ? 'true' : undefined} data-heat={meta?.level || undefined}
              data-band={d.month === focus.month ? band(d) : undefined} data-preview={preview && d.month === focus.month && band(d) ? 'true' : undefined}
              onMouseEnter={anchor ? () => setHover(d) : undefined} onClick={() => { setFocus(d); setHover(null); pick(d) }}>
              {dayMeta ? <><span className="ui-calendar-day-number">{d.day}</span><span className="ui-calendar-day-caption">{meta?.caption ?? ''}</span></> : d.day}
            </button>
          })}
        </div>)}
      </div>}
      {view === 'months' && <div className="ui-calendar-picks" role="group" aria-label={`${focus.year}年的月份`}>
        {Array.from({ length: 12 }, (_, index) => index + 1).map(month => <button key={month} type="button" className="ui-calendar-pick"
          disabled={!monthSelectable(focus.year, month, minDay, maxDay)} aria-pressed={focus.month === month}
          onClick={() => { go({ ...focus, month, day: Math.min(focus.day, daysInMonth(focus.year, month)) }); setView('days') }}>{month}月</button>)}
      </div>}
      {view === 'years' && <div className="ui-calendar-picks" role="group" aria-label="年份">
        {Array.from({ length: 12 }, (_, index) => yearPage + index).map(year => <button key={year} type="button" className="ui-calendar-pick"
          disabled={!yearSelectable(year, minDay, maxDay)} aria-pressed={focus.year === year}
          onClick={() => { go({ ...focus, year, day: Math.min(focus.day, daysInMonth(year, focus.month)) }); setView('months') }}>{year}</button>)}
      </div>}
    </div>
    {view === 'days' && showToday && withinRange(today, minDay, maxDay) && <div className="ui-calendar-foot">
      <button type="button" className="ui-calendar-today" onClick={() => { setFocus(today); pick(today) }}>今天</button>
    </div>}
  </div>
}
