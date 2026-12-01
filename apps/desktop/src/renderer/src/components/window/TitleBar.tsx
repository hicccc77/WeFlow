import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'
import { windowChromePlatform, type WindowChromeBridge } from '../../../../shared/window-chrome'
import { useWindowChromeState, useWindowFocused } from './use-window-chrome'
import { WindowControls } from './WindowControls'
import './window-chrome.css'

/**
 * A window's own title bar (WeFlow / 密语 style): it drags the window, a double click
 * maximizes it, and it ends in WeFlow-Lite's window buttons. Interactive content inside stays
 * clickable; on macOS the bar leaves room for the traffic lights instead.
 */
export function TitleBar({ bridge, target, view, leading, children, onClose, tooltips, className }: {
  bridge: WindowChromeBridge | undefined
  /** A record window's frame name, when the bar is drawn into that window through a portal. */
  target?: string
  /** The window whose focus dims the bar; defaults to this one. */
  view?: Window | null
  /** Brand, title or a toggle at the start of the bar. */
  leading?: ReactNode
  /** Tools placed at the end of the bar, before the window buttons. */
  children?: ReactNode
  onClose?(): void
  tooltips?: boolean
  className?: string
}) {
  const platform = windowChromePlatform(bridge?.platform ?? 'win32')
  // Only macOS needs the state here: its traffic lights leave the bar in full screen.
  const state = useWindowChromeState(platform === 'darwin' ? bridge : undefined, target)
  const focused = useWindowFocused(view === undefined ? window : view)
  return <header className={cn('window-titlebar', className)} data-platform={platform}
    data-focused={focused ? 'true' : 'false'} data-full-screen={state.fullScreen ? 'true' : undefined}>
    {leading && <div className="window-titlebar-leading">{leading}</div>}
    <div className="window-titlebar-content">{children}</div>
    <WindowControls bridge={bridge} target={target} onClose={onClose} tooltips={tooltips} />
  </header>
}
