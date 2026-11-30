type NativeWindow = { isDestroyed(): boolean; getNativeWindowHandle(): Buffer }

/**
 * HWND of the window that asked for Windows Hello, as the uint64 the Engine
 * forwards to the security host. Passport KSP parents its prompt to it; the
 * host itself has no window, so without an owner the prompt cannot surface.
 * 0n means no owner (other platforms, or the window is gone).
 */
export function ownerWindowHandle(window: NativeWindow | null | undefined, platform: NodeJS.Platform = process.platform): bigint {
  if (platform !== 'win32' || !window || window.isDestroyed()) return 0n
  const handle = window.getNativeWindowHandle()
  if (handle.length >= 8) return handle.readBigUInt64LE(0)
  if (handle.length >= 4) return BigInt(handle.readUInt32LE(0))
  return 0n
}
