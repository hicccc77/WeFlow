import { useState, type FocusEvent, type KeyboardEvent } from 'react'
import { nextRovingIndex } from './roving'
import { containsEventTarget } from './overlay/overlay-host'

/** The group's controls in order: its own buttons and any Select trigger inside it. */
const rovingControls = (group: HTMLElement) =>
  [...group.querySelectorAll<HTMLButtonElement>(':scope > button, :scope > .ui-select-root > button')].filter(control => !control.disabled)

/**
 * Roving focus for a segmented group: ←/→ step between controls and Home/End jump to the
 * ends, moving focus only (Enter / Space press). Keys a child already handled are left
 * alone, so a Select keeps Home/End for its own menu and an open menu keeps ←/→.
 */
export function onRovingKeyDown(event: KeyboardEvent<HTMLElement>) {
  if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
  const controls = rovingControls(event.currentTarget)
  const index = controls.indexOf(event.currentTarget.ownerDocument.activeElement as HTMLButtonElement)
  if (index < 0) return
  const next = nextRovingIndex(event.key, index, controls.length)
  if (next === null) return
  event.preventDefault()
  controls[next].focus()
}

/**
 * The group's one Tab stop follows focus: while focus is inside, the focused control is the
 * stop, so Tab and Shift+Tab leave the group from wherever arrowing stopped; once focus
 * leaves, the stop returns to `restIndex` (the pressed control, or the first). Indices are
 * positions among the group's controls; spread `focusProps` on the group element.
 */
export function useRovingTabStop(restIndex: number, count: number) {
  const [focused, setFocused] = useState<number | null>(null)
  const focusProps = {
    onFocus(event: FocusEvent<HTMLElement>) {
      const index = rovingControls(event.currentTarget).indexOf(event.target as HTMLButtonElement)
      if (index >= 0) setFocused(index)
    },
    onBlur(event: FocusEvent<HTMLElement>) {
      const next = event.relatedTarget
      if (!containsEventTarget(event.currentTarget, next)) setFocused(null)
    }
  }
  return { tabStop: focused !== null && focused < count ? focused : restIndex, focusProps }
}
