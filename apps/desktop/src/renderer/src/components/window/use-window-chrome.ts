import { useEffect, useState } from 'react'
import {
  normalizeWindowChromeChange, normalizeWindowChromeState, RESTING_WINDOW_STATE,
  type WindowChromeBridge, type WindowChromeState
} from '../../../../shared/window-chrome'

// Last known state per window, so buttons mounted later (the copy inside a modal dialog)
// start with the right maximize / restore glyph instead of flashing the resting one.
const known = new Map<string, WindowChromeState>()

/** Maximize / full-screen state of this window, or of the record window named `target`. */
export function useWindowChromeState(bridge: WindowChromeBridge | undefined, target?: string): WindowChromeState {
  const key = target ?? ''
  const [state, setState] = useState(() => (bridge && known.get(key)) || RESTING_WINDOW_STATE)
  useEffect(() => {
    if (!bridge) return
    let live = true, pushed = false
    const accept = (next: WindowChromeState) => { known.set(key, next); setState(next) }
    const stop = bridge.onChange(raw => {
      const change = normalizeWindowChromeChange(raw)
      if (change.target !== (target ?? null)) return
      pushed = true
      accept(change.state)
    })
    // A push that lands while the first read is in flight is newer than its answer.
    bridge.state(target).then(value => { if (live && !pushed) accept(normalizeWindowChromeState(value)) }, () => undefined)
    return () => {
      live = false
      stop()
    }
  }, [bridge, target, key])
  return state
}

/** Whether `view` (this window, or a record window's proxy) has the system focus; an inactive bar dims. */
export function useWindowFocused(view: Window | null): boolean {
  const [focused, setFocused] = useState(() => view?.document.hasFocus() ?? true)
  useEffect(() => {
    if (!view) return
    const sync = () => setFocused(view.document.hasFocus())
    sync()
    view.addEventListener('focus', sync)
    view.addEventListener('blur', sync)
    return () => {
      view.removeEventListener('focus', sync)
      view.removeEventListener('blur', sync)
    }
  }, [view])
  return focused
}
