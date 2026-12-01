import { useRef, type KeyboardEvent, type ReactNode } from 'react'
import { cn } from '@/lib/utils'
import { useActiveIndicator } from './use-active-indicator'
import './ui.css'

export type TabItem<T extends string> = { id: T; label: string; icon?: ReactNode; disabled?: boolean }

/** A tablist only; callers render the active panel so they control mounting. The selection mark slides between tabs. */
export function Tabs<T extends string>({ items, variant = 'pill', value, onChange, label, idPrefix, className }: {
  items: readonly TabItem<T>[]
  /** `pill` (default) for in-page tabs; `underline` for the page masthead. */
  variant?: 'pill' | 'underline'
  value: T
  onChange(value: T): void
  label: string
  /** When set, tab ids are `${idPrefix}-tab-${id}` and panel ids `${idPrefix}-panel-${id}`. */
  idPrefix?: string
  className?: string
}) {
  const list = useRef<HTMLDivElement>(null)
  useActiveIndicator(list, '[role="tab"][aria-selected="true"]', [value, items.length])
  const move = (event: KeyboardEvent<HTMLDivElement>) => {
    const enabled = items.filter(item => !item.disabled)
    const index = enabled.findIndex(item => item.id === value)
    const next = event.key === 'ArrowRight' ? enabled[(index + 1) % enabled.length]
      : event.key === 'ArrowLeft' ? enabled[(index - 1 + enabled.length) % enabled.length]
        : event.key === 'Home' ? enabled[0] : event.key === 'End' ? enabled[enabled.length - 1] : undefined
    if (!next) return
    event.preventDefault()
    onChange(next.id)
    event.currentTarget.querySelector<HTMLButtonElement>(`[data-tab="${next.id}"]`)?.focus()
  }
  return <div ref={list} role="tablist" aria-label={label} className={cn('ui-tabs', className)} data-variant={variant} onKeyDown={move}>
    <span className="ui-tab-indicator" aria-hidden="true" />
    {items.map(item => <button type="button" role="tab" className="ui-tab" key={item.id} data-tab={item.id} disabled={item.disabled}
      id={idPrefix ? `${idPrefix}-tab-${item.id}` : undefined} aria-controls={idPrefix ? `${idPrefix}-panel-${item.id}` : undefined}
      aria-selected={item.id === value} tabIndex={item.id === value ? 0 : -1} onClick={() => onChange(item.id)}>
      {item.icon}<span>{item.label}</span>
    </button>)}
  </div>
}
