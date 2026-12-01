import type { ReactNode } from 'react'

/** Pure keyboard and type-ahead model of the select-only combobox (DOM focus stays on the trigger). */
export type SelectValue = string | number
export type SelectOption<T extends SelectValue> = {
  value: T
  /** Also the type-ahead text. */
  label: string
  /** Second line, 11px muted. */
  description?: string
  /** Right-aligned and tabular, e.g. "3.8万 条". */
  meta?: string
  /** Before the label, e.g. an avatar. Decorative: the label still names the option. */
  leading?: ReactNode
  disabled?: boolean
  /** Hairline after this option (全部时间 | years). */
  dividerAfter?: boolean
}

export type SelectProps<T extends SelectValue> = {
  /** null, or a value not among the options, shows the placeholder. */
  value: T | null
  options: readonly SelectOption<T>[]
  /** Called only when the value actually changes. */
  onChange(value: T): void
  /** Accessible name (required); visually hidden. */
  label: string
  /** Default '请选择'. */
  placeholder?: string
  /** Trigger height 28 / 32 / 36 px; default 'md'. */
  size?: 'sm' | 'md' | 'lg'
  /** Default 'field'. */
  variant?: 'field' | 'quiet' | 'segment' | 'bare'
  /** segment/bare "on" look; for segment it defaults to whether the value is among the options. */
  pressed?: boolean
  /** Default 'bottom-start'; flips to top automatically. */
  placement?: 'bottom-start' | 'bottom-end'
  /** Default 160. */
  minMenuWidth?: number
  /** Closes an open menu immediately. */
  disabled?: boolean
  /** For roving groups (RangeControl, YearRibbon). */
  tabIndex?: number
  /** Custom trigger content. */
  renderValue?(selected: SelectOption<T> | undefined): ReactNode
  /** Fill the container's width (form fields); default false keeps the trigger as wide as its value. */
  fullWidth?: boolean
  className?: string
  /** Default useId(). */
  id?: string
}

export const TYPEAHEAD_RESET_MS = 500

export const normalizeLabel = (s: string) => s.normalize('NFKC').toLowerCase().replace(/\s+/g, '')

export function firstEnabled<T extends SelectValue>(options: readonly SelectOption<T>[]): number | null {
  const index = options.findIndex(option => !option.disabled)
  return index < 0 ? null : index
}

export function lastEnabled<T extends SelectValue>(options: readonly SelectOption<T>[]): number | null {
  for (let index = options.length - 1; index >= 0; index -= 1) if (!options[index].disabled) return index
  return null
}

/** Moves `delta` enabled options from `from`, clamped to the first/last enabled option; never wraps. */
export function stepEnabled<T extends SelectValue>(options: readonly SelectOption<T>[], from: number, delta: number): number {
  if (delta === 0) return from
  const enabled: number[] = []
  options.forEach((option, index) => { if (!option.disabled) enabled.push(index) })
  if (enabled.length === 0) return from
  if (delta > 0) {
    const after = enabled.filter(index => index > from)
    return after.length ? after[Math.min(delta, after.length) - 1] : enabled[enabled.length - 1]
  }
  const before = enabled.filter(index => index < from).reverse()
  return before.length ? before[Math.min(-delta, before.length) - 1] : enabled[0]
}

/**
 * Index of the option whose normalized label starts with the normalized buffer, or null.
 * A fresh search starts after `from` and wraps. A longer buffer keeps the current option
 * when it still matches. A buffer of one repeated character cycles through the options
 * that start with that character. Disabled options are skipped.
 */
export function typeAhead<T extends SelectValue>(options: readonly SelectOption<T>[], buffer: string, from: number): number | null {
  const query = normalizeLabel(buffer)
  const count = options.length
  if (!query || count === 0) return null
  const chars = Array.from(query)
  const repeated = chars.every(char => char === chars[0])
  const search = (prefix: string, start: number) => {
    for (let step = 0; step < count; step += 1) {
      const index = (((start + step) % count) + count) % count
      const option = options[index]
      if (!option.disabled && normalizeLabel(option.label).startsWith(prefix)) return index
    }
    return null
  }
  if (repeated) return search(query, from + 1) ?? (chars.length > 1 ? search(chars[0], from + 1) : null)
  return search(query, Math.max(0, from))
}

export type SelectOpenTarget = 'selected-or-first' | 'selected-or-last' | 'first' | 'last'
export type SelectKeyAction =
  | { type: 'open'; target: SelectOpenTarget }
  | { type: 'open-type'; char: string }
  | { type: 'move'; by: 1 | -1 | 8 | -8 } | { type: 'edge'; to: 'first' | 'last' }
  | { type: 'type'; char: string } | { type: 'commit' } | { type: 'cancel' } | { type: 'tab' } | { type: 'none' }

export type SelectKeyEvent = { key: string; altKey: boolean; ctrlKey: boolean; metaKey: boolean; isComposing: boolean; keyCode: number }

const printable = (e: SelectKeyEvent) => !e.ctrlKey && !e.altKey && !e.metaKey && Array.from(e.key).length === 1

/** Maps a trigger keydown to an action. Closed: ArrowLeft/ArrowRight are left to a surrounding roving group. */
export function selectKeyAction(e: SelectKeyEvent, open: boolean, typing: boolean): SelectKeyAction {
  if (e.isComposing || e.keyCode === 229) return { type: 'none' }
  if (!open) {
    switch (e.key) {
      case 'Enter': case ' ': case 'ArrowDown': return { type: 'open', target: 'selected-or-first' }
      case 'ArrowUp': return { type: 'open', target: 'selected-or-last' }
      case 'Home': return { type: 'open', target: 'first' }
      case 'End': return { type: 'open', target: 'last' }
    }
    return printable(e) ? { type: 'open-type', char: e.key } : { type: 'none' }
  }
  switch (e.key) {
    case 'ArrowUp': return e.altKey ? { type: 'commit' } : { type: 'move', by: -1 }
    case 'ArrowDown': return { type: 'move', by: 1 }
    case 'PageDown': return { type: 'move', by: 8 }
    case 'PageUp': return { type: 'move', by: -8 }
    case 'Home': return { type: 'edge', to: 'first' }
    case 'End': return { type: 'edge', to: 'last' }
    case 'Enter': return { type: 'commit' }
    case ' ': return typing ? { type: 'type', char: ' ' } : { type: 'commit' }
    case 'Escape': return { type: 'cancel' }
    case 'Tab': return { type: 'tab' }
  }
  return printable(e) ? { type: 'type', char: e.key } : { type: 'none' }
}

/** The active option when the menu opens; null when nothing is enabled. */
export function openIndex<T extends SelectValue>(options: readonly SelectOption<T>[], selected: number, target: SelectOpenTarget): number | null {
  const selectedEnabled = selected >= 0 && selected < options.length && !options[selected].disabled
  switch (target) {
    case 'selected-or-first': return selectedEnabled ? selected : firstEnabled(options)
    case 'selected-or-last': return selectedEnabled ? selected : lastEnabled(options)
    case 'first': return firstEnabled(options)
    case 'last': return lastEnabled(options)
  }
}
