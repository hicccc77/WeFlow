import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import { cn } from '@/lib/utils'
import { Tooltip } from './Tooltip'

/**
 * Single-line ellipsized text; the full text appears in a tooltip only while it is cut off.
 * With `focusable` the element joins the tab order only while truncated (report toolbar title,
 * group header name). Leave it off inside list rows, which are already named.
 */
export function TruncatedText({ text, as = 'span', className, focusable = false }: {
  text: string
  as?: 'span' | 'strong' | 'h1' | 'h2'
  className?: string
  focusable?: boolean
}) {
  const element = useRef<HTMLElement | null>(null)
  const [truncated, setTruncated] = useState(false)
  const setElement = useCallback((node: HTMLElement | null) => { element.current = node }, [])
  useLayoutEffect(() => {
    const node = element.current
    if (!focusable || !node) return
    const measure = () => setTruncated(node.scrollWidth > node.clientWidth)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    return () => observer.disconnect()
  }, [focusable, text])
  const Tag = as
  return <Tooltip content={text} onlyWhenTruncated describe={false}>
    <Tag ref={setElement} className={cn('ui-truncate', className)} tabIndex={focusable && truncated ? 0 : undefined}>{text}</Tag>
  </Tooltip>
}
