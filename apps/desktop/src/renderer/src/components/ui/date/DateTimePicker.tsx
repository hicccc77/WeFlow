import { useId, useRef, useState } from 'react'
import { CalendarClock, X } from 'lucide-react'
import { cn } from '@/lib/utils'
import { PopoverLayer, type PopoverDismiss } from '../overlay/PopoverLayer'
import { Tooltip } from '../tooltip/Tooltip'
import { Calendar } from './Calendar'
import { clockOf, displayDateTime, formatDateTime, formatDay, parseClock, parseDateTime, parseDay, todayDay, type Clock, type TimePrecision } from './date-model'
import { TimeFields } from './TimeFields'
import './date-picker.css'

/**
 * A date-and-time field. The popover holds a Calendar and the time digits; every change
 * applies at once, as with <input type="datetime-local">, whose value format it keeps.
 * A day picked while empty starts at `defaultTime`; 此刻 takes the current time.
 */
export function DateTimePicker({ value, onChange, label, precision = 'second', defaultTime, placeholder = '选择日期和时间', min, max, disabled = false, clearable = false, className, id }: {
  /** 'YYYY-MM-DDTHH:mm[:ss[.SSS]]', or '' for none. */
  value: string
  onChange(value: string): void
  label: string
  /** Default 'second'. */
  precision?: TimePrecision
  /** 'HH:mm[:ss]' a newly picked day starts at; default midnight. */
  defaultTime?: string
  placeholder?: string
  /** Day bounds, 'YYYY-MM-DD'. */
  min?: string
  max?: string
  disabled?: boolean
  clearable?: boolean
  className?: string
  id?: string
}) {
  const [open, setOpen] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const popoverId = useId()
  const parsed = parseDateTime(value)
  if (open && disabled) setOpen(false)
  const close = (reason: PopoverDismiss | 'done') => {
    setOpen(false)
    if (reason === 'escape' || reason === 'done') trigger.current?.focus()
  }
  const emit = (day: string, clock: Clock) => {
    const picked = parseDay(day)
    if (picked) onChange(formatDateTime(picked, clock, precision))
  }
  const clock = parsed?.clock ?? parseClock(defaultTime)
  return <span className={cn('ui-date-field', className)} data-disabled={disabled ? 'true' : undefined}>
    <button ref={trigger} id={id} type="button" className="ui-date-trigger" disabled={disabled}
      aria-label={parsed ? `${label}：${displayDateTime(parsed.day, parsed.clock, precision)}` : label}
      aria-haspopup="dialog" aria-expanded={open} aria-controls={open ? popoverId : undefined} onClick={() => setOpen(current => !current)}>
      <CalendarClock size={15} aria-hidden="true" />
      <span className="ui-date-value" data-placeholder={parsed ? undefined : 'true'}>{parsed ? displayDateTime(parsed.day, parsed.clock, precision) : placeholder}</span>
    </button>
    {clearable && parsed && !disabled && <Tooltip content="清除时间" describe={false}>
      <button type="button" className="ui-date-clear" aria-label={`清除${label}`} onClick={() => { onChange(''); trigger.current?.focus() }}><X size={13} aria-hidden="true" /></button>
    </Tooltip>}
    <PopoverLayer open={open} anchor={trigger} label={label} id={popoverId} className="ui-date-popover" onDismiss={close}>
      <Calendar value={parsed ? formatDay(parsed.day) : ''} min={min} max={max} autoFocus onSelect={day => emit(day, clock)} />
      <div className="ui-date-time-row">
        <span>时间</span>
        <TimeFields value={clock} precision={precision} onChange={next => emit(formatDay(parsed?.day ?? todayDay()), next)} />
      </div>
      <div className="ui-date-actions">
        <button type="button" onClick={() => { const now = new Date(); emit(formatDay(todayDay(now)), clockOf(now)) }}>此刻</button>
        <button type="button" className="is-primary" onClick={() => close('done')}>完成</button>
      </div>
    </PopoverLayer>
  </span>
}
