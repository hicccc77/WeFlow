import assert from 'node:assert/strict'
import test from 'node:test'
import { openRecordWindow } from './features/chat/record-window.ts'

test('native record host copies only styles, closes on Escape and disposes observers', async t => {
  const globals = ['window', 'document', 'MutationObserver'] as const
  const descriptors = globals.map(key => Object.getOwnPropertyDescriptor(globalThis, key))
  t.after(() => globals.forEach((key, i) => {
    const descriptor = descriptors[i]
    if (descriptor) Object.defineProperty(globalThis, key, descriptor)
    else Reflect.deleteProperty(globalThis, key)
  }))
  const appended: unknown[] = []
  const listeners = new Map<string, (event?: unknown) => void>()
  let keydown: (event: { key: string; defaultPrevented?: boolean }) => void = () => {}
  let captured = false, disconnected = 0, closed = 0, focused = 0, modal = false
  const doc = {
    title: '', head: { append: (node: unknown) => appended.push(node) },
    body: { className: '', append: () => {} },
    documentElement: { className: '', style: { cssText: '' }, setAttribute: () => {}, removeAttribute: () => {} },
    createElement: (tag: string) => ({ tag, href: '', dataset: {} }),
    querySelector: (selector: string) => { assert.equal(selector, 'dialog[open]'); return modal ? {} : null },
    querySelectorAll: () => [],
    addEventListener: (_name: string, callback: typeof keydown, capture: boolean) => { keydown = callback; captured = capture }
  }
  const child = { document: doc,
    addEventListener: (name: string, callback: (event?: unknown) => void) => listeners.set(name, callback),
    removeEventListener: (name: string) => listeners.delete(name),
    focus: () => focused++, close: () => { closed++; listeners.get('pagehide')?.() }
  }
  const tick = () => new Promise(resolve => setTimeout(resolve))
  let allow = true
  Object.defineProperty(globalThis, 'window', { configurable: true, value: {
    open: (url: string, name: string, features: string) => {
      assert.equal(url, 'about:blank')
      assert.match(name, /^weflow-lite-record-/)
      assert.equal(features, 'width=720,height=680', 'dimensions are supplied at creation, without an oversized intermediate window')
      return allow ? child : null
    }
  } })
  Object.defineProperty(globalThis, 'document', { configurable: true, value: {
    baseURI: 'file:///alpha/index.html',
    styleSheets: [{ disabled: false, cssRules: [{ cssText: '.record-window { color: red; }' }], media: { mediaText: '' } }],
    addEventListener: () => {}, removeEventListener: () => {},
    documentElement: { className: 'dark', style: { cssText: '' }, getAttribute: () => 'dark' },
    head: { querySelectorAll: (selector: string) => {
      assert.equal(selector, 'style, link[rel="stylesheet"]')
      return [{ cloneNode: () => 'style-copy' }]
    } }
  } })
  Object.defineProperty(globalThis, 'MutationObserver', { configurable: true, value: class {
    observe() {} disconnect() { disconnected++ }
  } })
  let onClose = 0
  const host = openRecordWindow('聊天记录', () => onClose++)
  assert.equal(doc.title, '聊天记录')
  assert.equal(doc.documentElement.className, 'dark')
  assert.deepEqual(appended, [{ tag: 'base', href: 'file:///alpha/index.html', dataset: {} },
    { tag: 'style', href: '', dataset: { recordWindowStyle: '' }, textContent: '.record-window { color: red; }' }])
  assert.equal(captured, true, 'Escape must run before embedded React handlers stop bubbling')
  keydown({ key: 'Enter' }); await tick(); assert.equal(closed, 0)
  keydown({ key: 'Escape', defaultPrevented: true }); await tick(); assert.equal(closed, 0, 'a menu inside claimed this Escape')
  modal = true; keydown({ key: 'Escape' }); await tick(); assert.equal(closed, 0, 'an open confirmation answers Escape itself')
  modal = false; keydown({ key: 'Escape' }); await tick(); assert.equal(closed, 1); assert.equal(onClose, 1)
  host.focus(); assert.equal(focused, 2)
  host.dispose(); assert.equal(onClose, 1); assert.ok(disconnected >= 1)

  let busy = true
  const guarded = openRecordWindow('附件导出结果', () => onClose++, undefined, () => !busy)
  keydown({ key: 'Escape' }); await tick(); guarded.close(); assert.equal(closed, 2, 'dispose above closed once; nothing else while busy')
  const unload = { prevented: false, returnValue: undefined as unknown, preventDefault() { this.prevented = true } }
  listeners.get('beforeunload')?.(unload); assert.equal(unload.prevented, true, 'the system close waits too')
  busy = false; guarded.close(); assert.equal(closed, 3); assert.equal(onClose, 2)
  allow = false
  assert.throws(() => openRecordWindow('聊天记录', () => {}), /无法打开聊天记录窗口/)
})

test('a confirmation asked from a separate window opens there; the main window keeps the rest', async () => {
  const { trackPopupWindow, focusedPopupWindow } = await import('./components/window/popup-windows.ts')
  const { confirmAction, currentConfirm, registerConfirmHost, settleConfirm } = await import('./components/ui/confirm/confirm-store.ts')
  let focused = true
  const popup = { closed: false, document: { hasFocus: () => focused } } as unknown as Window
  const untrack = trackPopupWindow(popup)
  const unregister = registerConfirmHost()
  try {
    assert.equal(focusedPopupWindow(), popup)
    const first = confirmAction({ title: '删除？', message: '' })
    assert.equal(currentConfirm()?.view, popup)
    settleConfirm(currentConfirm()!.id, true)
    assert.equal(await first, true)
    focused = false
    const second = confirmAction({ title: '删除？', message: '' })
    assert.equal(currentConfirm()?.view, null, 'asked from the main window')
    settleConfirm(currentConfirm()!.id, false)
    assert.equal(await second, false)
    untrack()
    focused = true
    assert.equal(focusedPopupWindow(), null, 'a closed window is forgotten')
  } finally { unregister(); untrack() }
})

test('former dialogs open as windows of their own; confirmations and pickers stay dialogs', async () => {
  const { readFileSync } = await import('node:fs')
  const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
  const portal = read('./components/window/PortalWindow.tsx')
  assert.match(portal, /openRecordWindow\(title, \(\) => latest\.current\.onClose\(\), size, \(\) => !latest\.current\.locked\)/, 'locked refuses Esc, ✕ and the system close')
  assert.match(portal, /return \(\) => \{ setHost\(null\); popup\.dispose\(\) \}/, 'unmounting closes the window')
    assert.match(read('./components/ui/confirm/ConfirmHost.tsx'), /<\/MotionDialog>, view\?\.document\.body \?\? document\.body\)/)
  for (const path of ['./features/export/components/tasks/AttachmentResults.tsx', './features/export/components/dialog/ExportDialog.tsx']) {
    const source = read(path)
    assert.match(source, /<PortalWindow /, path)
    assert.doesNotMatch(source, /<dialog|showModal/, path)
  }
})
