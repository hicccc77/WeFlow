/**
 * Roving focus for a horizontal group of controls (RangeControl, YearRibbon, chip groups):
 * ArrowLeft / ArrowRight move one control and stop at the ends, Home / End jump to the
 * first / last. Returns the control to focus, or null when the key is not handled.
 * Arrowing only moves focus; Enter / Space press the focused control.
 * Callers should skip events a child already handled (`event.defaultPrevented`), so a
 * closed Select's own Home / End keep opening its menu.
 */
export function nextRovingIndex(key: string, index: number, count: number): number | null {
  if (count <= 0) return null
  const last = count - 1
  const current = Math.min(last, Math.max(0, index))
  switch (key) {
    case 'ArrowLeft': return Math.max(0, current - 1)
    case 'ArrowRight': return Math.min(last, current + 1)
    case 'Home': return 0
    case 'End': return last
    default: return null
  }
}
