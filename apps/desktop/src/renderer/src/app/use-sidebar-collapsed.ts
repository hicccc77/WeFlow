import { readProfilePreference } from '../profile-preferences.ts'
import { useSyncExternalStore } from 'react'
import { flushSync } from 'react-dom'
import { parseSidebarCollapsed, SIDEBAR_COLLAPSED_STORAGE_KEY } from './navigation.ts'

// One flag for the title bar's toggle and the shell that shows the sidebar.
let collapsed: boolean | undefined
const listeners = new Set<() => void>()

function read(): boolean {
  if (collapsed === undefined) {
    try { collapsed = parseSidebarCollapsed(readProfilePreference(localStorage, SIDEBAR_COLLAPSED_STORAGE_KEY)) }
    catch { collapsed = false }
  }
  return collapsed
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

function toggle() {
  const next = !read()
  collapsed = next
  try { localStorage.setItem(SIDEBAR_COLLAPSED_STORAGE_KEY, next ? '1' : '0') } catch { /* Keep the toggle usable without storage. */ }
  for (const listener of [...listeners]) listener()
}

// Transitions in flight: the shell keeps its transition names until the last one has ended.
let running = 0

/**
 * Collapse / expand as a view transition: the shell lays out once at its new width and the
 * browser moves the before and after snapshots on the compositor. Animating the width itself
 * re-laid out the whole page every frame, with each ResizeObserver and React update behind it.
 */
export function toggleSidebar() {
  const root = document.documentElement
  if (typeof document.startViewTransition !== 'function' || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) { toggle(); return }
  running++
  // The direction picks how the page sheet hands over (app-shell.css).
  root.dataset.sidebarTransition = read() ? 'expand' : 'collapse'
  const transition = document.startViewTransition(() => { flushSync(toggle) })
  void transition.finished.catch(() => undefined).finally(() => {
    if (--running === 0) delete root.dataset.sidebarTransition
  })
}

export function useSidebarCollapsed() {
  return { collapsed: useSyncExternalStore(subscribe, read), toggle: toggleSidebar }
}
