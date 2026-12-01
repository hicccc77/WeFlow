import type { ReactNode } from 'react'
import { PortalWindow } from '../../../components/window/PortalWindow'
import './settings-ui.css'

/**
 * A settings window of its own: the title in its title bar, an optional description, a
 * scrolling body and an optional footer of actions. Escape, ✕ and the system close ask
 * `onClose`; `locked` keeps it open while work runs.
 */
export function SettingsDialog({ title, description, footer, locked = false, wide = false, onClose, children }: {
  title: string
  description?: ReactNode
  footer?: ReactNode
  locked?: boolean
  wide?: boolean
  onClose(): void
  children: ReactNode
}) {
  return <PortalWindow title={title} size={{ width: wide ? 760 : 600, height: 660 }} fit locked={locked} surface="card" className="st-dialog" onClose={onClose}>
    {description && <p className="st-dialog-description">{description}</p>}
    <div className="st-dialog-body">{children}</div>
    {footer && <footer className="st-dialog-foot">{footer}</footer>}
  </PortalWindow>
}
