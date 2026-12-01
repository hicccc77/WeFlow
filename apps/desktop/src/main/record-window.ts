import type { BrowserWindow } from 'electron'
import { windowChromeOptions, type WindowChromeHost } from './window-chrome.ts'
import { standaloneSizeFromFeatures, standaloneWindowBounds } from '../shared/standalone-window.ts'

export function isRecordWindowRequest(url: string, frameName: string): boolean {
  return url === 'about:blank' && /^weflow-lite-record-[0-9a-f-]{36}$/.test(frameName)
}

/**
 * Only the trusted main renderer may create blank portal hosts, never navigable pages. They
 * are frameless: the owner's renderer draws their title bar and drives it by frame name.
 */
export function installRecordWindows(owner: BrowserWindow, chrome: Pick<WindowChromeHost, 'attachRecord'>, workArea: () => { x: number; y: number; width: number; height: number }, icon?: string) {
  const children = new Set<BrowserWindow>()
  const closeAll = () => {
    for (const child of children) if (!child.isDestroyed()) child.destroy()
    children.clear()
  }
  owner.on('closed', closeAll)
  owner.webContents.on('render-process-gone', closeAll)
  owner.webContents.on('did-start-navigation', (_event, _url, inPlace, mainFrame) => {
    if (mainFrame && !inPlace) closeAll()
  })
  owner.webContents.on('did-create-window', (child, details) => {
    if (!isRecordWindowRequest(details.url, details.frameName)) return
    children.add(child)
    chrome.attachRecord(owner, child, details.frameName)
    child.setMenu(null)
    child.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    child.webContents.on('will-navigate', event => event.preventDefault())
    child.webContents.on('will-frame-navigate', event => event.preventDefault())
    child.once('closed', () => children.delete(child))
  })
  return (url: string, frameName: string, features = '') => {
    if (!isRecordWindowRequest(url, frameName) || children.size >= 12) return undefined
    return { action: 'allow' as const, overrideBrowserWindowOptions: {
      ...standaloneWindowBounds(standaloneSizeFromFeatures(features), workArea()),
      ...(icon ? { icon } : {}),
      title: '聊天记录', ...windowChromeOptions(process.platform), backgroundColor: '#f4f6f9',
      webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true }
    } }
  }
}
