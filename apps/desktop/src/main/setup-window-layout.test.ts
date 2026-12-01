import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { createSetupWindowLayout } from './setup-window-layout.ts'
import type { Rect } from './window-state.ts'

function fakeWindow(maximized = false) {
  let bounds = { x: 180, y: 100, width: 1440, height: 900 }, minimum = [900, 620], fullScreen = false, destroyed = false
  return {
    getBounds: () => ({ ...bounds }), getNormalBounds: () => ({ ...bounds }), getMinimumSize: () => [...minimum],
    isDestroyed: () => destroyed, isMaximized: () => maximized, isFullScreen: () => fullScreen,
    maximize: () => { maximized = true }, unmaximize: () => { maximized = false },
    setBounds: (next: Rect) => { bounds = { ...next } }, setMinimumSize: (width: number, height: number) => { minimum = [width, height] },
    setFullScreen: (value: boolean) => { fullScreen = value }, destroy: () => { destroyed = true }
  }
}
const desktop = { x: 0, y: 0, width: 1920, height: 1080 }

test('setup fits a compact window then restores the workspace placement and minimum size', () => {
  const layout = createSetupWindowLayout(() => desktop), window = fakeWindow(), original = window.getBounds()
  layout.enter(window)
  assert.equal(layout.active(window), true)
  assert.deepEqual(window.getBounds(), { x: 400, y: 160, width: 1120, height: 760 })
  layout.enter(window)
  layout.leave(window)
  assert.deepEqual(window.getBounds(), original, 'repeated enter never replaces the original snapshot')
  assert.deepEqual(window.getMinimumSize(), [900, 620])
  assert.equal(layout.active(window), false)
  layout.leave(window)
  assert.deepEqual(window.getBounds(), original)
})

test('setup restores maximization, including the preference before the first reveal', () => {
  for (const initiallyMaximized of [false, true]) {
    const layout = createSetupWindowLayout(() => desktop), window = fakeWindow(initiallyMaximized)
    layout.enter(window, true)
    assert.equal(window.isMaximized(), false)
    layout.leave(window)
    assert.equal(window.isMaximized(), true)
  }
})

test('compact setup stays inside a small or offset monitor and adapts restoration after display removal', () => {
  let area = { x: -1280, y: 0, width: 1280, height: 720 }
  const layout = createSetupWindowLayout(() => area), window = fakeWindow()
  layout.enter(window)
  assert.deepEqual(window.getBounds(), { x: -1200, y: 0, width: 1120, height: 720 })
  area = { x: 0, y: 0, width: 800, height: 600 }
  layout.leave(window)
  assert.deepEqual(window.getBounds(), area)
  assert.deepEqual(window.getMinimumSize(), [800, 600])
})

test('setup does not force an explicitly full-screen desktop out of full screen', () => {
  const layout = createSetupWindowLayout(() => desktop), window = fakeWindow(), original = window.getBounds()
  window.setFullScreen(true)
  layout.enter(window)
  assert.deepEqual(window.getBounds(), original)
  layout.leave(window)
  assert.equal(window.isFullScreen(), true)
  assert.deepEqual(window.getBounds(), original)
})

test('closed windows can be released without touching native window state', () => {
  const layout = createSetupWindowLayout(() => desktop), window = fakeWindow()
  layout.enter(window); window.destroy(); layout.leave(window)
  assert.equal(layout.active(window), false)
})

test('only the trusted main renderer requests setup layout and temporary placement is not persisted', () => {
  const source = readFileSync(new URL('./index.ts', import.meta.url), 'utf8')
  const handler = source.slice(source.indexOf('ipcMain.handle(WINDOW_CHROME_CHANNELS.setup'), source.indexOf('// The page has rendered its first screen'))
  assert.match(handler, /!isTrustedMainRendererEvent\(event\) \|\| typeof active !== 'boolean'/)
  assert.match(handler, /setupWindowLayout\.enter\(mainWindow, mainWindowRevealed \? mainWindow\.isMaximized\(\) : lastWindowState\.maximized\)/)
  const persistence = source.slice(source.indexOf('function trackWindowState'), source.indexOf('async function brandLogo'))
  assert.match(persistence, /if \([^\n]*setupWindowLayout\.active\(window\)\) return/)
})
