import { mainWindowBounds, type Rect } from './window-state.ts'

type SetupWindow = {
  getBounds(): Rect
  getNormalBounds(): Rect
  getMinimumSize(): number[]
  isDestroyed(): boolean
  isMaximized(): boolean
  isFullScreen(): boolean
  unmaximize(): void
  maximize(): void
  setBounds(bounds: Rect): void
  setMinimumSize(width: number, height: number): void
}
type Snapshot = { bounds: Rect; minimum: number[]; maximized: boolean; fullScreen: boolean }

/** Setup borrows a compact window without replacing the workspace's saved placement. */
export function createSetupWindowLayout(workArea: (bounds: Rect) => Rect) {
  const saved = new WeakMap<SetupWindow, Snapshot>()
  return {
    active(window: SetupWindow) { return saved.has(window) },
    enter(window: SetupWindow, restoreMaximized = window.isMaximized()) {
      if (window.isDestroyed() || saved.has(window)) return
      const bounds = window.getNormalBounds()
      const snapshot = { bounds: { ...bounds }, minimum: [...window.getMinimumSize()], maximized: restoreMaximized, fullScreen: window.isFullScreen() }
      saved.set(window, snapshot)
      // Keep an explicitly chosen macOS/full-screen desktop in place.
      if (snapshot.fullScreen) return
      const area = workArea(window.getBounds())
      const width = Math.min(1120, area.width), height = Math.min(760, area.height)
      if (window.isMaximized()) window.unmaximize()
      window.setMinimumSize(Math.min(snapshot.minimum[0], width), Math.min(snapshot.minimum[1], height))
      window.setBounds({ x: area.x + Math.round((area.width - width) / 2), y: area.y + Math.round((area.height - height) / 2), width, height })
    },
    leave(window: SetupWindow) {
      const snapshot = saved.get(window)
      if (!snapshot) return
      try {
        if (window.isDestroyed() || snapshot.fullScreen || window.isFullScreen()) return
        const area = workArea(snapshot.bounds)
        const bounds = mainWindowBounds(snapshot.bounds, [area], area)
        if (window.isMaximized()) window.unmaximize()
        window.setMinimumSize(Math.min(snapshot.minimum[0], bounds.width), Math.min(snapshot.minimum[1], bounds.height))
        window.setBounds(bounds)
        if (snapshot.maximized) window.maximize()
      } finally { saved.delete(window) }
    }
  }
}
