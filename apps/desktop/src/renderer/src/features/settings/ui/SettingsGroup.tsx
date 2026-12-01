import { useId, type ReactNode } from 'react'
import { cn } from '@/lib/utils'
import { InfoHint } from '../../../components/ui/tooltip/InfoHint'
import type { WorkspaceSettingsAnchor } from '../../../workspace-settings'
import './settings-ui.css'

/**
 * A titled section of settings rows, with optional actions and feedback.
 */
export function SettingsGroup({ title, description, actions, footer, anchor, label, busy, plain, className, children }: {
 title?: string
 description?: ReactNode
 actions?: ReactNode
  footer?: ReactNode
  /** Target of a settings deep link such as `license`. */
  anchor?: WorkspaceSettingsAnchor
  /** Accessible name when the group has no visible title. */
  label?: string
 busy?: boolean
  plain?: boolean
  className?: string
  children?: ReactNode
}) {
  const titleId = useId()
  return <section className={cn('st-group', className)} aria-labelledby={title ? titleId : undefined} aria-label={title ? undefined : label}
    aria-busy={busy || undefined} data-settings-anchor={anchor} tabIndex={anchor ? -1 : undefined}>
    {(title || actions) && <header className="st-group-head">
      {title && <div className="st-group-title"><h3 id={titleId}>{title}</h3></div>}
      {actions && <div className="st-group-actions">{actions}</div>}
      {description && <p>{description}</p>}
    </header>}
    {children !== undefined && children !== null && children !== false && (plain ? children : <div className="st-section-body">{children}</div>)}
    {footer && <div className="st-group-footer">{footer}</div>}
  </section>
}

/** A labeled row with its control on the right; `stacked` moves the control under the text. */
export function SettingsRow({ title, description, hint, media, control, stacked, tone, className, children }: {
 title: ReactNode
 description?: ReactNode
  /** One explanation behind an "i" next to the title; needs a string title. */
  hint?: string
  /** Any leading visual drawn as is, e.g. an avatar. */
  media?: ReactNode
  control?: ReactNode
  stacked?: boolean
  tone?: 'danger' | 'muted'
  className?: string
  /** Extra content under the row, e.g. an inline form or a list. */
  children?: ReactNode
}) {
  return <div className={cn('st-row', stacked && 'is-stacked', className)} data-tone={tone}>
    {media && <span className="st-row-media">{media}</span>}
    <div className="st-row-text">
      <div className="st-row-title">{title}{hint && typeof title === 'string' && <InfoHint label={title}>{hint}</InfoHint>}</div>
      {description && <div className="st-row-desc">{description}</div>}
    </div>
    {control && <div className="st-row-control">{control}</div>}
    {children && <div className="st-row-body">{children}</div>}
  </div>
}
