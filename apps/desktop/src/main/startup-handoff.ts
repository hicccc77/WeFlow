/** Native compositor handoff: the ready main window appears underneath the opening card.
 * No window resizing or layout work runs on animation frames. */
export interface HandoffWindow {
  isDestroyed(): boolean
  setOpacity(value: number): void
  showInactive(): void
  hide?(): void
  focus(): void
}

export interface HandoffCard {
  isDestroyed(): boolean
  setOpacity(value: number): void
  moveTop(): void
  destroy(): void
}

export async function handoffStartupWindow(options: {
  main: HandoffWindow
  card: HandoffCard
  canReveal(): boolean
  animate: boolean
  prepareMain?: () => void
  duration?: number
  now?: () => number
  frame?: () => Promise<void>
}): Promise<boolean> {
  const { main, card, canReveal } = options
  const valid = () => !main.isDestroyed() && canReveal()
  const closeCard = () => { if (!card.isDestroyed()) card.destroy() }
  if (!valid()) { closeCard(); return false }
  const now = options.now ?? (() => performance.now())
  const frame = options.frame ?? (() => new Promise<void>(resolve => setTimeout(resolve, 16)))
  const duration = Math.max(1, options.duration ?? 440)
  try {
    if (options.animate && !card.isDestroyed()) main.setOpacity(0)
    options.prepareMain?.()
    main.showInactive()
    if (options.animate && !card.isDestroyed()) {
      card.moveTop()
      const started = now()
      let progress = 0
      while (progress < 1) {
        await frame()
        if (!valid()) return false
        progress = Math.min(1, Math.max(0, (now() - started) / duration))
        // Establish an opaque destination before fading the card. Simultaneously reducing
        // both window opacities would expose the desktop through their overlap.
        const mainProgress = Math.min(1, progress / .45)
        const cardProgress = Math.max(0, (progress - .45) / .55)
        main.setOpacity(1 - (1 - mainProgress) ** 3)
        if (!card.isDestroyed()) card.setOpacity((1 - cardProgress) ** 3)
      }
    }
    return valid()
  } catch {
    // Native opacity is optional. A failed effect must still deliver the ready window.
    if (valid()) { main.showInactive(); return true }
    return false
  } finally {
    // Cancellation, compositor failures and a closed card must never strand an invisible app.
    if (!main.isDestroyed()) {
      if (!valid()) main.hide?.()
      if (options.animate) { try { main.setOpacity(1) } catch { /* Unsupported compositor. */ } }
      if (valid()) main.focus()
    }
    closeCard()
  }
}
