import type { ButtonHTMLAttributes, ReactNode, Ref } from 'react'
import { cn } from '@/lib/utils'
import { Tooltip } from './tooltip/Tooltip'
import './ui.css'

type IconButtonProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'aria-label' | 'title' | 'children'> & {
  /** Accessible name, also shown as the hover / keyboard-focus tooltip. */
  label: string
  icon: ReactNode
  /** Toggle buttons expose their state through aria-pressed. */
  active?: boolean
  size?: 'sm' | 'md'
  /** For popovers anchored to the button (React 19 ref-as-prop, merged by Tooltip). */
  ref?: Ref<HTMLButtonElement>
}

export function IconButton({ label, icon, active, size = 'md', className, type = 'button', ...props }: IconButtonProps) {
  // The label already names the button, so the tooltip adds no description of its own.
  return <Tooltip content={label} describe={false}>
    <button type={type} aria-label={label} aria-pressed={active}
      className={cn('ui-icon-button', size === 'sm' && 'ui-icon-button-sm', active && 'is-active', className)} {...props}>{icon}</button>
  </Tooltip>
}
