import type { ReactNode, Ref } from 'react'
import './ui.css'

/**
 * Page masthead: the title with an optional explanation behind an "i", a short rule,
 * then the page navigation (usually `Tabs variant="underline"`) and optional actions.
 * Every full page uses it, so titles share one size, inset and bar height.
 */
export function Masthead({ title, nav, actions, titleRef }: {
 title: string
  nav?: ReactNode
 actions?: ReactNode
  /** Makes the title a programmatic focus target, e.g. when settings open. */
 titleRef?: Ref<HTMLHeadingElement>
}) {
  return <header className="ui-masthead" data-nav={nav ? 'true' : undefined}>
    <div className="ui-masthead-title">
      <h1 ref={titleRef} tabIndex={titleRef ? -1 : undefined}>{title}</h1>
    </div>
    {nav && <>
      <span className="ui-masthead-rule" aria-hidden="true" />
      <div className="ui-masthead-nav">{nav}</div>
    </>}
    {actions && <div className="ui-masthead-actions">{actions}</div>}
  </header>
}
