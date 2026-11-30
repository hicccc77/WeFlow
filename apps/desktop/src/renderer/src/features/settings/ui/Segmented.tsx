import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'
import { onRovingKeyDown, useRovingTabStop } from '../../../components/ui/use-roving'
import './settings-ui.css'

export type SegmentedOption<T extends string | number> = { value: T; label: ReactNode; disabled?: boolean; ariaLabel?: string }

/** [A | B | C]: one choice from a few. One Tab stop; ←/→ move between the enabled segments. */
export function Segmented<T extends string | number>({ value, options, onChange, label, disabled, className }: {
  value: T | null
  options: readonly SegmentedOption<T>[]
  onChange(value: T): void
  label: string
  disabled?: boolean
  className?: string
}) {
  // Roving indices count enabled segments only, as the group's keyboard handling does.
  const enabled = options.filter(option => !disabled && !option.disabled)
  const pressed = enabled.findIndex(option => option.value === value)
  const { tabStop, focusProps } = useRovingTabStop(Math.max(0, pressed), enabled.length)
  return <div className={cn('st-segmented', className)} role="group" aria-label={label} onKeyDown={onRovingKeyDown} {...focusProps}>
    {options.map(option => {
      const index = enabled.indexOf(option)
      return <button key={String(option.value)} type="button" aria-pressed={option.value === value} aria-label={option.ariaLabel}
        disabled={disabled || option.disabled} tabIndex={index >= 0 && index === tabStop ? 0 : -1}
        onClick={() => { if (option.value !== value) onChange(option.value) }}>{option.label}</button>
    })}
  </div>
}
