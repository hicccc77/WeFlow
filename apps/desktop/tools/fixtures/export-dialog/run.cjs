const { app, BrowserWindow, ipcMain, session } = require('electron')
const fs = require('node:fs'), path = require('node:path')
const directory = process.env.ALPHA_EXPORT_FIXTURE, evidence = process.env.ALPHA_EXPORT_EVIDENCE, scenario = process.env.ALPHA_EXPORT_SCENARIO
app.setPath('userData', path.join(directory, `profile-${scenario}`)); app.disableHardwareAcceleration()
let window, done = false
function finish(value) {
  if (done) return
  done = true
  value = { ...value, hidden: !window?.isVisible() }
  fs.writeFileSync(path.join(evidence, `${scenario}.json`), JSON.stringify(value, null, 2))
  console.log(JSON.stringify(value)); app.exit(value.ok && value.hidden ? 0 : 1)
}
ipcMain.handle('fixture-click', (_event, point) => {
  window.webContents.sendInputEvent({ type: 'mouseDown', button: 'left', clickCount: 1, ...point })
  window.webContents.sendInputEvent({ type: 'mouseUp', button: 'left', clickCount: 1, ...point })
})
ipcMain.handle('fixture-screenshot', async () => fs.writeFileSync(path.join(evidence, `${scenario}.png`), (await window.webContents.capturePage()).toPNG()))
ipcMain.once('fixture-result', (_event, value) => finish(value))
app.whenReady().then(async () => {
  session.defaultSession.webRequest.onBeforeRequest((details, callback) => callback({ cancel: !details.url.startsWith('file:') }))
  window = new BrowserWindow({ show: false, width: 1040, height: 780, webPreferences: { nodeIntegration: true, contextIsolation: false, sandbox: false, offscreen: true, backgroundThrottling: false } })
  window.webContents.on('render-process-gone', (_event, details) => finish({ ok: false, scenario, details }))
  await window.loadFile(path.join(directory, 'dist/index.html'), { query: { case: scenario } })
}).catch(error => finish({ ok: false, scenario, error: String(error) }))
setTimeout(() => finish({ ok: false, scenario, error: 'fixture watchdog' }), 20000)
