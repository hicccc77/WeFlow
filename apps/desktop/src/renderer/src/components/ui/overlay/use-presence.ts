import { useLayoutEffect, useState, type RefObject } from 'react'

/** Lifecycle of a floating layer: mount hidden to measure, show, then animate out. */
export type Presence = 'unmounted' | 'measuring' | 'open' | 'closing'
/** Unmount a closing layer even when `animationend` never fires. */
export const PRESENCE_FALLBACK_MS = 200

export function prefersReducedMotion() {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

/**
 * `unmounted → measuring → open` while `open`, then `closing → unmounted` after the exit
 * animation of `element` (or the fallback timer; at once under reduced motion).
 * Consumers measure and place the layer in their own layout effect while the state is
 * `measuring`; that commit also advances to `open`, so nothing paints unplaced.
 */
export function usePresence(open: boolean, element?: RefObject<Element | null>): Presence {
  const [state, setState] = useState<Presence>(open ? 'measuring' : 'unmounted')
  if (open && (state === 'unmounted' || state === 'closing')) setState('measuring')
  else if (!open && state === 'measuring') setState('unmounted')
  else if (!open && state === 'open') setState(prefersReducedMotion() ? 'unmounted' : 'closing')

  useLayoutEffect(() => {
    if (state === 'measuring') setState(current => current === 'measuring' ? 'open' : current)
  }, [state])

  useLayoutEffect(() => {
    if (state !== 'closing') return
    const el = element?.current ?? null
    const finish = () => setState(current => current === 'closing' ? 'unmounted' : current)
    if (!el) { finish(); return }
    const timer = window.setTimeout(finish, PRESENCE_FALLBACK_MS)
    const onEnd = (event: Event) => { if (event.target === el) finish() }
    el.addEventListener('animationend', onEnd)
    return () => {
      window.clearTimeout(timer)
      el.removeEventListener('animationend', onEnd)
    }
  }, [state, element])

  return state
}
