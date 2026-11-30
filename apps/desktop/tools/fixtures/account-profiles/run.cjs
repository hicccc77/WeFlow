const { app, BrowserWindow, ipcMain, session } = require('electron')
const fs = require('node:fs'), path = require('node:path')
const directory = process.env.ALPHA_ACCOUNT_PROFILE_DIRECTORY
if (!directory || !path.isAbsolute(directory)) throw Error('Explicit fixture directory required')
app.setPath('userData', path.join(directory, 'profile'))
app.disableHardwareAcceleration()
let window, done = false
async function finish(result) {
  if (done) return
  done = true
  result.visible = window?.isVisible() ?? false
  if (result.visible) result.ok = false
  if (window && !window.isDestroyed()) fs.writeFileSync(path.join(directory, 'menu.png'), (await window.webContents.capturePage()).toPNG())
  fs.writeFileSync(path.join(directory, 'result.json'), JSON.stringify(result, null, 2))
  console.log(JSON.stringify(result))
  app.exit(result.ok ? 0 : 1)
}
ipcMain.once('account-profiles:result', (_event, result) => { void finish(result) })
app.whenReady().then(async () => {
  session.defaultSession.webRequest.onBeforeRequest((details, callback) => callback({ cancel: !/^(file:|data:|about:)/.test(details.url) }))
  window = new BrowserWindow({ show: false, width: 500, height: 540,
    webPreferences: { nodeIntegration: true, contextIsolation: false, sandbox: false, offscreen: true, backgroundThrottling: false } })
  window.webContents.on('render-process-gone', (_event, details) => { void finish({ ok: false, details }) })
  await window.loadFile(path.join(directory, 'dist/index.html'))
}).catch(error => { void finish({ ok: false, error: String(error.stack ?? error) }) })
setTimeout(() => { void finish({ ok: false, error: 'Account profile fixture watchdog' }) }, 30000)
