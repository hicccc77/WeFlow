import { isAbsolute } from 'node:path'
import { readSettingsFile, writeSettingsFile } from './settings-file.ts'

const SCHEMA = 'weflow-lite.window-state.v1'
const PREVIOUS_LITE_SCHEMA = 'alpha.window-state.v1'
const MAX_BYTES = 4 * 1024

export type Rect = { x: number; y: number; width: number; height: number }
export type WindowTheme = 'light' | 'dark'
/** How the main window looked when it last closed: its normal bounds, whether it was maximized, its theme. */
export type MainWindowState = { bounds?: Rect; maximized: boolean; theme?: WindowTheme }

/** WeFlow's and 密语's first size (WCD opens at 1200 × 800). */
export const DEFAULT_WINDOW_SIZE = { width: 1400, height: 900 }
export const MIN_WINDOW_SIZE = { width: 900, height: 620 }
/** Of the screen it opens on: room is left around a first window that would otherwise fill it. */
const DEFAULT_SHARE = 0.92
/** A restored window must still show this much of its top edge (the title bar) on some screen. */
const VISIBLE_EDGE = { width: 160, height: 40 }

const clamp = (value: number, low: number, high: number) => Math.min(Math.max(value, low), Math.max(low, high))

function sizeWithin(size: { width: number; height: number }, area: Rect) {
  return { width: clamp(Math.round(size.width), Math.min(MIN_WINDOW_SIZE.width, area.width), area.width),
    height: clamp(Math.round(size.height), Math.min(MIN_WINDOW_SIZE.height, area.height), area.height) }
}

function titleBarShows(bounds: Rect, area: Rect): boolean {
  const left = Math.max(bounds.x, area.x), right = Math.min(bounds.x + bounds.width, area.x + area.width)
  const top = Math.max(bounds.y, area.y), bottom = Math.min(bounds.y + VISIBLE_EDGE.height, area.y + area.height)
  return right - left >= VISIBLE_EDGE.width && bottom - top >= VISIBLE_EDGE.height
}

/**
 * Where the main window opens: the last bounds while their title bar still shows on a screen
 * (pulled fully onto it and fitted to it), otherwise WeFlow's size centred on the primary screen.
 */
export function mainWindowBounds(saved: Rect | undefined, workAreas: readonly Rect[], primary: Rect): Rect {
  const area = saved && workAreas.find(candidate => titleBarShows(saved, candidate))
  if (saved && area) {
    const size = sizeWithin(saved, area)
    return { x: clamp(Math.round(saved.x), area.x, area.x + area.width - size.width),
      y: clamp(Math.round(saved.y), area.y, area.y + area.height - size.height), ...size }
  }
  const size = sizeWithin({ width: Math.min(DEFAULT_WINDOW_SIZE.width, primary.width * DEFAULT_SHARE), height: Math.min(DEFAULT_WINDOW_SIZE.height, primary.height * DEFAULT_SHARE) }, primary)
  return { x: primary.x + Math.round((primary.width - size.width) / 2), y: primary.y + Math.round((primary.height - size.height) / 2), ...size }
}

function parseRect(value: unknown): Rect | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  const { x, y, width, height } = value as Record<string, unknown>
  const coordinate = (item: unknown) => typeof item === 'number' && Number.isFinite(item) && Math.abs(item) <= 100_000
  const length = (item: unknown) => typeof item === 'number' && Number.isFinite(item) && item >= 100 && item <= 20_000
  return coordinate(x) && coordinate(y) && length(width) && length(height) ? { x: x as number, y: y as number, width: width as number, height: height as number } : undefined
}

export function parseMainWindowState(value: unknown): MainWindowState {
  if (!value || typeof value !== 'object' || Array.isArray(value) || !([SCHEMA, PREVIOUS_LITE_SCHEMA] as readonly unknown[]).includes((value as Record<string, unknown>).schema)) return { maximized: false }
  const { bounds, maximized, theme } = value as Record<string, unknown>
  const rect = parseRect(bounds)
  return { ...(rect ? { bounds: rect } : {}), maximized: maximized === true, ...(theme === 'light' || theme === 'dark' ? { theme } : {}) }
}

/** Non-sensitive: where the main window was and how it looked. Writes are serialized and atomic. */
export class MainWindowStateStore {
  readonly path: string
  private queue: Promise<void> = Promise.resolve()
  constructor(path: string) {
    if (!isAbsolute(path)) throw new Error('WINDOW_STATE_PATH_INVALID')
    this.path = path
  }
  async load(): Promise<MainWindowState> {
    await this.queue.catch(() => undefined)
    return parseMainWindowState(await readSettingsFile(this.path, MAX_BYTES))
  }
  save(state: MainWindowState): Promise<void> {
    const value = { schema: SCHEMA, ...(state.bounds ? { bounds: state.bounds } : {}), maximized: state.maximized, ...(state.theme ? { theme: state.theme } : {}) }
    const operation = this.queue.then(() => writeSettingsFile(this.path, value))
    this.queue = operation.catch(() => undefined)
    return operation
  }
}
