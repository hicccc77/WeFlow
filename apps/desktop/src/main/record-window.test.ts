import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import test from 'node:test'
import type { BrowserWindow } from 'electron'
import { installRecordWindows, isRecordWindowRequest } from './record-window.ts'
import { standaloneSizeFromFeatures, standaloneWindowBounds } from '../shared/standalone-window.ts'

const frameName = 'weflow-lite-record-12345678-1234-1234-1234-123456789abc'
const workArea = () => ({ x: 1920, y: 0, width: 1280, height: 680 })
function fakeWindow() {
  const events = new EventEmitter()
  const contents = new EventEmitter()
  let destroyed = false
  let openHandler: (() => unknown) | undefined
  return Object.assign(events, {
    webContents: Object.assign(contents, { setWindowOpenHandler: (handler: () => unknown) => { openHandler = handler } }),
    setMenu: () => {}, isDestroyed: () => destroyed,
    destroy: () => { destroyed = true; events.emit('closed') },
    open: () => openHandler?.()
  })
}
const attached: string[] = []
const chrome = { attachRecord: (_owner: unknown, _child: unknown, name: string) => { attached.push(name) } }

test('record hosts allow only the exact blank URL and a generated frame name', () => {
  assert.equal(isRecordWindowRequest('about:blank', frameName), true)
  for (const url of ['https://example.com', 'file:///tmp/index.html', 'about:blank#other', 'javascript:alert(1)']) {
    assert.equal(isRecordWindowRequest(url, frameName), false)
  }
  assert.equal(isRecordWindowRequest('about:blank', '_blank'), false)
})

test('record windows block navigation and popups and close with their owner', () => {
  const owner = fakeWindow()
  const request = installRecordWindows(owner as unknown as BrowserWindow, chrome, workArea)
  assert.equal(request('https://example.com', frameName), undefined)
  const options = request('about:blank', frameName)
  assert.equal(options?.action, 'allow')
  // Frameless everywhere but macOS: the owner's renderer draws the record window's title bar.
  if (process.platform === 'darwin') assert.equal(options?.overrideBrowserWindowOptions.titleBarStyle, 'hidden')
  else assert.equal(options?.overrideBrowserWindowOptions.frame, false)
  assert.equal(options?.overrideBrowserWindowOptions.webPreferences.webSecurity, true)
  assert.equal(options?.overrideBrowserWindowOptions.webPreferences.nodeIntegration, false)
  const child = fakeWindow()
  attached.length = 0
  owner.webContents.emit('did-create-window', child, { url: 'about:blank', frameName })
  assert.deepEqual(attached, [frameName], 'its title bar is driven by frame name')
  owner.webContents.emit('did-create-window', fakeWindow(), { url: 'https://example.com', frameName })
  assert.deepEqual(attached, [frameName], 'other windows never join')
  assert.deepEqual(child.open(), { action: 'deny' })
  let prevented = 0
  for (const event of ['will-navigate', 'will-frame-navigate']) child.webContents.emit(event, { preventDefault: () => prevented++ })
  assert.equal(prevented, 2)
  owner.webContents.emit('did-start-navigation', {}, '', true, true)
  assert.equal(child.isDestroyed(), false)
  owner.emit('closed')
  assert.equal(child.isDestroyed(), true)
})

test('reload/crash revoke windows and the window limit recovers after close', () => {
  for (const reason of ['reload', 'crash']) {
    const owner = fakeWindow()
    const request = installRecordWindows(owner as unknown as BrowserWindow, chrome, workArea)
    const children = Array.from({ length: 12 }, () => fakeWindow())
    for (const child of children) owner.webContents.emit('did-create-window', child, { url: 'about:blank', frameName })
    assert.equal(request('about:blank', frameName), undefined)
    children[0].destroy()
    assert.equal(request('about:blank', frameName)?.action, 'allow')
    if (reason === 'reload') owner.webContents.emit('did-start-navigation', {}, '', false, true)
    else owner.webContents.emit('render-process-gone')
    assert.ok(children.every(child => child.isDestroyed()))
  }
})

test('all standalone sizes leave screen margins, including scaled laptops and a second monitor', () => {
  for (const area of [workArea(), { x: -1920, y: 40, width: 1920, height: 1040 }, { x: 0, y: 0, width: 800, height: 480 }]) {
    for (const size of [{ width: 420, height: 320 }, { width: 760, height: 660 }, { width: 1100, height: 780 }, { width: 99999, height: 99999 }]) {
      const bounds = standaloneWindowBounds(size, area)
      assert.ok(bounds.width <= area.width * .9 && bounds.height <= area.height * .84)
      assert.ok(bounds.x > area.x && bounds.y > area.y)
      assert.ok(bounds.x + bounds.width < area.x + area.width && bounds.y + bounds.height < area.y + area.height)
      assert.ok(bounds.minHeight <= bounds.height && bounds.minWidth <= bounds.width)
    }
  }
  const request = installRecordWindows(fakeWindow() as unknown as BrowserWindow, chrome, workArea)
  const options = request('about:blank', frameName, 'width=600,height=400,frame=true,nodeIntegration=yes')!.overrideBrowserWindowOptions
  assert.equal(options.width, 600)
  assert.equal(options.height, 400)
  assert.equal(options.webPreferences.nodeIntegration, false)
  assert.deepEqual(standaloneSizeFromFeatures('width=NaN,height=-1'), { width: 720, height: 680 })
})
