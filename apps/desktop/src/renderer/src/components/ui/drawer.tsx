import type { ReactNode } from 'react'
import { X } from 'lucide-react'
import { cn } from '@/lib/utils'
import { IconButton } from './icon-button'
import './ui.css'

/**
 * Right-side tool panel. It stays mounted while closed (`hidden`) so a running
 * tool keeps its state; callers decide when to mount it the first time.
 */
export function Drawer({ id, title, description, open, onClose, actions, children, className, bare = false }: {
  id?: string
  title: string
  description?: ReactNode
  open: boolean
  onClose(): void
  actions?: ReactNode
  children: ReactNode
  className?: string
  /** The content draws its own heading and close button (会话详情's overview card). */
  bare?: boolean
}) {
  return <aside id={id} className={cn('ui-drawer', bare && 'is-bare', className)} hidden={!open} inert={!open} aria-hidden={!open || undefined} aria-label={title} onKeyDown={event => {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onClose() }
  }}>
    {!bare && <header className="ui-drawer-header">
      <div><h2>{title}</h2>{description && <p>{description}</p>}</div>
      {actions}
      <IconButton label={`关闭${title}`} icon={<X size={18} />} size="sm" onClick={onClose} />
    </header>}
    <div className="ui-drawer-body">{children}</div>
  </aside>
}
