const { app, BrowserWindow, ipcMain, session } = require('electron')
const fs = require('node:fs'), path = require('node:path')
const directory = process.env.ALPHA_UI_MOTION_DIRECTORY, scenario = process.env.ALPHA_UI_MOTION_CASE
if (!directory || !/^(?:model-menu-)?(?:(?:light|dark)(?:-narrow)?|reduced)$/.test(scenario)) throw Error('Explicit motion fixture case required')
app.setPath('userData', path.join(directory, `profile-${scenario}`)); app.disableHardwareAcceleration()
if (scenario.endsWith('reduced')) app.commandLine.appendSwitch('force-prefers-reduced-motion', 'reduce')
let window, done = false
function finish(value) {
  if (done) return; done = true
  value = { ...value, scenario, visible: window?.isVisible() ?? false }
  if (value.visible) value.ok = false
  fs.writeFileSync(path.join(directory, `${scenario}.json`), JSON.stringify(value, null, 2))
  console.log(JSON.stringify(value)); app.exit(value.ok ? 0 : 1)
}
ipcMain.handle('motion:snapshot', async (_event, name) => {
  if (!/^[a-z-]+$/.test(name)) throw Error('Invalid snapshot name')
  fs.writeFileSync(path.join(directory, `${scenario}-${name}.png`), (await window.webContents.capturePage()).toPNG())
})
ipcMain.once('motion:result', (_event, value) => finish(value))
app.whenReady().then(async () => {
  session.defaultSession.webRequest.onBeforeRequest((details, callback) => callback({ cancel: !/^(file:|data:|about:)/.test(details.url) }))
  window = new BrowserWindow({ show: false, width: scenario.includes('narrow') ? 390 : 1220, height: 920,
    webPreferences: { nodeIntegration: true, contextIsolation: false, sandbox: false, offscreen: true, backgroundThrottling: false } })
  window.webContents.on('render-process-gone', (_event, details) => finish({ ok: false, details }))
  await window.loadFile(path.join(directory, 'dist/index.html'), { query: { case: scenario } })
}).catch(error => finish({ ok: false, error: String(error.stack ?? error) }))
setTimeout(() => finish({ ok: false, error: 'Motion fixture watchdog' }), 45000)
