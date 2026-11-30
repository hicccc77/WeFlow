import { ErrorLogExport } from '../ErrorLogExport'
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { cn } from '@/lib/utils'
import { openRecordWindow, type RecordWindow } from '../../features/chat/record-window'
import { BrandMark } from '../ui/brand-mark'
import { TitleBar } from './TitleBar'
import './portal-window.css'

/**
 * A separate frameless window drawn from this renderer through a portal, as the merged-record
 * window is: the title rides in WeFlow-Lite's title bar, `children` fill the rest. ✕, Esc and the
 * system close all end in `onClose`; while `locked` they are refused. Unmounting closes it.
 * `className` keeps the content's own styles; `surface` matches the bar to its background.
 */
export function PortalWindow({ title, size, fit = false, locked = false, surface = 'background', className, meta, tools, raise = 0, onClose, children }: {
  title: string
  size: { width: number; height: number }
  /** On opening, shrink short content within the initial screen-fitted height. */
  fit?: boolean
  /** Bumped when the opener is used again while the window is open: it comes to the front. */
  raise?: number
  locked?: boolean
  surface?: 'background' | 'card'
  className?: string
  /** A short chip after the title, e.g. a count. */
  meta?: ReactNode
  /** Controls at the end of the title bar, before the window buttons. */
  tools?: ReactNode
  onClose(): void
  children: ReactNode
}) {
  const [host, setHost] = useState<RecordWindow | null>(null)
  const [openError, setOpenError] = useState('')
  const latest = useRef({ onClose, locked })
  useLayoutEffect(() => { latest.current = { onClose, locked } })
  useEffect(() => {
    let popup: RecordWindow
    try { popup = openRecordWindow(title, () => latest.current.onClose(), size, () => !latest.current.locked) }
    catch (error) { setOpenError(error instanceof Error ? error.message : '无法打开窗口'); return }
    setHost(popup)
    return () => { setHost(null); popup.dispose() }
    // Opened once: the title follows below, the size stays as the user left it.
  }, [])
  useEffect(() => { if (host) host.view.document.title = title }, [host, title])
  useEffect(() => { if (raise) host?.focus() }, [host, raise])
  const content = useRef<HTMLElement>(null)
  const fitted = useRef(!fit)
  useLayoutEffect(() => {
    const element = content.current, bar = element?.previousElementSibling as HTMLElement | null | undefined
    if (fitted.current || !host || !element || !bar) return
    fitted.current = true
    // The content's own height, measured once with nothing stretching or scrolling it.
    element.style.flex = '0 0 auto'
    const natural = bar.offsetHeight + element.offsetHeight
    element.style.flex = ''
    const height = Math.max(Math.min(280, host.view.innerHeight), Math.min(size.height, host.view.innerHeight, natural))
    try { if (height !== host.view.innerHeight) host.view.resizeBy(0, height - host.view.innerHeight) } catch { /* the opening size stays */ }
  }, [host, size.height])
  if (openError) return createPortal(<p className="portal-window-error" role="alert">{openError}
    <button type="button" onClick={onClose}>关闭</button> <ErrorLogExport /></p>, document.body)
  if (!host) return null
  return createPortal(<div className="record-window-frame portal-window-frame" data-surface={surface}>
    <TitleBar bridge={window.weflowLite.windowChrome} target={host.name} view={host.view} tooltips={false} onClose={host.close}
      className="record-window-titlebar portal-window-titlebar" leading={<>
        <BrandMark className="portal-window-mark" />
        <h1 className="record-window-title">{title}</h1>
        {meta && <span className="record-window-meta">{meta}</span>}
      </>}>{tools}</TitleBar>
    <section ref={content} className={cn('portal-window-content', className)} aria-label={title} aria-busy={locked || undefined}>{children}</section>
  </div>, host.container)
}
