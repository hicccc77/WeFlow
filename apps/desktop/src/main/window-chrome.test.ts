import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { createWindowChromeHost, runWindowControl, windowChromeOptions, windowChromeState } from './window-chrome.ts'
import { isWindowControlAction, normalizeWindowChromeChange, TITLE_BAR_HEIGHT, WINDOW_CHROME_CHANNELS, windowChromePlatform } from '../shared/window-chrome.ts'
import { IPC_CHANNELS } from '../shared/bridge.ts'

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')

function fakeWindow() {
  const events = new EventEmitter()
  const sent: unknown[][] = []
  const calls: string[] = []
  let maximized = false, fullScreen = false, pinned = false, destroyed = false
  const contents = { mainFrame: { frame: 'main' }, send: (...args: unknown[]) => { sent.push(args) }, isDestroyed: () => destroyed }
  return Object.assign(events, {
    webContents: contents, sent, calls,
    isDestroyed: () => destroyed,
    isMaximized: () => maximized,
    isFullScreen: () => fullScreen,
    isAlwaysOnTop: () => pinned,
    setAlwaysOnTop: (flag: boolean) => { calls.push(`pin:${flag}`); pinned = flag; events.emit('always-on-top-changed') },
    minimize: () => { calls.push('minimize') },
    maximize: () => { calls.push('maximize'); maximized = true; events.emit('maximize') },
    unmaximize: () => { calls.push('unmaximize'); maximized = false; events.emit('unmaximize') },
    setFullScreen: (flag: boolean) => { calls.push(`full-screen:${flag}`); fullScreen = flag; events.emit(flag ? 'enter-full-screen' : 'leave-full-screen') },
    close: () => { calls.push('close') },
    destroy: () => { destroyed = true; events.emit('closed') }
  })
}

test('Windows and Linux windows are frameless; macOS keeps its traffic lights centred in the bar', () => {
  assert.deepEqual(windowChromeOptions('win32'), { frame: false })
  assert.deepEqual(windowChromeOptions('linux'), { frame: false })
  const mac = windowChromeOptions('darwin')
  assert.equal(mac.titleBarStyle, 'hidden')
  assert.equal(mac.frame, undefined, 'the traffic lights need the native frame')
  assert.equal(mac.trafficLightPosition!.y * 2 + 14, TITLE_BAR_HEIGHT)
  assert.equal(windowChromeOptions('darwin', 48).trafficLightPosition!.y * 2 + 14, 48, "the viewer's taller bar keeps them centred")
  assert.equal(windowChromePlatform('darwin'), 'darwin')
  assert.equal(windowChromePlatform('freebsd'), 'win32')
  for (const action of ['minimize', 'toggle-maximize', 'close', 'toggle-pin']) assert.equal(isWindowControlAction(action), true)
  for (const action of ['maximize', 'hide', '', null, 1]) assert.equal(isWindowControlAction(action), false)
  assert.deepEqual(normalizeWindowChromeChange({ target: 3, state: { maximized: 'yes', fullScreen: true, pinned: 1 } }), { target: null, state: { maximized: false, fullScreen: true, pinned: false } })
})

test('the maximize button toggles, and restores out of full screen first; 置顶 toggles always-on-top', () => {
  const window = fakeWindow()
  runWindowControl(window, 'toggle-maximize')
  assert.deepEqual(windowChromeState(window), { maximized: true, fullScreen: false, pinned: false })
  runWindowControl(window, 'toggle-maximize')
  window.setFullScreen(true)
  runWindowControl(window, 'toggle-maximize')
  runWindowControl(window, 'minimize')
  runWindowControl(window, 'close')
  runWindowControl(window, 'toggle-pin')
  assert.equal(windowChromeState(window).pinned, true)
  runWindowControl(window, 'toggle-pin')
  assert.deepEqual(window.calls, ['maximize', 'unmaximize', 'full-screen:true', 'full-screen:false', 'minimize', 'close', 'pin:true', 'pin:false'])
})

test('a title bar reaches only its own window, from the top frame', () => {
  const host = createWindowChromeHost()
  const main = fakeWindow(), viewer = fakeWindow()
  host.attach(main); host.attach(viewer)
  assert.equal(host.resolve(main.webContents, main.webContents.mainFrame, undefined), main)
  assert.equal(host.resolve(viewer.webContents, viewer.webContents.mainFrame, null), viewer)
  assert.equal(host.resolve(main.webContents, { frame: 'child' }, undefined), null, 'a subframe never controls the window')
  assert.equal(host.resolve({}, main.webContents.mainFrame, undefined), null, 'an unknown sender reaches nothing')
  assert.equal(host.resolve(viewer.webContents, viewer.webContents.mainFrame, 7), null)
  viewer.destroy()
  assert.equal(host.resolve(viewer.webContents, viewer.webContents.mainFrame, undefined), null)
})

