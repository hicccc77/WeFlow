import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { DEFAULT_WINDOW_SIZE, MainWindowStateStore, MIN_WINDOW_SIZE, mainWindowBounds, parseMainWindowState } from './window-state.ts'
import { splashDocument } from './splash-document.ts'

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8').replace(/\r\n/g, '\n')
const screen = { x: 0, y: 0, width: 2560, height: 1392 }

test('the first window opens at WeFlow\'s size, centred, and never larger than most of a small screen', () => {
  assert.deepEqual(DEFAULT_WINDOW_SIZE, { width: 1400, height: 900 })
  assert.deepEqual(mainWindowBounds(undefined, [screen], screen), { x: 580, y: 246, width: 1400, height: 900 })
  const laptop = { x: 0, y: 0, width: 1366, height: 728 }
  const small = mainWindowBounds(undefined, [laptop], laptop)
  assert.deepEqual([small.width, small.height], [1257, 670], '92% of a 1366 × 728 work area')
  const tiny = { x: 0, y: 0, width: 800, height: 600 }
  assert.deepEqual(mainWindowBounds(undefined, [tiny], tiny), { x: 0, y: 0, width: 800, height: 600 }, 'a screen below the minimum gets all of it')
  const second = { x: -1920, y: 0, width: 1920, height: 1040 }
  assert.equal(mainWindowBounds(undefined, [second, screen], screen).x, 580, 'the first window opens on the primary screen')
})

test('a remembered window comes back where it was while its title bar still shows on a screen', () => {
  const second = { x: -1920, y: 0, width: 1920, height: 1040 }
  assert.deepEqual(mainWindowBounds({ x: 100, y: 80, width: 1600, height: 1000 }, [screen], screen), { x: 100, y: 80, width: 1600, height: 1000 })
  assert.deepEqual(mainWindowBounds({ x: -1800, y: 40, width: 1200, height: 800 }, [second, screen], screen), { x: -1800, y: 40, width: 1200, height: 800 }, 'on another screen')
  assert.deepEqual(mainWindowBounds({ x: 2400, y: 1300, width: 1200, height: 800 }, [screen], screen), { x: 1360, y: 592, width: 1200, height: 800 },
    'a window hanging off the edge is pulled back fully onto its screen')
  assert.deepEqual(mainWindowBounds({ x: 20, y: 20, width: 4000, height: 3000 }, [screen], screen), { x: 0, y: 0, width: 2560, height: 1392 }, 'and fitted to it')
  assert.deepEqual(mainWindowBounds({ x: 10, y: 10, width: 400, height: 300 }, [screen], screen), { x: 10, y: 10, width: MIN_WINDOW_SIZE.width, height: MIN_WINDOW_SIZE.height })
  assert.deepEqual(mainWindowBounds({ x: -1800, y: 40, width: 1200, height: 800 }, [screen], screen), { x: 580, y: 246, width: 1400, height: 900 },
    'a screen that was unplugged opens the default window instead')
  assert.deepEqual(mainWindowBounds({ x: 500, y: 1380, width: 1200, height: 800 }, [screen], screen).y, 246, 'only a title bar strip showing is not enough')
})

