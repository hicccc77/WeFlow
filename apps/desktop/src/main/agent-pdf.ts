import { BrowserWindow, session } from 'electron'
import { agentPdfHtml } from './agent-pdf-html'
export { agentPdfHtml } from './agent-pdf-html'

/** A hidden, isolated renderer produces bytes; the Gateway owns all file access and leases. */
export async function renderAgentPdf(title: string, markdown: string, signal: AbortSignal): Promise<Uint8Array> {
  if (signal.aborted) throw Error('AGENT_PDF_CANCELED')
  const html = agentPdfHtml(title, markdown)
  const isolated = session.fromPartition(`alpha-agent-pdf-${crypto.randomUUID()}`)
  isolated.setPermissionRequestHandler((_contents, _permission, callback) => callback(false))
  isolated.setPermissionCheckHandler(() => false)
  isolated.webRequest.onBeforeRequest((details, callback) => callback({ cancel: !details.url.startsWith('data:text/html') }))
  const window = new BrowserWindow({ show: false, webPreferences: { session: isolated, sandbox: true, contextIsolation: true, nodeIntegration: false, javascript: false, offscreen: true } })
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  window.webContents.on('will-navigate', event => event.preventDefault())
  const abort = () => { if (!window.isDestroyed()) window.destroy() }
  signal.addEventListener('abort', abort, { once: true })
  let timedOut = false
  const timeout = setTimeout(() => { timedOut = true; abort() }, 30_000)
  try {
    if (signal.aborted) throw Error('AGENT_PDF_CANCELED')
    await window.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`)
    const bytes = await window.webContents.printToPDF({ printBackground: true, pageSize: 'A4', preferCSSPageSize: true })
    if (signal.aborted) throw Error('AGENT_PDF_CANCELED')
    if (bytes.length > 20 * 1024 * 1024 || !bytes.subarray(0, 5).equals(Buffer.from('%PDF-'))) throw Error('AGENT_PDF_RESULT_INVALID')
    return bytes
  } catch (error) {
    if (signal.aborted) throw Error('AGENT_PDF_CANCELED')
    if (timedOut) throw Error('AGENT_PDF_TIMEOUT')
    throw error
  } finally { clearTimeout(timeout); signal.removeEventListener('abort', abort); abort() }
}
