import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'
import './ui.css'

export function EmptyState({ icon, title, description, action, className }: {
  icon?: ReactNode
  title: string
  description?: ReactNode
  action?: ReactNode
  className?: string
}) {
  return <div className={cn('ui-empty-state', className)} role="status">
    {icon && <span className="ui-empty-state-icon" aria-hidden="true">{icon}</span>}
    <strong>{title}</strong>
    {description && <p>{description}</p>}
    {action}
  </div>
}
