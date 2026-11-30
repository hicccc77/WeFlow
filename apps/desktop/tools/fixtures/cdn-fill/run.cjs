const { app, BrowserWindow, ipcMain, session } = require('electron')
const fs = require('node:fs'), path = require('node:path')
const generated = process.env.ALPHA_TEST_GENERATED_DIR, evidence = process.env.ALPHA_TEST_EVIDENCE_DIR, scenario = process.env.ALPHA_CDN_CASE
app.setPath('userData', path.join(generated, `profile-${scenario}`)); app.disableHardwareAcceleration()
let window, done = false
function finish(value) {
  if (done) return; done = true
  value = { ...value, scenario, visible: window?.isVisible() ?? false }
  if (value.visible) value.ok = false
  fs.writeFileSync(path.join(evidence, `${scenario}.json`), JSON.stringify(value, null, 2)); console.log(JSON.stringify(value)); app.exit(value.ok ? 0 : 1)
}
ipcMain.handle('cdn:snapshot', async (_event, name) => {
  if (!/^[a-z-]+$/.test(name)) throw Error('Invalid snapshot')
  fs.writeFileSync(path.join(evidence, `${scenario}-${name}.png`), (await window.webContents.capturePage()).toPNG())
})
ipcMain.once('cdn:result', (_event, value) => finish(value))
app.whenReady().then(async () => {
  session.defaultSession.webRequest.onBeforeRequest((details, callback) => callback({ cancel: !/^(file:|data:|about:)/.test(details.url) }))
  window = new BrowserWindow({ show: false, width: scenario.includes('narrow') ? 380 : 560, height: 650,
    webPreferences: { nodeIntegration: true, contextIsolation: false, sandbox: false, offscreen: true, backgroundThrottling: false } })
  window.webContents.on('render-process-gone', (_event, details) => finish({ ok: false, details }))
  await window.loadFile(path.join(generated, 'dist/index.html'), { query: { case: scenario } })
}).catch(error => finish({ ok: false, error: String(error.stack ?? error) }))
setTimeout(() => finish({ ok: false, error: 'CDN fixture watchdog' }), 30000)
