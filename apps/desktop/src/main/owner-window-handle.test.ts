import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ownerWindowHandle } from './owner-window-handle.ts'

function window(bytes: number[], destroyed = false) {
  return { isDestroyed: () => destroyed, getNativeWindowHandle: () => Buffer.from(bytes) }
}

test('reads the little-endian HWND Electron returns on Windows', () => {
  assert.equal(ownerWindowHandle(window([0x42, 0x00, 0x01, 0x00, 0, 0, 0, 0]), 'win32'), 0x1_0042n)
  assert.equal(ownerWindowHandle(window([0x84, 0x00, 0x02, 0x00]), 'win32'), 0x2_0084n)
})

test('has no owner off Windows or once the window is gone', () => {
  assert.equal(ownerWindowHandle(window([1, 0, 0, 0, 0, 0, 0, 0]), 'darwin'), 0n)
  assert.equal(ownerWindowHandle(window([1, 0, 0, 0, 0, 0, 0, 0], true), 'win32'), 0n)
  assert.equal(ownerWindowHandle(null, 'win32'), 0n)
  assert.equal(ownerWindowHandle(window([]), 'win32'), 0n)
})
