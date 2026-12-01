import { useId, useRef, useState } from 'react'
import { CalendarDays, X } from 'lucide-react'
import { cn } from '@/lib/utils'
import { PopoverLayer, type PopoverDismiss } from '../overlay/PopoverLayer'
import { Tooltip } from '../tooltip/Tooltip'
import { Calendar } from './Calendar'
import { displayDay, parseDay } from './date-model'
import './date-picker.css'

/**
 * A date field: the trigger shows the day, the popover a Calendar. Choosing a day closes it
 * and returns focus to the trigger. The value keeps <input type="date">'s 'YYYY-MM-DD'.
 */
export function DatePicker({ value, onChange, label, placeholder = '选择日期', min, max, disabled = false, clearable = false, invalid, className, id }: {
  /** 'YYYY-MM-DD', or '' for none. */
  value: string
  onChange(value: string): void
  /** Accessible name of the field. */
  label: string
  placeholder?: string
  min?: string
  max?: string
  disabled?: boolean
  /** A clear button while there is a value. */
  clearable?: boolean
  invalid?: boolean
  className?: string
  id?: string
}) {
  const [open, setOpen] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const popoverId = useId()
  const day = parseDay(value)
  if (open && disabled) setOpen(false)
  const close = (reason: PopoverDismiss | 'picked') => {
    setOpen(false)
    if (reason === 'escape' || reason === 'picked') trigger.current?.focus()
  }
  return <span className={cn('ui-date-field', className)} data-disabled={disabled ? 'true' : undefined}>
    <button ref={trigger} id={id} type="button" className="ui-date-trigger" disabled={disabled} aria-label={day ? `${label}：${displayDay(day)}` : label}
      aria-haspopup="dialog" aria-expanded={open} aria-controls={open ? popoverId : undefined} aria-invalid={invalid || undefined}
      onClick={() => setOpen(current => !current)}>
      <CalendarDays size={15} aria-hidden="true" />
      <span className="ui-date-value" data-placeholder={day ? undefined : 'true'}>{day ? displayDay(day) : placeholder}</span>
    </button>
    {clearable && day && !disabled && <Tooltip content="清除日期" describe={false}>
      <button type="button" className="ui-date-clear" aria-label={`清除${label}`} onClick={() => { onChange(''); trigger.current?.focus() }}><X size={13} aria-hidden="true" /></button>
    </Tooltip>}
    <PopoverLayer open={open} anchor={trigger} label={label} id={popoverId} className="ui-date-popover" onDismiss={close}>
      <Calendar value={value} min={min} max={max} autoFocus onSelect={next => { onChange(next); close('picked') }} />
    </PopoverLayer>
  </span>
}