test('record windows answer only their owner\'s main frame, by frame name', () => {
  const host = createWindowChromeHost()
  const main = fakeWindow(), viewer = fakeWindow(), record = fakeWindow()
  host.attach(main); host.attach(viewer)
  host.attachRecord(main, record, 'weflow-lite-record-a')
  assert.equal(host.resolve(main.webContents, main.webContents.mainFrame, 'weflow-lite-record-a'), record)
  assert.equal(host.resolve(viewer.webContents, viewer.webContents.mainFrame, 'weflow-lite-record-a'), null, 'another window cannot drive it')
  assert.equal(host.resolve(main.webContents, { frame: 'child' }, 'weflow-lite-record-a'), null)
  assert.equal(host.resolve(main.webContents, main.webContents.mainFrame, 'weflow-lite-record-b'), null)
  record.destroy()
  assert.equal(host.resolve(main.webContents, main.webContents.mainFrame, 'weflow-lite-record-a'), null, 'a closed record is forgotten')
})

test('a native dialog asked from a focused record window is owned by it, not by the main window', () => {
  const host = createWindowChromeHost()
  const main = fakeWindow(), viewer = fakeWindow(), record = fakeWindow()
  host.attach(main); host.attach(viewer)
  host.attachRecord(main, record, 'weflow-lite-record-a')
  assert.equal(host.dialogParent(main.webContents, record), record, 'the export window stays in front of its folder picker')
  assert.equal(host.dialogParent(main.webContents, main), null, 'the main window itself falls back to the sender window')
  assert.equal(host.dialogParent(main.webContents, null), null)
  assert.equal(host.dialogParent(viewer.webContents, record), null, 'another renderer never parents a dialog to it')
  assert.equal(host.dialogParent(main.webContents, fakeWindow()), null, 'an unknown window is not a record')
  record.destroy()
  assert.equal(host.dialogParent(main.webContents, record), null, 'a closed record is forgotten')
  const source = read('./index.ts')
  assert.doesNotMatch(source, /dialog\.show\w+Dialog\(mainWindow!/, 'every picker follows the window it was asked from')
  assert.doesNotMatch(source, /const parent = BrowserWindow\.fromWebContents\(event\.sender\)/)
})

test('maximize and full-screen changes are pushed to the renderer that draws the bar', () => {
  const host = createWindowChromeHost()
  const main = fakeWindow(), record = fakeWindow()
  host.attach(main)
  host.attachRecord(main, record, 'weflow-lite-record-a')
  main.maximize()
  record.maximize()
  record.setFullScreen(true)
  main.setAlwaysOnTop(true)
  assert.deepEqual(main.sent, [
    [WINDOW_CHROME_CHANNELS.changed, { target: null, state: { maximized: true, fullScreen: false, pinned: false } }],
    [WINDOW_CHROME_CHANNELS.changed, { target: 'weflow-lite-record-a', state: { maximized: true, fullScreen: false, pinned: false } }],
    [WINDOW_CHROME_CHANNELS.changed, { target: 'weflow-lite-record-a', state: { maximized: true, fullScreen: true, pinned: false } }],
    [WINDOW_CHROME_CHANNELS.changed, { target: null, state: { maximized: true, fullScreen: false, pinned: true } }]
  ])
  assert.deepEqual(record.sent, [], 'a blank record window has no renderer of its own to tell')
})

test('Main validates every window-control request and builds each window with the chrome', () => {
  const main = read('./index.ts')
  const control = main.slice(main.indexOf('ipcMain.handle(WINDOW_CHROME_CHANNELS.control'), main.indexOf('ipcMain.handle(IPC_CHANNELS.getApplicationLockStatus'))
  assert.match(control, /windowChrome\.resolve\(event\.sender, event\.senderFrame, target\)/)
  assert.match(control, /if \(!window \|\| !isWindowControlAction\(action\)\) throw new Error\('WINDOW_CONTROL_CALLER_INVALID'\)/)
  assert.match(control, /ipcMain\.handle\(WINDOW_CHROME_CHANNELS\.state/)
  const create = main.slice(main.indexOf('function createWindow()'), main.indexOf('function showMainWindow()'))
  assert.match(create, /\.\.\.windowChromeOptions\(process\.platform\)/)
  assert.match(create, /windowChrome\.attach\(window\)/)
  assert.match(create, /installRecordWindows\(window, windowChrome, \(\) => screen\.getDisplayMatching\(window\.getBounds\(\)\)\.workArea, brandLogoPath\(lastWindowState\.theme\)\)/)
  assert.match(read('./record-window.ts'), /\.\.\.windowChromeOptions\(process\.platform\)/)
})

test('the main preload uses the window chrome contract', () => {

  assert.equal(IPC_CHANNELS.windowChromeControl, WINDOW_CHROME_CHANNELS.control)
  assert.equal(IPC_CHANNELS.windowChromeState, WINDOW_CHROME_CHANNELS.state)
  assert.equal(IPC_CHANNELS.windowChromeChanged, WINDOW_CHROME_CHANNELS.changed)
  const preload = read('../preload/index.ts')
  assert.match(preload, /import type \{[^}]+\} from '\.\.\/shared\/window-chrome'/)
  assert.doesNotMatch(preload, /^import \{[^}]+\} from '\.\.\/shared\/window-chrome'/m)
  assert.match(preload, /ipcRenderer\.invoke\(IPC_CHANNELS\.windowChromeControl, action, target\)/)
})