test('the saved state is schema-checked, and saves are atomic and serialized', async t => {
  assert.deepEqual(parseMainWindowState(undefined), { maximized: false })
  assert.deepEqual(parseMainWindowState({ schema: 'other', maximized: true }), { maximized: false })
  assert.deepEqual(parseMainWindowState({ schema: 'alpha.window-state.v1', bounds: { x: 1, y: 2, width: 50, height: 900 }, maximized: 'yes', theme: 'sepia' }), { maximized: false },
    'bad bounds, flags and themes are dropped')
  const directory = await mkdtemp(join(tmpdir(), 'alpha-window-state-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const store = new MainWindowStateStore(join(directory, 'settings', 'window-state-v1.json'))
  assert.deepEqual(await store.load(), { maximized: false }, 'nothing saved yet')
  void store.save({ bounds: { x: 1, y: 2, width: 1300, height: 860 }, maximized: false })
  await store.save({ bounds: { x: 3, y: 4, width: 1500, height: 900 }, maximized: true, theme: 'dark' })
  assert.deepEqual(await store.load(), { bounds: { x: 3, y: 4, width: 1500, height: 900 }, maximized: true, theme: 'dark' }, 'the last save wins')
  await writeFile(store.path, '{not json')
  assert.deepEqual(await store.load(), { maximized: false })
  assert.throws(() => new MainWindowStateStore('relative.json'), /WINDOW_STATE_PATH_INVALID/)
  assert.match(await readFile(store.path, 'utf8'), /not json/, 'reading never rewrites the file')
})

test('the splash is a script-free page in the app\'s last theme with the shared logo', () => {
  const logo = 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4='
  const page = splashDocument({ theme: 'dark', version: '0.1.0<script>', logo })
  assert.match(page, /<html lang="zh-CN" data-theme="dark">/)
  assert.match(page, /content="default-src 'none'; img-src data:; style-src 'unsafe-inline'"/, 'no script, no request')
  assert.doesNotMatch(page, /<script/i, 'the version is escaped')
  assert.ok(page.includes(`<img class="mark" src="${logo}" alt="">`))
  assert.match(page, /<p id="stage" role="status">正在启动…<\/p>/)
  assert.match(page, /role="progressbar" aria-label="启动进度"/)
  assert.match(page, /\.bar:not\(\.measured\) i\{[^}]*animation:prepare-pulse[^}]*infinite/)
  assert.match(page, /\.finishing \.bar i\{[^}]*animation:none/)
  assert.match(page, /prefers-reduced-motion:reduce[^\n]*animation:none/)
  assert.doesNotMatch(splashDocument({ theme: 'light', version: '1', logo: 'javascript:alert(1)' }), /javascript:/, 'only an image data URL is used as the logo')
  assert.match(splashDocument({ theme: 'light', version: '1' }), /data-theme="light"[\s\S]*<span class="mark"/)
})

test('start-up shows the splash first and the main window only once its page has rendered', () => {
  const main = read('./index.ts')
  const ready = main.indexOf('app.whenReady().then(')
  const splash = main.indexOf('splash = openSplashWindow(', ready)
  const maintenance = main.indexOf('await cacheDirectory.applyPending()', ready)
  assert.match(main, /const preparingRuntime = '正在准备运行环境…'/)
  const stage = main.indexOf('splash?.stage(preparingRuntime, .55)', ready)
  const backend = main.indexOf('await withStartupDiagnostics(appLog, reconcileEngineGate)', stage)
  const complete = main.indexOf('startupComplete = true', backend)
  const reveal = main.indexOf('showMainWindow()', complete)
  assert.ok(ready >= 0 && splash > ready && maintenance > splash, 'the splash opens before cache maintenance')
  assert.ok(stage > maintenance && backend > stage && complete > backend && reveal > complete,
    'startup awaits diagnostics loading and the backend gate before requesting the main window')
  const show = main.slice(main.indexOf('function showMainWindow()'), main.indexOf('const primaryInstance'))
  assert.match(show, /if \(shutdownStarted \|\| !startupComplete\) return/)
  assert.match(show, /if \(!mainWindowRevealed\) return/, 'a window still loading is never shown blank')
  assert.match(main, /ipcMain\.handle\(IPC_CHANNELS\.rendererReady, \(event\) => \{\s+if \(!isTrustedMainRendererEvent\(event\)\) throw/)
  assert.match(main, /window\.once\('ready-to-show', \(\) => \{ setTimeout\(\(\) => revealMainWindow\(window\), RENDER_GRACE_MS\) \}\)/, 'a page that never reports still shows')
  assert.match(main, /\.\.\.mainWindowBounds\(lastWindowState\.bounds, screen\.getAllDisplays\(\)\.map\(display => display\.workArea\), screen\.getPrimaryDisplay\(\)\.workArea\)/)
  assert.match(read('../renderer/src/App.tsx'), /useStartupReady\(!status\.isPending\)/)
  assert.match(read('../renderer/src/use-startup-ready.ts'), /await painted\(\)[\s\S]*await painted\(\)/)
  assert.match(read('../renderer/src/appearance.ts'), /reportAppearance\?\.\(theme\)/)
  assert.match(read('../shared/brand.ts'), /export const BRAND_LOGO_FILES = \{ light: 'brand\/weflow-lite-logo-light\.png', dark: 'brand\/weflow-lite-logo-dark\.png' \} as const/)
  for (const theme of ['light', 'dark']) {
    const icon = readFileSync(new URL(`../renderer/public/brand/weflow-lite-logo-${theme}.png`, import.meta.url))
    assert.ok(icon.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) && icon.length <= 256 * 1024, `${theme} icon is a PNG the splash can inline`)
  }
  assert.match(main, /const splashLogo = await brandLogo\(splashTheme\)[\s\S]*?openSplashWindow\(\{[^\n]*logo: splashLogo/,
    'the splash shows the icon of the theme it opens in')
})
