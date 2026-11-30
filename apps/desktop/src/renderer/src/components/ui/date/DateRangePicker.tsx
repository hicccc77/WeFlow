import { useId, useRef, useState } from 'react'
import { CalendarClock, CalendarRange, Check, X } from 'lucide-react'
import { cn } from '@/lib/utils'
import { PopoverLayer, type PopoverDismiss } from '../overlay/PopoverLayer'
import { Tooltip } from '../tooltip/Tooltip'
import { Calendar } from './Calendar'
import {
  boundedRangePreset, compareDays, displayDateTime, displayDay, displayRange, formatDateTime, formatDay, parseClock, parseDateTime, parseDay,
  RANGE_PRESETS, sameDay, todayDay, type Clock, type Day, type RangePresetId, type TimePrecision
} from './date-model'
import { DayInput } from './DayInput'
import { TimeFields } from './TimeFields'
import './date-picker.css'

export type DateRangeValue = { start: string; end: string }
type Bound = 'start' | 'end'
type Draft = { start: Day | null; end: Day | null; startClock: Clock; endClock: Clock }

const ALL_PRESETS = RANGE_PRESETS.map(preset => preset.id)

/**
 * One field for a start and an end, as WeFlow's export range: quick ranges on the left, the
 * two ends (typed or picked) above one calendar. A first click sets the start, the next the
 * end (an earlier day swaps them), with the band previewed under the pointer. Date-only
 * ranges apply once the end is picked; with `time` each end also has its time and 确定
 * applies. Either end may be left empty (不限). Values keep DatePicker's / DateTimePicker's
 * formats; outside presses and Escape discard the draft.
 */
