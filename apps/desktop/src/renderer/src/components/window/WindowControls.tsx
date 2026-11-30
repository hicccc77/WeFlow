import type { ReactNode } from 'react'
import { windowChromePlatform, type WindowChromeBridge, type WindowControlAction } from '../../../../shared/window-chrome'
import { Tooltip } from '../ui/tooltip/Tooltip'
import { useWindowChromeState } from './use-window-chrome'
import './window-chrome.css'

/** 10px glyphs on the pixel grid, stroked in currentColor like the Windows caption buttons. */
const GLYPHS = {
  minimize: <path d="M0 5.5h10" />,
  maximize: <rect x=".5" y=".5" width="9" height="9" rx="1.5" />,
  restore: <>
    <path d="M2.5 2.5V2A1.5 1.5 0 0 1 4 .5h4A1.5 1.5 0 0 1 9.5 2v4A1.5 1.5 0 0 1 8 7.5h-.5" />
    <rect x=".5" y="2.5" width="7" height="7" rx="1.5" />
  </>,
  close: <path d="M.5.5l9 9m0-9-9 9" />
}

/**
 * Minimize, maximize / restore and close, drawn by WeFlow-Lite instead of the system (WeFlow-style).
 * macOS keeps its traffic lights, so nothing renders there.
 */
export function WindowControls({ bridge, target, onClose, tooltips = true }: {
  bridge: WindowChromeBridge | undefined
  /** A record window's frame name; omitted for this window. */
  target?: string
  /** Replaces the close request, e.g. a record window closes through the window that opened it. */
  onClose?(): void
  /** Tooltips float in this document only, so a record window's bar goes without. */
  tooltips?: boolean
}) {
  const state = useWindowChromeState(bridge, target)
  if (!bridge || windowChromePlatform(bridge.platform) === 'darwin') return null
  const restore = state.maximized || state.fullScreen
  const run = (action: WindowControlAction) => { void bridge.control(action, target).catch(() => undefined) }
  return <div className="window-controls" role="group" aria-label="窗口控制">
    <ControlButton label="最小化" glyph={GLYPHS.minimize} tooltips={tooltips} onPress={() => run('minimize')} />
    <ControlButton label={restore ? '向下还原' : '最大化'} glyph={restore ? GLYPHS.restore : GLYPHS.maximize} tooltips={tooltips} onPress={() => run('toggle-maximize')} />
    <ControlButton label="关闭" tone="close" glyph={GLYPHS.close} tooltips={tooltips} onPress={() => onClose ? onClose() : run('close')} />
  </div>
}

function ControlButton({ label, glyph, tone, tooltips, onPress }: { label: string; glyph: ReactNode; tone?: 'close'; tooltips: boolean; onPress(): void }) {
  // Like the native caption buttons: out of the tab order, and a press never moves focus.
  const button = <button type="button" className="window-control" data-tone={tone} aria-label={label} tabIndex={-1}
    onMouseDown={event => event.preventDefault()} onClick={onPress}>
    <svg viewBox="0 0 10 10" width="10" height="10" aria-hidden="true">{glyph}</svg>
  </button>
  return tooltips ? <Tooltip content={label} placement="bottom" describe={false}>{button}</Tooltip> : button
}
