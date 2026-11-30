/** Pure timing and state machine for hover/focus tooltips, plus the one-open-at-a-time store. */
export const TOOLTIP_OPEN_DELAY_MS = 350, TOOLTIP_CLOSE_DELAY_MS = 100, TOOLTIP_SKIP_WINDOW_MS = 400
export const CHART_DWELL_MS = 300, CHART_LEAVE_MS = 80

export type TipPhase = 'closed' | 'pending' | 'open' | 'leaving' | 'pinned'
export type TipEvent = 'trigger-enter' | 'trigger-leave' | 'surface-enter' | 'surface-leave' | 'focus-visible' | 'blur'
  | 'escape' | 'press' | 'click-pin' | 'outside-press' | 'scroll' | 'suppress' | 'timer'

export type TipContext = {
  now: number
  /** When the last tooltip closed; pass `now` while another tooltip is still showing. */
  lastClosedAt: number
  delay: number
  /** A press on the trigger blocks reopening until the pointer leaves it. */
  blocked?: boolean
  /** While suppressed (export) every event leaves the tooltip closed. */
  suppressed?: boolean
}

/**
 * The next phase and timer. `timerMs` is a number to (re)start the timer; null clears it when
 * the phase changed and leaves a running timer alone when it did not. `blocked` is the new
 * press-block flag to pass back in the next context.
 */
export type TipStep = { phase: TipPhase; timerMs: number | null; blocked: boolean }

/** Whether the floating layer is on screen in this phase. */
export const tooltipShown = (phase: TipPhase) => phase === 'open' || phase === 'leaving' || phase === 'pinned'

export function tooltipStep(phase: TipPhase, event: TipEvent, ctx: TipContext): TipStep {
  const blocked = ctx.blocked ?? false
  const to = (next: TipPhase, timerMs: number | null = null, nextBlocked = blocked): TipStep => ({ phase: next, timerMs, blocked: nextBlocked })
  const stay = to(phase)
  if (event === 'suppress' || ctx.suppressed) return to('closed')
  switch (event) {
    case 'trigger-enter':
      if (phase === 'closed') {
        if (blocked) return stay
        return to('pending', ctx.now - ctx.lastClosedAt < TOOLTIP_SKIP_WINDOW_MS ? 0 : ctx.delay)
      }
      return phase === 'leaving' ? to('open') : stay
    case 'surface-enter':
      return phase === 'leaving' ? to('open') : stay
    case 'trigger-leave':
      if (phase === 'pending') return to('closed', null, false)
      if (phase === 'open') return to('leaving', TOOLTIP_CLOSE_DELAY_MS, false)
      return to(phase, null, false)
    case 'surface-leave':
      return phase === 'open' ? to('leaving', TOOLTIP_CLOSE_DELAY_MS) : stay
    case 'focus-visible':
      return phase === 'pinned' || phase === 'open' ? stay : to('open')
    case 'blur':
      return to('closed')
    case 'scroll':
      return phase === 'pinned' ? stay : to('closed')
    case 'press':
      return phase === 'pinned' ? stay : to('closed', null, true)
    case 'escape':
      return phase === 'closed' ? stay : to('closed')
    case 'click-pin':
      return phase === 'pinned' ? to('closed') : to('pinned')
    case 'outside-press':
      return phase === 'pinned' ? to('closed') : stay
    case 'timer':
      if (phase === 'pending') return to('open')
      if (phase === 'leaving') return to('closed')
      return stay
  }
  return stay
}

/**
 * One tooltip in the one-at-a-time slot. `sticky` is true while the user chose it on purpose
 * (pinned by a click, or picked with the keyboard): it does not make the next tooltip warm.
 */
export type ActiveTooltipEntry = { close(): void; sticky?(): boolean }

/**
 * Only one tooltip shows at a time. A tooltip claims the slot when it appears (closing the
 * previous one) and releases it when it disappears; both stamp `lastClosedAt` so the next
 * tooltip within TOOLTIP_SKIP_WINDOW_MS opens without the delay. A hover tooltip that is
 * still showing makes the next one warm too; a sticky one does not, so passing over another
 * trigger replaces a pin only after the usual delay.
 */
export const activeTooltip = {
  current: null as ActiveTooltipEntry | null,
  lastClosedAt: Number.NEGATIVE_INFINITY,
  claim(entry: ActiveTooltipEntry, now: number) {
    const previous = activeTooltip.current
    activeTooltip.current = entry
    if (previous && previous !== entry) {
      activeTooltip.lastClosedAt = now
      previous.close()
    }
  },
  release(entry: ActiveTooltipEntry, now: number) {
    if (activeTooltip.current === entry) activeTooltip.current = null
    activeTooltip.lastClosedAt = now
  },
  /** `lastClosedAt` as seen by `entry`: now while another, non-sticky tooltip is still showing. */
  warmth(entry: ActiveTooltipEntry, now: number) {
    const current = activeTooltip.current
    return current && current !== entry && !current.sticky?.() ? now : activeTooltip.lastClosedAt
  },
  reset() {
    activeTooltip.current = null
    activeTooltip.lastClosedAt = Number.NEGATIVE_INFINITY
  }
}
