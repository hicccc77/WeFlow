import { copyRecordWindowStyles } from './record-window-styles.ts'
import { trackPopupWindow } from '../../components/window/popup-windows.ts'
import { DEFAULT_STANDALONE_SIZE } from '../../../../shared/standalone-window.ts'
import { installUiMotion } from '../../components/ui/motion-runtime.ts'

export type RecordWindow = ReturnType<typeof openRecordWindow>

/**
 * Keep rendering and all bridge calls in the authorized parent renderer. The window is
 * frameless; its title bar is drawn here too and drives the window by its frame `name`.
 * `canClose` may refuse Escape, ✕ and the system close while work runs; `dispose` always closes.
 */
export function openRecordWindow(title: string, onClose: () => void, size?: { width: number; height: number }, canClose: () => boolean = () => true) {
  const name = `weflow-lite-record-${crypto.randomUUID()}`
  const initialSize = size ?? DEFAULT_STANDALONE_SIZE
  const child = window.open('about:blank', name, `width=${initialSize.width},height=${initialSize.height}`)
  if (!child) throw new Error('无法打开聊天记录窗口，请关闭部分记录窗口后重试。')
  const doc = child.document
  doc.title = title
  const base = doc.createElement('base')
  base.href = document.baseURI
  doc.head.append(base)
  copyRecordWindowStyles(document, doc)
  const styles = new MutationObserver(() => copyRecordWindowStyles(document, doc))
  styles.observe(document.head, { childList: true, subtree: true, characterData: true })
  const loaded = () => copyRecordWindowStyles(document, doc)
  document.addEventListener('load', loaded, true)
  const syncTheme = () => {
    doc.documentElement.className = document.documentElement.className
    doc.documentElement.style.cssText = document.documentElement.style.cssText
    const theme = document.documentElement.getAttribute('data-theme')
    if (theme) doc.documentElement.setAttribute('data-theme', theme)
    else doc.documentElement.removeAttribute('data-theme')
  }
  syncTheme()
  const observer = new MutationObserver(syncTheme)
  observer.observe(document.documentElement, { attributes: true })
  doc.body.className = 'record-window-body'
  const container = doc.createElement('div')
  container.className = 'record-window-root'
  doc.body.append(container)
  const disposeMotion = installUiMotion(doc)
  const untrack = trackPopupWindow(child)
  const cleanup = () => { disposeMotion(); observer.disconnect(); styles.disconnect(); document.removeEventListener('load', loaded, true); untrack() }
  let didClose = false
  const closed = () => { if (didClose) return; didClose = true; cleanup(); onClose() }
  // The system close (Alt+F4, the taskbar) asks too: a value cancels it without a prompt.
  const unload = (event: BeforeUnloadEvent) => { if (!canClose()) { event.preventDefault(); event.returnValue = '' } }
  const close = () => { if (canClose()) child.close() }
  child.addEventListener('pagehide', closed, { once: true })
  child.addEventListener('unload', closed, { once: true })
  child.addEventListener('beforeunload', unload)
  // Captured before embedded React handlers can stop it. A menu or picker inside claims the
  // same Escape later in this dispatch, and a modal dialog (a confirmation) answers it itself.
  doc.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || doc.querySelector('dialog[open]')) return
    setTimeout(() => { if (!event.defaultPrevented) close() })
  }, true)
  child.focus()
  return { container, name, view: child as Window, focus: () => child.focus(),
    /** As the system close button would: the page hides, then `onClose` runs. */
    close,
    dispose: () => {
      didClose = true
      cleanup()
      child.removeEventListener('pagehide', closed)
      child.removeEventListener('unload', closed)
      child.removeEventListener('beforeunload', unload)
      child.close()
    } }
}