export function DateRangePicker({ value, onChange, label, placeholder = '选择日期范围', min, max, presets = ALL_PRESETS, time, disabled = false, invalid, clearable = true, className, id }: {
  /** Each end 'YYYY-MM-DD' (with `time`, 'YYYY-MM-DDTHH:mm[:ss[.SSS]]'), or '' for open. */
  value: DateRangeValue
  onChange(value: DateRangeValue): void
  /** Accessible name of the field. */
  label: string
  placeholder?: string
  /** Day bounds, 'YYYY-MM-DD'. */
  min?: string
  max?: string
  /** Quick ranges on offer, in RANGE_PRESETS order; [] for none. */
  presets?: readonly RangePresetId[]
  /** Times too: precision (default 'second') and the times a newly picked start/end take (default 00:00:00 / 23:59:59). */
  time?: { precision?: TimePrecision; startTime?: string; endTime?: string }
  disabled?: boolean
  invalid?: boolean
  clearable?: boolean
  className?: string
  id?: string
}) {
  const [open, setOpen] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const endInput = useRef<HTMLInputElement>(null)
  const popoverId = useId()
  const precision = time?.precision ?? 'second'
  const startDefault = parseClock(time?.startTime ?? '00:00:00'), endDefault = parseClock(time?.endTime ?? '23:59:59')
  const minDay = parseDay(min), maxDay = parseDay(max)

  const read = (text: string, fallback: Clock): { day: Day | null; clock: Clock } => {
    if (!time) return { day: parseDay(text), clock: fallback }
    const parsed = parseDateTime(text)
    return parsed ? { day: parsed.day, clock: parsed.clock } : { day: null, clock: fallback }
  }
  const startValue = read(value.start, startDefault), endValue = read(value.end, endDefault)
  const show = (day: Day | null, clock: Clock) => !day ? '' : time ? displayDateTime(day, clock, precision) : displayDay(day)
  const text = displayRange(show(startValue.day, startValue.clock), show(endValue.day, endValue.clock))
  const emitted = (day: Day | null, clock: Clock) => !day ? '' : time ? formatDateTime(day, clock, precision) : formatDay(day)

  // The draft is mirrored in a ref so Enter and 确定 see a commit made by the blur just before.
  const [draft, setDraftState] = useState<Draft>({ start: null, end: null, startClock: startDefault, endClock: endDefault })
  const current = useRef(draft)
  const setDraft = (next: Draft) => { current.current = next; setDraftState(next) }
  const [active, setActive] = useState<Bound>('start')
  const bad = useRef({ start: false, end: false })
  const [revision, setRevision] = useState(0)
  const [shown, setShown] = useState('')
  const [error, setError] = useState('')
  if (open && disabled) setOpen(false)

  const openPopover = () => {
    setDraft({ start: startValue.day, end: endValue.day, startClock: startValue.clock, endClock: endValue.clock })
    bad.current = { start: false, end: false }
    setActive('start'); setError(''); setRevision(next => next + 1); setOpen(true)
  }
  const close = (reason: PopoverDismiss | 'done') => {
    setOpen(false)
    if (reason === 'escape' || reason === 'done') trigger.current?.focus()
  }
  const apply = (next = current.current) => {
    if (bad.current.start || bad.current.end) { setError('请先改正标红的日期，例如 2026-10-05。'); return }
    const range = { start: emitted(next.start, next.startClock), end: emitted(next.end, next.endClock) }
    if (range.start && range.end && range.start > range.end) { setError(time ? '结束时间不能早于开始时间。' : '结束日期不能早于开始日期。'); return }
    onChange(range)
    close('done')
  }
  /** A day set by the calendar or a preset: it replaces any half-typed text. */
  const replace = (next: Draft) => {
    bad.current = { start: false, end: false }
    setError(''); setRevision(value => value + 1); setDraft(next)
  }
  const pick = (picked: string) => {
    const day = parseDay(picked)
    if (!day) return
    const draft = current.current
    if (active === 'start') {
      // A start after the current end drops that end.
      replace({ ...draft, start: day, end: draft.end && compareDays(day, draft.end) <= 0 ? draft.end : null })
      setActive('end')
      return
    }
    const swap = draft.start && compareDays(day, draft.start) < 0
    const next = { ...draft, start: swap ? day : draft.start, end: swap ? draft.start : day }
    setActive('start')
    replace(next)
    if (!time) apply(next)
  }
  const choosePreset = (preset: RangePresetId) => {
    const range = boundedRangePreset(preset, todayDay(), minDay, maxDay)
    if (range) apply({ start: range.start, end: range.end, startClock: startDefault, endClock: endDefault })
  }
  const today = todayDay()
  const offered = RANGE_PRESETS.filter(preset => presets.includes(preset.id))
  const anchor = active === 'end' && draft.start ? formatDay(draft.start) : undefined

  const boundCard = (bound: Bound) => {
    const day = draft[bound], clock = bound === 'start' ? draft.startClock : draft.endClock
    const name = bound === 'start' ? '开始' : '结束'
    return <div className="ui-range-bound" data-active={active === bound ? 'true' : undefined} onMouseDown={() => setActive(bound)}>
      <span className="ui-range-bound-label">{name}</span>
      <DayInput ref={bound === 'end' ? endInput : undefined} value={day} revision={revision} label={`${name}日期`} min={minDay} max={maxDay}
        onFocus={() => setActive(bound)}
        onInvalid={next => { bad.current = { ...bad.current, [bound]: next }; if (!next) setError('') }}
        onCommit={next => {
          setDraft({ ...current.current, [bound]: next })
          if (next) setShown(formatDay(next))
        }}
        onEnter={() => { if (bound === 'start') endInput.current?.focus(); else apply() }} />
      {time && <TimeFields value={clock} precision={precision}
        onChange={next => setDraft({ ...current.current, [bound === 'start' ? 'startClock' : 'endClock']: next })} />}
    </div>
  }

  return <span className={cn('ui-date-field ui-range-field', className)} data-time={time ? 'true' : undefined} data-disabled={disabled ? 'true' : undefined}>
    <button ref={trigger} id={id} type="button" className="ui-date-trigger" disabled={disabled}
      aria-label={text ? `${label}：${text}` : label} aria-haspopup="dialog" aria-expanded={open} aria-controls={open ? popoverId : undefined}
      aria-invalid={invalid || undefined} onClick={() => open ? close('outside') : openPopover()}>
      {time ? <CalendarClock size={15} aria-hidden="true" /> : <CalendarRange size={15} aria-hidden="true" />}
      <span className="ui-date-value" data-placeholder={text ? undefined : 'true'}>{text || placeholder}</span>
    </button>
    {clearable && text && !disabled && <Tooltip content="清除范围" describe={false}>
      <button type="button" className="ui-date-clear" aria-label={`清除${label}`} onClick={() => { onChange({ start: '', end: '' }); trigger.current?.focus() }}><X size={13} aria-hidden="true" /></button>
    </Tooltip>}
    <PopoverLayer open={open} anchor={trigger} label={label} id={popoverId} className="ui-date-popover ui-range-popover" onDismiss={close}>
      <div className="ui-range" data-presets={offered.length ? 'true' : undefined}>
        {offered.length > 0 && <div className="ui-range-presets" role="group" aria-label="快捷范围">
          {offered.map(preset => {
            const range = boundedRangePreset(preset.id, today, minDay, maxDay)
            const chosen = Boolean(range && sameDay(range.start, draft.start) && sameDay(range.end, draft.end))
            return <button key={preset.id} type="button" className="ui-range-preset" disabled={!range} aria-pressed={chosen} onClick={() => choosePreset(preset.id)}>
              <span>{preset.label}</span>{chosen && <Check size={13} aria-hidden="true" />}
            </button>
          })}
        </div>}
        <div className="ui-range-main">
          <div className="ui-range-bounds">{boundCard('start')}{boundCard('end')}</div>
          <Calendar value="" range={{ start: draft.start ? formatDay(draft.start) : '', end: draft.end ? formatDay(draft.end) : '', anchor }}
            showDay={shown} min={min} max={max} autoFocus onSelect={pick} />
          <p className={cn('ui-range-hint', error && 'is-error')} role={error ? 'alert' : undefined}>
            {error || (time && draft.start && draft.end ? '起止时间已选，点击“确定”应用' : active === 'start' ? '点选开始日期，也可直接输入' : time ? '点选结束日期，确定后生效' : '点选结束日期即完成；留空表示不限')}
          </p>
          <div className="ui-date-actions">
            {clearable ? <button type="button" onClick={() => { bad.current = { start: false, end: false }; apply({ ...current.current, start: null, end: null }) }}>不限时间</button> : <span />}
            <span className="ui-date-actions-end">
              <button type="button" onClick={() => close('escape')}>取消</button>
              <button type="button" className="is-primary" onClick={() => apply()}>确定</button>
            </span>
          </div>
        </div>
      </div>
    </PopoverLayer>
  </span>
}
