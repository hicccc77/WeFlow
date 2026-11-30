/** Structured tooltip content (pure types, shared with the chart tooltip builders). */
export type TooltipSwatch = 'first' | 'second' | 'ink' | `tone-${1 | 2 | 3 | 4 | 5 | 6 | 7 | 8}` | 'other'
export type TooltipRow = { label: string; value: string; swatch?: TooltipSwatch }
export type TooltipContent = { title?: string; rows?: readonly TooltipRow[]; text?: string }

/** True for a plain TooltipContent object (not a React element, array or primitive). */
export function isTooltipContent(value: unknown): value is TooltipContent {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  if ('$$typeof' in value) return false
  return 'title' in value || 'rows' in value || 'text' in value
}

/** One sentence for screen readers: "标题：标签 值，标签 值。说明". */
export function describeTooltipContent(content: TooltipContent): string {
  const rows = (content.rows ?? []).map(row => `${row.label} ${row.value}`).join('，')
  const head = content.title && rows ? `${content.title}：${rows}` : content.title || rows
  return [head, content.text].filter(Boolean).join(head && content.text ? '。' : '')
}
