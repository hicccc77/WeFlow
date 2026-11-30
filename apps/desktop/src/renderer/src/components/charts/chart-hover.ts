/**
 * Pure keyboard maths for chart hover (useChartHover). A move returns the next mark index,
 * 'clear' for Escape, or null when the key is not a chart key. A move that would leave the
 * chart returns the current index, so the key is still consumed and the page does not scroll.
 */
export type ChartMove = number | 'clear' | null

/**
 * Marks laid out in a grid. `row-major`: index = row × columns + column (weekday × hour).
 * `column-major`: index = column × rows + row (a calendar, one column per week). `offset` is
 * the number of empty slots before the first mark (the weekdays before 1 January).
 */
export type ChartGrid = { rows: number; columns: number; order: 'row-major' | 'column-major'; offset?: number }

const clampIndex = (index: number, count: number) => Math.min(count - 1, Math.max(0, Math.trunc(index) || 0))

/** 1-D charts: ←/↑ previous, →/↓ next, Home/End first/last; clamped at the ends. */
export function moveIndex1D(key: string, index: number, count: number): ChartMove {
  if (key === 'Escape') return 'clear'
  if (count <= 0) return null
  const current = clampIndex(index, count)
  switch (key) {
    case 'ArrowLeft': case 'ArrowUp': return Math.max(0, current - 1)
    case 'ArrowRight': case 'ArrowDown': return Math.min(count - 1, current + 1)
    case 'Home': return 0
    case 'End': return count - 1
    default: return null
  }
}

/**
 * 2-D charts. Along a line (←/→ in row-major, ↑/↓ in column-major) a step is ±1 mark and
 * continues into the next line, like a date picker: 周一 23:00 → 周二 00:00, 周日 → next
 * 周一. Across lines (↑/↓ in row-major, ←/→ in column-major) a step is ±1 row or week and
 * stops at the edge. Home/End go to the first/last mark of the current line.
 */
export function moveGridIndex(key: string, index: number, grid: ChartGrid, count: number): ChartMove {
  if (key === 'Escape') return 'clear'
  if (count <= 0 || !(grid.rows > 0) || !(grid.columns > 0)) return null
  const current = clampIndex(index, count)
  const columnMajor = grid.order === 'column-major'
  const lineLength = columnMajor ? grid.rows : grid.columns
  const offset = Math.max(0, Math.trunc(grid.offset ?? 0))
  const along = (step: number) => Math.min(count - 1, Math.max(0, current + step))
  const across = (step: number) => {
    const next = current + step * lineLength
    return next >= 0 && next < count ? next : current
  }
  const lineStart = Math.floor((current + offset) / lineLength) * lineLength - offset
  switch (key) {
    case 'ArrowLeft': return columnMajor ? across(-1) : along(-1)
    case 'ArrowRight': return columnMajor ? across(1) : along(1)
    case 'ArrowUp': return columnMajor ? along(-1) : across(-1)
    case 'ArrowDown': return columnMajor ? along(1) : across(1)
    case 'Home': return Math.max(0, lineStart)
    case 'End': return Math.min(count - 1, lineStart + lineLength - 1)
    default: return null
  }
}

/** Index of the first largest positive value (the first keyboard stop); 0 when none is positive. */
export function peakIndex(values: readonly (number | null | undefined)[]): number {
  let best = 0, max = 0
  values.forEach((value, index) => {
    if (typeof value === 'number' && Number.isFinite(value) && value > max) { max = value; best = index }
  })
  return best
}
