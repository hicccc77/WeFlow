import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { windowChromePlatform, type WindowChromeBridge } from '../../../../shared/window-chrome'
import { watchTopModal } from './modal-stack'
import { WindowControls } from './WindowControls'

/**
 * A modal <dialog> makes the rest of the page inert, title bar included. A second set of
 * window buttons rides inside the top dialog, fixed over the bar's own, so the window can
 * still be minimized or closed while a dialog or a report is open. macOS needs none.
 */
export function ModalWindowControls({ bridge }: { bridge: WindowChromeBridge | undefined }) {
  const enabled = Boolean(bridge) && windowChromePlatform(bridge?.platform ?? 'win32') !== 'darwin'
  const [host, setHost] = useState<HTMLDialogElement | null>(null)
  useEffect(() => {
    if (!enabled) return
    const stop = watchTopModal(document, setHost)
    return () => { stop(); setHost(null) }
  }, [enabled])
  if (!host) return null
  return createPortal(<div className="window-controls-float"><WindowControls bridge={bridge} /></div>, host)
}
