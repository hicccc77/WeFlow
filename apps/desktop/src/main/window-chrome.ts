import type { BrowserWindowConstructorOptions } from 'electron'
import { TITLE_BAR_HEIGHT, WINDOW_CHROME_CHANNELS, type WindowChromeChange, type WindowChromeState, type WindowControlAction } from '../shared/window-chrome.ts'

/** The parts of a BrowserWindow the title bar uses; tests pass plain objects. */
export type ChromeWindow = {
  readonly webContents: { readonly mainFrame: unknown; send(channel: string, ...args: unknown[]): void; isDestroyed(): boolean }
  isDestroyed(): boolean
  isMaximized(): boolean
  isFullScreen(): boolean
  isAlwaysOnTop(): boolean
  setAlwaysOnTop(flag: boolean): void
  minimize(): void
  maximize(): void
  unmaximize(): void
  setFullScreen(flag: boolean): void
  close(): void
  on(event: 'maximize' | 'unmaximize' | 'enter-full-screen' | 'leave-full-screen' | 'always-on-top-changed' | 'closed', listener: () => void): unknown
}

/**
 * WeFlow-style chrome: no native title bar. Windows and Linux get a frameless window whose
 * renderer draws the buttons (WS_THICKFRAME stays, so resizing, snapping and the shadow
 * remain); macOS keeps its traffic lights, centred in the bar (40px, the viewer's 48px).
 */
export function windowChromeOptions(platform: string, height = TITLE_BAR_HEIGHT): Pick<BrowserWindowConstructorOptions, 'frame' | 'titleBarStyle' | 'trafficLightPosition'> {
  return platform === 'darwin'
    ? { titleBarStyle: 'hidden', trafficLightPosition: { x: 14, y: Math.round((height - 14) / 2) } }
    : { frame: false }
}

export function windowChromeState(window: Pick<ChromeWindow, 'isMaximized' | 'isFullScreen' | 'isAlwaysOnTop'>): WindowChromeState {
  return { maximized: window.isMaximized(), fullScreen: window.isFullScreen(), pinned: window.isAlwaysOnTop() }
}

/** Restore leaves full screen first, as the native maximize button does. */
export function runWindowControl(window: ChromeWindow, action: WindowControlAction): void {
  if (action === 'minimize') window.minimize()
  else if (action === 'close') window.close()
  else if (action === 'toggle-pin') window.setAlwaysOnTop(!window.isAlwaysOnTop())
  else if (window.isFullScreen()) window.setFullScreen(false)
  else if (window.isMaximized()) window.unmaximize()
  else window.maximize()
}

const STATE_EVENTS = ['maximize', 'unmaximize', 'enter-full-screen', 'leave-full-screen', 'always-on-top-changed'] as const

/**
 * Which window a title-bar request may act on. A renderer only ever reaches its own window;
 * the main renderer also reaches the blank record windows it draws through portals, by
 * frame name. Subframes and unknown senders reach nothing.
 */
export function createWindowChromeHost() {
  const own = new Map<unknown, ChromeWindow>()
  const records = new Map<string, { owner: ChromeWindow; child: ChromeWindow }>()
  const watch = (window: ChromeWindow, publish: (state: WindowChromeState) => void) => {
    const push = () => { if (!window.isDestroyed()) publish(windowChromeState(window)) }
    for (const event of STATE_EVENTS) window.on(event, push)
  }
  const send = (contents: ChromeWindow['webContents'], change: WindowChromeChange) => {
    if (!contents.isDestroyed()) contents.send(WINDOW_CHROME_CHANNELS.changed, change)
  }
  return {
    /** The window's own renderer draws its title bar. */
    attach(window: ChromeWindow) {
      const contents = window.webContents
      own.set(contents, window)
      watch(window, state => send(contents, { target: null, state }))
      window.on('closed', () => { if (own.get(contents) === window) own.delete(contents) })
    },
    /** A record window whose title bar `owner`'s renderer draws; its changes reach the owner tagged with `name`. */
    attachRecord(owner: ChromeWindow, child: ChromeWindow, name: string) {
      const contents = owner.webContents
      records.set(name, { owner, child })
      watch(child, state => send(contents, { target: name, state }))
      child.on('closed', () => { if (records.get(name)?.child === child) records.delete(name) })
    },
    /**
     * The window a native dialog asked by `sender` should be modal to: the record window it
     * draws in when that has focus. Owned by the main window instead, the dialog would raise
     * the main window over the record window the user was working in.
     */
    dialogParent<W>(sender: unknown, focused: W | null): W | null {
      if (!focused) return null
      for (const { owner, child } of records.values()) {
        if (child === (focused as unknown) && !child.isDestroyed() && !owner.isDestroyed() && owner.webContents === sender) return focused
      }
      return null
    },
    resolve(sender: unknown, senderFrame: unknown, target: unknown): ChromeWindow | null {
      if (target === undefined || target === null) {
        const window = own.get(sender)
        return window && !window.isDestroyed() && senderFrame === window.webContents.mainFrame ? window : null
      }
      if (typeof target !== 'string') return null
      const entry = records.get(target)
      if (!entry || entry.child.isDestroyed() || entry.owner.isDestroyed()) return null
      const owner = entry.owner.webContents
      return owner === sender && senderFrame === owner.mainFrame ? entry.child : null
    }
  }
}

export type WindowChromeHost = ReturnType<typeof createWindowChromeHost>
