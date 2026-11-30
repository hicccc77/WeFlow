import { useEffect } from 'react'

/** Wait for the chosen screen, its deferred page and two painted frames, once per mount. */
export function useStartupReady(ready: boolean) {
  useEffect(() => {
    if (!ready) return
    const controller = new AbortController()
    const { signal } = controller
    const painted = () => new Promise<void>(resolve => {
      if (signal.aborted) { resolve(); return }
      const frame = requestAnimationFrame(() => { signal.removeEventListener('abort', cancel); resolve() })
      const cancel = () => { cancelAnimationFrame(frame); resolve() }
      signal.addEventListener('abort', cancel, { once: true })
    })
    void (async () => {
      await document.fonts.ready.catch(() => undefined)
      if (signal.aborted) return
      if (document.querySelector('[data-startup-pending]')) {
        await new Promise<void>(resolve => {
          const finish = () => { observer.disconnect(); signal.removeEventListener('abort', finish); resolve() }
          const observer = new MutationObserver(() => { if (!document.querySelector('[data-startup-pending]')) finish() })
          observer.observe(document.documentElement, { childList: true, subtree: true })
          signal.addEventListener('abort', finish, { once: true })
        })
      }
      await painted()
      await painted()
      if (!signal.aborted) await window.weflowLite.system.rendererReady?.().catch(() => undefined)
    })()
    return () => controller.abort()
  }, [ready])
}
