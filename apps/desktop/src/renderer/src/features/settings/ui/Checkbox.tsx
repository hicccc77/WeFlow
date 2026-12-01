import { useEffect, useRef } from 'react'
import { Check, Minus } from 'lucide-react'
import './settings-ui.css'

/** A drawn checkbox over the native input; `mixed` shows a dash for a partly selected list. */
export function Checkbox({ checked, mixed = false, onChange, label, disabled }: {
  checked: boolean
  mixed?: boolean
  onChange(checked: boolean): void
  /** Accessible name when no visible label wraps it. */
  label?: string
  disabled?: boolean
}) {
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => { if (input.current) input.current.indeterminate = mixed && !checked }, [mixed, checked])
  return <span className="st-check" data-mixed={mixed && !checked ? 'true' : undefined}>
    <input ref={input} type="checkbox" aria-label={label} checked={checked} disabled={disabled} onChange={event => onChange(event.target.checked)} />
    <span aria-hidden="true">{mixed && !checked ? <Minus size={12} strokeWidth={3} /> : <Check size={12} strokeWidth={3} />}</span>
  </span>
}
