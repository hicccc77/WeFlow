/** Keep result rendering and profile reads proportional to the viewport. */
export function searchListOptions<T>(items: readonly T[], getScrollElement: () => HTMLElement | null, key: (item: T) => string) {
  return {
    count: items.length,
    getScrollElement,
    getItemKey: (index: number) => key(items[index]),
    estimateSize: () => 112,
    overscan: 3,
    initialRect: { width: 0, height: 600 }
  }
}

/** Keyboard navigation addresses the loaded result set, not just mounted rows. */
export function searchListKeyTarget(key: string, index: number, count: number, backwards = false): number | undefined {
  if (!Number.isInteger(index) || index < 0 || index >= count) return undefined
  if (key === 'Home') return 0
  if (key === 'End') return count - 1
  if (key === 'ArrowUp') return Math.max(0, index - 1)
  if (key === 'ArrowDown') return Math.min(count - 1, index + 1)
  if (key === 'Tab') {
    const next = index + (backwards ? -1 : 1)
    return next >= 0 && next < count ? next : undefined
  }
  return undefined
}
