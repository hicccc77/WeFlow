/**
 * WeFlow-Lite draws its own title bar: the minimize / maximize / close buttons on Windows and
 * Linux, the native traffic lights on macOS. Main owns the windows; renderers only ask
 * Main to act on their own window (or, from the main window, on one of its record windows).
 */
/** `toggle-pin` keeps the window above others (the image viewer's 置顶, as in WeChat). */
export type WindowControlAction = 'minimize' | 'toggle-maximize' | 'close' | 'toggle-pin'
export type WindowChromePlatform = 'win32' | 'darwin' | 'linux'
export type WindowChromeState = { maximized: boolean; fullScreen: boolean; pinned: boolean }
/** A pushed state change; `target` names a record window, `null` is the receiving window itself. */
export type WindowChromeChange = { target: string | null; state: WindowChromeState }

export type WindowChromeBridge = {
  readonly platform: WindowChromePlatform
  control(action: WindowControlAction, target?: string): Promise<void>
  state(target?: string): Promise<WindowChromeState>
  onChange(listener: (change: WindowChromeChange) => void): () => void
  /** Main window only: restore the workspace placement when setup exits. */
  setSetupMode?(active: boolean): Promise<void>
}

export const WINDOW_CHROME_CHANNELS = {
  control: 'weflow-lite:window-chrome:control',
  state: 'weflow-lite:window-chrome:state',
  changed: 'weflow-lite:window-chrome:changed',
  setup: 'weflow-lite:window-chrome:setup'
} as const

/** Height of every window's title bar, in CSS pixels; the macOS traffic lights are centred in it. */
export const TITLE_BAR_HEIGHT = 40
export const RESTING_WINDOW_STATE: WindowChromeState = Object.freeze({ maximized: false, fullScreen: false, pinned: false })

export function isWindowControlAction(value: unknown): value is WindowControlAction {
  return value === 'minimize' || value === 'toggle-maximize' || value === 'close' || value === 'toggle-pin'
}

export function windowChromePlatform(platform: string): WindowChromePlatform {
  return platform === 'darwin' || platform === 'linux' ? platform : 'win32'
}

export function normalizeWindowChromeState(value: unknown): WindowChromeState {
  const record = value && typeof value === 'object' ? value as Record<string, unknown> : {}
  return { maximized: record.maximized === true, fullScreen: record.fullScreen === true, pinned: record.pinned === true }
}

export function normalizeWindowChromeChange(value: unknown): WindowChromeChange {
  const record = value && typeof value === 'object' ? value as Record<string, unknown> : {}
  return { target: typeof record.target === 'string' ? record.target : null, state: normalizeWindowChromeState(record.state) }
}
