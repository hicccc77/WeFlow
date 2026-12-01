import { readProfilePreference } from './profile-preferences.ts'
export type AppearanceMode = 'light' | 'dark' | 'system'
export type AppearanceTheme = 'light' | 'dark'
export interface AppearanceSnapshot {
  readonly mode: AppearanceMode
  readonly theme: AppearanceTheme
}

export const APPEARANCE_STORAGE_KEY = 'weflow-lite.appearance.v1'

export interface AppearanceRuntime {
  readPreference(): string | null
  writePreference(value: string): void
  systemIsDark(): boolean
  applyTheme(theme: AppearanceTheme): void
  listenToSystemTheme(listener: (dark: boolean) => void): () => void
}

export function parseAppearanceMode(value: string | null): AppearanceMode {
  if (!value) return 'system'
  try {
    const mode: unknown = JSON.parse(value)?.mode
    return mode === 'light' || mode === 'dark' || mode === 'system' ? mode : 'system'
  } catch {
    return 'system'
  }
}

/** A small external store keeps settings and the document theme in agreement. */
export function createAppearanceStore(runtime: AppearanceRuntime) {
  let mode: AppearanceMode = 'system'
  let systemDark = false
  try { mode = parseAppearanceMode(runtime.readPreference()) } catch { /* Storage may be restricted. */ }
  try { systemDark = runtime.systemIsDark() } catch { /* Use light when system detection is absent. */ }
  const resolved = (): AppearanceTheme => mode === 'system' ? (systemDark ? 'dark' : 'light') : mode
  let snapshot: AppearanceSnapshot = Object.freeze({ mode, theme: resolved() })
  const listeners = new Set<() => void>()
  let disposed = false
  runtime.applyTheme(snapshot.theme)

  function update() {
    const theme = resolved()
    if (snapshot.mode === mode && snapshot.theme === theme) return
    snapshot = Object.freeze({ mode, theme })
    runtime.applyTheme(theme)
    for (const listener of listeners) listener()
  }

  const stopSystemListener = runtime.listenToSystemTheme(dark => {
    if (disposed) return
    systemDark = dark
    update()
  })

  return {
    getSnapshot: (): AppearanceSnapshot => snapshot,
    subscribe(listener: () => void) {
      if (disposed) return () => undefined
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    setMode(next: AppearanceMode) {
      if (disposed || !['light', 'dark', 'system'].includes(next)) return
      mode = next
      try { runtime.writePreference(JSON.stringify({ mode })) } catch { /* Keep this window usable without storage. */ }
      update()
    },
    dispose() {
      if (disposed) return
      disposed = true
      stopSystemListener()
      listeners.clear()
    }
  }
}

function browserRuntime(): AppearanceRuntime {
  let media: MediaQueryList | undefined
  try { media = window.matchMedia('(prefers-color-scheme: dark)') } catch { /* Older hosts use light. */ }
  return {
    readPreference: () => readProfilePreference(window.localStorage, APPEARANCE_STORAGE_KEY),
    writePreference: value => window.localStorage.setItem(APPEARANCE_STORAGE_KEY, value),
    systemIsDark: () => media?.matches ?? false,
    applyTheme: theme => {
      const root = document.documentElement
      const commit = () => {
        root.dataset.theme = theme
        root.style.colorScheme = theme
        // Main themes the next start's splash and window background with it.
        void window.weflowLite?.system?.reportAppearance?.(theme).catch(() => undefined)
      }
      // A switch after startup cross-fades the window instead of snapping every surface at once.
      const animate = root.dataset.theme !== undefined && root.dataset.theme !== theme
        && typeof document.startViewTransition === 'function' && !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
      if (animate) document.startViewTransition(commit)
      else commit()
    },
    listenToSystemTheme: listener => {
      const onChange = (event: MediaQueryListEvent) => listener(event.matches)
      media?.addEventListener('change', onChange)
      return () => media?.removeEventListener('change', onChange)
    }
  }
}

let appearanceStore: ReturnType<typeof createAppearanceStore> | undefined

/** Called before React mounts so a saved preference applies to the first render. */
export function initializeAppearance() {
  appearanceStore ??= createAppearanceStore(browserRuntime())
  return appearanceStore
}

export const getAppearanceSnapshot = () => initializeAppearance().getSnapshot()
export const subscribeAppearance = (listener: () => void) => initializeAppearance().subscribe(listener)
export const setAppearanceMode = (mode: AppearanceMode) => initializeAppearance().setMode(mode)
