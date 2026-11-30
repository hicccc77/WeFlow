// Real Chromium input into the same cross-window React portal used by settings/export dialogs.
const { app, BrowserWindow } = require('electron')
const { stripTypeScriptTypes } = require('node:module')
const assert = require('node:assert/strict')
const { mkdtempSync, writeFileSync, readFileSync, rmSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join, resolve } = require('node:path')

app.whenReady().then(async () => {
  const compile = file => stripTypeScriptTypes(readFileSync(resolve(__dirname, file), 'utf8').replace(/^import .*$/gm, '').replace(/export /g, ''))
  const sizes = new Function(compile('../src/shared/standalone-window.ts') + '; return { standaloneSizeFromFeatures, standaloneWindowBounds }')()
  const install = new Function('windowChromeOptions', 'standaloneSizeFromFeatures', 'standaloneWindowBounds', compile('../src/main/record-window.ts') + '; return installRecordWindows')(
    () => ({ frame: false }), sizes.standaloneSizeFromFeatures, sizes.standaloneWindowBounds)
  const { build } = await import('vite')
  const { default: tailwindcss } = await import('@tailwindcss/vite')
  const dir = mkdtempSync(join(tmpdir(), 'alpha-portal-test-'))
  let owner
  try {
    await build({
      configFile: false, root: resolve(__dirname, '..'), logLevel: 'error',
      define: { 'process.env.NODE_ENV': '"production"' },
      plugins: [tailwindcss()],
      resolve: { alias: { '@': resolve(__dirname, '../src/renderer/src') } },
      esbuild: { jsx: 'automatic' },
      build: { outDir: dir, emptyOutDir: false, lib: { entry: resolve(__dirname, 'portal-window-fixture.tsx'), formats: ['iife'], name: 'Fixture', fileName: () => 'fixture.js', cssFileName: 'fixture' } }
    })
    writeFileSync(join(dir, 'index.html'), '<html><head></head><body></body></html>')
    owner = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } })
    owner.webContents.on('console-message', event => console.log(event.message))
    const area = { x: 0, y: 0, width: 1280, height: 680 }
    const request = install(owner, { attachRecord() {} }, () => area)
    owner.webContents.setWindowOpenHandler(({ url, frameName, features }) => {
      const result = request(url, frameName, features)
      return result ? { ...result, overrideBrowserWindowOptions: { ...result.overrideBrowserWindowOptions, show: false } } : { action: 'deny' }
    })
    await owner.loadFile(join(dir, 'index.html'))
    await owner.webContents.executeJavaScript(`document.head.appendChild(Object.assign(document.createElement('style'), {textContent: ${JSON.stringify(readFileSync(join(dir, 'fixture.css'), 'utf8'))}}))`)
    await owner.webContents.executeJavaScript(readFileSync(join(dir, 'fixture.js'), 'utf8'))
    let popup = BrowserWindow.getAllWindows().find(window => window !== owner)
    assert.ok(popup)
    const evaluate = code => popup.webContents.executeJavaScript(`(() => { const doc = document; ${code} })()`)
    const waitFor = async code => {
      const until = Date.now() + 3000
      while (!await evaluate(`return Boolean(${code})`)) {
        if (Date.now() > until) throw new Error(`Timed out: ${code}`)
        await new Promise(resolve => setTimeout(resolve, 20))
      }
    }
    const click = async (selector, index = 0) => {
      const point = await evaluate(`const r = doc.querySelectorAll(${JSON.stringify(selector)})[${index}].getBoundingClientRect(); return {x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2)}`)
      for (const type of ['mouseMove', 'mouseDown', 'mouseUp']) popup.webContents.sendInputEvent({ type, ...point, button: 'left', clickCount: 1 })
      await new Promise(resolve => setTimeout(resolve, 40))
    }
    await waitFor('doc.querySelector("[role=combobox]")')
    await click('[role=combobox]')
    await waitFor('doc.querySelector(".ui-select-menu[data-state=open]")')
    await click('[role=option]:nth-child(2)')
    assert.equal(await evaluate('return doc.querySelector("#selection").textContent'), '1', 'mouse must select a provider')
    const key = keyCode => { for (const type of ['keyDown', 'keyUp']) popup.webContents.sendInputEvent({ type, keyCode }) }
    await click('[role=combobox]')
    key('End'); key('Return')
    await waitFor('doc.querySelector("#selection").textContent === "29"')
    await click('[role=combobox]')
    await waitFor('doc.querySelector(".ui-select-list").scrollTop > 0')
    key('Escape')
    await waitFor('doc.querySelector("[role=combobox]").getAttribute("aria-expanded") === "false"')
    assert.equal(popup.isDestroyed(), false, 'Escape closes the menu before its window')
    await click('[role=combobox]')
    await click('#outside')
    await waitFor('doc.querySelector("[role=combobox]").getAttribute("aria-expanded") === "false"')
    await click('.ui-date-trigger')
    await waitFor('doc.querySelector(".ui-date-popover[data-state=open]")')
    await click('.ui-calendar-day:not(:disabled):not([aria-selected=true])')
    assert.notEqual(await evaluate('return doc.querySelector("#day").textContent'), '2026-10-17', 'mouse must select a date')
    await click('#first'); key('Right')
    await waitFor('doc.activeElement.id === "second"')
    await click('#row0'); key('Down')
    await waitFor('doc.activeElement.id === "row1"')
    key('Home')
    await waitFor('doc.activeElement.id === "row0"')
    key('Tab')
    await waitFor('doc.activeElement.id === "row1"')
    const switchFixture = async method => {
      const previous = popup
      await owner.webContents.executeJavaScript(`window.fixture.${method}()`)
      const until = Date.now() + 3000
      do {
        popup = BrowserWindow.getAllWindows().find(window => window !== owner && window !== previous)
        if (popup) return
        await new Promise(resolve => setTimeout(resolve, 20))
      } while (Date.now() < until)
      throw new Error('New portal did not open')
    }
    await switchFixture('mountProvider')
    await waitFor('doc.querySelectorAll("[role=combobox]").length === 2')
    await click('[role=combobox]')
    await waitFor('doc.querySelector(".ui-select-menu[data-state=open]")')
    await click('[role=option]:first-child')
    await waitFor('doc.querySelector("[role=combobox]").textContent.includes("OpenAI")')
    await click('[role=combobox]', 1)
    await waitFor('doc.querySelector(".ui-select-menu[data-state=open]")')
    await click('.ui-select-menu[data-state=open] [role=option]:nth-child(3)')
    await waitFor('doc.querySelectorAll("[role=combobox]")[1].textContent.includes("Anthropic")')
    const bounds = popup.getBounds()
    // Native Windows frame/DPI rounding may add a few DIP to constructor dimensions.
    assert.ok(bounds.height <= area.height * .84 + 8 && bounds.y > area.y && bounds.y + bounds.height < area.y + area.height, 'settings leave top and bottom screen margins')
    await switchFixture('mountShort')
    await waitFor('doc.querySelector(".st-dialog-body")')
    await waitFor('window.innerHeight <= 320')
    console.log('PASS: provider/format mouse selection, long-list reveal, keyboard, outside/Escape dismissal, calendar, roving/search focus, screen margins and short-dialog fit.')
  } finally {
    owner?.destroy()
    rmSync(dir, { recursive: true, force: true })
  }
  app.quit()
}).catch(error => { console.error(error); app.exit(1) })
