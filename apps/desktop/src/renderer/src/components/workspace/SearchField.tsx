import { Search, X } from 'lucide-react'
import { Tooltip } from '../ui/tooltip/Tooltip'

/** A live search input with a clear button; callers debounce the value they query with. */
export function SearchField({ label, placeholder, value, onChange, disabled, maxLength = 200, className = 'data-browser-search' }: {
  label: string
  placeholder: string
  value: string
  onChange(value: string): void
  disabled?: boolean
  maxLength?: number
  className?: string
}) {
  return <label className={className}>
    <Search size={15} aria-hidden="true" />
    <input type="search" aria-label={label} placeholder={placeholder} maxLength={maxLength} value={value} disabled={disabled}
      onChange={event => onChange(event.target.value)} onKeyDown={event => { if (event.key === 'Escape' && value) { event.preventDefault(); onChange('') } }} />
    {value && !disabled && <Tooltip content="清除搜索" describe={false}>
      <button type="button" aria-label="清除搜索" onClick={() => onChange('')}><X size={14} aria-hidden="true" /></button>
    </Tooltip>}
  </label>
}
