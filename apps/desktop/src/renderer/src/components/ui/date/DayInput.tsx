import { forwardRef, useState } from 'react'
import { formatDay, parseTypedDay, withinRange, type Day } from './date-model'

/**
 * A typed day ('2026-10-05', '2026/10/5', '20261005'…). It commits on Enter or blur; empty
 * means no bound. Unreadable or out-of-range text stays for correction and is reported.
 */
export const DayInput = forwardRef<HTMLInputElement, {
  value: Day | null
  /** Bumped by the owner whenever it sets the day itself, e.g. from a calendar pick. */
  revision: number
  label: string
  placeholder?: string
  min?: Day | null
  max?: Day | null
  onCommit(day: Day | null): void
  /** Whether the text on show is unusable; false once it is fixed or replaced. */
  onInvalid(invalid: boolean): void
  onFocus?(): void
  onEnter?(): void
}>(function DayInput({ value, revision, label, placeholder = '不限', min, max, onCommit, onInvalid, onFocus, onEnter }, ref) {
  const shown = value ? formatDay(value) : ''
  const [draft, setDraft] = useState<string | null>(null)
  const [invalid, setInvalid] = useState(false)
  // A pick on the calendar replaces whatever was half-typed (the owner clears its own flag).
  const [seen, setSeen] = useState(revision)
  if (seen !== revision) { setSeen(revision); setDraft(null); setInvalid(false) }
  const mark = (next: boolean) => { if (next !== invalid) { setInvalid(next); onInvalid(next) } }
  const commit = () => {
    if (draft === null) return true
    const day = parseTypedDay(draft)
    if (day === undefined || (day && !withinRange(day, min, max))) { mark(true); return false }
    mark(false)
    setDraft(null)
    onCommit(day)
    return true
  }
  return <input ref={ref} type="text" className="ui-day-input" inputMode="numeric" autoComplete="off" spellCheck={false}
    aria-label={label} aria-invalid={invalid || undefined} placeholder={placeholder} value={draft ?? shown}
    onFocus={event => { event.currentTarget.select(); onFocus?.() }}
    onChange={event => { setDraft(event.target.value); if (invalid) mark(false) }}
    onBlur={commit}
    onKeyDown={event => {
      if (event.key !== 'Enter') return
      event.preventDefault()
      if (commit()) onEnter?.()
    }} />
})
