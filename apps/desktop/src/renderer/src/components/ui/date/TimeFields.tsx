import { Fragment, useRef } from 'react'
import type { Clock, TimePrecision } from './date-model'

const SEGMENTS = {
  hour: { label: '时', max: 23, digits: 2 },
  minute: { label: '分', max: 59, digits: 2 },
  second: { label: '秒', max: 59, digits: 2 },
  millisecond: { label: '毫秒', max: 999, digits: 3 }
} as const
type Segment = keyof typeof SEGMENTS

const segmentsFor = (precision: TimePrecision): Segment[] => precision === 'minute' ? ['hour', 'minute']
  : precision === 'second' ? ['hour', 'minute', 'second'] : ['hour', 'minute', 'second', 'millisecond']

/**
 * HH : mm (: ss (. SSS)) as small digit fields. The first digit typed replaces the field, which
 * moves on once full (or once no further digit could fit, e.g. 5 for hours); ↑/↓ step with wrap-around.
 */
export function TimeFields({ value, precision, onChange, disabled }: {
  value: Clock
  precision: TimePrecision
  onChange(next: Clock): void
  disabled?: boolean
}) {
  const inputs = useRef<(HTMLInputElement | null)[]>([])
  const keys = segmentsFor(precision)
  return <div className="ui-time" role="group" aria-label="时间">
    {keys.map((key, index) => <Fragment key={key}>
      {index > 0 && <span className="ui-time-sep" aria-hidden="true">{key === 'millisecond' ? '.' : ':'}</span>}
      <TimeSegment {...SEGMENTS[key]} value={value[key]} disabled={disabled}
        inputRef={element => { inputs.current[index] = element }}
        onCommit={next => onChange({ ...value, [key]: next })}
        onFilled={() => inputs.current[index + 1]?.focus()} />
    </Fragment>)}
  </div>
}

function TimeSegment({ label, max, digits, value, disabled, inputRef, onCommit, onFilled }: {
  label: string; max: number; digits: number; value: number; disabled?: boolean
  inputRef(element: HTMLInputElement | null): void
  onCommit(value: number): void
  onFilled(): void
}) {
  // Digits typed since the field was entered; the field always shows the committed value, so
  // nothing is half-typed and the old digits can never mix into the new ones.
  const typed = useRef('')
  return <input ref={inputRef} className="ui-time-segment" type="text" inputMode="numeric" autoComplete="off" spellCheck={false}
    aria-label={label} data-digits={digits} disabled={disabled} value={String(value).padStart(digits, '0')}
    onChange={() => {}}
    onFocus={event => { typed.current = ''; event.currentTarget.select() }}
    onMouseUp={event => event.preventDefault()}
    onKeyDown={event => {
      if (/^\d$/.test(event.key) && !event.ctrlKey && !event.metaKey && !event.altKey) {
        event.preventDefault()
        // The first digit replaces the old value; the field is done once it is full or no digit could follow.
        const next = (typed.current.length >= digits ? '' : typed.current) + event.key
        const number = Math.min(max, Number(next))
        onCommit(number)
        if (next.length >= digits || number * 10 > max) { typed.current = ''; onFilled() } else typed.current = next
      } else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
        event.preventDefault()
        typed.current = ''
        onCommit((value + (event.key === 'ArrowUp' ? 1 : -1) + max + 1) % (max + 1))
      } else if (event.key === 'Backspace' || event.key === 'Delete') {
        event.preventDefault()
        typed.current = ''
        onCommit(0)
      }
    }} />
}
