import type { ButtonHTMLAttributes, ReactNode } from 'react'
import { LoaderCircle } from 'lucide-react'
import { cn } from '@/lib/utils'
import './settings-ui.css'

/** A settings button: `primary` for the one main action, `danger` for removals. `busy` shows a spinner. */
export function ActionButton({ variant = 'secondary', size = 'md', icon, busy, className, type = 'button', children, ...props }:
  ButtonHTMLAttributes<HTMLButtonElement> & {
    variant?: 'primary' | 'secondary' | 'ghost' | 'danger'
    size?: 'sm' | 'md'
    icon?: ReactNode
    busy?: boolean
  }) {
  return <button type={type} className={cn('st-btn', className)} data-variant={variant === 'secondary' ? undefined : variant}
    data-size={size === 'md' ? undefined : size} aria-busy={busy || undefined} {...props}>
    {busy ? <LoaderCircle className="spin" size={14} aria-hidden="true" /> : icon}{children}
  </button>
}
